import { digest, nowSeconds, reply, requireInput } from './http.mjs';

const DAY = 86400;
const offer = 'vehicle_included';

export function automatedAuthorityEnabled(env) {
  return env.AUTOMATED_AUTHORITY === 'true' && typeof env.AUTHORITY_VERIFIER?.fetch === 'function';
}

async function verifierResult(env, claim, member, reference) {
  // The service binding represents the separately qualified identity and registration verifier.
  // Never send photos, authentication credentials or an asserted identity from the browser.
  const response = await env.AUTHORITY_VERIFIER.fetch('https://authority-verifier.internal/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference, claimId: claim.id, memberId: member.id,
      generation: claim.generation, submission: claim.receipt, mark: claim.mark, offer }),
  });
  requireInput(response.ok, 502, 'authority_verifier_unavailable');
  let proof;
  try { proof = await response.json(); }
  catch { requireInput(false, 502, 'authority_verifier_unavailable'); }
  const now = nowSeconds();
  requireInput(proof && proof.status === 'verified' && proof.claimId === claim.id
    && proof.memberId === member.id && proof.generation === claim.generation && proof.submission === claim.receipt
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
  requireInput(body.consent === true && typeof body.reference === 'string'
    && /^[A-Za-z0-9_-]{16,128}$/.test(body.reference));
  const { DB } = env;
  const claim = await DB.prepare('SELECT * FROM claims WHERE id=? AND member_id=?').bind(id, member.id).first();
  requireInput(claim, 404, 'not_found');
  const existing = await DB.prepare(`SELECT 1 FROM current_authority a JOIN automated_authority p ON p.holding_id=a.holding_id
    WHERE a.claim_id=? AND a.seller=? AND a.mandate_id IS NULL`).bind(id,member.id).first();
  if (existing) return reply({ state: 'verified' });
  const deadline = claim.state === 'draft' ? claim.deadline : claim.review_deadline;
  requireInput(['draft','submitted'].includes(claim.state) && claim.route === 'vehicle' && !claim.representative
    && deadline > nowSeconds(), 409, 'unavailable');

  const proof = await verifierResult(env, claim, member, body.reference);
  const now = nowSeconds();
  const holding = crypto.randomUUID();
  const eligibleClaim = `c.id=?1 AND c.member_id=?2 AND c.version=?3
    AND ((c.state='draft' AND c.deadline>?4) OR (c.state='submitted' AND c.review_deadline>?4)) AND c.route='vehicle' AND c.representative=0
    AND EXISTS(SELECT 1 FROM members m WHERE m.id=c.member_id AND m.closed IS NULL)
    AND NOT EXISTS(SELECT 1 FROM disputes d WHERE d.mark=c.mark AND d.state='frozen')
    AND NOT EXISTS(SELECT 1 FROM automated_authority p WHERE p.proof_digest=?5)`;
  const claimBinding = [id, member.id, claim.version, now, proof.digest];
  const results = await DB.batch([
    DB.prepare(`UPDATE holdings SET revoked=?4 WHERE revoked IS NULL AND expires<=?4
      AND mark IN (SELECT c.mark FROM claims c WHERE ${eligibleClaim})`).bind(...claimBinding),
    DB.prepare(`INSERT INTO identity_checks(id,claim_id,requested,review_by,state,decided,reason,expires)
      SELECT ?6,c.id,?4,?7,'verified',?4,'issuer_attestation',?7 FROM claims c WHERE ${eligibleClaim}
        AND ?7>?4 AND NOT EXISTS(SELECT 1 FROM holdings h WHERE h.mark=c.mark AND h.revoked IS NULL)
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
