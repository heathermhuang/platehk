import {resultReference} from './eauction.mjs';
import {officialUrl} from './probe.mjs';
import {json} from './http.mjs';
import {observationScope, observeForClaim} from './observation.mjs';
import {
  acquireLease, readControl, readProbe, readPublished, commitReceipt, recordSourceCheck,
  discardProbe, saveProbe,
} from './control-store.mjs';

const LEASE_SECONDS = 7200;

export function ownsActiveLease(control, id, now = Math.floor(Date.now() / 1000)) {
  return Boolean(id) && id === control.pending_id && control.lease_until > now;
}

export async function claim(env, {scope = 'check', force = false, refresh = false} = {}) {
  if (!['check', 'official', 'events', 'market'].includes(scope)) throw new Error('invalid_scope');
  const control = await readControl(env);
  if (control.receipt_suspended) throw Error('receipt_handoff_in_progress');
  const now = Math.floor(Date.now() / 1000);
  if (control.lease_until > now) return {run: false, outcome: 'pending', probe_id: control.pending_id};

  const probe = await observeForClaim(env, {scope, force, refresh, cursor: control.cursor});
  let selected = scope === 'check' ? observationScope(probe) : scope;
  if (probe.source_errors.length) selected = 'check';
  if (!force && selected !== 'market' && selected !== 'check'
      && !probe.auction_changed && !probe.calendar_changed && !probe.events_expired) selected = 'check';
  if (selected === 'check') {
    const outcome = probe.source_errors.length ? 'source_unavailable' : 'unchanged';
    await recordSourceCheck(env, probe, outcome);
    return {
      run: false, outcome, sources_observed: probe.sources_observed, source_error_count: probe.source_errors.length,
      source_retired_count: probe.retired_sources?.length || 0,
    };
  }

  const id = crypto.randomUUID();
  try {
    await saveProbe(env, id, {...probe, scope: selected, probe_id: id});
  } catch (error) {
    await discardProbe(env, id);
    throw error;
  }
  // Once acquisition has been attempted, only a confirmed CAS miss permits
  // discarding the probe. A D1 error may have arrived after the write committed.
  const acquired = await acquireLease(env, {
    id, scope: selected, checkedAt: probe.checked_at, now: Math.floor(Date.now() / 1000),
    seconds: LEASE_SECONDS, previousId: control.pending_id, receiptEpoch: control.receipt_epoch,
  });
  if (!acquired) {
    await discardProbe(env, id);
    return {run: false, outcome: 'pending'};
  }
  if (control.pending_id) await discardProbe(env, control.pending_id);
  return {run: true, scope: selected, probe_id: id, outcome: 'changed', source_error_count: probe.source_errors.length};
}

export async function acknowledge(env,payload) {
  const control = await readControl(env);
  if (!ownsActiveLease(control, payload.probe_id)) return json({error:'stale_receipt'},409);
  if (!/^\d+$/.test(String(payload.run_id)) || !/^[a-f0-9]{40}$/.test(payload.commit_sha || '')) return json({error:'invalid_receipt'},400);
  const probe = await readProbe(env,payload.probe_id);
  if (!probe) return json({error:'missing_probe'},409);
  const prior = await readPublished(env, control);
  const published = {...prior};
  if (probe.scope === 'official') {
    if (!payload.sources || !Object.keys(payload.sources).length) return json({error:'source_catalog_required'},400);
    for (const [url,item] of Object.entries(payload.sources)) if (!officialUrl(url) || !/^[a-f0-9]{64}$/.test(item.sha256 || '') || !['pvrm','physical','eauction'].includes(item.kind) || (item.consumers && (!Array.isArray(item.consumers) || item.consumers.some(kind=>!['pvrm','physical','eauction'].includes(kind))))) return json({error:'invalid_source_catalog'},400);
    for (const update of probe.updates) if (payload.sources[update.url]?.sha256 !== update.sha256 || (resultReference(update.url) && payload.sources[update.url]?.content_sha256 !== update.content_sha256)) return json({error:'source_hash_mismatch'},409);
    for (const update of probe.updates) {
      const item=payload.sources[update.url],kinds=new Set([update.kind,...(item.consumers || [])]);
      if ([...kinds].some(kind=>!Number.isSafeInteger(item.parsed?.[kind]) || item.parsed[kind]<=0)) return json({error:'source_parse_unverified'},409);
    }
    published.sources = payload.sources;
    published.index_urls = probe.index_urls;
    published.index_entries = probe.index_entries;
  }
  if (['official','events'].includes(probe.scope)) published.calendar_digest = probe.calendar_digest;
  published.published_at = new Date().toISOString(); published.run_id = String(payload.run_id); published.commit_sha = payload.commit_sha;
  if (!ownsActiveLease(await readControl(env), payload.probe_id)) return json({error:'stale_receipt'},409);
  if (!await commitReceipt(env, control, prior, published, probe, payload)) {
    return json({error:'stale_receipt'},409);
  }
  await discardProbe(env, payload.probe_id);
  return json({published:true});
}
