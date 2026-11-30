// Pure request validation for pair-host. No Deno or npm imports, so the same
// file runs in the Edge Function and in the node unit tests
// (scripts/pair-host-request.test.mjs).

/** Largest accepted request body. A real request is about 100 bytes. */
export const MAX_BODY_BYTES = 1024;

// The alphabet create_host_pairing draws from (no I, O, 0 or 1), in the
// PairingTicket.code shape from packages/contracts/src/host.ts.
const CODE_RE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export interface PairRequest {
  code: string;
  platform: string;
  connectorVersion: string;
}

export type Rejection = { status: number; error: string };

/**
 * Reads at most `limit` bytes of a request body. Stops reading (and cancels
 * the stream) as soon as the limit is passed, so an oversized body is never
 * buffered in full.
 */
export async function readCapped(body: ReadableStream<Uint8Array> | null, limit: number = MAX_BODY_BYTES): Promise<string | Rejection> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return { status: 413, error: "payload_too_large" };
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(all);
  } catch {
    return { status: 400, error: "invalid_json" };
  }
}

/** Validates a raw body. Anything other than a JSON object with a well-formed code is a 400. */
export function parsePairRequest(text: string): PairRequest | Rejection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: 400, error: "invalid_json" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { status: 400, error: "invalid_json" };
  const body = parsed as Record<string, unknown>;
  const code = typeof body["code"] === "string" ? body["code"].trim().toUpperCase() : "";
  if (!CODE_RE.test(code)) return { status: 400, error: "invalid_code" };
  return { code, platform: label(body["platform"]), connectorVersion: label(body["connector_version"]) };
}

/** A short printable label, or "unknown". */
function label(value: unknown): string {
  if (typeof value !== "string") return "unknown";
  const clean = value.replace(/[^\x20-\x7E]/g, "").trim().slice(0, 50);
  return clean || "unknown";
}

export function isRejection(r: unknown): r is Rejection {
  return typeof r === "object" && r !== null && "status" in r && "error" in r;
}
