// Unit tests for pair-host's pure request validation. The Edge Function
// itself (Deno) isn't executed here; see supabase/tests/rls.test.ts for that.
import { describe, expect, it } from "vitest";
import { MAX_BODY_BYTES, isRejection, parsePairRequest, readCapped } from "../supabase/functions/pair-host/request.ts";

const stream = (...parts) =>
  new ReadableStream({
    start(c) {
      for (const p of parts) c.enqueue(typeof p === "string" ? new TextEncoder().encode(p) : p);
      c.close();
    },
  });

describe("parsePairRequest", () => {
  it("accepts a well-formed request and normalises the code", () => {
    expect(parsePairRequest(JSON.stringify({ code: " abcd-efgh-jkmn ", platform: "win32", connector_version: "0.1.0" }))).toEqual({
      code: "ABCD-EFGH-JKMN",
      platform: "win32",
      connectorVersion: "0.1.0",
    });
  });

  it("rejects null, arrays and other non-objects with 400, not a throw", () => {
    for (const text of ["null", "[]", '["ABCD-EFGH-JKMN"]', "42", '"ABCD-EFGH-JKMN"', "true"]) {
      expect(parsePairRequest(text), text).toEqual({ status: 400, error: "invalid_json" });
    }
  });

  it("rejects unparseable JSON", () => {
    expect(parsePairRequest("")).toEqual({ status: 400, error: "invalid_json" });
    expect(parsePairRequest("{code:")).toEqual({ status: 400, error: "invalid_json" });
  });

  it("rejects codes outside the generated alphabet and shape", () => {
    for (const code of [undefined, 123, "", "ABCD-EFGH-JKM", "ABCD-EFGH-JKMNP", "ABCDEFGHJKMN", "ABCD-EFGH-JKM0", "ABCD-EFGH-JKMO", "IBCD-EFGH-JKMN", "ABCD-EFGH-JKM1", "ABCD_EFGH_JKMN", "ÀBCD-EFGH-JKMN"]) {
      expect(parsePairRequest(JSON.stringify({ code })), String(code)).toEqual({ status: 400, error: "invalid_code" });
    }
  });

  it("caps and cleans platform and version labels", () => {
    const r = parsePairRequest(JSON.stringify({ code: "ABCD-EFGH-JKMN", platform: "x".repeat(200), connector_version: "1.0\u0000\n<script>" }));
    expect(r.platform).toHaveLength(50);
    expect(r.connectorVersion).toBe("1.0<script>");
    expect(parsePairRequest(JSON.stringify({ code: "ABCD-EFGH-JKMN", platform: 5, connector_version: "\u0007" }))).toMatchObject({ platform: "unknown", connectorVersion: "unknown" });
  });
});

describe("readCapped", () => {
  it("returns the body text up to the limit", async () => {
    expect(await readCapped(stream('{"code":', '"ABCD-EFGH-JKMN"}'))).toBe('{"code":"ABCD-EFGH-JKMN"}');
    expect(await readCapped(null)).toBe("");
    expect(await readCapped(stream("x".repeat(MAX_BODY_BYTES)))).toHaveLength(MAX_BODY_BYTES);
  });

  it("rejects a body over 1 KB with 413 and stops reading", async () => {
    let pulls = 0;
    const endless = new ReadableStream({
      pull(c) {
        pulls++;
        c.enqueue(new Uint8Array(512));
      },
    });
    expect(await readCapped(endless)).toEqual({ status: 413, error: "payload_too_large" });
    expect(pulls).toBeLessThan(10);
    expect(await readCapped(stream("x".repeat(MAX_BODY_BYTES + 1)))).toEqual({ status: 413, error: "payload_too_large" });
  });

  it("counts bytes, not characters", async () => {
    expect(isRejection(await readCapped(stream("é".repeat(MAX_BODY_BYTES / 2 + 1))))).toBe(true);
  });

  it("rejects invalid UTF-8", async () => {
    expect(await readCapped(stream(new Uint8Array([0x7b, 0xff, 0x7d])))).toEqual({ status: 400, error: "invalid_json" });
  });
});

describe("the handler wiring", () => {
  it("routes every request through the validators inside one try, and never answers 409", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../supabase/functions/pair-host/index.ts", import.meta.url), "utf8");
    const handler = src.slice(src.indexOf("Deno.serve("));
    expect(handler).not.toMatch(/req\.json\(\)|req\.text\(\)/);
    expect(handler.indexOf("try {")).toBeLessThan(handler.indexOf("readCapped(req.body)"));
    expect(handler.indexOf("try {")).toBeLessThan(handler.indexOf("secretKey()"));
    expect(src).not.toMatch(/json\(409/);
  });
});
