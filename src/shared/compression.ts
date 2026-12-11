const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024; // 2 MB

function uint8ToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUint8(base64Url: string): Uint8Array {
  let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  if (padLen > 0) {
    base64 += '='.repeat(padLen);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.byteLength;
  }
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function transformWithStream(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
  maxOutputBytes: number = MAX_DECOMPRESSED_BYTES
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  // Copy into a fresh ArrayBuffer-backed Uint8Array to satisfy strict BufferSource typing.
  const input = new Uint8Array(bytes.byteLength);
  input.set(bytes);

  const writePromise = writer.write(input).then(() => writer.close());
  // Attach rejection handler immediately so corrupt gzip never triggers an unhandled rejection in Node.js.
  writePromise.catch(() => undefined);

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxOutputBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error(`Stream output exceeds maximum size of ${maxOutputBytes} bytes`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  await writePromise;
  return concatUint8Arrays(chunks);
}

/**
 * Serializes a JSON-compatible value and compresses it using native gzip CompressionStream
 * when available (`gz:<base64url>`), falling back cleanly to uncompressed UTF-8 (`raw:<base64url>`).
 */
export async function compressJson<T>(data: T): Promise<string> {
  const json = JSON.stringify(data);
  const utf8Bytes = textEncoder.encode(json);

  if (typeof CompressionStream !== 'undefined') {
    try {
      const compressed = await transformWithStream(utf8Bytes, new CompressionStream('gzip'));
      return `gz:${uint8ToBase64Url(compressed)}`;
    } catch {
      // Fall back to raw encoding if the runtime throws on gzip streams.
    }
  }

  return `raw:${uint8ToBase64Url(utf8Bytes)}`;
}

/**
 * Decodes a string produced by `compressJson` (`gz:...` or `raw:...`) back into its typed value.
 */
export async function decompressJson<T>(encoded: string): Promise<T> {
  if (encoded.startsWith('gz:')) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('DecompressionStream is not available in this environment');
    }
    const payload = encoded.slice(3);
    if (Math.floor((payload.length * 3) / 4) > MAX_DECOMPRESSED_BYTES) {
      throw new Error(`Compressed payload exceeds maximum size of ${MAX_DECOMPRESSED_BYTES} bytes`);
    }
    const compressed = base64UrlToUint8(payload);
    const decompressed = await transformWithStream(
      compressed,
      new DecompressionStream('gzip'),
      MAX_DECOMPRESSED_BYTES
    );
    const json = textDecoder.decode(decompressed);
    return JSON.parse(json) as T;
  }

  if (encoded.startsWith('raw:')) {
    const payload = encoded.slice(4);
    if (Math.floor((payload.length * 3) / 4) > MAX_DECOMPRESSED_BYTES) {
      throw new Error(`Decompressed payload exceeds maximum size of ${MAX_DECOMPRESSED_BYTES} bytes`);
    }
    const rawBytes = base64UrlToUint8(payload);
    if (rawBytes.byteLength > MAX_DECOMPRESSED_BYTES) {
      throw new Error(`Decompressed payload exceeds maximum size of ${MAX_DECOMPRESSED_BYTES} bytes`);
    }
    const json = textDecoder.decode(rawBytes);
    return JSON.parse(json) as T;
  }

  throw new Error('Unsupported compressed JSON prefix');
}
