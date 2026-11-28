import { BodyLimitError, readBoundedBytes, readBoundedText } from "../../lib/bounded-body.mjs";

export { discardBody } from "../../lib/bounded-body.mjs";

export function json(value, status = 200) {
  return Response.json(value, {status, headers: {"Cache-Control": "no-store"}});
}

export async function readJsonBody(message, limit = 2 * 1024 * 1024) {
  const text = await boundedText(message, limit);
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // V8 can include request text in a syntax error that reaches logs and D1.
    throw new SyntaxError("invalid_json");
  }
}

export function boundedText(message, limit, overflowCode) {
  return readSourceBody(readBoundedText, message, limit, overflowCode);
}

export function boundedRead(message, limit, overflowCode) {
  return readSourceBody(readBoundedBytes, message, limit, overflowCode);
}

async function readSourceBody(read, message, limit, overflowCode = "source_too_large") {
  try {
    return await read(message, limit);
  } catch (error) {
    if (error instanceof BodyLimitError) throw new Error(overflowCode);
    throw error;
  }
}
