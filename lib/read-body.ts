import type { NextRequest } from "next/server";

export class PayloadTooLargeError extends Error {
  readonly status = 413;

  constructor(message = "Payload too large") {
    super(message);
    this.name = "PayloadTooLargeError";
  }
}

/**
 * Reads a request body into a Buffer while enforcing a strict maximum byte limit
 * from both Content-Length and streamed chunks.
 */
export async function readBodyWithLimit(req: NextRequest, maxBytes: number): Promise<Buffer> {
  if (!Number.isFinite(maxBytes) || maxBytes < 0) {
    throw new RangeError("maxBytes must be a non-negative finite number");
  }

  const rawLen = req.headers.get("content-length");
  if (rawLen) {
    const claimed = Number(rawLen);
    if (Number.isFinite(claimed) && claimed > maxBytes) {
      throw new PayloadTooLargeError("Payload too large");
    }
  }

  if (!req.body) {
    const buf = Buffer.from(await req.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new PayloadTooLargeError("Payload too large");
    }
    return buf;
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError("Payload too large");
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore already-released reader lock.
    }
  }

  return Buffer.concat(chunks, total);
}
