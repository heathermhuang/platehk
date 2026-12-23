import {timingSafeEqual} from 'node:crypto';
import {sourceErrorDetails} from './source-error.mjs';
import {discardBody, json, readJsonBody} from './http.mjs';
import {handleMarketSnapshot} from './market-store.mjs';
import {acceptEauctionObservation, recordObservation, SOURCE_REVISION} from './observation.mjs';
import {acknowledge, claim, ownsActiveLease} from './publication.mjs';
import {
  readControlStatus, readControl, readEauctionObservation, readObservation, readProbe, readPublished,
  recordDispatch, recordFailure, releaseLease,
} from './control-store.mjs';

function matches(request, value) {
  if (!value) return false;
  const received = new TextEncoder().encode(request.headers.get('Authorization') || '');
  const expected = new TextEncoder().encode(`Bearer ${value}`);
  return received.byteLength === expected.byteLength && timingSafeEqual(received, expected);
}

function hasRole(request, env, role) {
  const keys = ['CONTROL_TOKEN', 'PUBLISH_TOKEN', 'MARKET_WRITE_TOKEN'];
  const value = env[role];
  return matches(request, value) && keys.every(key => key === role || !matches(request, env[key]));
}

function authorized(request, env, path) {
  const route = request.method + ' ' + path;
  switch (route) {
    case 'PUT /v1/market':
    case 'PUT /v1/market-contacts':
    case 'POST /v1/market-check':
      return hasRole(request, env, 'MARKET_WRITE_TOKEN');
    case 'POST /v1/claim':
    case 'GET /v1/probe':
    case 'POST /v1/ack':
    case 'POST /v1/release':
      return hasRole(request, env, 'PUBLISH_TOKEN');
    case 'GET /v1/status':
      // A publisher needs receipt readback after an ambiguous acknowledgement.
      return hasRole(request, env, 'PUBLISH_TOKEN') || hasRole(request, env, 'CONTROL_TOKEN');
    case 'GET /v1/market':
    case 'GET /v1/market-eligibility':
    case 'PUT /v1/eauction':
      return hasRole(request, env, 'CONTROL_TOKEN');
    default:
      return false;
  }
}

class DispatchRejectedError extends Error {}

async function dispatch(env,decision) {
  if (!env.GITHUB_DISPATCH_TOKEN) throw new DispatchRejectedError('github_dispatch_token_missing');
  const url = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/auto-update.yml/dispatches`;
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'PlateHKRefreshWorker',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ref: 'main', inputs: {scope: decision.scope, probe_id: decision.probe_id, deploy: true, force: false},
    }),
  });
  if (response.status !== 204) {
    await discardBody(response);
    const message = `github_dispatch_http_${response.status}`;
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      throw new DispatchRejectedError(message);
    }
    // A timeout, server error or unexpected response does not establish
    // whether the dispatch POST took effect.
    throw new Error(message);
  }
  await recordDispatch(env, decision.probe_id);
}
export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    if (url.pathname === '/health' && request.method === 'GET') {
      if (!hasRole(request, env, 'CONTROL_TOKEN')) return json({ok:true});
      return json({ok:true,service:'platehk-refresh',observer_enabled:env.OBSERVER_ENABLED === 'true',eauction_enabled:env.EAUCTION_ENABLED === 'true',dispatch_enabled:env.DISPATCH_ENABLED === 'true',source_revision:SOURCE_REVISION});
    }
    if (!authorized(request,env,url.pathname)) return json({error:'not_found'},404);
    if (url.pathname === '/v1/market-check') return new Response(null, {status:204,headers:{'cache-control':'no-store'}});
    try {
      if (url.pathname === '/v1/status' && request.method === 'GET') {
        const control=await readControlStatus(env),observed=await readObservation(env),eauction=await readEauctionObservation(env),published=await readPublished(env,control);
        return json({...control,
          source_revision:SOURCE_REVISION,eauction_observation:{enabled:env.EAUCTION_ENABLED==='true',checked_at:eauction?.checked_at || null,sources_observed:eauction?.sources?.length || 0,unpublished_sources:(eauction?.sources || []).filter(item=>published?.sources?.[item.url]?.content_sha256!==item.content_sha256).length},source_observation:observed ? {source_revision:observed.observer_source_revision,checked_at:observed.checked_at,source_error_count:observed.source_errors?.length ?? null} : null});
      }
      if (url.pathname === '/v1/eauction' && request.method === 'PUT') {
        const receipt = await acceptEauctionObservation(env, await readJsonBody(request, 32768));
        return json(receipt.body, receipt.status);
      }
      if (url.pathname === '/v1/claim' && request.method === 'POST') return json(await claim(env,await readJsonBody(request,8192)));
      if (url.pathname === '/v1/probe' && request.method === 'GET') {
        const id = url.searchParams.get('id');
        if (!/^[a-f0-9-]{36}$/.test(id || '')) return json({error:'invalid_probe'},400);
        const control = await readControl(env);
        if (!ownsActiveLease(control, id)) return json({error:'stale_probe'},409);
        return json(await readProbe(env, id));
      }
      if (url.pathname === '/v1/ack' && request.method === 'POST') return await acknowledge(env,await readJsonBody(request));
      if (url.pathname === '/v1/release' && request.method === 'POST') {
        const payload = await readJsonBody(request,8192);
        await releaseLease(env,payload.probe_id,'failed','workflow_failed');
        return json({released:true});
      }
      const marketResponse = await handleMarketSnapshot(request, env.STORE, url.pathname);
      if (marketResponse) return marketResponse;
      return json({error:'not_found'},404);
    } catch (error) {
      await recordFailure(env, error.message);
      console.error(JSON.stringify({event:'refresh_request_failed',error:error.message}));
      return json({error: 'refresh_failed', ...sourceErrorDetails(error.message, error.source_url)}, 503);
    }
  },
  async scheduled(controller,env,ctx) {
    ctx.waitUntil((async () => {
      if (env.OBSERVER_ENABLED !== 'true') { console.log(JSON.stringify({event:'refresh_shadow',observer_enabled:false})); return; }
      let decision;
      try {
        const observation=await recordObservation(env);
        if (env.DISPATCH_ENABLED !== 'true') { console.log(JSON.stringify({event:'refresh_observed',...observation,scheduled_time:controller.scheduledTime})); return; }
        decision = await claim(env);
        if (decision.run) await dispatch(env,decision);
        console.log(JSON.stringify({event:'refresh_check',...decision,scheduled_time:controller.scheduledTime}));
      } catch (error) {
        const probeId = decision?.run ? decision.probe_id : undefined;
        if (!probeId) {
          await recordFailure(env, error.message);
        } else if (error instanceof DispatchRejectedError) {
          // A definite rejection uses the scoped release. Without one,
          // a job may already be using the probe.
          try {
            await releaseLease(env, probeId, 'dispatch_failed', error.message);
          } catch {
            console.warn(JSON.stringify({event: 'refresh_dispatch_lease_release_failed', probe_id: probeId}));
          }
        }
        console.error(JSON.stringify({event:'refresh_check_failed',error:error.message,probe_id:probeId}));
        throw error;
      }
    })());
  },
};
