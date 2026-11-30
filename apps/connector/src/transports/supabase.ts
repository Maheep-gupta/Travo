import { createClient, isAuthApiError, type SupabaseClient } from "@supabase/supabase-js";
import { HeartbeatInput, SessionStatus, SessionUpsert, type ProviderId } from "@mc/contracts";
import { isKeyRejection } from "@mc/domain";
import { z } from "zod";
import type { EventInput, KnownSession, MessageInput, Transport } from "../types.js";
import type { HostCredentials } from "../credentials.js";
import { HostAuthError, TranscriptsRefusedError } from "./errors.js";

/** Auth statuses that mean "this login is refused", not "try again shortly". */
const REJECTED_SIGN_IN: ReadonlySet<number> = new Set([400, 401, 403]);

// A rejected publishable key (rotated, revoked or mistyped) is told apart from
// a refused host login by isKeyRejection, the rule the clients use. The
// heartbeat passes PostgREST's error code too, so an expired host token
// (PGRST30x) whose text mentions "API key" isn't mistaken for a bad key. Only matched, never logged.
const KEY_REJECTED = "the project rejected the publishable key (401)";
const SessionValues = SessionUpsert.omit({ observed_at: true });
const KNOWN_COLUMNS = Object.keys(SessionValues.shape).join(", ");
const KnownRow = z.looseObject({ id: z.string().min(1), external_id: z.string().min(1), status: SessionStatus });
const SCHEMA_OUTDATED = "this project needs schema v4: apply the pending migrations (PGRST202)";

/**
 * Writes to the user's Supabase project as the paired host user. Uses only
 * the publishable key + the host's own login; RLS limits it to its own rows.
 *
 * NOT YET VERIFIED against a running database (local Supabase blocked on Docker).
 */
export class SupabaseTransport implements Transport {
  readonly backendUrl: string;
  private readonly client: SupabaseClient;
  private signedIn = false;

  constructor(
    url: string,
    publishableKey: string,
    private readonly creds: HostCredentials,
    /** For tests: replaces the network. */
    fetchImpl?: typeof fetch,
  ) {
    this.backendUrl = url;
    this.client = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: true },
      ...(fetchImpl ? { global: { fetch: fetchImpl } } : {}),
    });
  }

  private async ensureSignedIn(): Promise<void> {
    if (this.signedIn) {
      const { data } = await this.client.auth.getSession();
      if (data.session) return;
    }
    const { error } = await this.client.auth.signInWithPassword({ email: this.creds.email, password: this.creds.password });
    if (error) {
      this.signedIn = false;
      // Auth answered and refused the login (wrong or deleted credentials, banned
      // user). Network failures, rate limits and 5xx are retryable and stay "offline".
      if (isAuthApiError(error) && isKeyRejection({ message: error.message }, error.status)) {
        throw new HostAuthError(KEY_REJECTED, "check_publishable_key");
      }
      if (isAuthApiError(error) && REJECTED_SIGN_IN.has(error.status)) {
        const code = typeof error.code === "string" && /^[a-z_]{1,40}$/.test(error.code) ? error.code : String(error.status);
        throw new HostAuthError(`host sign-in rejected (${code})`);
      }
      throw new Error(`host sign-in failed (${error.status || "network"})`);
    }
    this.signedIn = true;
  }

  async heartbeat(input: HeartbeatInput): Promise<void> {
    // Checked before anything is sent; zod's issues quote values, so only a fixed message.
    const checked = HeartbeatInput.safeParse(input);
    if (!checked.success) throw new Error("heartbeat not sent (invalid source health report)");
    await this.ensureSignedIn();
    const { error, status } = await this.client.rpc("host_heartbeat", {
      p_platform: checked.data.platform,
      p_connector_version: checked.data.connector_version,
      p_remote_control_allowed: checked.data.remote_control_allowed,
      p_provider_ok: checked.data.provider_ok,
      // A fixed category (schema v4) or null; never a message.
      p_provider_error_kind: checked.data.provider_error_kind,
    });
    if (error) {
      // A key rotated while this connector was signed in.
      if (isKeyRejection({ message: error.message, hint: error.hint, code: error.code }, status)) throw new HostAuthError(KEY_REJECTED, "check_publishable_key");
      // No host_heartbeat taking p_provider_error_kind: the project is still on
      // schema v3. Retrying soon can't fix it, and it isn't an outage.
      if (error.code === "PGRST202") throw new HostAuthError(SCHEMA_OUTDATED, "apply_migrations");
      // host_heartbeat raises 42501 when the caller is not an active host: a
      // revoked host keeps a working login, so this is where revocation shows.
      if (error.code === "42501") {
        this.signedIn = false;
        throw new HostAuthError("this host is no longer active (42501)");
      }
      throw new Error(`heartbeat failed (${error.code})`);
    }
  }

  async loadKnownSessions(provider: ProviderId): Promise<Map<string, KnownSession>> {
    await this.ensureSignedIn();
    const { data, error } = await this.client
      .from("sessions")
      .select(`id, ${KNOWN_COLUMNS}`)
      .eq("host_id", this.creds.host_id)
      .eq("provider", provider)
      .neq("status", "ended");
    if (error) throw new Error(`load sessions failed (${error.code})`);
    const out = new Map<string, KnownSession>();
    for (const r of (data ?? []) as unknown[]) {
      const known = KnownRow.safeParse(r);
      if (!known.success) continue; // unreadable: treated as unknown, so the next write simply rediscovers it
      const { id, external_id, status } = known.data;
      // A stored value the contract no longer accepts (e.g. an over-long title) is not restated.
      const values = SessionValues.safeParse(r);
      out.set(external_id, { id, status, values: values.success ? values.data : null });
    }
    return out;
  }

  async upsertSessions(rows: SessionUpsert[]): Promise<Map<string, string>> {
    if (rows.length === 0) return new Map();
    await this.ensureSignedIn();
    const payload = rows.map((r) => ({ ...SessionUpsert.parse(r), host_id: this.creds.host_id }));
    const { data, error } = await this.client
      .from("sessions")
      .upsert(payload, { onConflict: "host_id,provider,external_id" })
      .select("id, external_id");
    if (error) throw new Error(`upsert sessions failed (${error.code})`);
    // Rows the stale-write guard skipped (older observed_at) are not returned.
    return new Map((data ?? []).map((r) => [r.external_id as string, r.id as string]));
  }

  async insertEvents(events: EventInput[]): Promise<void> {
    if (events.length === 0) return;
    await this.ensureSignedIn();
    const { error } = await this.client
      .from("session_events")
      .upsert(events.map((e) => ({ ...e, host_id: this.creds.host_id })), { onConflict: "session_id,dedupe_key", ignoreDuplicates: true });
    if (error) throw new Error(`insert events failed (${error.code})`);
  }

  async insertMessages(messages: MessageInput[]): Promise<void> {
    if (messages.length === 0) return;
    await this.ensureSignedIn();
    const { error } = await this.client
      .from("session_messages")
      .upsert(messages.map((m) => ({ ...m, host_id: this.creds.host_id })), { onConflict: "session_id,external_uuid", ignoreDuplicates: true });
    if (!error) return;
    // 42501 is also the owner trigger ("session does not belong to host") and
    // a revoked host's RLS, so only a confirmed setting counts as one.
    if (error.code === "42501" && (await this.transcriptsDisabled())) throw new TranscriptsRefusedError();
    throw new Error(`insert messages failed (${error.code})`);
  }

  /** True only when app_meta says transcript storage is off; false when it's on or can't be read. */
  private async transcriptsDisabled(): Promise<boolean> {
    const { data, error } = await this.client.from("app_meta").select("transcripts_enabled").limit(1);
    if (error || !Array.isArray(data) || data.length !== 1) return false;
    return (data[0] as { transcripts_enabled?: unknown }).transcripts_enabled === false;
  }
}
