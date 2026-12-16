import { boundedBytes, requireInput } from './http.mjs';

const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});
const limit = 4 * 1024 * 1024;
const valid = condition => requireInput(condition, 422, 'invalid_image');

export async function sanitizePng(request) {
  requireInput(request.headers.get('Content-Type') === 'image/png', 415, 'unsupported_type');
  const bytes = await boundedBytes(request, limit);
  valid(bytes.length >= 57 && signature.every((byte, i) => bytes[i] === byte));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const pixels = [];
  const chunks = [bytes.subarray(0, 8)];
  let offset = 8;
  let row = 0;
  let height = 0;
  let ended = false;
  let dataClosed = false;
  while (offset + 12 <= bytes.length) {
    const size = view.getUint32(offset);
    const end = offset + 12 + size;
    valid(end <= bytes.length);
    const payload = bytes.subarray(offset + 8, end - 4);
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));
    let crc = 0xffffffff;
    for (let i = offset + 4; i < end - 4; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
    valid((~crc >>> 0) === view.getUint32(end - 4));
    if (offset === 8) {
      valid(type === 'IHDR' && size === 13);
      const width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      valid(width > 0 && height > 0 && width * height <= 4_000_000);
      valid(payload[8] === 8 && [2, 6].includes(payload[9]) && payload.slice(10).every(byte => byte === 0));
      row = 1 + width * (payload[9] === 6 ? 4 : 3);
      chunks.push(bytes.subarray(offset, end));
    } else if (type === 'IDAT') {
      valid(!dataClosed && pixels.length < 4096);
      pixels.push(payload);
      chunks.push(bytes.subarray(offset, end));
    } else if (type === 'IEND') {
      valid(size === 0 && end === bytes.length && pixels.length > 0);
      chunks.push(bytes.subarray(offset, end));
      ended = true;
    } else {
      valid(/^[a-z][A-Za-z]{3}$/.test(type));
      if (pixels.length) dataClosed = true;
    }
    offset = end;
  }
  valid(ended);
  const reader = new Blob(pixels).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let decoded = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (decoded + value.length > row * height) {
        await reader.cancel();
        valid(false);
      }
      for (let i = (row - decoded % row) % row; i < value.length; i += row) valid(value[i] < 5);
      decoded += value.length;
    }
  } catch {
    valid(false);
  } finally {
    reader.releaseLock();
  }
  valid(decoded === row * height);
  return new Blob(chunks, { type: 'image/png' });
}
