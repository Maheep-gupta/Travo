import { describe, expect, it } from "vitest";
import { PROVIDERS, hostSources, providerAvailability } from "../src/index.js";

describe("providerAvailability", () => {
  it("never reports a provider as enabled while the real adapter is gated off", () => {
    expect(providerAvailability("mock")).toBe("simulated");
    expect(providerAvailability("claude-code")).toBe("not_enabled");
    for (const id of ["claude-desktop", "cowork", "claude-web"] as const) expect(providerAvailability(id)).toBe("not_supported");
  });
});

describe("hostSources", () => {
  const host = (id: string, revoked_at: string | null = null) => ({ id, name: `Host ${id}`, revoked_at });

  it("names each active host's sources from its sessions, demo rows as Demo data", () => {
    const result = hostSources(
      [host("a"), host("b"), host("c"), host("r", "2026-11-01T00:00:00Z")],
      [
        { host_id: "a", provider: "mock", is_demo: true, status: "running" as const },
        { host_id: "a", provider: "mock", is_demo: true, status: "running" as const },
        { host_id: "b", provider: "claude-code", is_demo: false, status: "running" as const },
        { host_id: "b", provider: "claude-code", is_demo: true, status: "running" as const },
        { host_id: "r", provider: "claude-code", is_demo: false, status: "running" as const },
      ],
    );
    expect(result).toEqual([
      { hostId: "a", name: "Host a", sources: [PROVIDERS.mock.label] },
      { hostId: "b", name: "Host b", sources: [PROVIDERS["claude-code"].label, PROVIDERS.mock.label] },
      { hostId: "c", name: "Host c", sources: [] },
    ]);
  });

  // L6: "currently reports" means live sessions; an ended session's provider is history.
  it("ignores ended sessions", () => {
    const result = hostSources(
      [host("a")],
      [
        { host_id: "a", provider: "claude-code", is_demo: false, status: "ended" as const },
        { host_id: "a", provider: "mock", is_demo: true, status: "waiting_for_input" as const },
      ],
    );
    expect(result).toEqual([{ hostId: "a", name: "Host a", sources: [PROVIDERS.mock.label] }]);
  });
});
