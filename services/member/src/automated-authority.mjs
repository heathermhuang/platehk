import { digest, nowSeconds, reply, requireInput } from './http.mjs';

const DAY = 86400;
const offer = 'vehicle_included';

export function automatedAuthorityEnabled(env) {
  return env.AUTOMATED_AUTHORITY === 'true' && typeof env.AUTHORITY_VERIFIER?.fetch === 'function';
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch {}
  return null;
}

export function authorityHandoffEnabled(env) {
  const target = httpsUrl(env.AUTHORITY_VERIFIER_ORIGIN);
  return automatedAuthorityEnabled(env) && Boolean(target && target.origin === env.AUTHORITY_VERIFIER_ORIGIN);
}

async function callVerifier(env, action, payload) {
  // The binding represents the separately qualified identity and registration verifier.
  // Only send an opaque claim reference and the minimum fields needed to bind the result.
  const response = await env.AUTHORITY_VERIFIER.fetch(new URL(action, 'https://authority-verifier.internal'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  requireInput(response.ok, 502, 'authority_verifier_unavailable');
  try { return await response.json(); }
  catch { requireInput(false, 502, 'authority_verifier_unavailable'); }
}

const verifierContext = (claim, member) => ({
  claimId: claim.id, memberId: member.id, generation: claim.generation,
  submission: claim.receipt, mark: claim.mark, offer,
});

const claimDeadline = claim => claim.state === 'draft' ? claim.deadline : claim.review_deadline;

async function startAllowedClaim(env, member, id) {
  const claim = await env.DB.prepare('SELECT * FROM claims WHERE id=? AND member_id=?').bind(id, member.id).first();
  requireInput(claim, 404, 'not_found');
  return claim;
}

function requireEligibleClaim(claim) {
  requireInput(['draft','submitted'].includes(claim.state) && claim.route === 'vehicle' && !claim.representative
    && claimDeadline(claim) > nowSeconds(), 409, 'unavailable');
}

const readAttempt = (db, claim) => db.prepare(`SELECT reference,expires FROM authority_attempts
  WHERE claim_id=? AND claim_version=? AND expires>?`).bind(claim.id,claim.version,nowSeconds()).first();

export async function startAuthorityHandoff(env, member, id, body, origin) {
  requireInput(authorityHandoffEnabled(env), 404, 'not_found');
  requireInput(member.authenticated > nowSeconds() - 900, 403, 'reauthenticate');
  requireInput(body.consent === true);
  const claim = await startAllowedClaim(env, member, id);
  requireEligibleClaim(claim);
  const now = nowSeconds();
  const { DB } = env;
  await DB.prepare(`INSERT INTO authority_attempts(claim_id,reference,claim_version,created,expires)
    SELECT id,?,version,?,? FROM claims WHERE id=? AND member_id=? AND version=?
    ON CONFLICT(claim_id) DO UPDATE SET reference=excluded.reference,claim_version=excluded.claim_version,
      created=excluded.created,expires=excluded.expires
    WHERE authority_attempts.claim_version<>excluded.claim_version OR authority_attempts.expires<=excluded.created`)
    .bind(crypto.randomUUID(),now,Math.min(claimDeadline(claim),now+900),id,member.id,claim.version).run();
  const attempt = await readAttempt(DB,claim);
  requireInput(attempt,409,'unavailable');
  const returnTo = new URL('/', origin);
  returnTo.searchParams.set('lang',body.lang === 'zh' ? 'zh' : 'en');
  returnTo.searchParams.set('verificationClaim',id);
  const start = await callVerifier(env,'/start',{
    ...verifierContext(claim,member),reference:attempt.reference,returnTo:returnTo.href,
  });
  if (env.AUTHORITY_INLINE_QR === 'true' && start?.qrPng !== undefined) {
    requireInput(start.reference === attempt.reference && typeof start.qrPng === 'string'
      && start.qrPng.length <= 131072 && /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(start.qrPng)
      && start.qrPng.length % 4 === 0 && Number.isSafeInteger(start.expires)
      && start.expires > nowSeconds(), 502, 'authority_verifier_unavailable');
    return reply({ qrPng: start.qrPng, expires: Math.min(start.expires, attempt.expires, nowSeconds() + 180) });
  }
  const url = httpsUrl(start?.url);
  requireInput(start?.reference===attempt.reference && url?.origin===env.AUTHORITY_VERIFIER_ORIGIN,
    502,'authority_verifier_unavailable');
  return reply({ url:url.href });
}

async function verifierResult(env, claim, member, reference) {
  const proof = await callVerifier(env,'/verify',{...verifierContext(claim,member),reference});
  if (proof?.status === 'pending') return null;
  const now = nowSeconds();
  requireInput(proof && proof.status === 'verified' && proof.claimId === claim.id
    && proof.memberId === member.id && proof.generation === claim.generation && proof.submission === claim.receipt
    && proof.reference === reference
    && proof.mark === claim.mark && proof.offer === offer && proof.role === 'registered_holder'
    && proof.identityMatched === true && proof.currentRegistration === true && proof.transactionPathConfirmed === true
    && ['ordinary','personalised'].includes(proof.registrationClass)
    && typeof proof.assertionId === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(proof.assertionId)
    && Number.isSafeInteger(proof.verifiedAt) && proof.verifiedAt >= claim.created && proof.verifiedAt <= now
    && Number.isSafeInteger(proof.expiresAt) && proof.expiresAt > now, 422, 'authority_not_verified');
  return { digest: await digest('platehk-authority-v1:' + proof.assertionId),
    registrationClass: proof.registrationClass, verifiedAt: proof.verifiedAt,
    expires: Math.min(proof.expiresAt, now + 365 * DAY) };
}

export async function verifyAutomatedAuthority(env, member, id, body) {
  requireInput(automatedAuthorityEnabled(env), 404, 'not_found');
  requireInput(member.authenticated > nowSeconds() - 900, 403, 'reauthenticate');
  const { DB } = env;
  const claim = await startAllowedClaim(env, member, id);
  const existing = await DB.prepare(`SELECT 1 FROM current_authority a JOIN automated_authority p ON p.holding_id=a.holding_id
    WHERE a.claim_id=? AND a.seller=? AND a.mandate_id IS NULL`).bind(id,member.id).first();
  if (existing) return reply({ state: 'verified' });
  requireEligibleClaim(claim);
  let reference = body.reference;
  const hosted = reference === undefined;
  if (hosted) {
    requireInput(authorityHandoffEnabled(env),404,'not_found');
    const attempt = await readAttempt(DB,claim);
    requireInput(attempt,409,'verification_session_expired');
    reference = attempt.reference;
  } else {
    requireInput(body.consent === true && typeof reference === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(reference));
  }

  const proof = await verifierResult(env, claim, member, reference);
  if (!proof) return reply({state:'pending'},202);
  const now = nowSeconds();
  const holding = crypto.randomUUID();
  const eligibleClaim = `c.id=?1 AND c.member_id=?2 AND c.version=?3
    AND ((c.state='draft' AND c.deadline>?4) OR (c.state='submitted' AND c.review_deadline>?4)) AND c.route='vehicle' AND c.representative=0
    AND EXISTS(SELECT 1 FROM members m WHERE m.id=c.member_id AND m.closed IS NULL)
    AND NOT EXISTS(SELECT 1 FROM disputes d WHERE d.mark=c.mark AND d.state='frozen')
    AND NOT EXISTS(SELECT 1 FROM automated_authority p WHERE p.proof_digest=?5)
    AND (?6 IS NULL OR EXISTS(SELECT 1 FROM authority_attempts t
      WHERE t.claim_id=c.id AND t.claim_version=c.version AND t.reference=?6 AND t.expires>?4))`;
  const claimBinding = [id, member.id, claim.version, now, proof.digest, hosted ? reference : null];
  const results = await DB.batch([
    DB.prepare(`UPDATE holdings SET revoked=?4 WHERE revoked IS NULL AND expires<=?4
      AND mark IN (SELECT c.mark FROM claims c WHERE ${eligibleClaim})`).bind(...claimBinding),
    DB.prepare(`INSERT INTO identity_checks(id,claim_id,requested,review_by,state,decided,reason,expires)
      SELECT ?7,c.id,?4,?8,'verified',?4,'issuer_attestation',?8 FROM claims c WHERE ${eligibleClaim}
        AND ?8>?4 AND NOT EXISTS(SELECT 1 FROM holdings h WHERE h.mark=c.mark AND h.revoked IS NULL)
      ON CONFLICT(claim_id) DO NOTHING`).bind(...claimBinding, holding, proof.expires),
    DB.prepare(`INSERT INTO holdings(id,mark,member_id,claim_id,expires)
      SELECT i.id,c.mark,c.member_id,c.id,i.expires FROM identity_checks i
      JOIN claims c ON c.id=i.claim_id WHERE i.id=? AND i.claim_id=?`).bind(holding, id),
    DB.prepare(`INSERT INTO automated_authority(holding_id,proof_digest,registration_class,verified_at)
      SELECT h.id,?,?,? FROM holdings h WHERE h.id=?`).bind(proof.digest,proof.registrationClass,proof.verifiedAt,holding),
    DB.prepare(`UPDATE claims SET state='reviewed',decided=?,reason='issuer_authority_confirmed',version=version+1
      WHERE id=? AND EXISTS(SELECT 1 FROM automated_authority p WHERE p.holding_id=?)`).bind(now,id,holding),
  ]);
  requireInput(results[4].meta.changes === 1,409,'unavailable');
  return reply({ state:'verified' },201);
}
