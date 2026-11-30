import { randomUUID } from "node:crypto";
import { HeartbeatInput, OBSERVED_AT_MAX_SKEW_MS, type ProviderId, type SessionUpsert } from "@mc/contracts";
import type { EventInput, KnownSession, MessageInput, Transport } from "../types.js";
import { TranscriptsRefusedError } from "./errors.js";

export class TransportUnavailableError extends Error {
  constructor(message = "backend unreachable (simulated)") {
    super(message);
    this.name = "TransportUnavailableError";
  }
}

/**
 * In-memory transport for the offline demo and tests. `available` can be
 * toggled to simulate network loss. `now` plays the database clock.
 */
export class MemoryTransport implements Transport {
  readonly backendUrl: string;
  available = true;
  readonly heartbeats: HeartbeatInput[] = [];
  readonly sessions = new Map<string, SessionUpsert & { id: string }>();
  readonly events: (EventInput & { id: number })[] = [];
  readonly messages: MessageInput[] = [];
  /** Plays `app_meta.transcripts_enabled`: false makes message inserts fail like RLS does. */
  transcriptsEnabled = true;
  private eventId = 0;

  constructor(
    backendUrl = "memory://local",
    private readonly now: () => Date = () => new Date(),
  ) {
    this.backendUrl = backendUrl;
  }

  private check(): void {
    if (!this.available) throw new TransportUnavailableError();
  }

  async heartbeat(input: HeartbeatInput): Promise<void> {
    this.check();
    // The contract's rule (HeartbeatInput): host_heartbeat (schema v4) refuses a
    // category on a healthy source and accepts none on a failing one only from v3 connectors.
    if (!HeartbeatInput.safeParse(input).success) throw new Error("heartbeat failed (22023)");
    this.heartbeats.push(input);
  }

  async loadKnownSessions(provider: ProviderId): Promise<Map<string, KnownSession>> {
    this.check();
    const out = new Map<string, KnownSession>();
    for (const { id, ...values } of this.sessions.values()) {
      if (values.provider === provider && values.status !== "ended") out.set(values.external_id, { id, status: values.status, values });
    }
    return out;
  }

  /**
   * Mirrors the schema v3 triggers (observed_at required, clamped, older writes
   * skipped) and PostgREST's merge-duplicates upsert: only the columns a row
   * carries overwrite the stored ones. That holds for a batch whose rows all
   * carry the same columns. Not mirrored: supabase-js sends a mixed batch with
   * the union of its keys as `columns` and, by default (defaultToNull), writes
   * null for a row's missing ones. The connector always sends every column.
   */
  async upsertSessions(rows: SessionUpsert[]): Promise<Map<string, string>> {
    this.check();
    const limit = this.now().getTime() + OBSERVED_AT_MAX_SKEW_MS;
    const bounded = rows.map((row) => {
      const observed = Date.parse(row.observed_at);
      if (Number.isNaN(observed)) throw new Error("upsert sessions failed (23502)"); // whole statement fails, like the database
      return { row, observed: Math.min(observed, limit) };
    });
    const ids = new Map<string, string>();
    for (const { row, observed } of bounded) {
      const key = `${row.provider}:${row.external_id}`;
      const stored = this.sessions.get(key);
      if (stored && observed < Date.parse(stored.observed_at)) continue; // skipped, absent from the result
      const id = stored?.id ?? randomUUID();
      this.sessions.set(key, { ...stored, ...row, observed_at: new Date(observed).toISOString(), id });
      ids.set(row.external_id, id);
    }
    return ids;
  }

  async insertEvents(events: EventInput[]): Promise<void> {
    this.check();
    for (const e of events) {
      if (this.events.some((x) => x.session_id === e.session_id && x.dedupe_key === e.dedupe_key)) continue;
      this.events.push({ ...e, id: ++this.eventId });
    }
  }

  async insertMessages(messages: MessageInput[]): Promise<void> {
    this.check();
    if (!this.transcriptsEnabled && messages.length) throw new TranscriptsRefusedError();
    for (const m of messages) {
      if (this.messages.some((x) => x.session_id === m.session_id && x.external_uuid === m.external_uuid)) continue;
      this.messages.push(m);
    }
  }
}
