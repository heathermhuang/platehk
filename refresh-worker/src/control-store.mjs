export {readControl, readControlStatus, readPublished, persistObservations, commitReceipt} from './receipt-store.mjs';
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
  return (await env.DB.prepare('SELECT * FROM refresh_active_pending ORDER BY url').all()).results;
}

export async function importLegacyPending(env, updates, published, checkedAt) {
  if (!updates.length) return;
  const statements = updates.map(item => env.DB.prepare(
    'INSERT OR IGNORE INTO refresh_pending_sources(url,kind,date,sha256,baseline_sha256,observed_at) SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM refresh_control WHERE id=1 AND receipt_slot IS NULL AND receipt_suspended=0)'
  ).bind(item.url, item.kind, item.date || '', item.sha256, published.sources?.[item.url]?.sha256 || null, checkedAt));
  await env.DB.batch(statements);
}

export async function recordSourceCheck(env, probe, outcome) {
  await env.DB.prepare(`UPDATE refresh_control SET cursor=cursor+1,last_checked_at=?,
    ${SET_OUTCOME_WHEN_IDLE},last_error=?,
    no_change_count=no_change_count+? WHERE id=1`).bind(
    probe.checked_at, Math.floor(Date.now() / 1000), outcome,
    probe.source_errors.length ? JSON.stringify(probe.source_errors) : null, Number(outcome === 'unchanged')
  ).run();
}

export async function acquireLease(env, {id, scope, checkedAt, now, seconds, previousId, receiptEpoch}) {
  const result = await env.DB.prepare(`UPDATE refresh_control SET pending_id=?,pending_scope=?,lease_until=?,
    cursor=cursor+1,last_checked_at=?,last_outcome='claimed',last_error=NULL
    WHERE id=1 AND pending_id IS ? AND lease_until<=? AND receipt_epoch=? AND receipt_suspended=0`
  ).bind(id, scope, now + seconds, checkedAt, previousId, now, receiptEpoch).run();
  return Boolean(result.meta.changes);
}

export async function releaseLease(env, id, outcome, error = null) {
  const result = await env.DB.prepare(`UPDATE refresh_control SET pending_id=NULL,pending_scope=NULL,
    lease_until=0,last_outcome=?,last_error=? WHERE id=1 AND pending_id=?`
  ).bind(outcome, error, id).run();
  if (result.meta.changes) await discardProbe(env, id);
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
