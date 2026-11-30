import { describe, expect, it } from "vitest";
import { countByState, countsAsOf, dashboardHeadline, trustedHostCount, type DisplayStatus, type HeadlineInput } from "../src/index.js";
import { host, now } from "./fixtures.js";

const counts = (...statuses: DisplayStatus[]) => countByState(statuses.map((displayStatus) => ({ displayStatus })));
const input = (patch: Partial<HeadlineInput>): HeadlineInput => ({
  counts: counts("running"),
  sync: "current",
  trustedHosts: 1,
  gaps: { truncated: false, dropped: 0 },
  ...patch,
});

describe("dashboardHeadline", () => {
  it("keeps the usual copy while current with a trusted host", () => {
    expect(dashboardHeadline(input({}))).toBe("All clear. Nothing needs you.");
    expect(dashboardHeadline(input({ counts: counts("approval_required", "running") }))).toBe("1 session needs you.");
    expect(dashboardHeadline(input({ counts: counts("approval_required", "failed") }))).toBe("2 sessions need you.");
    expect(dashboardHeadline(input({ counts: counts() }))).toBe("No sessions yet");
    expect(dashboardHeadline(input({ counts: null }))).toBe("Sessions");
  });

  it("never says all clear while offline, unreachable or not refreshed", () => {
    for (const sync of ["offline", "unreachable", "stale"] as const) {
      expect(dashboardHeadline(input({ sync }))).toBe("Can't confirm right now — last known: nothing needs you.");
      expect(dashboardHeadline(input({ sync, counts: counts("waiting_for_input") }))).toBe("Can't confirm right now — last known: 1 session needs you.");
      expect(dashboardHeadline(input({ sync, counts: counts("failed", "failed", "running") }))).toBe(
        "Can't confirm right now — last known: 2 sessions need you.",
      );
      expect(dashboardHeadline(input({ sync, counts: counts() }))).toBe("Can't confirm right now — last known: no sessions.");
    }
  });

  it("says statuses can't be confirmed when no host is trusted, or host status is missing", () => {
    expect(dashboardHeadline(input({ trustedHosts: 0, counts: counts("disconnected") }))).toBe(
      "Statuses can't be confirmed — no host is reporting normally.",
    );
    expect(dashboardHeadline(input({ trustedHosts: null, counts: counts("approval_required") }))).toBe(
      "Statuses can't be confirmed — last reported: 1 session needs you.",
    );
  });

  it("never says all clear while some sessions sit on untrusted hosts, even with another host trusted", () => {
    expect(dashboardHeadline(input({ counts: counts("running", "disconnected") }))).toBe("Nothing confirmed needs you — 1 session can't be confirmed.");
    expect(dashboardHeadline(input({ counts: counts("completed", "source_unavailable", "unknown", "disconnected") }))).toBe(
      "Nothing confirmed needs you — 3 sessions can't be confirmed.",
    );
    // What does need the user is still said as it is.
    expect(dashboardHeadline(input({ counts: counts("failed", "disconnected") }))).toBe("1 session needs you.");
  });
});

describe("dashboardHeadline on an incomplete list (P0-3)", () => {
  const capped = { truncated: true, dropped: 0 };
  const unreadable = { truncated: false, dropped: 2 };
  // "Nothing needs you among the N shown" is honest; "Nothing needs you." on its own is not.
  const allClaims = /All clear|nothing needs you\.|No sessions yet|no sessions\./i;

  it("never says all clear, nothing needs you or no sessions when sessions were left out", () => {
    for (const gaps of [capped, unreadable, { truncated: true, dropped: 1 }]) {
      for (const sync of ["current", "offline", "stale"] as const) {
        for (const c of [counts("running"), counts(), counts("running", "disconnected")]) {
          expect(dashboardHeadline(input({ gaps, sync, counts: c }))).not.toMatch(allClaims);
        }
      }
    }
  });

  it("says nothing needs you only among those shown, and why the rest are missing", () => {
    expect(dashboardHeadline(input({ gaps: capped, counts: counts("running", "completed") }))).toBe(
      "Nothing needs you among the 2 shown — older sessions weren't loaded.",
    );
    expect(dashboardHeadline(input({ gaps: unreadable }))).toBe("Nothing needs you among the 1 shown — 2 sessions couldn't be read.");
    expect(dashboardHeadline(input({ gaps: unreadable, counts: counts() }))).toBe("No sessions shown — 2 sessions couldn't be read.");
    expect(dashboardHeadline(input({ gaps: capped, counts: counts("running", "disconnected") }))).toBe(
      "Nothing confirmed needs you among the 2 shown — 1 session can't be confirmed.",
    );
  });

  it("counts sessions that need the user as a lower bound", () => {
    expect(dashboardHeadline(input({ gaps: capped, counts: counts("failed") }))).toBe("At least 1 session needs you.");
    expect(dashboardHeadline(input({ gaps: unreadable, counts: counts("failed", "approval_required") }))).toBe("At least 2 sessions need you.");
    expect(dashboardHeadline(input({ gaps: capped, sync: "offline", counts: counts("failed") }))).toBe(
      "Can't confirm right now — last known: at least 1 session needs you.",
    );
    expect(dashboardHeadline(input({ gaps: capped, trustedHosts: null, counts: counts("running") }))).toBe(
      "Statuses can't be confirmed — last reported: nothing needs you among the 1 shown.",
    );
  });
});

describe("trustedHostCount", () => {
  const client = { sync: "current" as const, fetchedAt: now.getTime() };

  it("counts only online hosts whose source answers", () => {
    const failing = { ...host("failing", 1000), provider_error_since: now.toISOString() };
    const revoked = { ...host("revoked", 1000), revoked_at: now.toISOString() };
    expect(trustedHostCount([host("online", 1000), host("offline", 10 * 60_000), host("never", null), failing, revoked], now, client)).toBe(1);
    expect(trustedHostCount([host("offline", 10 * 60_000)], now, client)).toBe(0);
    expect(trustedHostCount(null, now, client)).toBeNull();
  });
});

describe("countsAsOf", () => {
  it("is the banner's data time while not current, else a failed refresh's, else null", () => {
    expect(countsAsOf({ kind: "current" }, null)).toBeNull();
    expect(countsAsOf({ kind: "current" }, { sources: ["hosts"], dataFrom: 7 })).toBe(7);
    expect(countsAsOf({ kind: "offline", dataFrom: 3 }, { sources: ["hosts"], dataFrom: 7 })).toBe(3);
    expect(countsAsOf({ kind: "stale", dataFrom: 5 }, null)).toBe(5);
    expect(countsAsOf({ kind: "unreachable", dataFrom: null, cause: "paused" }, null)).toBeNull();
  });
});
