const decode = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
const parse = value => JSON.parse(new TextDecoder().decode(decode(value)));
const staffGroups = {
  document: 'STAFF_DOCUMENT_EMAILS',
  identity: 'STAFF_IDENTITY_EMAILS',
  listing: 'STAFF_LISTING_EMAILS',
  dispute: 'STAFF_DISPUTE_EMAILS',
  appeal: 'STAFF_DISPUTE_EMAILS',
};

export async function staffAccess(request, env, now, fetchKeys = fetch) {
  const assertion = request.headers.get('Cf-Access-Jwt-Assertion');
  const issuer = env.STAFF_ACCESS_ISSUER;
  const audience = env.STAFF_ACCESS_AUD;
  if (!assertion || assertion.length > 8192 || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer ?? '')
    || typeof audience !== 'string' || !audience) return null;
  try {
    const parts = assertion.split('.');
    if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) return null;
    const [head, payload, signature] = parts;
    const header = parse(head);
    const claims = parse(payload);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string'
      || claims.iss !== issuer || !Array.isArray(claims.aud) || !claims.aud.includes(audience)
      || !Number.isSafeInteger(claims.exp) || claims.exp <= now
      || (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now))
      || claims.type !== 'app' || typeof claims.email !== 'string') return null;
    const email = claims.email.toLowerCase();
    const roles = Object.entries(staffGroups).filter(([, setting]) =>
      env[setting]?.split(',').map(value => value.trim().toLowerCase()).includes(email)).map(([role]) => role);
    if (!roles.length) return null;
    const response = await fetchKeys(issuer + '/cdn-cgi/access/certs', {
      redirect: 'manual', signal: AbortSignal.timeout(5000), cf: { cacheTtl: 300, cacheEverything: true },
    });
    if (!response.ok) return null;
    const { keys } = await response.json();
    const jwk = keys.find(candidate => candidate.kid === header.kid && candidate.kty === 'RSA'
      && (!candidate.alg || candidate.alg === 'RS256'));
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(signature),
      new TextEncoder().encode(head + '.' + payload));
    return verified ? { email, roles } : null;
  } catch {
    return null;
  }
}
