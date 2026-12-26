import { cookie, digest, nowSeconds, readJson, reply, requireInput, setCookie, token } from './http.mjs';

const browserCookie = '__Host-platehk-signin';
const sessionCookie = '__Host-platehk-session';
const linkAge = 15 * 60;
const sessionAge = 7 * 86400;

export async function startSignIn(request, env, origin, staff) {
  const body = await readJson(request);
  const now = nowSeconds();
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  requireInput(email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(email));
  const synthetic = env.SYNTHETIC_MODE === 'local';
  requireInput((env.MAILER || (env.EMAIL && env.EMAIL_FROM)) && env.PRIVATE_SECRET?.length >= 32,
    503, 'sign_in_unavailable');
  const allowlist = (synthetic ? env.SYNTHETIC_EMAILS : env.MEMBER_EMAIL_ALLOWLIST)
    ?.split(',').map(value => value.trim().toLowerCase()) ?? [];
  const allowed = staff ? email === staff.email
    : allowlist.includes(email) || (!synthetic && env.PUBLIC_MEMBER_ENROLMENT === 'true');
  const browser = cookie(request, browserCookie) ?? token();
  const headers = { 'Set-Cookie': setCookie(browserCookie, browser, linkAge) };
  if (!allowed) return reply({ ok: true }, 202, headers);
  const secret = token();
  const [linkDigest, browserDigest, addressDigest] = await Promise.all([
    digest(secret), digest(browser), digest(env.PRIVATE_SECRET + ':' + (request.headers.get('CF-Connecting-IP') ?? 'local')),
  ]);
  const write = await env.DB.prepare(`
    INSERT INTO sign_in_links (digest,email,browser_digest,address_digest,created,expires)
    SELECT ?,?,?,?,?,?
    WHERE (SELECT count(*) FROM sign_in_links WHERE email=? AND created>?) < 4
      AND (SELECT count(*) FROM sign_in_links WHERE address_digest=? AND created>?) < 20
  `).bind(linkDigest, email, browserDigest, addressDigest, now, now + linkAge,
    email, now - linkAge, addressDigest, now - linkAge).run();
  if (!write.meta.changes) return reply({ error: 'try_later' }, 429, { 'Retry-After': String(linkAge) });
  const url = new URL('/', origin);
  url.searchParams.set('lang', body.lang === 'zh' ? 'zh' : 'en');
  url.hash = new URLSearchParams({ signIn: secret }).toString();
  try {
    await sendMail(env, { kind: 'sign-in', email, url: url.href, lang: body.lang === 'zh' ? 'zh' : 'en' });
  } catch {
    // Preserve the issuance throttle and never expose address-specific delivery outcomes.
    await env.DB.prepare('UPDATE sign_in_links SET consumed_by=? WHERE digest=?').bind('delivery-failed', linkDigest).run();
  }
  return reply({ ok: true }, 202, headers);
}

export function canDeliverMail(env) {
  return Boolean(env.MAILER || (env.EMAIL && env.EMAIL_FROM));
}

export async function sendMail(env, message) {
  if (!env.MAILER) {
    requireInput(canDeliverMail(env) && ['sign-in','challenge-reminder'].includes(message.kind), 503, 'delivery_unavailable');
    const zh = message.lang === 'zh';
    const reminder = message.kind === 'challenge-reminder';
    const subject = reminder ? 'Plate.hk claim reminder · 認領提醒' : (zh ? 'Plate.hk 登入連結' : 'Sign in to Plate.hk');
    const text = reminder
      ? 'Your Plate.hk verification code expires soon. Open My Garage to check the deadline.\n你的 Plate.hk 驗證碼快將到期。請開啟我的車房查看限期。\n\n'
      : (zh ? '請在申請此連結的瀏覽器開啟以下網址，並於 15 分鐘內確認登入。\n\n'
        : 'Open this link in the browser that requested it and confirm within 15 minutes.\n\n');
    await env.EMAIL.send({
      from: { email: env.EMAIL_FROM, name: 'Plate.hk' },
      to: message.email,
      subject,
      text: text + message.url,
    });
    return;
  }
  const response = await env.MAILER.fetch('https://mail.internal/deliver', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  });
  requireInput(response.ok, 503, 'delivery_unavailable');
}

export async function confirmSignIn(request, env, staff) {
  const { signIn } = await readJson(request);
  const now = nowSeconds();
  const browser = cookie(request, browserCookie);
  requireInput(browser && typeof signIn === 'string' && /^[a-f0-9]{64}$/.test(signIn), 400, 'invalid_link');
  const newSession = token();
  const operation = crypto.randomUUID();
  const prior = cookie(request, sessionCookie);
  const [link, browserDigest, next, previous] = await Promise.all([
    digest(signIn), digest(browser), digest(newSession), prior ? digest(prior) : null,
  ]);
  const { DB } = env;
  const result = await DB.batch([
    DB.prepare(`UPDATE sign_in_links SET consumed_by=?
      WHERE digest=? AND browser_digest=? AND expires>? AND consumed_by IS NULL AND (? IS NULL OR email=?)`)
      .bind(operation, link, browserDigest, now, staff?.email ?? null, staff?.email ?? null),
    DB.prepare(`INSERT INTO members(id,email,created)
      SELECT ?,email,? FROM sign_in_links WHERE digest=? AND consumed_by=?
      ON CONFLICT(email) DO NOTHING`).bind(crypto.randomUUID(), now, link, operation),
    DB.prepare(`INSERT INTO sessions(digest,member_id,expires,authenticated)
      SELECT ?,members.id,?,? FROM sign_in_links JOIN members USING(email)
      WHERE sign_in_links.digest=? AND consumed_by=? AND members.closed IS NULL`).bind(next, now + sessionAge, now, link, operation),
    DB.prepare(`DELETE FROM sessions WHERE digest=? AND EXISTS(
      SELECT 1 FROM sign_in_links WHERE digest=? AND consumed_by=?)`).bind(previous, link, operation),
  ]);
  requireInput(result[2].meta.changes === 1, 400, 'invalid_link');
  return reply({ ok: true }, 200, { 'Set-Cookie': setCookie(sessionCookie, newSession, sessionAge) });
}

export async function session(request, env, now) {
  const value = cookie(request, sessionCookie);
  if (!value) return null;
  return env.DB.prepare(`SELECT sessions.digest, sessions.authenticated, members.id, members.email FROM sessions
    JOIN members ON members.id=sessions.member_id WHERE digest=? AND expires>? AND members.closed IS NULL`)
    .bind(await digest(value), now).first();
}

export async function signOut(env, member) {
  await env.DB.prepare('DELETE FROM sessions WHERE digest=?').bind(member.digest).run();
  return reply({ ok: true }, 200, { 'Set-Cookie': setCookie(sessionCookie, '', 0) });
}
