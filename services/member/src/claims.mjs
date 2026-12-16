import { canDeliverMail, sendMail } from './auth.mjs';
import { digest, markInput, nowSeconds, privateHeaders, readJson, reply, requireInput } from './http.mjs';
import { aiDocumentEnabled, readAiDocumentCheck, runAiDocumentCheck } from './document-check.mjs';
import { sanitizePng } from './image.mjs';

const DAY = 86400;
const noticeVersion = env => env.SYNTHETIC_MODE === 'local' ? 'synthetic-2026-12' : env.CLAIMS_NOTICE_VERSION;
const slotsByRoute = new Map([
  ['vehicle', ['registration', 'vehicle']],
  ['retained', ['retention']],
  ['auction', ['receipt', 'memorandum']],
]);
const slots = claim => [...slotsByRoute.get(claim.route), ...(claim.representative ? ['authorisation'] : [])];
const idPattern = /^[a-f0-9-]{36}$/;
const alphabet = '23456789ABCDEFGHJKLMNPRSTUVWXYZ';
const encoder = new TextEncoder();
const exact = `SELECT c.*, h.sealed_code, h.expires AS code_expires
  FROM claims c LEFT JOIN challenges h ON h.claim_id=c.id AND h.generation=c.generation`;
const activeCode = `EXISTS(SELECT 1 FROM challenges h WHERE h.claim_id=claims.id
  AND h.generation=claims.generation AND h.expires>?)`;

function generateCode() {
  let code = '';
  while (code.length < 6) {
    const sample = crypto.getRandomValues(new Uint8Array(1))[0];
    if (sample < 256 - 256 % alphabet.length) code += alphabet[sample % alphabet.length];
  }
  return code;
}

async function key(env) {
  requireInput((env.PRIVATE_SECRET ?? '').length >= 32, 503, 'service_unavailable');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', encoder.encode(env.PRIVATE_SECRET)),
    { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function seal(env, claim, generation, code) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(claim.id + ':' + generation) },
    await key(env), encoder.encode(code)));
  return btoa(String.fromCharCode(...iv, ...cipher));
}

async function unseal(env, claim) {
  const bytes = Uint8Array.from(atob(claim.sealed_code), char => char.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: encoder.encode(claim.id + ':' + claim.generation) },
    await key(env), bytes.subarray(12));
  return new TextDecoder().decode(plain);
}

function stateAt(claim, now) {
  if (claim.state === 'draft' && claim.deadline <= now) return 'expired';
  if (claim.state === 'submitted' && claim.review_deadline <= now) return 'expired';
  return claim.state;
}
function checkVersion(claim, version) {
  requireInput(claim.version === version, 409, 'stale');
}
function checkDraft(claim, now) {
  requireInput(stateAt(claim, now) !== 'expired', 410, 'expired');
  requireInput(claim.state === 'draft', 409, 'stale');
}
function checkActive(claim, now, version) {
  checkDraft(claim, now);
  checkVersion(claim, version);
  requireInput(claim.code_expires > now, 410, 'expired');
}

async function claimView(env, claim, now, reviewer = false, claimIntake = false) {
  const state = stateAt(claim, now);
  const draftActive = state === 'draft' && claim.code_expires > now;
  const submitted = state === 'submitted';
  const aiAvailable = submitted && claimIntake && aiDocumentEnabled(env);
  const ready = draftActive || submitted
    ? (await env.DB.prepare(`SELECT slot FROM evidence WHERE claim_id=? AND generation=? AND status='ready'`)
      .bind(claim.id, claim.generation).all()).results.map(row => row.slot) : [];
  return {
    id: claim.id, mark: claim.mark, display: claim.display, route: claim.route,
    representative: Boolean(claim.representative), state, version: claim.version,
    deadline: claim.deadline, generation: claim.generation, reminder: Boolean(claim.reminder),
    expires: claim.code_expires, canIssueFullCode: claim.deadline - now >= DAY,
    code: (draftActive || (reviewer && submitted)) && claim.sealed_code ? await unseal(env, claim) : null,
    slots: slots(claim), ready, receipt: claim.receipt, reason: claim.reason,
    aiCheck: aiAvailable ? await readAiDocumentCheck(env, claim, now) : null,
    aiCheckAvailable: aiAvailable,
    reviewDeadline: claim.review_deadline, notice: noticeVersion(env), remindersAvailable: canDeliverMail(env),
  };
}

async function openDraft(request, env, member) {
  const body = await readJson(request);
  const now = nowSeconds();
  const mark = markInput(body.mark);
  requireInput(body.confirm === true && slotsByRoute.has(body.route) && typeof body.representative === 'boolean');
  requireInput(!/[IOQ]/.test(mark.key), 422, 'ambiguous_mark');
  const { DB } = env;
  const id = crypto.randomUUID();
  await DB.batch([
    DB.prepare(`UPDATE claims SET state='expired', version=version+1 WHERE member_id=? AND mark=?
      AND state='draft' AND deadline<=?`).bind(member.id, mark.key, now),
    DB.prepare(`INSERT INTO claims(id,member_id,mark,display,route,representative,created,deadline)
      SELECT ?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM claims WHERE member_id=? AND created>?)<30
      AND EXISTS(SELECT 1 FROM members WHERE id=? AND closed IS NULL)
      ON CONFLICT(member_id,mark) WHERE state='draft' DO NOTHING`)
      .bind(id, member.id, mark.key, mark.display, body.route, Number(body.representative), now, now + 7 * DAY, member.id, now - DAY, member.id),
  ]);
  const claim = await DB.prepare(exact + " WHERE c.member_id=? AND c.mark=? AND c.state='draft'")
    .bind(member.id, mark.key).first();
  requireInput(claim, 429, 'try_later');
  return reply(await claimView(env, claim, now), claim.id === id ? 201 : 200);
}

async function restart(request, env, claim, member) {
  const { confirm, version } = await readJson(request);
  const now = nowSeconds();
  checkVersion(claim, version);
  requireInput(confirm === true && ['draft', 'expired', 'clarification', 'rejected'].includes(stateAt(claim, now)));
  requireInput(claim.state !== 'draft' || claim.deadline - now < DAY);
  const { DB } = env;
  const id = crypto.randomUUID();
  const result = await DB.batch([
    DB.prepare(`UPDATE claims SET state='withdrawn', version=version+1, reminder=0, last_write=?
      WHERE id=? AND version=? AND NOT EXISTS(SELECT 1 FROM claims other
        WHERE other.member_id=? AND other.mark=? AND other.state='draft' AND other.id<>?)`)
      .bind(id, claim.id, version, member.id, claim.mark, claim.id),
    DB.prepare(`INSERT INTO claims(id,member_id,mark,display,route,representative,created,deadline,predecessor)
      SELECT ?,member_id,mark,display,route,representative,?,?,id FROM claims
      WHERE id=? AND last_write=? AND state='withdrawn'
        AND NOT EXISTS(SELECT 1 FROM claims WHERE predecessor=?)`)
      .bind(id, now, now + 7 * DAY, claim.id, id, claim.id),
  ]);
  requireInput(result[1].meta.changes, 409, 'stale');
  const fresh = await DB.prepare(exact + ' WHERE c.id=?').bind(id).first();
  return reply(await claimView(env, fresh, now), 201);
}

async function issue(request, env, claim) {
  const { version, replace } = await readJson(request);
  const now = nowSeconds();
  checkDraft(claim, now);
  checkVersion(claim, version);
  requireInput(claim.deadline - now >= DAY, 409, 'fresh_draft_required');
  requireInput(claim.generation === 0 || replace === true, 409, 'replacement_confirmation');
  const { DB } = env;
  const generation = claim.generation + 1;
  let code, tag;
  do {
    code = generateCode();
    tag = await digest(env.PRIVATE_SECRET + ':' + claim.id + ':' + code);
  } while (await DB.prepare('SELECT 1 FROM challenges WHERE claim_id=? AND code_tag=?').bind(claim.id, tag).first());
  const encrypted = await seal(env, claim, generation, code);
  const result = await DB.batch([
    DB.prepare(`INSERT INTO challenges(claim_id,generation,sealed_code,code_tag,issued,expires)
      SELECT id,?,?,?,?,? FROM claims WHERE id=? AND version=? AND state='draft' AND deadline>=?
      AND (SELECT count(*) FROM challenges h JOIN claims c ON c.id=h.claim_id
        WHERE c.member_id=? AND h.issued>?)<10
      AND (SELECT count(*) FROM challenges h JOIN claims c ON c.id=h.claim_id
        WHERE c.member_id=? AND c.mark=? AND h.issued>?)<3`)
      .bind(generation, encrypted, tag, now, now + DAY, claim.id, version, now + DAY,
        claim.member_id, now - DAY, claim.member_id, claim.mark, now - DAY),
    DB.prepare(`UPDATE claims SET version=version+1,generation=?,reminder=0,notified=NULL,reminder_lease=NULL
      WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM challenges WHERE claim_id=? AND generation=? AND code_tag=?)`)
      .bind(generation, claim.id, version, claim.id, generation, tag),
  ]);
  if (!result[1].meta.changes) {
    const current = await DB.prepare('SELECT version FROM claims WHERE id=?').bind(claim.id).first();
    checkVersion(current, version);
    return reply({ error: 'try_later' }, 429, { 'Retry-After': String(DAY) });
  }
  return reply(await claimView(env, await DB.prepare(exact + ' WHERE c.id=?').bind(claim.id).first(), now));
}

async function setReminder(request, env, claim) {
  const { version, enabled } = await readJson(request);
  requireInput(!enabled || canDeliverMail(env), 503, 'delivery_unavailable');
  const now = nowSeconds();
  checkActive(claim, now, version);
  requireInput(typeof enabled === 'boolean');
  const result = await env.DB.prepare(`UPDATE claims SET reminder=?,version=version+1
    WHERE id=? AND version=? AND state='draft' AND deadline>? AND ${activeCode}`)
    .bind(Number(enabled), claim.id, version, now, enabled ? now + 7200 : now).run();
  requireInput(result.meta.changes, 409, 'stale');
  return reply({ ok: true });
}

async function checkStoredPhotos(env, claim) {
  const { results } = await env.DB.prepare(`SELECT slot,object_key FROM evidence
    WHERE claim_id=? AND generation=? AND status='ready'`).bind(claim.id, claim.generation).all();
  const expected = new Map(results.map(evidence => [evidence.slot, evidence.object_key]));
  const objects = slots(claim).map(slot => expected.get(slot));
  requireInput(objects.every(Boolean), 422, 'incomplete');
  const stored = await Promise.all(objects.map(key => env.EVIDENCE.head(key)));
  requireInput(stored.every(Boolean), 422, 'missing_photo');
}

async function evidenceTag(env, claim, image) {
  const content = await crypto.subtle.digest('SHA-256', await image.arrayBuffer());
  const scope = encoder.encode('platehk-evidence-v1:' + claim.id + ':' + claim.generation + ':');
  const input = new Uint8Array(scope.length + content.byteLength);
  input.set(scope);
  input.set(new Uint8Array(content), scope.length);
  const signingKey = await crypto.subtle.importKey('raw', encoder.encode(env.PRIVATE_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const tag = await crypto.subtle.sign('HMAC', signingKey, input);
  return btoa(String.fromCharCode(...new Uint8Array(tag)));
}

async function submit(request, env, claim) {
  const { version, consent, notice } = await readJson(request);
  const noticeId = noticeVersion(env);
  const receipt = request.headers.get('Idempotency-Key')?.toLowerCase();
  requireInput(idPattern.test(receipt ?? '') && consent === true && noticeId && notice === noticeId);
  if (claim.receipt === receipt && version === claim.submitted_version) return reply({ receipt });
  checkActive(claim, nowSeconds(), version);
  await checkStoredPhotos(env, claim);
  const now = nowSeconds();
  const result = await env.DB.prepare(`UPDATE claims SET state='submitted',version=version+1,reminder=0,
    submitted=?,submitted_version=?,consent_version=?,receipt=?,review_deadline=?
    WHERE id=? AND version=? AND state='draft' AND deadline>? AND ${activeCode}
    AND NOT EXISTS(SELECT 1 FROM json_each(?) slot WHERE NOT EXISTS(
      SELECT 1 FROM evidence e WHERE e.claim_id=claims.id AND e.generation=claims.generation AND e.status='ready' AND e.slot=slot.value))
    AND NOT EXISTS(SELECT 1 FROM claims WHERE receipt=?)`).bind(now, version, noticeId, receipt, now + 14 * DAY,
    claim.id, version, now, now, JSON.stringify(slots(claim)), receipt).run();
  if (!result.meta.changes) {
    const latest = await env.DB.prepare(exact + ' WHERE c.id=?').bind(claim.id).first();
    if (latest.receipt === receipt && version === latest.submitted_version) return reply({ receipt });
    checkActive(latest, now, version);
    requireInput(false, 422, 'incomplete');
  }
  return reply({ receipt }, 201);
}

async function withdraw(request, env, claim) {
  const { version } = await readJson(request);
  if (claim.state === 'withdrawn') return reply({ ok: true });
  checkVersion(claim, version);
  const { DB } = env;
  const now = nowSeconds();
  const operation = crypto.randomUUID();
  const claimed = `EXISTS(SELECT 1 FROM claims WHERE id=?1 AND last_write=?2 AND state='withdrawn')`;
  const result = await DB.batch([
    DB.prepare(`UPDATE claims SET state='withdrawn',version=version+1,reminder=0,last_write=?
      WHERE id=? AND version=?`).bind(operation,claim.id,version),
    DB.prepare(`UPDATE holdings SET revoked=?3 WHERE claim_id=?1 AND revoked IS NULL AND ${claimed}`)
      .bind(claim.id,operation,now),
    DB.prepare(`UPDATE mandates SET revoked=?3 WHERE revoked IS NULL AND ${claimed}
      AND (claim_id=?1 OR holding_id IN (SELECT id FROM holdings WHERE claim_id=?1))`)
      .bind(claim.id,operation,now),
    DB.prepare(`UPDATE listings SET state='stopped' WHERE ${claimed} AND
      (holding_id IN (SELECT id FROM holdings WHERE claim_id=?1) OR mandate_id IN
        (SELECT id FROM mandates WHERE claim_id=?1))`).bind(claim.id,operation),
  ]);
  requireInput(result[0].meta.changes, 409, 'stale');
  return reply({ ok: true });
}

async function evidenceRead(env, claim, slot) {
  requireInput(slots(claim).includes(slot), 404, 'not_found');
  const saved = await env.DB.prepare(`SELECT object_key FROM evidence
    WHERE claim_id=? AND generation=? AND slot=? AND status='ready'`)
    .bind(claim.id, claim.generation, slot).first();
  requireInput(saved, 404, 'not_found');
  const object = await env.EVIDENCE.get(saved.object_key);
  requireInput(object, 404, 'not_found');
  const current = await env.DB.prepare(exact + ' WHERE c.id=?').bind(claim.id).first();
  requireInput(current.version === claim.version && ['draft', 'submitted'].includes(stateAt(current, nowSeconds()))
    && (current.state === 'submitted' || current.code_expires > nowSeconds()), 404, 'not_found');
  return new Response(object.body, { headers: { ...privateHeaders, 'Content-Type': 'image/png' } });
}

async function writeEvidence(request, env, claim, now, slot) {
  const version = Number(request.headers.get('X-Claim-Version'));
  checkActive(claim, now, version);
  requireInput(slots(claim).includes(slot));
  const { DB, EVIDENCE } = env;
  const { method } = request;
  const objectKey = crypto.randomUUID();
  if (method === 'PUT') {
    const image = await sanitizePng(request);
    const tag = await evidenceTag(env, claim, image);
    const duplicate = await DB.prepare(`SELECT 1 FROM evidence WHERE claim_id=? AND generation=? AND photo_tag=?
      AND status='ready' AND slot<>?`).bind(claim.id, claim.generation, tag, slot).first();
    requireInput(!duplicate, 422, 'duplicate_photo');
    const reserved = await DB.prepare(`INSERT INTO evidence(object_key,claim_id,generation,slot,status,created,byte_count,photo_tag)
      SELECT ?,id,generation,?,'pending',?,?,? FROM claims WHERE id=? AND version=? AND state='draft'
        AND deadline>? AND ${activeCode}
        AND (SELECT count(*) FROM evidence WHERE claim_id=? AND status='pending')<6`)
      .bind(objectKey, slot, now, image.size, tag, claim.id, version, nowSeconds(), nowSeconds(), claim.id).run();
    requireInput(reserved.meta.changes, 409, 'stale');
    await EVIDENCE.put(objectKey, image.stream());
  }
  const commitTime = nowSeconds();
  const result = await DB.batch([
    DB.prepare(`UPDATE evidence SET status='discarded' WHERE claim_id=? AND generation=? AND slot=? AND status='ready'
      AND EXISTS(SELECT 1 FROM claims WHERE id=? AND version=? AND state='draft' AND deadline>? AND ${activeCode})
      AND (?='DELETE' OR EXISTS(SELECT 1 FROM evidence WHERE object_key=? AND status='pending'))`)
      .bind(claim.id, claim.generation, slot, claim.id, version, commitTime, commitTime, method, objectKey),
    DB.prepare(`UPDATE claims SET version=version+1,last_write=? WHERE id=? AND version=? AND state='draft' AND deadline>? AND ${activeCode}
      AND (?='DELETE' OR EXISTS(SELECT 1 FROM evidence WHERE object_key=? AND status='pending'))`)
      .bind(objectKey, claim.id, version, commitTime, commitTime, method, objectKey),
    DB.prepare(`UPDATE evidence SET status='ready' WHERE object_key=? AND status='pending'
      AND EXISTS(SELECT 1 FROM claims WHERE id=? AND last_write=? AND state='draft' AND deadline>? AND ${activeCode})`)
      .bind(objectKey, claim.id, objectKey, commitTime, commitTime),
  ]);
  if (!result[1].meta.changes && method === 'PUT') {
    const discarded = await DB.prepare("UPDATE evidence SET status='discarded' WHERE object_key=?").bind(objectKey).run();
    if (!discarded.meta.changes) await EVIDENCE.delete(objectKey);
  }
  requireInput(result[1].meta.changes, 409, 'stale');
  return reply({ ok: true, version: version + 1 });
}

async function reviewApi(request, env, member, now, path) {
  requireInput(member.staffRoles?.includes('document') ?? env.SYNTHETIC_REVIEWERS?.split(',').includes(member.email), 404, 'not_found');
  const { DB } = env;
  if (path === '/api/review/unassigned' && request.method === 'GET') {
    const { results } = await DB.prepare(`SELECT c.id,c.route,c.submitted,c.review_deadline FROM claims c
      WHERE c.state='submitted' AND c.review_deadline>? AND c.member_id<>?
        AND NOT EXISTS(SELECT 1 FROM reviewer_assignments a WHERE a.claim_id=c.id)
      ORDER BY c.submitted LIMIT 50`).bind(now, member.id).all();
    return reply({ cases: results });
  }
  const assignment = /^\/api\/review\/([a-f0-9-]{36})\/assign$/.exec(path);
  if (assignment && request.method === 'POST') {
    requireInput(member.authenticated > now - 900, 403, 'reauthenticate');
    const result = await DB.prepare(`INSERT INTO reviewer_assignments(claim_id,reviewer_id)
      SELECT id,? FROM claims WHERE id=? AND member_id<>? AND state='submitted' AND review_deadline>?
      ON CONFLICT(claim_id) DO NOTHING`).bind(member.id, assignment[1], member.id, now).run();
    requireInput(result.meta.changes === 1, 409, 'unavailable');
    return reply({ ok: true });
  }
  const assigned = ` JOIN reviewer_assignments a ON a.claim_id=c.id
    WHERE a.reviewer_id=? AND c.member_id<>? AND c.state='submitted' AND c.review_deadline>?`;
  if (path === '/api/review' && request.method === 'GET') {
    const { results } = await DB.prepare(`SELECT c.id,c.route,c.submitted,c.review_deadline FROM claims c
      ${assigned} ORDER BY c.submitted LIMIT 50`).bind(member.id, member.id, now).all();
    return reply({ cases: results });
  }
  const match = /^\/api\/review\/([a-f0-9-]{36})(?:\/(decision|evidence\/([a-z]+)))?$/.exec(path);
  requireInput(match, 404, 'not_found');
  const [, id, action, slot] = match;
  const claim = await DB.prepare(exact + assigned + ' AND c.id=?').bind(member.id, member.id, now, id).first();
  requireInput(claim, 404, 'not_found');
  const audit = DB.prepare('INSERT INTO review_audit(id,claim_id,reviewer_id,action,created) VALUES(?,?,?,?,?)');
  if (request.method === 'GET' && (!action || slot)) {
    await audit.bind(crypto.randomUUID(), id, member.id, slot ? 'view_' + slot : 'open', now).run();
    return slot ? evidenceRead(env, claim, slot) : reply(await claimView(env, claim, now, true));
  }
  requireInput(action === 'decision' && request.method === 'POST', 404, 'not_found');
  const { decision, reason, version } = await readJson(request);
  now = nowSeconds();
  const validReasons = {
    reviewed: ['matching_evidence'], rejected: ['mismatched_mark', 'invalid_document'],
    clarification: ['illegible', 'missing_detail'],
  };
  requireInput(Object.hasOwn(validReasons, decision) && validReasons[decision].includes(reason));
  checkVersion(claim, version);
  const operation = crypto.randomUUID();
  const changes = await DB.batch([
    DB.prepare(`UPDATE claims SET state=?,reason=?,decided=?,version=version+1,last_write=? WHERE id=? AND version=?
      AND state='submitted' AND review_deadline>? AND member_id<>? AND
      EXISTS(SELECT 1 FROM reviewer_assignments WHERE claim_id=? AND reviewer_id=?)`)
      .bind(decision, reason, now, operation, id, version, now, member.id, id, member.id),
    DB.prepare(`INSERT INTO review_audit(id,claim_id,reviewer_id,action,created)
      SELECT ?,id,?,?,? FROM claims WHERE id=? AND last_write=?`)
      .bind(operation, member.id, 'decision_' + decision, now, id, operation),
  ]);
  requireInput(changes[0].meta.changes, 409, 'stale');
  return reply({ ok: true });
}

export async function claimApi(request, env, member, now, path, claimIntake) {
  if (path.startsWith('/api/review')) return reviewApi(request, env, member, now, path);
  const { DB } = env;
  const { method } = request;
  if (path === '/api/claims') {
    if (method === 'POST') return openDraft(request, env, member);
    requireInput(method === 'GET', 404, 'not_found');
    const { results } = await DB.prepare(`SELECT id,display,state,deadline,review_deadline
      FROM claims WHERE member_id=? ORDER BY created DESC,id LIMIT 100`).bind(member.id).all();
    return reply({ claims: results.map(claim => ({ id: claim.id, display: claim.display, state: stateAt(claim, now) })) });
  }
  const match = /^\/api\/claims\/([a-f0-9-]{36})(?:\/(challenges|reminder|submit|withdraw|restart|ai-document-check|evidence\/([a-z]+)))?$/.exec(path);
  requireInput(match, 404, 'not_found');
  const [, id, action, slot] = match;
  const claim = await DB.prepare(exact + ' WHERE c.id=? AND c.member_id=?').bind(id, member.id).first();
  requireInput(claim, 404, 'not_found');
  if (!action && method === 'GET') return reply(await claimView(env, claim, now, false, claimIntake));
  if (slot && method === 'GET') {
    requireInput(stateAt(claim, now) === 'submitted'
      || (stateAt(claim, now) === 'draft' && claim.code_expires > now), 410, 'expired');
    return evidenceRead(env, claim, slot);
  }
  if (slot && ['PUT', 'DELETE'].includes(method)) return writeEvidence(request, env, claim, now, slot);
  requireInput(method === 'POST', 404, 'not_found');
  if (action === 'challenges') return issue(request, env, claim);
  if (action === 'reminder') return setReminder(request, env, claim);
  if (action === 'ai-document-check') {
    requireInput(claimIntake, 404, 'not_found');
    return runAiDocumentCheck(request, env, claim, slots(claim), () => unseal(env, claim));
  }
  if (action === 'submit') return submit(request, env, claim);
  if (action === 'withdraw') return withdraw(request, env, claim);
  requireInput(action === 'restart', 404, 'not_found');
  return restart(request, env, claim, member);
}

export async function runClaimJobs(env, now) {
  const { DB, EVIDENCE } = env;
  const { results: expired } = await DB.prepare(`SELECT id FROM claims WHERE
    (state='draft' AND deadline<=?) OR (state='submitted' AND review_deadline<=?) LIMIT 100`).bind(now, now).all();
  for (const { id } of expired) {
    await DB.prepare(`UPDATE claims SET state='expired', version=version+1, reminder=0 WHERE id=? AND
      ((state='draft' AND deadline<=?) OR (state='submitted' AND review_deadline<=?))`).bind(id, now, now).run();
  }
  const discard = `(h.generation<>c.generation OR c.state IN ('withdrawn','expired')
    OR (c.state='draft' AND (h.expires<=? OR c.deadline<=?))
    OR (c.state='submitted' AND c.review_deadline<=?)
    OR c.decided<=?)`;
  const cutoff = [now, now, now, now - 7 * DAY];
  const { results: garbage } = await DB.prepare(`SELECT e.object_key FROM evidence e
    JOIN claims c ON e.claim_id=c.id JOIN challenges h ON h.claim_id=c.id AND h.generation=e.generation
    WHERE (e.status='pending' AND e.created<=?)
       OR (e.status<>'pending' AND (e.status='discarded' OR ${discard})) LIMIT 100`)
    .bind(now - 900, ...cutoff).all();
  let failure = false;
  for (const { object_key: objectKey } of garbage) {
    try {
      await EVIDENCE.delete(objectKey);
      await DB.prepare('DELETE FROM evidence WHERE object_key=?').bind(objectKey).run();
    } catch { failure = true; }
  }
  const { results: codes } = await DB.prepare(`SELECT h.claim_id,h.generation FROM challenges h JOIN claims c ON c.id=h.claim_id
    WHERE h.sealed_code IS NOT NULL AND ${discard} LIMIT 100`).bind(...cutoff).all();
  for (const item of codes) {
    await DB.prepare('UPDATE challenges SET sealed_code=NULL WHERE claim_id=? AND generation=?')
      .bind(item.claim_id, item.generation).run();
  }
  const due = `c.state='draft' AND c.reminder=1 AND c.notified IS NULL AND c.deadline>? AND h.expires>? AND h.expires<=?`;
  const reminderRead = `SELECT c.id,c.generation,m.email FROM claims c
    JOIN challenges h ON h.claim_id=c.id AND h.generation=c.generation
    JOIN members m ON c.member_id=m.id WHERE ${due}`;
  const dueAt = [now, now, now + 7200];
  const { results: reminders } = await DB.prepare(reminderRead + ' AND (c.reminder_lease IS NULL OR c.reminder_lease<=?) ORDER BY h.expires LIMIT 50').bind(...dueAt, now - 300).all();
  for (const { id, generation } of reminders) {
    const lease = await DB.prepare(`UPDATE claims SET reminder_lease=? WHERE id=? AND generation=?
      AND state='draft' AND reminder=1 AND notified IS NULL AND (reminder_lease IS NULL OR reminder_lease<=?)`)
      .bind(now, id, generation, now - 300).run();
    if (!lease.meta.changes) continue;
    const current = await DB.prepare(reminderRead + ' AND c.id=? AND c.generation=?').bind(...dueAt, id, generation).first();
    if (!current || !canDeliverMail(env)) continue;
    if (!env.MAILER) {
      // Cloudflare Email has no deduplication key. Reserve one dispatch before invoking the service.
      const dispatch = await DB.prepare(`UPDATE claims SET notified=?1 WHERE id=?2 AND generation=?3 AND reminder_lease=?1
        AND state='draft' AND reminder=1 AND notified IS NULL AND deadline>?1 AND EXISTS(SELECT 1 FROM challenges h WHERE h.claim_id=claims.id AND h.generation=claims.generation AND h.expires>?1)`)
        .bind(now, id, generation).run();
      if (!dispatch.meta.changes) continue;
    }
    try {
      await sendMail(env, { kind: 'challenge-reminder', email: current.email,
        url: 'https://my.plate.hk/', dedupeKey: id + ':' + generation });
      if (env.MAILER) {
        await DB.prepare('UPDATE claims SET notified=? WHERE id=? AND generation=?').bind(now, id, generation).run();
      }
    } catch { failure = true; }
  }
  if (failure) throw new Error('Claim jobs have pending retries');
}
