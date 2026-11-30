// Realtime refetch coalescing (P1-2, web half): a burst of server-pushed
// changes refetches each list at most once per window, a lone change at once,
// and never cancels a refetch already in flight.
import { render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChangeTopic, TavroApi } from "@mc/api-client/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProvider, LIVE_REFETCH_WINDOW_MS, coalesce, useApiContext, useLiveUpdates } from "./api-context.js";
import { userKey } from "./hooks.js";

const push = vi.hoisted(() => ({ subscribed: false, emit: (_t: ChangeTopic): void => undefined }));

vi.mock("./platform.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platform.js")>();
  const fake = {
    kind: "demo",
    subscribe(cb: (t: ChangeTopic) => void) {
      push.emit = cb;
      push.subscribed = true;
      return () => {
        push.emit = () => undefined;
        push.subscribed = false;
      };
    },
    close: () => Promise.resolve(),
  };
  return { ...actual, loadBackendChoice: () => ({ kind: "demo" }), createApi: () => Promise.resolve(fake as unknown as TavroApi) };
});

afterEach(() => {
  vi.useRealTimers();
});

describe("coalesce", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("runs a single change at once", () => {
    const run = vi.fn();
    coalesce(run, () => false, 2_000).trigger();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs a burst at most twice per window: at once, then once trailing with the last change", () => {
    const run = vi.fn();
    const c = coalesce(run, () => false, 2_000);
    for (let i = 0; i < 50; i++) {
      c.trigger();
      vi.advanceTimersByTime(30);
    }
    // 1.5 s of events: the immediate run, then the trailing one at 2 s.
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(10_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("over a long burst stays at one run per window", () => {
    const run = vi.fn();
    const c = coalesce(run, () => false, 2_000);
    for (let i = 0; i < 1_000; i++) {
      c.trigger();
      vi.advanceTimersByTime(10);
    }
    vi.advanceTimersByTime(2_000);
    // 10 s of events plus the trailing run.
    expect(run.mock.calls.length).toBeLessThanOrEqual(6);
    expect(run.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it("waits for a refetch in flight instead of cancelling it, then runs", () => {
    const run = vi.fn();
    let busy = true;
    coalesce(run, () => busy, 2_000).trigger();
    vi.advanceTimersByTime(5_000);
    expect(run).not.toHaveBeenCalled();
    busy = false;
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("drops a pending trailing run on dispose", () => {
    const run = vi.fn();
    const c = coalesce(run, () => false, 2_000);
    c.trigger();
    c.trigger();
    c.dispose();
    vi.advanceTimersByTime(5_000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

function Live() {
  useLiveUpdates();
  return null;
}

function Gate() {
  const { state } = useApiContext();
  return state.status === "ready" ? <Live /> : null;
}

describe("useLiveUpdates", () => {
  it("invalidates sessions promptly for one change and at most twice per window for a burst, per topic", async () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const view = render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider>
          <Gate />
        </ApiProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(push.subscribed).toBe(true));
    vi.useFakeTimers();
    const calls = (key: string) => invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === key).length;

    push.emit("sessions");
    expect(calls("sessions")).toBe(1);

    for (let i = 0; i < 20; i++) push.emit(i % 2 ? "sessions" : "session_events");
    push.emit("hosts");
    expect(calls("sessions")).toBe(1);
    expect(calls("hosts")).toBe(1);
    vi.advanceTimersByTime(LIVE_REFETCH_WINDOW_MS);
    expect(calls("sessions")).toBe(2);
    vi.advanceTimersByTime(LIVE_REFETCH_WINDOW_MS * 5);
    expect(calls("sessions")).toBe(2);
    expect(calls("hosts")).toBe(1);

    view.unmount();
    queryClient.clear();
  });

  // L10: only the session list's own refetch holds the refresh back; a slow detail or messages fetch must not.
  it("waits for a session list refetch in flight, but not for a session detail fetch", async () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const view = render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider>
          <Gate />
        </ApiProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(push.subscribed).toBe(true));
    vi.useFakeTimers();
    const calls = () => invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === "sessions").length;
    const hang = () => new Promise<never>(() => undefined);

    void queryClient.fetchQuery({ queryKey: userKey({ kind: "demo" }, "u1", "sessions", "detail", "s1"), queryFn: hang }).catch(() => undefined); // cancelled by the invalidation or clear
    push.emit("sessions");
    expect(calls()).toBe(1);

    void queryClient.fetchQuery({ queryKey: userKey({ kind: "demo" }, "u1", "sessions", "list"), queryFn: hang }).catch(() => undefined); // cancelled by the invalidation or clear
    vi.advanceTimersByTime(LIVE_REFETCH_WINDOW_MS);
    push.emit("sessions");
    vi.advanceTimersByTime(LIVE_REFETCH_WINDOW_MS * 3);
    expect(calls()).toBe(1);

    view.unmount();
    queryClient.clear();
  });
});
