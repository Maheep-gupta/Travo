import type { Capability, HostRow, ProviderId, SessionRow } from "@mc/contracts";

export interface ProviderDescriptor {
  id: ProviderId;
  label: string;
  /** Capabilities the adapter actually implements in this release. */
  supported: readonly Capability[];
  /** Plain-language note shown when control is not possible. */
  limitation: string;
  /** Where to continue the work in an official Claude surface. */
  continueIn: string;
}

export const PROVIDERS: Record<ProviderId, ProviderDescriptor> = {
  mock: {
    id: "mock",
    label: "Demo data",
    supported: ["discover", "get_details", "read_messages", "subscribe_events"],
    limitation: "Simulated sessions for testing the dashboard. Not real Claude activity.",
    continueIn: "Not applicable: demo sessions are not real.",
  },
  "claude-code": {
    id: "claude-code",
    label: "Claude Code (local)",
    // Only what ClaudeCodeProvider actually implements (apps/connector). It
    // reads session status through the CLI; it doesn't read transcripts or
    // stream events, so it must not claim to (spec 8).
    supported: ["discover", "get_details"],
    limitation:
      "Replying is disabled: there is no supported API for injecting messages into a running terminal or IDE session, and your organisation has disabled Remote Control.",
    continueIn: "Continue in the terminal or VS Code window where the session is running.",
  },
  "claude-desktop": {
    id: "claude-desktop",
    label: "Claude Desktop",
    supported: [],
    limitation: "No documented API to list or control Claude Desktop conversations.",
    continueIn: "Open Claude Desktop on your laptop.",
  },
  cowork: {
    id: "cowork",
    label: "Cowork",
    supported: [],
    limitation: "No documented API for Cowork tasks. Dispatch is not available on Team plans.",
    continueIn: "Open Claude Desktop on your laptop.",
  },
  "claude-web": {
    id: "claude-web",
    label: "Claude (browser)",
    supported: [],
    limitation: "No official API for reading or sending messages in claude.ai conversations.",
    continueIn: "Open https://claude.ai in your browser.",
  },
};

/** Where a provider stands in this release, for Settings > Integrations. */
export type ProviderAvailability = "simulated" | "not_enabled" | "not_supported";

/**
 * Mock is the demo simulator; a provider with an adapter is gated off
 * (REAL_ADAPTER_ENABLED in apps/connector, D-002); the rest have no API.
 * shortcut: the web can't read the connector's flag, so update this when the real adapter ships.
 */
export function providerAvailability(id: ProviderId): ProviderAvailability {
  if (id === "mock") return "simulated";
  return PROVIDERS[id].supported.length > 0 ? "not_enabled" : "not_supported";
}

export interface HostSources {
  hostId: string;
  name: string;
  /** Provider labels of the host's non-ended sessions in the loaded list; demo rows read as Demo data whatever their provider. Empty: none active. */
  sources: string[];
}

/**
 * What each active (unrevoked) host is reporting now, from its non-ended
 * sessions' provider and demo flag, so Settings never names a source it isn't
 * using (an ended session's provider is history).
 */
export function hostSources(
  hosts: readonly Pick<HostRow, "id" | "name" | "revoked_at">[],
  sessions: readonly Pick<SessionRow, "host_id" | "provider" | "is_demo" | "status">[],
): HostSources[] {
  return hosts
    .filter((h) => h.revoked_at === null)
    .map((h) => {
      const labels = new Set(sessions.filter((s) => s.host_id === h.id && s.status !== "ended").map((s) => PROVIDERS[s.is_demo ? "mock" : s.provider].label));
      return { hostId: h.id, name: h.name, sources: [...labels].sort() };
    });
}

export interface ControlPolicy {
  /** From the host's Claude policy; null when it could not be read. */
  remoteControlAllowed: boolean | null;
  /** Feature flag for this release. */
  repliesEnabled: boolean;
}

const CONTROL_CAPABILITIES: ReadonlySet<Capability> = new Set(["send_message", "resume", "approve_requests"]);

/**
 * Effective capabilities after applying policy. Control capabilities require
 * both the feature flag and an explicit organisational allowance; an unknown
 * policy is treated as "not allowed".
 */
export function effectiveCapabilities(provider: ProviderId, policy: ControlPolicy): Capability[] {
  return PROVIDERS[provider].supported.filter((cap) => {
    if (!CONTROL_CAPABILITIES.has(cap)) return true;
    return policy.repliesEnabled && policy.remoteControlAllowed === true;
  });
}

export function hasCapability(caps: readonly Capability[], cap: Capability): boolean {
  return caps.includes(cap);
}
