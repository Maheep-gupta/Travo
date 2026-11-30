import type { HeartbeatInput, MessageRole, ProviderErrorKind, ProviderId, SessionStatus, SessionUpsert } from "@mc/contracts";

/** What a provider reports about one session. Content-free. */
export interface ProviderSession {
  external_id: string;
  title: string | null;
  project_label: string | null;
  status: SessionStatus;
  status_reason: string;
  last_activity_at: string | null;
  last_event_summary: string | null;
  started_at: string | null;
}

export interface ProviderMessage {
  external_uuid: string;
  role: MessageRole;
  text: string;
  occurred_at: string | null;
}

/**
 * Why a provider read failed, so diagnostics can say which. Content-free.
 * Since schema v4 the category (never the message) is reported with the
 * heartbeat as provider_error_kind, so the app can say what to do.
 * "writes_not_applied" is the connector's own category, not a provider's.
 */
export type ProviderFailureCategory = Exclude<ProviderErrorKind, "writes_not_applied">;

export interface Provider {
  readonly id: ProviderId;
  readonly isDemo: boolean;
  poll(): Promise<ProviderSession[]>;
  /** Transcript excerpts; only called when the content guard allows it. */
  messages?(externalId: string): Promise<ProviderMessage[]>;
}

export interface EventInput {
  session_id: string;
  type: "session_discovered" | "status_changed" | "session_ended";
  status: SessionStatus;
  summary: string | null;
  dedupe_key: string;
  is_demo: boolean;
  occurred_at: string;
}

export interface MessageInput extends ProviderMessage {
  session_id: string;
}

/** A session row as the connector writes it, minus the observation time. */
export type SessionValues = Omit<SessionUpsert, "observed_at">;

export interface KnownSession {
  id: string;
  status: SessionStatus;
  /**
   * The values last stored. The "ended" write restates them, because a
   * PostgREST upsert sets every column it sends. Null if they couldn't be read.
   */
  values: SessionValues | null;
  /** When this process last had them accepted (epoch ms); absent when loaded from the backend. */
  writtenAt?: number;
}

/** Where the connector writes. Implementations must be idempotent. */
export interface Transport {
  readonly backendUrl: string;
  heartbeat(input: HeartbeatInput): Promise<void>;
  /**
   * Sessions previously reported by this host that haven't ended, keyed by
   * provider external_id. Ended ones are left out so the load stays bounded:
   * they are never ended again. One that reappears after a restart is written
   * again, but its "discovered" event already exists, so it gets no new event.
   */
  loadKnownSessions(provider: ProviderId): Promise<Map<string, KnownSession>>;
  /**
   * Upserts and returns external_id -> session id for the rows the backend
   * kept. A row whose observed_at is older than the stored one is skipped
   * (schema v3, "newer wins") and is absent from the result; that is not an error.
   */
  upsertSessions(rows: SessionUpsert[]): Promise<Map<string, string>>;
  /** Inserts events, ignoring ones whose (session_id, dedupe_key) already exists. */
  insertEvents(events: EventInput[]): Promise<void>;
  insertMessages(messages: MessageInput[]): Promise<void>;
}
