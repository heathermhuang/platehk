const PUBLISHED_KEY = 'published.json';
const OBSERVATION_KEY = 'observed.json';
const EAUCTION_KEY = 'eauction-observed.json';
const probeKey = id => `probes/${id}.json`;
const ACTIVE_LEASE_AT = 'lease_until>?';
const SET_OUTCOME_WHEN_IDLE = `last_outcome=CASE WHEN ${ACTIVE_LEASE_AT} THEN last_outcome ELSE ? END`;

async function readJson(store, key) {
  const object = await store.get(key);
  return object ? object.json() : null;
}

const writeJson = (store, key, value) => store.put(key, JSON.stringify(value));

export const readControl = env => env.DB.prepare('SELECT * FROM refresh_control WHERE id = 1').first();
export const readPublished = env => readJson(env.STORE, PUBLISHED_KEY);
export const savePublished = (env, value) => writeJson(env.STORE, PUBLISHED_KEY, value);
export const readObservation = env => readJson(env.STORE, OBSERVATION_KEY);
export const saveObservation = (env, value) => writeJson(env.STORE, OBSERVATION_KEY, value);
export const readEauctionObservation = env => readJson(env.STORE, EAUCTION_KEY);
export const readProbe = (env, id) => readJson(env.STORE, probeKey(id));
export const saveProbe = (env, id, value) => writeJson(env.STORE, probeKey(id), value);
export async function discardProbe(env, id) {
  try {
    await env.STORE.delete(probeKey(id));
  } catch {
    // Probe cleanup must not reverse a successful D1 transition.
    console.warn(JSON.stringify({event: 'refresh_probe_cleanup_failed', probe_id: id}));
  }
}

export async function saveEauctionObservation(env, value) {
  await writeJson(env.STORE, EAUCTION_KEY, value);
  await env.STORE.delete(OBSERVATION_KEY);
}

export async function pendingSources(env) {
  return (await env.DB.prepare('SELECT * FROM refresh_pending_sources ORDER BY url').all()).results;
}

export async function pendingSourceCount(env) {
  return (await env.DB.prepare('SELECT COUNT(*) AS count FROM refresh_pending_sources').first()).count;
}

export async function importLegacyPending(env, updates, published, checkedAt) {
  if (!updates.length) return;
  const statements = updates.map(item => env.DB.prepare(
    'INSERT OR IGNORE INTO refresh_pending_sources(url,kind,date,sha256,baseline_sha256,observed_at) VALUES(?,?,?,?,?,?)'
  ).bind(item.url, item.kind, item.date || '', item.sha256, published.sources?.[item.url]?.sha256 || null, checkedAt));
  await env.DB.batch(statements);
}

export async function persistObservations(env, observations, published) {
  const statements = [];
  for (const item of observations || []) {
    const baseline = published.sources?.[item.url]?.sha256 || null;
    if (item.sha256 === baseline) {
      statements.push(env.DB.prepare(
        'DELETE FROM refresh_pending_sources WHERE url=? AND observed_at<=?'
      ).bind(item.url, item.observed_at));
    } else {
      statements.push(env.DB.prepare(`INSERT INTO refresh_pending_sources(url,kind,date,sha256,baseline_sha256,observed_at)
        VALUES(?,?,?,?,?,?) ON CONFLICT(url) DO UPDATE SET kind=excluded.kind,date=excluded.date,
          sha256=excluded.sha256,baseline_sha256=excluded.baseline_sha256,observed_at=excluded.observed_at
        WHERE excluded.observed_at>=refresh_pending_sources.observed_at`
      ).bind(item.url, item.kind, item.date || '', item.sha256, baseline, item.observed_at));
    }
  }
  if (statements.length) await env.DB.batch(statements);
}

export async function recordSourceCheck(env, probe, outcome) {
  await env.DB.prepare(`UPDATE refresh_control SET cursor=cursor+1,last_checked_at=?,
    ${SET_OUTCOME_WHEN_IDLE},last_error=?,
    no_change_count=no_change_count+? WHERE id=1`).bind(
    probe.checked_at, Math.floor(Date.now() / 1000), outcome,
    probe.source_errors.length ? JSON.stringify(probe.source_errors) : null, Number(outcome === 'unchanged')
  ).run();
}

export async function acquireLease(env, {id, scope, checkedAt, now, seconds, previousId}) {
  const result = await env.DB.prepare(`UPDATE refresh_control SET pending_id=?,pending_scope=?,lease_until=?,
    cursor=cursor+1,last_checked_at=?,last_outcome='claimed',last_error=NULL
    WHERE id=1 AND pending_id IS ? AND lease_until<=?`
  ).bind(id, scope, now + seconds, checkedAt, previousId, now).run();
  return Boolean(result.meta.changes);
}

export async function releaseLease(env, id, outcome, error = null) {
  const result = await env.DB.prepare(`UPDATE refresh_control SET pending_id=NULL,pending_scope=NULL,
    lease_until=0,last_outcome=?,last_error=? WHERE id=1 AND pending_id=?`
  ).bind(outcome, error, id).run();
  if (result.meta.changes) await discardProbe(env, id);
}

export async function recordPublication(env, id, scope, published, sources) {
  const now = Math.floor(Date.now() / 1000);
  const activeLease = `id=1 AND pending_id=? AND ${ACTIVE_LEASE_AT}`;
  const statements = [];
  if (scope === 'official') {
    statements.push(env.DB.prepare(`DELETE FROM refresh_pending_sources
      WHERE (url,sha256) IN (SELECT key,json_extract(value,'$.sha256') FROM json_each(?))
        AND EXISTS (SELECT 1 FROM refresh_control WHERE ${activeLease})`
    ).bind(JSON.stringify(sources), id, now));
  }
  statements.push(env.DB.prepare(`UPDATE refresh_control SET last_published_at=?,last_run_id=?,
    pending_id=NULL,pending_scope=NULL,lease_until=0,last_outcome='published',last_error=NULL
    WHERE ${activeLease}`
  ).bind(published.published_at, published.run_id, id, now));
  const results = await env.DB.batch(statements);
  if (!results.at(-1).meta.changes) return false;

  await discardProbe(env, id);
  return true;
}

export async function recordDispatch(env, id) {
  await env.DB.prepare(`UPDATE refresh_control SET
    last_outcome=CASE WHEN ${ACTIVE_LEASE_AT} THEN 'dispatched' ELSE last_outcome END,
    dispatch_count=dispatch_count+1 WHERE id=1 AND pending_id=?`).bind(
    Math.floor(Date.now() / 1000), id,
  ).run();
}

export async function recordFailure(env, error) {
  const checkedAt = new Date();
  try {
    await env.DB.prepare(`UPDATE refresh_control SET last_checked_at=?,${SET_OUTCOME_WHEN_IDLE},
      last_error=? WHERE id=1`).bind(
      checkedAt.toISOString(), Math.floor(checkedAt.getTime() / 1000), 'failed', error,
    ).run();
  } catch {
    console.warn(JSON.stringify({event: 'refresh_failure_record_failed'}));
  }
}
