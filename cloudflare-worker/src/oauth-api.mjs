import { enforceVisionRate } from './vision-guard.mjs';
import {
  ApiError,
  apiJsonResponse,
  jsonResponse,
  readBoundedText,
  requireFormUrlencodedContentType,
  requireMethod,
} from "./http.mjs";
import { getOAuthClientMap, getOAuthJwksDocument, issueOAuthAccessToken } from "./vision-auth.mjs";

function oauthErrorResponse(error, status = 400, description = "", extraHeaders = {}) {
  const payload = { error };
  if (description) payload.error_description = description;
  return apiJsonResponse(JSON.stringify(payload), status, extraHeaders);
}

function parseClientBasicAuth(request) {
  const header = String(request.headers.get("authorization") || "").trim();
  if (!/^basic\s+/i.test(header)) return { clientId: "", clientSecret: "" };
  try {
    const decoded = atob(header.replace(/^basic\s+/i, ""));
    const idx = decoded.indexOf(":");
    if (idx === -1) return { clientId: "", clientSecret: "" };
    return {
      clientId: decoded.slice(0, idx),
      clientSecret: decoded.slice(idx + 1),
    };
  } catch {
    return { clientId: "", clientSecret: "" };
  }
}

async function readTokenForm(request) {
  const mediaErr = requireFormUrlencodedContentType(request);
  if (mediaErr) return { error: mediaErr, form: null };
  const raw = await readBoundedText(request, 8192);
  return {
    error: null,
    form: new URLSearchParams(raw),
  };
}

function timingSafeEqual(a, b) {
  const av = new TextEncoder().encode(String(a || ""));
  const bv = new TextEncoder().encode(String(b || ""));
  let mismatch = av.length === bv.length ? 0 : 1;
  const len = Math.max(av.length, bv.length);
  for (let i = 0; i < len; i += 1) {
    mismatch |= (av[i] || 0) ^ (bv[i] || 0);
  }
  return mismatch === 0;
}

export async function handleOauthToken(request, env) {
  const methodErr = requireMethod(request, "POST");
  if (methodErr) return methodErr;
  await enforceVisionRate(env,request,'tokenIp');
  if (!getOAuthJwksDocument(env).keys.length || !String(env.OAUTH_JWT_PRIVATE_JWK || "").trim()) {
    return oauthErrorResponse("server_error", 503, "oauth_not_configured");
  }
  const { error: formError, form } = await readTokenForm(request);
  if (formError) return formError;
  const grantType = String(form.get("grant_type") || "");
  if (grantType !== "client_credentials") {
    return oauthErrorResponse("unsupported_grant_type", 400, "Only client_credentials is supported.");
  }

  const basic = parseClientBasicAuth(request);
  const clientId = basic.clientId || String(form.get("client_id") || "").trim();
  const clientSecret = basic.clientSecret || String(form.get("client_secret") || "").trim();
  if (!clientId || !clientSecret) {
    return oauthErrorResponse(
      "invalid_client",
      401,
      "Client authentication is required.",
      { "www-authenticate": 'Basic realm="plate.hk OAuth", charset="UTF-8"' },
    );
  }

  const client = getOAuthClientMap(env).get(clientId);
  // Unknown IDs consume the IP limit only, so arbitrary names cannot
  // allocate durable state. All configured clients share limits across IPs.
  if (client) await enforceVisionRate(env,request,'tokenClient',clientId);
  if (!client || !timingSafeEqual(client.client_secret, clientSecret)) {
    return oauthErrorResponse(
      "invalid_client",
      401,
      "Client authentication failed.",
      { "www-authenticate": 'Basic realm="plate.hk OAuth", charset="UTF-8"' },
    );
  }

  try {
    const issued = await issueOAuthAccessToken(request, env, client, String(form.get("scope") || ""));
    return jsonResponse(issued);
  } catch (error) {
    if (error instanceof ApiError && error.code === "invalid_scope") {
      return oauthErrorResponse("invalid_scope", 400, "Requested scope is not allowed for this client.");
    }
    throw error;
  }
}
