import {digest} from './digest.mjs';

export const receiptObjectKey = hash => `receipts/sha256/${hash}.json`;
const columns = 'url,kind,date,sha256,baseline_sha256,observed_at';

export const controlSnapshotSql = `SELECT c.*, r.digest AS receipt_digest,
  r.probe_id AS receipt_probe_id, r.ack_digest AS receipt_ack_digest,
  CASE WHEN rollback_ready=1 THEN previous.run_id END AS previous_run_id,
  CASE WHEN rollback_ready=1 THEN previous.published_at END AS previous_published_at,
  CASE WHEN rollback_ready=1 THEN previous.digest END AS previous_digest
  FROM refresh_control c LEFT JOIN refresh_receipts r ON r.slot=c.receipt_slot
  LEFT JOIN refresh_receipts previous ON previous.slot=1-c.receipt_slot WHERE c.id=1`;

export const readControl = env => env.DB.prepare(controlSnapshotSql).first();
export const readControlStatus = env => env.DB.prepare(
  `SELECT state.*, (SELECT COUNT(*) FROM refresh_active_pending) AS pending_source_count FROM (${controlSnapshotSql}) state`
).first();

export async function readPublished(env, control) {
  control ??= await readControl(env);
  let receipt;
  if (control.receipt_slot === null) {
    const legacy = await env.STORE.get('published.json');
    receipt = legacy ? await legacy.json() : null;
  } else {
    if (!control.receipt_digest) throw Error('receipt_pointer_missing');
    const object = await env.STORE.get(receiptObjectKey(control.receipt_digest));
    if (!object) throw Error('receipt_object_missing');
    const bytes = await object.text();
    if (await digest(bytes) !== control.receipt_digest) throw Error('receipt_digest_mismatch');
    receipt = JSON.parse(bytes);
  }
  if ((receipt?.run_id ?? null) !== control.last_run_id || (receipt?.published_at ?? null) !== control.last_published_at) {
    throw Error('receipt_metadata_mismatch');
  }
  return receipt;
}

async function stageReceipt(env, receipt) {
  const bytes = JSON.stringify(receipt);
  const hash = await digest(bytes);
  const key = receiptObjectKey(hash);
  const stored = await env.STORE.put(key, bytes, {onlyIf:new Headers({'If-None-Match':'*'})});
  if (!stored && await (await env.STORE.get(key))?.text() !== bytes) throw Error('receipt_object_conflict');
  return hash;
}

// Bound each D1 parameter independently of the publication request size.
function sourceBatches(sources) {
  const batches = [];
  let entries = [], bytes = 0;
  const encoder = new TextEncoder();
  for (const [url, item] of Object.entries(sources || {})) {
    const entry = JSON.stringify([url,item.sha256]);
    const size = encoder.encode(entry).length + 1;
    if (entries.length && bytes + size > 128 * 1024) {
      batches.push('[' + entries.join(',') + ']');
      entries = []; bytes = 0;
    }
    entries.push(entry);
    bytes += size;
  }
  if (entries.length) batches.push('[' + entries.join(',') + ']');
  return batches;
}

function installSlot(db, slot, hash, receipt, probeId, ackDigest, copySourcesFrom) {
  const statements = [
    db.prepare('DELETE FROM refresh_receipt_pending WHERE slot=?').bind(slot),
    db.prepare('DELETE FROM refresh_receipt_sources WHERE slot=?').bind(slot),
    db.prepare('INSERT OR REPLACE INTO refresh_receipts(slot,digest,run_id,published_at,probe_id,ack_digest) VALUES(?,?,?,?,?,?)')
      .bind(slot,hash,receipt?.run_id ?? null,receipt?.published_at ?? null,probeId,ackDigest),
  ];
  if (copySourcesFrom !== null) {
    statements.push(db.prepare('INSERT INTO refresh_receipt_sources SELECT ?,url,sha256 FROM refresh_receipt_sources WHERE slot=?')
      .bind(slot,copySourcesFrom));
  } else {
    for (const batch of sourceBatches(receipt?.sources)) {
      statements.push(db.prepare(`INSERT INTO refresh_receipt_sources SELECT ?,json_extract(value,'$[0]'),
        json_extract(value,'$[1]') FROM json_each(?)`).bind(slot,batch));
    }
  }
  return statements;
}

// Apply observations even when a newer read agrees with a baseline (a reversion).
// Each retained slot independently tracks what still needs publishing against its receipt.
function reconcile(db, slots, condition, args) {
  const observed = `SELECT r.slot,w.url,w.kind,w.date,w.sha256,s.sha256 AS baseline_sha256,w.observed_at
    FROM refresh_source_watermarks w CROSS JOIN refresh_receipts r
    LEFT JOIN refresh_receipt_sources s ON s.slot=r.slot AND s.url=w.url
    WHERE ${slots} AND ${condition}`;
  return [
    db.prepare(`INSERT INTO refresh_receipt_pending(slot,${columns})
      SELECT * FROM (${observed}) WHERE sha256 IS NOT baseline_sha256
      ON CONFLICT(slot,url) DO UPDATE SET kind=excluded.kind,date=excluded.date,sha256=excluded.sha256,
        baseline_sha256=excluded.baseline_sha256,observed_at=excluded.observed_at
      WHERE julianday(excluded.observed_at)>=julianday(refresh_receipt_pending.observed_at)`).bind(...args),
    db.prepare(`WITH evidence AS (${observed}) DELETE FROM refresh_receipt_pending AS p
      WHERE (slot,url) IN (SELECT slot,url FROM evidence WHERE sha256=baseline_sha256 AND julianday(observed_at)>=julianday(p.observed_at))`)
      .bind(...args),
  ];
}

export async function persistObservations(env, observations, published) {
  if (!observations?.length) return;
  const db = env.DB, id = crypto.randomUUID();
  const statements = [db.prepare(`INSERT INTO refresh_receipt_guard(ok)
    VALUES(EXISTS(SELECT 1 FROM refresh_control WHERE id=1 AND receipt_suspended=0))
    ON CONFLICT(ok) DO NOTHING`)];

  const latest = new Map();
  for (const item of observations) {
    const time = new Date(item.observed_at).toISOString();
    const previous = latest.get(item.url);
    if (!previous || time >= previous.observed_at) latest.set(item.url, {...item, observed_at: time});
  }
  for (const item of latest.values()) {
    statements.push(db.prepare(`INSERT INTO refresh_source_watermarks(url,kind,date,sha256,observed_at,observation_id)
      VALUES(?,?,?,?,?,?) ON CONFLICT(url) DO UPDATE SET kind=excluded.kind,date=excluded.date,
        sha256=excluded.sha256,observed_at=excluded.observed_at,observation_id=excluded.observation_id
      WHERE julianday(excluded.observed_at)>=julianday(refresh_source_watermarks.observed_at)`)
      .bind(item.url,item.kind,item.date || '',item.sha256,item.observed_at,id));
    const baseline = published.sources?.[item.url]?.sha256 || null;
    const legacy = 'EXISTS (SELECT 1 FROM refresh_control WHERE id=1 AND receipt_slot IS NULL)';
    if (item.sha256 === baseline) {
      statements.push(db.prepare(`DELETE FROM refresh_pending_sources WHERE url=? AND julianday(observed_at)<=julianday(?) AND ${legacy}
        AND EXISTS (SELECT 1 FROM refresh_source_watermarks WHERE url=? AND observation_id=?)`)
        .bind(item.url,item.observed_at,item.url,id));
    } else {
      statements.push(db.prepare(`INSERT INTO refresh_pending_sources(${columns})
        SELECT url,kind,date,sha256,?,observed_at FROM refresh_source_watermarks WHERE url=? AND observation_id=? AND ${legacy}
        ON CONFLICT(url) DO UPDATE SET kind=excluded.kind,date=excluded.date,sha256=excluded.sha256,
        baseline_sha256=excluded.baseline_sha256,observed_at=excluded.observed_at
        WHERE julianday(excluded.observed_at)>=julianday(refresh_pending_sources.observed_at)`).bind(baseline,item.url,id));
    }
  }
  statements.push(...reconcile(db,'r.slot IN (SELECT receipt_slot FROM refresh_control UNION ALL SELECT 1-receipt_slot FROM refresh_control WHERE rollback_ready=1)','w.observation_id=?',[id]));
  // Keep the old table readable for diagnostics and a quiesced binary handback.
  const active = '(SELECT receipt_slot FROM refresh_control WHERE id=1)';
  const touched = '(SELECT url FROM refresh_source_watermarks WHERE observation_id=?)';
  statements.push(
    db.prepare(`DELETE FROM refresh_pending_sources WHERE ${active} IS NOT NULL AND url IN ${touched}`).bind(id),
    db.prepare(`INSERT INTO refresh_pending_sources(${columns}) SELECT ${columns} FROM refresh_receipt_pending
      WHERE slot=${active} AND url IN ${touched}`).bind(id),
  );
  await db.batch(statements);
}

export async function commitReceipt(env, control, prior, receipt, probe, payload) {
  const db = env.DB, first = control.receipt_slot === null;
  const oldSlot = control.receipt_slot ?? 0, newSlot = 1-oldSlot;
  if (first && ((prior?.run_id ?? null) !== control.last_run_id ||
                (prior?.published_at ?? null) !== control.last_published_at)) throw Error('legacy_receipt_mismatch');
  const statements = [];
  if (first) {
    const priorHash = await stageReceipt(env,prior);
    statements.push(...installSlot(db,oldSlot,priorHash,prior,null,null,null),
      db.prepare(`INSERT INTO refresh_receipt_pending(slot,${columns}) SELECT ?,${columns} FROM refresh_pending_sources`).bind(oldSlot),
      db.prepare(`INSERT INTO refresh_source_watermarks(url,kind,date,sha256,observed_at,observation_id)
        SELECT url,kind,date,sha256,observed_at,'legacy' FROM refresh_pending_sources WHERE true
        ON CONFLICT(url) DO UPDATE SET kind=excluded.kind,date=excluded.date,sha256=excluded.sha256,
          observed_at=excluded.observed_at,observation_id=excluded.observation_id
        WHERE julianday(excluded.observed_at)>julianday(refresh_source_watermarks.observed_at)`));
  }
  const hash = await stageReceipt(env,receipt);
  const ackHash = await digest(JSON.stringify(payload));
  statements.push(...installSlot(db,newSlot,hash,receipt,payload.probe_id,ackHash,probe.scope==='official' ? null : oldSlot),
    db.prepare(`INSERT INTO refresh_receipt_pending(slot,${columns})
      SELECT ?,p.url,p.kind,p.date,p.sha256,s.sha256,p.observed_at FROM refresh_receipt_pending p
      LEFT JOIN refresh_receipt_sources s ON s.url=p.url AND s.slot=?
      WHERE p.slot=? AND p.sha256 IS NOT s.sha256`).bind(newSlot,newSlot,oldSlot));
  if (probe.scope==='official') {
    statements.push(...reconcile(db,'r.slot=?','julianday(w.observed_at)>=julianday(?)',[newSlot,probe.checked_at]));
  }
  // A failed CHECK aborts the entire D1 batch, including slot and correction writes.
  // SQLite evaluates lease time here, after staging and inside the write transaction.
  statements.push(db.prepare(`INSERT INTO refresh_receipt_guard(ok)
    VALUES(EXISTS(SELECT 1 FROM refresh_control WHERE id=1 AND receipt_epoch=? AND pending_id=?
      AND receipt_suspended=0 AND lease_until>unixepoch() AND last_run_id IS ? AND last_published_at IS ?))
    ON CONFLICT(ok) DO NOTHING`).bind(control.receipt_epoch,payload.probe_id,control.last_run_id,control.last_published_at),
    db.prepare(`UPDATE refresh_control SET receipt_slot=?,receipt_epoch=receipt_epoch+1,rollback_ready=1,
      last_published_at=?,last_run_id=?,pending_id=NULL,pending_scope=NULL,lease_until=0,
      last_outcome='published',last_error=NULL WHERE id=1`).bind(newSlot,receipt.published_at,receipt.run_id));
  try {
    await db.batch(statements);
  } catch (error) {
    const latest = await readControl(env);
    if (latest.receipt_digest === hash && latest.receipt_ack_digest === ackHash) return true;
    if (String(error).includes('receipt_cas') || String(error.cause).includes('receipt_cas')) return false;
    throw error;
  }
  return true;
}

// The operator checks both immutable objects before using this one D1 mutation.
// The epoch prevents an old request from acting after a slot has been reused.
export function rollbackReceiptSql(epoch, current, previous) {
  if (!Number.isSafeInteger(epoch) || epoch < 1 || ![current,previous].every(v=>typeof v==='string' && /^[0-9a-f]{64}$/.test(v))) {
    throw Error('Invalid receipt rollback identity');
  }
  return `UPDATE refresh_control SET receipt_slot=1-receipt_slot,receipt_epoch=receipt_epoch+1,rollback_ready=0,
    last_run_id=(SELECT run_id FROM refresh_receipts WHERE slot=1-receipt_slot),
    last_published_at=(SELECT published_at FROM refresh_receipts WHERE slot=1-receipt_slot),
    last_outcome='receipt_rolled_back',last_error=NULL
    WHERE id=1 AND pending_id IS NULL AND lease_until<=unixepoch() AND rollback_ready=1 AND receipt_epoch=${epoch}
    AND (SELECT digest FROM refresh_receipts WHERE slot=receipt_slot)='${current}'
    AND (SELECT digest FROM refresh_receipts WHERE slot=1-receipt_slot)='${previous}'`;
}

// Admit the old binary only after the operator has matched the legacy R2 body
// to this exact active digest. The active correction queue is already mirrored.
export function legacyHandbackSql(epoch, current) {
  if (!Number.isSafeInteger(epoch) || epoch < 1 || typeof current!=='string' || !/^[0-9a-f]{64}$/.test(current)) {
    throw Error('Invalid legacy handback identity');
  }
  return `UPDATE refresh_control SET receipt_slot=NULL,receipt_epoch=receipt_epoch+1,rollback_ready=0,
    receipt_suspended=1 WHERE id=1 AND receipt_epoch=${epoch} AND pending_id IS NULL AND lease_until<=unixepoch()
    AND (SELECT digest FROM refresh_receipts WHERE slot=receipt_slot)='${current}'`;
}
