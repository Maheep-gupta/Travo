// Exchanges a one-time pairing code for a dedicated host login.
//
// Runs server-side in the user's Supabase project; the secret key never
// leaves this function. Called by the local connector with only the
// publishable key (verify_jwt = false in config.toml), so the pairing code is
// the credential. Codes are single-use, expire after 10 minutes, and only
// their SHA-256 is stored.
//
// Pinned to the exact @supabase/supabase-js version in package-lock.json, so a
// deploy never picks up a newer 2.x. Keep the two in step when upgrading. The
// version pin doesn't cover transitive packages: see docs/DEPLOYMENT.md step 5
// for generating a deno.lock.
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { isRejection, parsePairRequest, readCapped } from "./request.ts";

// One response for unknown, used, expired, revoked and mid-redemption codes,
// so the status can't tell an attacker that a guessed code is live.
const INVALID = { error: "invalid_or_expired_code" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function secretKey(): string {
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, string>;
  const key = keys["default"] ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new Error("secret key not configured");
  return key;
}

function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(36));
  return btoa(String.fromCharCode(...bytes)).replace(/[^A-Za-z0-9]/g, "").padEnd(40, "x");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  try {
    const text = await readCapped(req.body);
    if (isRejection(text)) return json(text.status, { error: text.error });
    const parsed = parsePairRequest(text);
    if (isRejection(parsed)) return json(parsed.status, { error: parsed.error });
    const { code, platform, connectorVersion } = parsed;

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: hostId, error: peekError } = await admin.rpc("peek_host_pairing", { p_code: code });
    if (peekError) return json(500, { error: "pairing_failed" });
    if (!hostId) return json(400, INVALID);

    const email = `host-${hostId}@hosts.tavro.invalid`;
    const password = randomPassword();
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { mc_role: "host", host_id: hostId },
    });
    // The host's login already exists: another request is redeeming this code
    // right now (or one died before cleanup). Answer like any unusable code.
    if (createError?.code === "email_exists" || createError?.code === "user_already_exists") return json(400, INVALID);
    if (createError || !created.user) return json(500, { error: "pairing_failed" });

    const { data: claimed, error: claimError } = await admin.rpc("claim_host_pairing", {
      p_code: code,
      p_auth_user_id: created.user.id,
      p_platform: platform,
      p_connector_version: connectorVersion,
    });
    if (claimError || claimed !== true) {
      // Lost a race (code used/expired/revoked meanwhile): remove the orphan login.
      await admin.auth.admin.deleteUser(created.user.id);
      return json(400, INVALID);
    }

    return json(200, { host_id: hostId, email, password });
  } catch {
    // Missing secret key, Auth/PostgREST unreachable, a broken body stream:
    // a plain 500, never an unhandled throw.
    return json(500, { error: "pairing_failed" });
  }
});
