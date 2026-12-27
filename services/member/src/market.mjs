import { startAuthorityHandoff, verifyAutomatedAuthority } from './automated-authority.mjs';
import { signOut } from './auth.mjs';
import { markInput, nowSeconds, readJson, reply, requireInput } from './http.mjs';

const DAY = 86400;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const roles = {
  identity: 'SYNTHETIC_IDENTITY_REVIEWERS',
  listing: 'SYNTHETIC_LISTING_REVIEWERS',
  dispute: 'SYNTHETIC_DISPUTE_REVIEWERS',
  appeal: 'SYNTHETIC_DISPUTE_REVIEWERS',
};

export function marketRoles(env, member) {
  if (member.staffRoles) return member.staffRoles.filter(role => role !== 'document');
  return Object.keys(roles).filter(role => env[roles[role]]?.split(',').includes(member.email));
}

const requireRole = (env, member, role) => requireInput(marketRoles(env, member).includes(role), 404, 'not_found');
const participants = `SELECT d.id,h.member_id FROM disputes d JOIN holdings h ON h.mark=d.mark
  WHERE d.id=?1 AND d.state='frozen' AND h.revoked IS NULL
  UNION SELECT d.id,m.delegate_id FROM disputes d JOIN holdings h ON h.mark=d.mark
  JOIN mandates m ON m.holding_id=h.id
  WHERE d.id=?1 AND d.state='frozen' AND h.revoked IS NULL AND m.revoked IS NULL AND m.expires>unixepoch()`;
// These writes target one primary key. D1 also counts the AFTER trigger's outbox row.
const changed = result => requireInput(result.meta.changes > 0, 409, 'unavailable');
const recent = member => requireInput(member.authenticated > nowSeconds() - 900, 403, 'reauthenticate');
const validPrice = value => value === null || (Number.isSafeInteger(value) && value >= 1 && value <= 100000000);

export async function publicMarket(env, url) {
  const input = url.searchParams.get('mark');
  const mark = input ? markInput(input).key : null;
  const offer = url.searchParams.get('offer');
  requireInput(offer === null || uuid.test(offer));
  const { results } = await env.DB.prepare(`SELECT id,mark,mark_display,offer,price_hkd,reviewed,expires,seller_role
    FROM public_offers WHERE (? IS NULL OR mark=?) AND (? IS NULL OR id=?) ORDER BY reviewed DESC, id LIMIT 50`).bind(mark, mark, offer, offer).all();
  return reply({ offers: results });
}

async function memberMarket(env, member) {
  const { DB } = env;
  const [checks, authority, listings, enquiries, disputes, mandates, appeals] = await DB.batch([
    DB.prepare(`SELECT i.id,i.claim_id,c.display,c.representative,i.state,i.review_by,i.expires,CASE WHEN i.reason IN ('issuer_attestation','td_portal_observation') THEN NULL ELSE i.reason END AS reason
      FROM identity_checks i JOIN claims c ON c.id=i.claim_id WHERE c.member_id=? ORDER BY i.requested DESC LIMIT 50`).bind(member.id),
    DB.prepare(`SELECT a.claim_id,a.mark,a.expires,a.mandate_id,p.holding_id IS NOT NULL AS automated,
      c.route, EXISTS(SELECT 1 FROM listings l WHERE l.holding_id=a.holding_id AND l.seller=a.seller
        AND l.state IN ('pending','eligible','published')) AS has_listing
      FROM current_authority a JOIN claims c ON c.id=a.claim_id
      LEFT JOIN automated_authority p ON p.holding_id=a.holding_id
        AND a.mandate_id IS NULL AND p.source='issuer_reference'
      WHERE a.seller=? LIMIT 50`).bind(member.id),
    DB.prepare(`SELECT l.id,c.display,l.offer,l.price_hkd,l.state,l.expires,
      CASE WHEN l.mandate_id IS NULL THEN 'holder' ELSE 'representative' END AS seller_role FROM listings l
      JOIN holdings h ON h.id=l.holding_id LEFT JOIN mandates d ON d.id=l.mandate_id
      JOIN claims c ON c.id=coalesce(d.claim_id,h.claim_id)
      WHERE l.seller=? ORDER BY l.created DESC LIMIT 50`).bind(member.id),
    DB.prepare(`SELECT e.id,h.mark,e.topic,e.state,e.created,l.seller=? AS received,
      EXISTS(SELECT 1 FROM public_offers p WHERE p.id=l.id) AS available FROM enquiries e
      JOIN listings l ON l.id=e.listing_id JOIN holdings h ON h.id=l.holding_id
      WHERE e.buyer=? OR l.seller=? ORDER BY e.created DESC LIMIT 50`).bind(member.id, member.id, member.id),
    DB.prepare(`SELECT d.id,d.mark,d.state,d.opened,d.result FROM disputes d WHERE d.reporter=?
      OR EXISTS(SELECT 1 FROM dispute_participants p WHERE p.dispute_id=d.id AND p.member_id=?)
      ORDER BY d.opened DESC LIMIT 50`).bind(member.id, member.id),
    DB.prepare(`SELECT m.id,h.mark,m.expires,m.revoked FROM mandates m JOIN holdings h ON h.id=m.holding_id
      WHERE h.member_id=? OR m.delegate_id=? ORDER BY m.expires DESC LIMIT 50`).bind(member.id, member.id),
    DB.prepare(`SELECT a.id,c.display,a.outcome,a.expires FROM review_appeals a JOIN claims c ON c.id=a.claim_id
      WHERE a.member_id=? ORDER BY a.opened DESC LIMIT 50`).bind(member.id),
  ]);
  return reply({ checks: checks.results, authority: authority.results, listings: listings.results,
    enquiries: enquiries.results, disputes: disputes.results, mandates: mandates.results, appeals: appeals.results });
}

async function staffQueue(env, member, role) {
  requireRole(env, member, role);
  const queries = {
    identity: `SELECT i.id,c.display,c.route,c.representative,i.review_by,m.email AS appointment_email FROM identity_checks i
      JOIN claims c ON c.id=i.claim_id JOIN reviewer_assignments a ON a.claim_id=c.id
      JOIN members m ON m.id=c.member_id
      WHERE i.state='pending' AND i.review_by>unixepoch() AND c.state='reviewed'
        AND c.member_id<>?1 AND a.reviewer_id<>?1 AND m.closed IS NULL ORDER BY i.requested LIMIT 50`,
    listing: `SELECT l.id,a.mark,c.route,l.offer,l.price_hkd,a.expires FROM listings l
      JOIN current_authority a ON a.holding_id=l.holding_id AND a.mandate_id IS l.mandate_id AND a.seller=l.seller
      JOIN claims c ON c.id=a.claim_id
      WHERE l.state='pending' AND l.seller<>?1 AND NOT EXISTS(SELECT 1 FROM holdings h WHERE h.id=l.holding_id AND h.member_id=?1)
      ORDER BY l.created LIMIT 50`,
    appeal: `SELECT a.id,c.display,a.reason,a.expires FROM review_appeals a JOIN claims c ON c.id=a.claim_id
      JOIN members m ON m.id=a.member_id
      LEFT JOIN identity_checks i ON i.claim_id=c.id LEFT JOIN reviewer_assignments d ON d.claim_id=c.id
      WHERE a.outcome IS NULL AND a.expires>unixepoch() AND m.closed IS NULL AND c.state<>'withdrawn'
        AND a.member_id<>?1 AND d.reviewer_id IS NOT ?1 AND i.reviewer IS NOT ?1 ORDER BY a.opened LIMIT 50`,
    dispute: `SELECT d.id,d.mark,d.reason,d.state,d.opened,d.triager=?1 AS own_triage FROM disputes d
      WHERE d.state IN ('triage','frozen') AND d.reporter<>?1
        AND NOT EXISTS(SELECT 1 FROM holdings h WHERE h.mark=d.mark AND h.member_id=?1 AND h.revoked IS NULL)
        AND NOT EXISTS(SELECT 1 FROM mandates m JOIN holdings h ON h.id=m.holding_id
          WHERE h.mark=d.mark AND m.delegate_id=?1 AND m.revoked IS NULL) ORDER BY d.opened LIMIT 50`,
  };
  return reply({ cases: (await env.DB.prepare(queries[role]).bind(member.id).all()).results });
}

async function requestIdentity(env, member, claim, body, now) {
  recent(member);
  requireInput(body.consent === true && uuid.test(claim));
  const { DB } = env;
  const id = crypto.randomUUID();
  const result = await DB.prepare(`INSERT INTO identity_checks(id,claim_id,requested,review_by)
    SELECT ?,c.id,?,c.decided+? FROM claims c JOIN members m ON m.id=c.member_id
    WHERE c.id=? AND c.member_id=? AND c.state='reviewed' AND c.decided+?>? AND m.closed IS NULL
      AND EXISTS(SELECT 1 FROM evidence e WHERE e.claim_id=c.id AND e.generation=c.generation AND e.status='ready')
      ON CONFLICT(claim_id) DO NOTHING`).bind(id, now, 7 * DAY, claim, member.id, 7 * DAY, now).run();
  if (result.meta.changes > 0) return reply({ id }, 201);
  const existing = await DB.prepare(`SELECT i.id FROM identity_checks i JOIN claims c ON c.id=i.claim_id
    WHERE c.id=? AND c.member_id=?`).bind(claim, member.id).first();
  requireInput(existing, 409, 'fresh_evidence_required');
  return reply(existing);
}

async function identityDecision(env, member, id, body, now) {
  requireRole(env, member, 'identity');
  recent(member);
  requireInput(['verified','declined'].includes(body.decision));
  if (body.decision === 'verified') {
    requireInput(body.identityMatch === true && body.registrationCurrent === true
      && Number.isSafeInteger(body.documentExpires) && body.documentExpires > now);
  } else requireInput(['identity_mismatch','registration_stale','authority_unconfirmed'].includes(body.reason));
  const { DB } = env;
  const lookup = `SELECT i.id,c.id AS claim_id,c.mark,c.member_id,c.representative,
    EXISTS(SELECT 1 FROM holdings h WHERE h.mark=c.mark AND h.member_id=c.member_id
      AND h.revoked IS NULL AND h.expires>?2 AND c.representative=0
      AND (EXISTS(SELECT 1 FROM listings l WHERE l.holding_id=h.id
        AND l.state IN ('pending','eligible','published') AND (l.expires IS NULL OR l.expires>?2))
      OR EXISTS(SELECT 1 FROM mandates d WHERE d.holding_id=h.id AND d.revoked IS NULL AND d.expires>?2)))
      AS authority_in_use
    FROM identity_checks i
    JOIN claims c ON c.id=i.claim_id JOIN members m ON m.id=c.member_id
    JOIN reviewer_assignments a ON a.claim_id=c.id
    WHERE i.id=?1 AND i.state='pending' AND i.review_by>?2 AND c.state='reviewed' AND m.closed IS NULL
      AND c.member_id<>?3 AND a.reviewer_id<>?3
      AND EXISTS(SELECT 1 FROM evidence e WHERE e.claim_id=c.id AND e.generation=c.generation AND e.status='ready')`;
  const candidate = await DB.prepare(lookup).bind(id, now, member.id).first();
  requireInput(candidate, 404, 'not_found');
  const expires = Math.min(body.documentExpires ?? now, now + 365 * DAY);
  if (candidate.representative && body.decision === 'verified') {
    requireInput(body.holderConfirmed === true && Number.isSafeInteger(body.mandateExpires) && body.mandateExpires > now);
  }
  if (body.decision === 'declined') {
    changed(await DB.prepare(`UPDATE identity_checks SET state='declined',reviewer=?4,decided=?2,reason=?5
      WHERE id IN (SELECT id FROM (${lookup}))`).bind(id, now, member.id, member.id, body.reason).run());
    return reply({ state: 'declined' });
  }
  requireInput(!candidate.authority_in_use, 409, 'authority_in_use');
  // Recheck inside the batch in case a listing or mandate was created after lookup.
  const approved = `SELECT * FROM (${lookup}) WHERE authority_in_use=0`;
  const blocked = `EXISTS(SELECT 1 FROM disputes WHERE mark=?4 AND state='frozen')`;
  const conflictId = crypto.randomUUID();
  const result = await DB.batch([
    DB.prepare(`UPDATE holdings SET revoked=?2 WHERE mark=?4 AND revoked IS NULL AND NOT ${blocked}
      AND EXISTS(SELECT 1 FROM (${approved}) a
        WHERE holdings.expires<=?2 OR (a.representative=0 AND holdings.member_id=a.member_id))`)
      .bind(id, now, member.id, candidate.mark),
    DB.prepare(`INSERT INTO holdings(id,mark,member_id,claim_id,expires)
      SELECT id,mark,member_id,claim_id,?5 FROM (${approved}) WHERE representative=0 AND NOT ${blocked}
      ON CONFLICT(mark) WHERE revoked IS NULL DO NOTHING`).bind(id, now, member.id, candidate.mark, expires),
    DB.prepare(`INSERT INTO mandates(id,holding_id,delegate_id,claim_id,scope,expires)
      SELECT v.id,a.holding_id,v.member_id,v.claim_id,'enquiries',min(a.expires,?4) FROM (${approved}) v
      JOIN current_authority a ON a.mark=v.mark AND a.mandate_id IS NULL AND a.seller<>v.member_id
      WHERE v.representative=1 AND a.seller<>?3
      AND NOT EXISTS(SELECT 1 FROM mandates d WHERE d.holding_id=a.holding_id AND d.delegate_id=v.member_id
        AND d.revoked IS NULL AND d.expires>?2)`).bind(id, now, member.id, Math.min(expires, body.mandateExpires ?? expires)),
    DB.prepare(`UPDATE identity_checks SET
      state=CASE WHEN EXISTS(SELECT 1 FROM holdings WHERE id=?1) OR EXISTS(SELECT 1 FROM mandates WHERE id=?1)
        THEN 'verified' WHEN ?4=1 THEN 'declined' ELSE 'conflict' END,
      reviewer=?3,decided=?2,expires=CASE WHEN EXISTS(SELECT 1 FROM mandates WHERE id=?1)
        THEN (SELECT expires FROM mandates WHERE id=?1) ELSE ?5 END,
      reason=CASE WHEN ?4=1 AND NOT EXISTS(SELECT 1 FROM mandates WHERE id=?1) THEN 'authority_unconfirmed' END
      WHERE id IN (SELECT id FROM (${approved}))`).bind(id, now, member.id, candidate.representative, expires),
    DB.prepare(`INSERT INTO disputes(id,mark,reporter,reason,state,opened,triager)
      SELECT ?4,c.mark,c.member_id,'competing_claim','frozen',?2,?3 FROM identity_checks i JOIN claims c ON c.id=i.claim_id
      WHERE i.id=?1 AND i.state='conflict' AND i.decided=?2 AND i.reviewer=?3
        AND NOT EXISTS(SELECT 1 FROM disputes d WHERE d.mark=c.mark AND d.state='frozen')`)
      .bind(id, now, member.id, conflictId),
    DB.prepare(`INSERT OR IGNORE INTO dispute_participants(dispute_id,member_id) ${participants}`).bind(conflictId),
    DB.prepare(`UPDATE listings SET state='stopped' WHERE state IN ('published','eligible')
      AND holding_id IN (SELECT h.id FROM holdings h JOIN disputes d ON d.mark=h.mark WHERE d.mark=? AND d.state='frozen')`)
      .bind(candidate.mark),
  ]);
  changed(result[3]);
  const current = await DB.prepare('SELECT state FROM identity_checks WHERE id=?').bind(id).first();
  return reply(current);
}

async function requestListing(env, member, claim, body, now) {
  recent(member);
  requireInput(body.offer === 'vehicle_included' && validPrice(body.price));
  const id = crypto.randomUUID();
  const result = await env.DB.prepare(`INSERT INTO listings
    (id,holding_id,mandate_id,seller,offer,price_hkd,created,state,reviewed,registration_class,expires)
    SELECT ?1,a.holding_id,a.mandate_id,a.seller,?2,?3,?4,
      CASE WHEN p.holding_id IS NULL THEN 'pending' ELSE 'eligible' END,
      p.verified_at,p.registration_class,
      CASE WHEN p.holding_id IS NOT NULL THEN min(a.expires,?5) END
    FROM current_authority a JOIN claims c ON c.id=a.claim_id
    LEFT JOIN automated_authority p ON p.holding_id=a.holding_id
      AND a.mandate_id IS NULL AND p.source='issuer_reference'
    WHERE a.claim_id=?6 AND a.seller=?7 AND c.route='vehicle'
    ON CONFLICT DO NOTHING`).bind(id, body.offer, body.price, now, now+30*DAY, claim, member.id).run();
  changed(result);
  return reply({ id }, 201);
}

async function changeListingPrice(env, member, id, body, now) {
  recent(member);
  requireInput(validPrice(body.price) && validPrice(body.expectedPrice) && body.price !== body.expectedPrice);
  changed(await env.DB.prepare(`UPDATE listings SET price_hkd=?1,state='pending',reviewed=NULL,reviewer=NULL,
    registration_class=NULL,expires=NULL
    WHERE id=?2 AND seller=?3 AND price_hkd IS ?4 AND state IN ('pending','eligible')
    AND (expires IS NULL OR expires>?5)
    AND EXISTS(SELECT 1 FROM current_authority a WHERE a.holding_id=listings.holding_id
      AND a.mandate_id IS listings.mandate_id AND a.seller=listings.seller)`)
    .bind(body.price,id,member.id,body.expectedPrice,now).run());
  return reply({ state: 'pending' });
}

async function listingDecision(env, member, id, body, now) {
  requireRole(env, member, 'listing');
  recent(member);
  requireInput(['eligible','declined'].includes(body.decision) && validPrice(body.expectedPrice));
  requireInput(body.decision === 'declined' || (
    ['ordinary','personalised'].includes(body.registrationClass)
    && body.vehicleIncluded === true && body.currentAuthority === true
    && body.transactionPathConfirmed === true));
  changed(await env.DB.prepare(`UPDATE listings SET state=?1,reviewer=?2,reviewed=?3,registration_class=?6,
    expires=(SELECT min(expires,?5) FROM current_authority a WHERE a.holding_id=listings.holding_id
      AND a.mandate_id IS listings.mandate_id AND a.seller=listings.seller)
    WHERE id=?4 AND state='pending' AND seller<>?2 AND price_hkd IS ?7
    AND NOT EXISTS(SELECT 1 FROM holdings h WHERE h.id=listings.holding_id AND h.member_id=?2)
    AND EXISTS(SELECT 1 FROM current_authority a JOIN claims c ON c.id=a.claim_id
      WHERE a.holding_id=listings.holding_id AND a.mandate_id IS listings.mandate_id AND a.seller=listings.seller
      AND c.route='vehicle')`).bind(body.decision, member.id, now, id, now + 30 * DAY,
    body.decision === 'eligible' ? body.registrationClass : null, body.expectedPrice).run());
  return reply({ state: body.decision });
}

async function publish(env, member, id, body, now) {
  recent(member);
  requireInput(body.consent === true && validPrice(body.expectedPrice));
  const { DB } = env;
  const result = await DB.batch([
    DB.prepare(`UPDATE listings SET state='stopped' WHERE state='published' AND holding_id IN
      (SELECT holding_id FROM listings WHERE id=? AND seller=? AND state='eligible' AND price_hkd IS ?)
      AND NOT EXISTS(SELECT 1 FROM public_offers p WHERE p.id=listings.id)`).bind(id,member.id,body.expectedPrice),
    DB.prepare(`UPDATE listings SET state='published',publication_consent=?1
      WHERE id=?2 AND seller=?3 AND state='eligible' AND expires>?1 AND price_hkd IS ?4
      AND EXISTS(SELECT 1 FROM current_authority a WHERE a.holding_id=listings.holding_id
        AND a.mandate_id IS listings.mandate_id AND a.seller=listings.seller)
      AND NOT EXISTS(SELECT 1 FROM listings other WHERE other.holding_id=listings.holding_id AND other.state='published')`)
      .bind(now,id,member.id,body.expectedPrice),
  ]);
  changed(result[1]);
  return reply({ state: 'published' });
}

async function enquiry(env, member, id, body, now) {
  requireInput(['availability','viewing','more_details'].includes(body.topic));
  const reference = crypto.randomUUID();
  const { DB } = env;
  const result = await DB.prepare(`INSERT INTO enquiries(id,listing_id,buyer,topic,created)
    SELECT ?,p.id,?,?,? FROM public_offers p JOIN listings l ON l.id=p.id JOIN holdings h ON h.id=l.holding_id
    JOIN members m ON m.id=? WHERE p.id=? AND l.seller<>? AND h.member_id<>? AND m.closed IS NULL
    AND (SELECT count(*) FROM enquiries WHERE buyer=? AND created>?)<20
    ON CONFLICT(listing_id,buyer) DO NOTHING`).bind(reference,member.id,body.topic,now,member.id,id,member.id,
      member.id,member.id,now-DAY).run();
  if (result.meta.changes === 1) return reply({ id: reference }, 201);
  const existing = await DB.prepare(`SELECT e.id FROM enquiries e JOIN public_offers p ON p.id=e.listing_id
    WHERE e.listing_id=? AND e.buyer=? AND e.topic=?`).bind(id, member.id, body.topic).first();
  requireInput(existing, 409, 'unavailable');
  return reply(existing);
}

async function disputeDecision(env, member, id, body, now) {
  requireRole(env, member, 'dispute');
  recent(member);
  requireInput(['freeze','dismiss','retain','revoke'].includes(body.decision));
  const expected = ['freeze','dismiss'].includes(body.decision) ? 'triage' : 'frozen';
  const next = body.decision === 'freeze' ? 'frozen' : 'closed';
  requireInput(expected === 'triage' || body.freshEvidence === true);
  const { DB } = env;
  const op = crypto.randomUUID();
  const changes = await DB.batch([
    DB.prepare(`UPDATE disputes SET state=?1,
      triager=CASE WHEN ?2='freeze' THEN ?3 ELSE triager END,
      resolver=CASE WHEN ?1='closed' THEN ?3 ELSE resolver END,result=?2,resolved=?4,last_write=?7
      WHERE id=?5 AND state=?6 AND reporter<>?3 AND (triager IS NULL OR triager<>?3)
      AND NOT EXISTS(SELECT 1 FROM holdings h WHERE h.mark=disputes.mark AND h.member_id=?3 AND h.revoked IS NULL)
      AND NOT EXISTS(SELECT 1 FROM mandates m JOIN holdings h ON h.id=m.holding_id
        WHERE h.mark=disputes.mark AND m.delegate_id=?3 AND m.revoked IS NULL)
      AND (?2<>'freeze' OR NOT EXISTS(SELECT 1 FROM disputes d WHERE d.mark=disputes.mark AND d.state='frozen'))`)
      .bind(next,body.decision,member.id,now,id,expected,op),
    DB.prepare(`INSERT INTO market_decisions(id,dispute_id,actor,decision,created)
      SELECT ?1,id,?2,?3,?4 FROM disputes WHERE id=?5 AND last_write=?1`).bind(op,member.id,body.decision,now,id),
    DB.prepare(`INSERT OR IGNORE INTO dispute_participants(dispute_id,member_id) ${participants}`).bind(id),
    DB.prepare(`UPDATE holdings SET revoked=? WHERE revoked IS NULL AND mark IN
      (SELECT d.mark FROM disputes d JOIN market_decisions a ON a.dispute_id=d.id WHERE a.id=? AND a.decision='revoke')`).bind(now,op),
    DB.prepare(`UPDATE mandates SET revoked=? WHERE revoked IS NULL AND holding_id IN
      (SELECT h.id FROM holdings h JOIN disputes d ON d.mark=h.mark JOIN market_decisions a ON a.dispute_id=d.id
       WHERE a.id=? AND a.decision='revoke')`).bind(now,op),
    DB.prepare(`UPDATE listings SET state='stopped' WHERE state IN ('eligible','published') AND holding_id IN
      (SELECT h.id FROM holdings h JOIN disputes d ON d.mark=h.mark JOIN market_decisions a ON a.dispute_id=d.id
       WHERE a.id=? AND a.decision IN ('freeze','revoke'))`).bind(op),
  ]);
  changed(changes[0]);
  return reply({ state: next });
}

async function closeAccount(env, member, body, now) {
  recent(member);
  requireInput(body.confirm === true);
  const { DB } = env;
  await DB.batch([
    DB.prepare('UPDATE members SET closed=? WHERE id=? AND closed IS NULL').bind(now,member.id),
    DB.prepare("UPDATE claims SET state='withdrawn',reminder=0,version=version+1 WHERE member_id=? AND state<>'withdrawn'").bind(member.id),
    DB.prepare(`UPDATE listings SET state='stopped' WHERE state<>'stopped' AND
      (seller=?1 OR holding_id IN (SELECT id FROM holdings WHERE member_id=?1))`).bind(member.id),
    DB.prepare('UPDATE holdings SET revoked=? WHERE member_id=? AND revoked IS NULL').bind(now,member.id),
    DB.prepare(`UPDATE mandates SET revoked=?1 WHERE revoked IS NULL AND
      (delegate_id=?2 OR holding_id IN (SELECT id FROM holdings WHERE member_id=?2))`).bind(now,member.id),
    DB.prepare('DELETE FROM favourites WHERE member_id=?').bind(member.id),
    DB.prepare('DELETE FROM sign_in_links WHERE email=?').bind(member.email),
    DB.prepare('DELETE FROM sessions WHERE member_id=?').bind(member.id),
  ]);
  return signOut(env, member);
}

export async function marketApi(request, env, member, path) {
  const { DB } = env;
  if (request.method === 'GET') {
    if (path === '/api/market') return memberMarket(env,member);
    const queue = /^\/api\/market\/staff\/(identity|listing|dispute|appeal)$/.exec(path);
    requireInput(queue,404,'not_found');
    return staffQueue(env,member,queue[1]);
  }
  requireInput(request.method === 'POST',404,'not_found');
  const body = await readJson(request);
  const now = nowSeconds();
  if (path === '/api/market/close-account') return closeAccount(env,member,body,now);
  if (path === '/api/market/disputes') {
    const mark = markInput(body.mark).key;
    requireInput(['authority','registration_change'].includes(body.reason));
    const id = crypto.randomUUID();
    changed(await DB.prepare(`INSERT INTO disputes(id,mark,reporter,reason,opened)
      SELECT ?,?,?,?,? WHERE
        (SELECT count(*) FROM disputes WHERE reporter=? AND opened>?)<5
        AND NOT EXISTS(SELECT 1 FROM disputes WHERE reporter=? AND mark=? AND state IN ('triage','frozen'))`)
      .bind(id,mark,member.id,body.reason,now,member.id,now-DAY,member.id,mark).run());
    return reply({ id },201);
  }
  const match = /^\/api\/market\/([a-z-]+)\/([0-9a-f-]+)$/.exec(path);
  requireInput(match && uuid.test(match[2]),404,'not_found');
  const [,action,id] = match;
  if (action === 'start-authority') return startAuthorityHandoff(env,member,id,body,new URL(request.url).origin);
  if (action === 'verify-authority') return verifyAutomatedAuthority(env,member,id,body);
  if (action === 'request-identity') return requestIdentity(env,member,id,body,now);
  if (action === 'identity-decision') return identityDecision(env,member,id,body,now);
  if (action === 'request-listing') return requestListing(env,member,id,body,now);
  if (action === 'change-listing-price') return changeListingPrice(env,member,id,body,now);
  if (action === 'listing-decision') return listingDecision(env,member,id,body,now);
  if (action === 'publish') return publish(env,member,id,body,now);
  if (action === 'enquire') return enquiry(env,member,id,body,now);
  if (action === 'dispute-decision') return disputeDecision(env,member,id,body,now);
  if (action === 'appeal') {
    requireInput(['mark','document','identity','authority'].includes(body.reason));
    const appeal = crypto.randomUUID();
    changed(await DB.prepare(`INSERT INTO review_appeals(id,claim_id,member_id,reason,opened,expires)
      SELECT ?,c.id,c.member_id,?,?,? FROM claims c LEFT JOIN identity_checks i ON i.claim_id=c.id
      WHERE c.id=? AND c.member_id=? AND ((c.state='rejected' AND c.decided>?) OR
        (c.state='reviewed' AND i.state='declined' AND i.decided>?)) ON CONFLICT(claim_id) DO NOTHING`)
      .bind(appeal,body.reason,now,now+14*DAY,id,member.id,now-14*DAY,now-14*DAY).run());
    return reply({ id:appeal },201);
  }
  if (action === 'appeal-decision') {
    requireRole(env,member,'appeal');
    recent(member);
    requireInput(['fresh_evidence','decision_stands'].includes(body.outcome));
    changed(await DB.prepare(`UPDATE review_appeals SET outcome=?1,reviewer=?2,decided=?3 WHERE id=?4
      AND outcome IS NULL AND expires>?3 AND member_id<>?2
      AND EXISTS(SELECT 1 FROM claims c JOIN members m ON m.id=c.member_id
        LEFT JOIN reviewer_assignments a ON a.claim_id=c.id LEFT JOIN identity_checks i ON i.claim_id=c.id
        WHERE c.id=review_appeals.claim_id AND c.state<>'withdrawn' AND m.closed IS NULL
          AND a.reviewer_id IS NOT ?2 AND i.reviewer IS NOT ?2)`).bind(body.outcome,member.id,now,id).run());
    return reply({ ok:true });
  }
  if (action === 'stop') {
    changed(await DB.prepare("UPDATE listings SET state='stopped' WHERE id=? AND seller=? AND state IN ('pending','eligible','published')")
      .bind(id,member.id).run());
    return reply({ ok:true });
  }
  if (action === 'revoke-mandate') {
    recent(member);
    const statements = await DB.batch([
      DB.prepare(`UPDATE mandates SET revoked=?1 WHERE id=?2 AND revoked IS NULL AND (delegate_id=?3
        OR EXISTS(SELECT 1 FROM holdings h WHERE h.id=mandates.holding_id AND h.member_id=?3))`).bind(now,id,member.id),
      DB.prepare(`UPDATE listings SET state='stopped' WHERE mandate_id IN
        (SELECT m.id FROM mandates m JOIN holdings h ON h.id=m.holding_id
          WHERE m.id=?1 AND m.revoked=?2 AND (m.delegate_id=?3 OR h.member_id=?3))`).bind(id,now,member.id),
    ]);
    changed(statements[0]);
    return reply({ ok:true });
  }
  requireInput(action === 'respond' && ['available','arrange_viewing','closed'].includes(body.state),404,'not_found');
  changed(await DB.prepare(`UPDATE enquiries SET state=? WHERE id=? AND state='new'
    AND EXISTS(SELECT 1 FROM public_offers p JOIN listings l ON p.id=l.id WHERE l.id=enquiries.listing_id AND l.seller=?)`)
    .bind(body.state,id,member.id).run());
  return reply({ ok:true });
}
