import { handleListings } from "./listings.mjs";
import { handleComparables, handleIssue, handleIssues, handleResults, handleSearch } from "./auction-api.mjs";
import { handleMarketSignal, handleListingFeed } from "./market-signal.mjs";
import { handleOauthToken } from "./oauth-api.mjs";
import { handleVisionPlate, handleVisionSession } from "./vision-api.mjs";
import { handleApiError, jsonResponse, notFound, requireGetLike } from "./http.mjs";

function handleHealth(request) {
  return requireGetLike(request) || jsonResponse({ ok: true });
}

export async function handleApiRequest(request, env) {
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\//, "");
  try {
    if (route.startsWith("v1/") || route === "openapi.yaml") return await env.ASSETS.fetch(request);
    if (route === "health") return handleHealth(request);
    if (route === "issues") return await handleIssues(request, env);
    if (route === "issue") return await handleIssue(request, env);
    if (route === "results") return await handleResults(request, env);
    if (route === "search") return await handleSearch(request, env);
    if (route === "comparables") return await handleComparables(request, env);
    if (route === "listings") return await handleListings(request, env);
    if (route === "listing-feed") return await handleListingFeed(request, env);
    if (route === "market_signal") return await handleMarketSignal(request, env);
    if (route === "oauth/token") return await handleOauthToken(request, env);
    if (route === "vision_session") return await handleVisionSession(request, env);
    if (route === "vision_plate") return await handleVisionPlate(request, env);
    return notFound("not_found");
  } catch (error) {
    return handleApiError(error);
  }
}
