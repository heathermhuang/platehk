import {resultReference} from './eauction.mjs';
import {observe, officialUrl, digest} from './probe.mjs';
import {readJsonBody} from './http.mjs';
import {
  importLegacyPending, pendingSources, persistObservations, readControl, readEauctionObservation,
  readObservation, readPublished, recordSourceCheck, saveEauctionObservation, saveObservation,
} from './control-store.mjs';

export const SOURCE_REVISION = typeof __REFRESH_SOURCE_REVISION__ === 'string'
  ? __REFRESH_SOURCE_REVISION__ : 'unversioned';

export function observationScope(probe) {
  if (probe.auction_changed) return 'official';
  return probe.calendar_changed || probe.events_expired ? 'events' : 'check';
}

function observationFresh(record, revision) {
  const checked = Date.parse(record?.checked_at);
  return record?.observer_source_revision === SOURCE_REVISION && record?.published_revision === revision
    && checked >= Date.now() - 90 * 60 * 1000 && checked <= Date.now() + 600000;
}

function publishedSourceRevision(published) {
  const sources = published.sources && Object.fromEntries(
    Object.entries(published.sources).map(([url, item]) => [url, {
      kind: item.kind, date: item.date, sha256: item.sha256, consumers: item.consumers, content_sha256: item.content_sha256,
    }])
  );
  return digest(JSON.stringify({sources, index_urls: published.index_urls, index_entries: published.index_entries}));
}

export function combineObservation(probe,previous,published,revision) {
  const updates=new Map((previous?.updates || []).filter(item=>item.sha256!==published.sources?.[item.url]?.sha256 && (!Object.hasOwn(item,'baseline_sha256') || item.baseline_sha256===(published.sources?.[item.url]?.sha256 || null))).map(item=>[item.url,item]));
  for (const [url,hash] of Object.entries(probe.observed_hashes || {})) if (hash===published.sources?.[url]?.sha256) updates.delete(url);
  for (const item of probe.updates) if (item.sha256 !== published.sources?.[item.url]?.sha256) updates.set(item.url,item);
  // D1 pending rows intentionally store byte hashes only. Keep the matching
  // current collection's content fingerprint on the publication receipt.
  for (const item of probe.observations || []) {
    const pending=updates.get(item.url);
    if (pending && pending.sha256===item.sha256 && item.content_sha256) updates.set(item.url,{...pending,content_sha256:item.content_sha256});
  }
  const indexesChanged=probe.index_urls ? JSON.stringify(probe.index_urls)!==JSON.stringify(published.index_urls || []) || JSON.stringify(probe.index_entries)!==JSON.stringify(published.index_entries || []) : probe.auction_changed;
  return {...probe,updates:[...updates.values()],auction_changed:!published.sources || indexesChanged || updates.size>0,calendar_changed:probe.calendar_digest!==published.calendar_digest,published_revision:revision};
}
async function importObservationPending(env, published, cached) {
  // Import pending entries from the pre-D1 observation format.
  const legacy = (cached?.updates || []).filter(item => !item.observed_at && officialUrl(item.url));
  await importLegacyPending(env, legacy, published, cached?.checked_at || new Date().toISOString());
}

async function observeSources(env, published, cached, cursor, options = {}) {
  await importObservationPending(env, published, cached);
  const pending = await pendingSources(env);
  return observe(published, {
    cursor,
    priority: [...pending, ...(cached?.source_errors || [])],
    eauction: env.EAUCTION_ENABLED === 'true' ? await readEauctionObservation(env) : undefined,
    ...options,
  });
}

async function observationWithPending(env, probe, published, revision) {
  const combined = combineObservation(
    {...probe, updates: [], observed_hashes: {}}, {updates: await pendingSources(env)}, published, revision
  );
  return {...combined, observer_source_revision: SOURCE_REVISION};
}

export async function recordObservation(env, options = {}) {
  const control = await readControl(env);
  const published = await readPublished(env) || {};
  const revision = await publishedSourceRevision(published);
  const probe = await observeSources(env, published, await readObservation(env), control.cursor, options);
  const current = await readPublished(env) || {};
  await persistObservations(env, probe.observations, current);
  const record = await observationWithPending(env, probe, current, revision);
  await saveObservation(env, record);

  const scope = observationScope(record);
  const outcome = scope !== 'check' ? 'observed_changed' : record.source_errors.length ? 'source_unavailable' : 'unchanged';
  await recordSourceCheck(env, record, outcome);
  return {
    outcome, scope, source_error_count: record.source_errors.length,
    source_retired_count: record.retired_sources?.length || 0, updates: record.updates.length,
  };
}

export async function observeForClaim(env, {scope, force, refresh, cursor}) {
  const published = await readPublished(env) || {};
  if (scope === 'market') {
    return {
      updates: [], index_urls: published.index_urls || [], calendar_digest: published.calendar_digest,
      checked_at: new Date().toISOString(), source_errors: [], observer_source_revision: SOURCE_REVISION,
    };
  }
  const cached = await readObservation(env);
  const revision = await publishedSourceRevision(published);
  const fresh = !(scope === 'check' && !force && !refresh && observationFresh(cached, revision));
  let observed = cached;
  if (fresh) {
    observed = await observeSources(env, published, cached, cursor);
    await persistObservations(env, observed.observations, published);
  } else {
    await importObservationPending(env, published, cached);
  }
  const probe = await observationWithPending(env, observed, published, revision);
  if (fresh) await saveObservation(env, probe);

  const response = await fetch(`${env.PRODUCTION_URL}/data/events.json`, {signal: AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error('production_events_unavailable');
  const events = await readJsonBody(response, 1024 * 1024);
  probe.events_expired = (events.events || []).some(event => event.end_at && Date.parse(event.end_at) < Date.now());
  return probe;
}

export async function acceptEauctionObservation(env, payload) {
  const checked = Date.parse(payload.checked_at);
  if (!Number.isFinite(checked) || checked < Date.now() - 3600000 || checked > Date.now() + 600000
      || !Array.isArray(payload.sources) || !payload.sources.length || payload.sources.length > 12
      || new Set(payload.sources.map(item => item.url)).size !== payload.sources.length
      || payload.sources.some(item => !resultReference(item.url) || item.kind !== 'eauction'
        || item.date !== new URL(item.url).searchParams.get('date') || !/^[a-f0-9]{64}$/.test(item.sha256 || '')
        || !/^[a-f0-9]{64}$/.test(item.content_sha256 || ''))) {
    return {status: 400, body: {error: 'invalid_eauction_observation'}};
  }
  const previous = await readEauctionObservation(env);
  if (Date.parse(previous?.checked_at) > checked) {
    return {status: 409, body: {error: 'stale_eauction_observation'}};
  }
  // The next claim must use this receipt rather than the cached source scan.
  await saveEauctionObservation(env, payload);
  return {status: 200, body: {stored: true, sources_observed: payload.sources.length}};
}
