import { enforceVisionRate, reserveInference } from './vision-guard.mjs';
import {
  ApiError,
  badRequest,
  enforcePublicReadRateLimit,
  enforceRateLimit,
  jsonResponse,
  readJsonBody,
  requireGetLike,
  requireJsonContentType,
  requireMethod,
  sameOriginError,
} from "./http.mjs";
import { configureOpenAiVision } from "./vision-openai.mjs";
import {
  issueVisionSessionToken,
  requireOAuthAccessToken,
  requireVisionSessionToken,
} from "./vision-auth.mjs";
import { normalizeQuery } from "./plate-input.mjs";

const DEFAULT_VISION_TIMEOUT_MS = 20_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

function visionTimeoutMs(configuredSeconds) {
  const seconds = Number(configuredSeconds);
  const milliseconds = Math.trunc(seconds * 1_000);
  if (!seconds || !Number.isFinite(milliseconds) || milliseconds > MAX_TIMER_DELAY_MS) {
    return DEFAULT_VISION_TIMEOUT_MS;
  }
  return Math.max(5_000, milliseconds);
}

export async function handleVisionSession(request, env) {
  const methodErr = requireGetLike(request);
  if (methodErr) return methodErr;
  const originErr = sameOriginError(request);
  if (originErr) return originErr;
  enforceRateLimit(`vision_session:minute:${request.headers.get("cf-connecting-ip") || "unknown"}`, 90, 60);
  enforceRateLimit(`vision_session:hour:${request.headers.get("cf-connecting-ip") || "unknown"}`, 1200, 3600);
  await enforceVisionRate(env,request,'session');
  const issued = await issueVisionSessionToken(request, env);
  return jsonResponse({
    token: issued.token,
    expires_at: issued.expires_at,
    expires_in: Math.max(1, issued.expires_at - Math.floor(Date.now() / 1000)),
  }, 200, { "set-cookie": issued.cookie });
}

const MAINLAND_PLATE_PROVINCE_CHARS = "京津沪滬渝冀豫云雲辽遼黑湘皖鲁魯新苏蘇浙赣贛鄂桂甘晋晉蒙陕陝吉闽閩贵貴粤粵青藏川宁寧琼瓊";

function visionPlateTypeFromModel(value) {
  const type = String(value || "").toLowerCase().trim().replace(/[\s-]+/g, "_");
  if (type === "macau" || type === "macao") return "macau";
  if (type === "mainland" || type === "mainland_china" || type === "china" || type === "prc") return "mainland_china";
  if (type === "not_hk" || type === "non_hk" || type === "not_hong_kong" || type === "unknown") return "not_hk";
  if (type === "hong_kong" || type === "hk") return "hong_kong";
  return "";
}

function visionBooleanOrNull(value) {
  if (typeof value === "boolean") return value;
  const normalized = String(value ?? "").toLowerCase().trim();
  if (normalized === "true" || normalized === "yes" || normalized === "1") return true;
  if (normalized === "false" || normalized === "no" || normalized === "0") return false;
  return null;
}

function visionContainsMainlandPlateSignal(value) {
  const text = String(value || "").toUpperCase().replace(/[\s.\-·–—]+/gu, "");
  const provinceRe = new RegExp(`[${MAINLAND_PLATE_PROVINCE_CHARS}][A-Z][A-Z0-9]{4,6}[港澳]?`, "u");
  const suffixRe = /[港澳]$/u;
  const provinceOnlyRe = new RegExp(`[${MAINLAND_PLATE_PROVINCE_CHARS}]`, "u");
  return provinceRe.test(text) || (suffixRe.test(text) && provinceOnlyRe.test(text));
}

function visionContainsMacauPlateSignal(value) {
  const text = String(value || "").toUpperCase();
  if (/(?:^|[^A-Z0-9])M[A-Z]?\s*[-·–—]\s*\d{2}\s*[-·–—]\s*\d{2}(?:[^A-Z0-9]|$)/u.test(text)) return true;
  const hasMacauContext = /MACAU|MACAO|澳門|澳门/u.test(text);
  return hasMacauContext && /(?:^|[^A-Z0-9])M[A-Z]?\s*\d{4}(?:[^A-Z0-9]|$)/u.test(text);
}

function visionNonHongKongPlateType(plateText, rawText, note, modelType, isHongKongPlate) {
  const type = visionPlateTypeFromModel(modelType);
  if (type === "macau" || type === "mainland_china") return type;
  const plateNorm = normalizeQuery(plateText);
  const rawNorm = normalizeQuery(rawText);
  if (visionContainsMainlandPlateSignal(plateText)) return "mainland_china";
  if (visionContainsMacauPlateSignal(plateText)) return "macau";
  const scanRawForForeign = !plateNorm || plateNorm === rawNorm || isHongKongPlate === false;
  const rawContext = `${rawText || ""} ${note || ""}`;
  if (scanRawForForeign && visionContainsMainlandPlateSignal(rawContext)) return "mainland_china";
  if (scanRawForForeign && visionContainsMacauPlateSignal(rawContext)) return "macau";
  if (isHongKongPlate === false) return "not_hk";
  return "";
}

function parseVisionOutput(value) {
  let text = String(value || "").trim();
  if (!text) throw new ApiError("vision_empty_output", 502);
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end >= start) text = text.slice(start, end + 1);
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new ApiError("vision_invalid_output", 502); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new ApiError("vision_invalid_output", 502);
  return parsed;
}

async function runNativeVision(requestSignal, env, model, input, timeoutMs) {
  const started = Date.now();
  const attemptBudget = Math.min(20_000, timeoutMs);
  const deadline = started + Math.min(30_000, attemptBudget * 2);
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (requestSignal.aborted || deadline - Date.now() < 1000) throw new ApiError('vision_upstream_error',502);
    const settle = await reserveInference(env,'workers_ai',model);
    const remaining = deadline - Date.now();
    if (requestSignal.aborted || remaining < 1000) throw new ApiError("vision_upstream_error", 502);
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(Math.min(attemptBudget, remaining))]);
    try {
      const output = await env.AI.run(model, input, { signal });
      await settle(output?.usage);
      if (signal.aborted) throw signal.reason;
      const parsed = parseVisionOutput(output?.choices?.[0]?.message?.content || output?.response);
      if (attempt > 1) console.info("[vision_plate]", JSON.stringify({ event: "inference_recovered", provider: "workers_ai", attempt, elapsed_ms: Date.now() - started }));
      return parsed;
    } catch (error) {
      // Retain only an allowlisted numeric code. Provider messages can include
      // request contents, so never log their text, output, images or credentials.
      const numericCode = Number(error?.code || String(error?.message || "").match(/^(\d{4}):/)?.[1]);
      const providerCode = [3006, 3007, 3008, 3036, 3040, 3042, 5005].includes(numericCode) ? numericCode : null;
      const outputError = ["vision_empty_output", "vision_invalid_output"].includes(error?.code);
      const timeout = signal.aborted && !requestSignal.aborted || error?.name === "TimeoutError";
      const transient = outputError || timeout || [3007, 3008, 3040].includes(providerCode)
        || providerCode === null && (error?.name === "InferenceUpstreamError"
          || [408, 500, 502, 503, 504].includes(Number(error?.httpStatus || error?.status)));
      const retrying = attempt < 2 && transient && !requestSignal.aborted && deadline - Date.now() > 1250;
      console.warn("[vision_plate]", JSON.stringify({ event: "inference_failed", provider: "workers_ai", attempt, provider_code: providerCode,
        reason: requestSignal.aborted ? "aborted" : outputError ? error.code : timeout ? "timeout" : "upstream",
        elapsed_ms: Date.now() - started, retrying }));
      if (!retrying) throw outputError ? error : new ApiError("vision_upstream_error", 502);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
}

export async function handleVisionPlate(request, env) {
  const methodErr = requireMethod(request, "POST");
  if (methodErr) return methodErr;
  const mediaErr = requireJsonContentType(request);
  if (mediaErr) return mediaErr;
  const hasBearerToken = /^bearer\s+/i.test(String(request.headers.get("authorization") || ""));
  if (!hasBearerToken) {
    const originErr = sameOriginError(request);
    if (originErr) return originErr;
    enforceRateLimit(`vision_plate:minute:${request.headers.get("cf-connecting-ip") || "unknown"}`, 45, 60);
    enforceRateLimit(`vision_plate:hour:${request.headers.get("cf-connecting-ip") || "unknown"}`, 600, 3600);
  }
  // A Bearer prefix is untrusted until verification succeeds. Bound attempts
  // before authentication and never read/decode an image for invalid clients.
  enforcePublicReadRateLimit(request, "vision-plate-auth", 180, 2400);
  await enforceVisionRate(env,request,'auth');
  if (hasBearerToken) {
    const token = await requireOAuthAccessToken(request, env);
    await enforceVisionRate(env,request,'visionClient',String(token.client_id || token.sub || 'unknown'));
    enforceRateLimit(`vision_plate_oauth_client:minute:${String(token.client_id || token.sub || "unknown")}`, 90, 60);
    enforceRateLimit(`vision_plate_oauth_client:hour:${String(token.client_id || token.sub || "unknown")}`, 1200, 3600);
  }

  const workersAi = String(env.VISION_PROVIDER || "openai") === "workers_ai";
  const openAi = workersAi ? null : configureOpenAiVision(env);
  if (workersAi ? typeof env.AI?.run !== "function" : !openAi) {
    return jsonResponse({ error: "vision_not_configured" }, 503);
  }
  const visionModel = workersAi ? String(env.CLOUDFLARE_VISION_MODEL || "@cf/qwen/qwen3.8-27b") : openAi.model;

  if (!hasBearerToken) {
    await enforceVisionRate(env,request,'browser');
    await requireVisionSessionToken(request, env, request.headers.get("x-vision-token") || "");
  }
  const req = await readJsonBody(request);
  const imageDataUrl = String(req.image_data_url || "");
  const lang = String(req.lang || "zh") === "en" ? "en" : "zh";
  const m = imageDataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return badRequest("invalid_image_data_url");
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  if (bytes.length > 5 * 1024 * 1024) return badRequest("image_too_large");
  const timeoutMs = visionTimeoutMs(env.OPENAI_TIMEOUT_SECONDS);

  const prompt = lang === "en"
    ? "Read the Hong Kong vehicle registration mark from this plate image. If multiple plates are visible, choose the Hong Kong plate only and ignore Macau plates such as M-12-34 or MA-12-34 and Mainland China plates such as 粤Z1234港, 粵Z1234澳, or province-character plates. Return JSON only with keys: plate, confidence, raw_text, reasoning_note, plate_type, is_hong_kong_plate. Hong Kong registration marks do not use the letters I, O, or Q. Normalize HK marks by removing spaces, converting I to 1, converting O to 0, and dropping Q. Example: visible text like IRIS LAM should normalize as 1R1SLAM. If no Hong Kong plate is visible, return an empty plate, confidence 0, plate_type macau/mainland_china/not_hk, and is_hong_kong_plate false."
    : "讀取這張香港車牌圖像；如同時出現多個車牌，只選香港車牌，並忽略澳門車牌（例如 M-12-34 或 MA-12-34）及內地車牌（例如 粤Z1234港、粵Z1234澳 或省份漢字開頭的車牌）。只回傳 JSON，鍵為 plate、confidence、raw_text、reasoning_note、plate_type、is_hong_kong_plate。香港車牌不使用英文字母 I、O、Q。香港車牌正規化規則：移除空格，把 I 轉成 1，把 O 轉成 0，刪除 Q。例如畫面像 IRIS LAM 時，plate 應正規化為 1R1SLAM。如畫面沒有香港車牌，plate 請回傳空字串、confidence 為 0、plate_type 為 macau/mainland_china/not_hk，並把 is_hong_kong_plate 設為 false。";
  let parsed;
  if (workersAi) {
      parsed = await runNativeVision(request.signal, env, visionModel, {
        messages: [{ role: "user", content: [
          { type: "text", text: prompt },
          { type: "image_url", image_url: { url: imageDataUrl } },
        ] }],
        max_completion_tokens: 384,
        reasoning_effort: "low",
        chat_template_kwargs: { enable_thinking: false },
        stream: false,
        store: false,
      }, timeoutMs);
  } else {
    const settle = await reserveInference(env,'openai',visionModel);
    const text = await openAi.infer({
      model: visionModel,
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: prompt },
          { type: "input_image", image_url: imageDataUrl, detail: "high" },
        ],
      }],
      max_output_tokens: 190,
    }, timeoutMs, request.signal, settle);
    parsed = parseVisionOutput(text);
  }
  const rawPlateText = String(parsed.plate || "");
  const rawTextOriginal = String(parsed.raw_text || rawPlateText);
  const numericConfidence = Number(parsed.confidence || 0);
  const confidence = Number.isFinite(numericConfidence) ? Math.max(0, Math.min(1, numericConfidence)) : 0;
  const note = String(parsed.reasoning_note || "").slice(0, 160);
  const plateType = visionPlateTypeFromModel(parsed.plate_type || "");
  const isHongKongPlate = visionBooleanOrNull(parsed.is_hong_kong_plate);
  const ignoredPlateType = visionNonHongKongPlateType(rawPlateText, rawTextOriginal, note, plateType, isHongKongPlate);
  if (ignoredPlateType) {
    return jsonResponse({
      plate: "",
      raw_text: normalizeQuery(rawTextOriginal),
      confidence: 0,
      note: note || ignoredPlateType,
      model: visionModel,
      plate_type: ignoredPlateType,
      is_hong_kong_plate: false,
      ignored_plate_type: ignoredPlateType,
    });
  }
  const plate = normalizeQuery(rawPlateText);
  const rawText = normalizeQuery(rawTextOriginal);
  return jsonResponse({
    plate,
    raw_text: rawText,
    confidence,
    note,
    model: visionModel,
    plate_type: plateType || (plate ? "hong_kong" : "unknown"),
    is_hong_kong_plate: Boolean(plate) && plateType !== "not_hk",
  });
}
