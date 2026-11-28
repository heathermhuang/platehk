export class BodyLimitError extends Error {
  constructor() {
    super("Body exceeds byte limit");
  }
}

export async function discardBody(message) {
  await message.body?.cancel().catch(() => {});
}

async function consumeBoundedBody(message, maxBytes, consumeChunk) {
  const length = message.headers.get("content-length");
  if (length && /^\d+$/.test(length) && Number(length) > maxBytes) {
    await discardBody(message);
    throw new BodyLimitError();
  }
  if (!message.body) return 0;
  const reader = message.body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new BodyLimitError();
      consumeChunk(value);
    }
    return bytes;
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function readBoundedText(message, maxBytes) {
  const decoder = new TextDecoder();
  const parts = [];
  await consumeBoundedBody(message, maxBytes, chunk => parts.push(decoder.decode(chunk, { stream: true })));
  parts.push(decoder.decode());
  return parts.join("");
}

export async function readBoundedBytes(message, maxBytes) {
  const chunks = [];
  const length = await consumeBoundedBody(message, maxBytes, chunk => chunks.push(chunk));
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
