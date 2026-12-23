import { ApiError, discardBody } from "./http.mjs";

const OPENAI_BASE_URL = "https://api.openai.com/v1";
const RESPONSES_ENDPOINT = `${OPENAI_BASE_URL}/responses`;

function connectsToResponses(baseUrl) {
  try {
    return new URL(`${baseUrl}/responses`).href === RESPONSES_ENDPOINT;
  } catch {
    return false;
  }
}

function upstreamFailure(reason, status) {
  console.warn("[vision_plate]", JSON.stringify({
    event: "inference_failed", provider: "openai", reason, upstream_status: status,
  }));
  throw new ApiError("vision_upstream_error", 502);
}

function extractResponseText(body, status) {
  let result;
  try {
    result = JSON.parse(body);
  } catch {
    upstreamFailure("invalid_json", status);
  }
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    upstreamFailure("invalid_response", status);
  }
  if (result.output_text != null && typeof result.output_text !== "string") {
    upstreamFailure("invalid_response", status);
  }
  const direct = result.output_text?.trim();
  if (direct) return direct;

  const chunks = [];
  const output = result.output ?? [];
  if (!Array.isArray(output)) upstreamFailure("invalid_response", status);
  for (const item of output) {
    const content = item?.content ?? [];
    if (!Array.isArray(content)) upstreamFailure("invalid_response", status);
    for (const part of content) {
      if (part?.type === "output_text" && typeof part.text === "string" && part.text) chunks.push(part.text);
    }
  }
  return chunks.join("\n").trim();
}

async function postOpenAiVision(apiKey, payload, timeoutMs, requestSignal, settle) {
  const deadline = new AbortController();
  const signal = AbortSignal.any([requestSignal, deadline.signal]);
  const timeout = setTimeout(() => deadline.abort("timeout"), timeoutMs);
  let response;
  let body;
  try {
    signal.throwIfAborted();
    response = await fetch(RESPONSES_ENDPOINT, {
      method: "POST",
      redirect: "manual",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
    if (response.ok) body = await response.text();
    else await discardBody(response);
    signal.throwIfAborted();
  } catch {
    const reason = signal.aborted
      ? (requestSignal.aborted ? "aborted" : "timeout")
      : (response ? "response_body" : "transport");
    upstreamFailure(reason, response?.status);
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) upstreamFailure("http_status", response.status);
  const text = extractResponseText(body, response.status);
  if (settle) await settle(JSON.parse(body).usage);
  return text;
}

export function configureOpenAiVision(env) {
  const apiKey = String(env.OPENAI_API_KEY || "");
  const baseUrl = String(env.OPENAI_BASE_URL || OPENAI_BASE_URL).replace(/\/+$/, "");
  if (!apiKey.trim() || !/^https:\/\//i.test(baseUrl)) return null;
  return {
    model: String(env.OPENAI_VISION_MODEL || "gpt-4.1-mini"),
    async infer(payload, timeoutMs, requestSignal, settle) {
      // Check the legacy override when inference starts to preserve request validation order.
      if (!connectsToResponses(baseUrl)) throw new ApiError("vision_not_configured", 503);
      return postOpenAiVision(apiKey, payload, timeoutMs, requestSignal, settle);
    },
  };
}
