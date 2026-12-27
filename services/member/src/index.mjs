import { deliverOps } from './ops.mjs';
import { confirmSignIn, session, signOut, startSignIn } from './auth.mjs';
import { marketApi, marketRoles, publicMarket } from './market.mjs';
import { authorityHandoffEnabled } from './automated-authority.mjs';
import { staffAccess } from './staff.mjs';
import { claimApi, runClaimJobs } from './claims.mjs';
import { markInput, nowSeconds, privateHeaders, readJson, reply, RequestError, requireInput } from './http.mjs';

function trustedOrigin(url) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function canSubmitClaim(env, member) {
  if (env.SYNTHETIC_MODE === 'local') return true;
  const email = env.CLAIM_PILOT_EMAIL?.trim().toLowerCase();
  return env.CLAIMS_INTAKE === 'true' && Boolean(email && member?.email === email && env.CLAIMS_NOTICE_VERSION)
    && (env.CLAIMS_PRIVACY_URL === '/privacy.html' || /^https:\/\/plate\.hk\//.test(env.CLAIMS_PRIVACY_URL ?? ''));
}

async function favourites(request, env, member, now, path) {
  const { DB } = env;
  if (request.method === 'GET' && path === '/api/favourites') {
    const { results } = await DB.prepare('SELECT mark FROM favourites WHERE member_id=? ORDER BY saved DESC, mark')
      .bind(member.id).all();
    return reply({ marks: results.map(row => row.mark) });
  }
  if (request.method === 'DELETE' && path !== '/api/favourites') {
    const { key } = markInput(path.slice('/api/favourites/'.length));
    await DB.prepare('DELETE FROM favourites WHERE member_id=? AND mark=?').bind(member.id, key).run();
    return reply({ ok: true });
  }
  const importing = path === '/api/favourites/import';
  requireInput(request.method === 'POST' && (importing || path === '/api/favourites'), 404, 'not_found');
  const body = await readJson(request);
  const values = importing ? body.marks : [body.mark];
  requireInput(Array.isArray(values) && values.length > 0 && values.length <= 50 && (!importing || body.confirm === true));
  const marks = [...new Set(values.map(value => markInput(value).key))];
  await DB.prepare(`
    INSERT INTO favourites(member_id,mark,saved)
    SELECT ?,value,? FROM json_each(?)
    WHERE NOT EXISTS (SELECT 1 FROM favourites WHERE member_id=? AND mark=value)
    LIMIT max(0,500-(SELECT count(*) FROM favourites WHERE member_id=?))
    ON CONFLICT DO NOTHING
  `).bind(member.id, now, JSON.stringify(marks), member.id, member.id).run();
  const { results } = await DB.prepare('SELECT mark FROM favourites WHERE member_id=? AND mark IN (SELECT value FROM json_each(?))')
    .bind(member.id, JSON.stringify(marks)).all();
  return reply({ saved: results.map(row => row.mark) });
}

async function handle(request, env) {
  const url = new URL(request.url);
  const { pathname: path } = url;
  const { method } = request;
  const synthetic = env.SYNTHETIC_MODE === 'local';
  const production = env.MEMBER_MODE === 'production' && !synthetic;
  const publicOrigin = 'https://my.plate.hk';
  const staffHost = production && env.STAFF_ORIGIN?.startsWith('https://') && url.origin === env.STAFF_ORIGIN && url.origin !== publicOrigin;
  const now = nowSeconds();
  if (method === 'GET' && path === '/api/market/public' && url.origin === 'https://member-market.internal') {
    requireInput(synthetic || (production && env.MARKET_WORKFLOW === 'true' && env.MARKET_PUBLIC === 'true'), 404, 'not_found');
    return publicMarket(env, url);
  }
  requireInput((synthetic && trustedOrigin(url)) || (production && (url.origin === publicOrigin || staffHost)), 404, 'not_found');
  const staff = staffHost ? await staffAccess(request, env, now) : null;
  requireInput(!staffHost || staff, 403, 'staff_access_required');
  if (!['GET', 'HEAD'].includes(method)) {
    requireInput(request.headers.get('Origin') === url.origin && request.headers.get('X-PlateHK-Request') === '1',
      403, 'invalid_origin');
  }
  if (!path.startsWith('/api/')) {
    requireInput(['GET', 'HEAD'].includes(method), 404, 'not_found');
    if (path === '/claim-photo-example.jpg') {
      return new Response(null, { status: 302, headers: {
        ...privateHeaders, Location: 'https://www.td.gov.hk/filemanager/tc/content_4732/TNIS2%20VRD%20Sample.pdf#page=1',
      } });
    }
    requireInput(['/', '/garage.mjs', '/garage.css', '/privacy.html', '/claim-vehicle-example.jpg'].includes(path), 404, 'not_found');
    const target = path === '/' ? new Request(new URL('/index.html', url), request) : request;
    const asset = await env.ASSETS.fetch(target);
    const headers = new Headers(asset.headers);
    for (const [key, value] of Object.entries(privateHeaders)) headers.set(key, value);
    return new Response(asset.body, { status: asset.status, headers });
  }
  const marketReady = synthetic || env.MARKET_WORKFLOW === 'true';
  const publicReady = synthetic || (marketReady && env.MARKET_PUBLIC === 'true');
  if (method === 'GET' && path === '/api/features') {
    const viewer = !synthetic && env.CLAIMS_INTAKE === 'true' && env.CLAIM_PILOT_EMAIL && !staffHost
      ? await session(request, env, now) : null;
    const claims = !staffHost && canSubmitClaim(env, viewer);
    return reply({
      synthetic, signIn: synthetic || Boolean((env.MAILER || (env.EMAIL && env.EMAIL_FROM))
        && (env.MEMBER_EMAIL_ALLOWLIST?.trim() || env.PUBLIC_MEMBER_ENROLMENT === 'true' || staff)),
      claims, market: marketReady, marketplace: publicReady,
      privacyUrl: claims && !synthetic ? env.CLAIMS_PRIVACY_URL : null,
      ...(claims && marketReady && authorityHandoffEnabled(env) ? { hostedAuthority: true } : {}),
    });
  }
  if (method === 'POST' && path === '/api/auth/start') return startSignIn(request, env, url.origin, staff);
  if (method === 'POST' && path === '/api/auth/confirm') return confirmSignIn(request, env, staff);
  if (method === 'GET' && path === '/api/market/public') {
    requireInput(publicReady, 404, 'not_found');
    return publicMarket(env, url);
  }
  const member = await session(request, env, now);
  requireInput(member, 401, 'sign_in_required');
  requireInput(!staff || staff.email === member.email, 403, 'staff_access_required');
  if (!synthetic) member.staffRoles = staff?.roles ?? [];
  if (method === 'GET' && path === '/api/member') return reply({ email: member.email, marketRoles: marketRoles(env, member), reviewer: member.staffRoles?.includes('document') ?? Boolean(env.SYNTHETIC_REVIEWERS?.split(',').includes(member.email)) });
  if (method === 'POST' && path === '/api/auth/logout') return signOut(env, member);
  if (/^\/api\/favourites(?:\/[A-Za-z0-9]+)?$/.test(path)) return favourites(request, env, member, now, path);
  if (path === '/api/market' || path.startsWith('/api/market/')) {
    requireInput(marketReady || path === '/api/market/close-account' || path === '/api/market', 404, 'not_found');
    if (/^\/api\/market\/(start-authority|verify-authority|request-listing|change-listing-price|publish)\//.test(path)) {
      requireInput(!staffHost && canSubmitClaim(env, member), 404, 'not_found');
    }
    if (path.startsWith('/api/market/publish/') || path.startsWith('/api/market/enquire/')) {
      requireInput(publicReady, 404, 'not_found');
    }
    return marketApi(request, env, member, path);
  }
  if (path.startsWith('/api/claims') || path.startsWith('/api/review')) {
    const claimIntake = !staffHost && canSubmitClaim(env, member);
    if (method === 'POST' && (path === '/api/claims' || /\/(restart|challenges|submit|ai-document-check)$/.test(path))
      || method === 'PUT' && path.startsWith('/api/claims/')) requireInput(claimIntake, 404, 'not_found');
    return claimApi(request, env, member, now, path, claimIntake);
  }
  throw new RequestError(404, 'not_found');
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      if (error instanceof RequestError) return reply({ error: error.message }, error.status);
      return reply({ error: 'service_unavailable' }, 503);
    }
  },
  async scheduled(event, env) {
    if (env.SYNTHETIC_MODE !== 'local' && env.MEMBER_MODE !== 'production') return;
    const now = Math.floor(event.scheduledTime / 1000);
    await Promise.all([runClaimJobs(env, now), deliverOps(env).catch(() => console.warn('Member ops queue unavailable'))]);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM authority_attempts WHERE expires<=?').bind(now),
      env.DB.prepare('DELETE FROM sessions WHERE expires<=?').bind(now),
      env.DB.prepare('DELETE FROM sign_in_links WHERE expires<=?').bind(now),
    ]);
  },
};
