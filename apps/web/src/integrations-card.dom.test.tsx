// Settings > Integrations (P1-5): providers come from PROVIDERS, and the active
// source is read from each host's sessions, never assumed. States: demo,
// loading, hosts failed, sessions failed, no hosts, and per-host sources.
import { render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { createDemoApi, ApiError, type TavroApi } from "@mc/api-client/demo";
import type { SessionListGaps } from "@mc/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProvider, useApiContext } from "./api-context.js";
import { UserIdContext } from "./hooks.js";
import { IntegrationsCard } from "./settings-sections.js";

const backend = vi.hoisted(() => ({ api: null as TavroApi | null }));

vi.mock("./platform.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platform.js")>();
  return {
    ...actual,
    loadBackendChoice: () => ({ kind: "demo" }),
    createApi: () => (backend.api ? Promise.resolve(backend.api) : Promise.reject(new Error("test backend missing"))),
  };
});

let queryClient: QueryClient;
let demo: TavroApi;

beforeEach(() => {
  demo = createDemoApi({ tickMs: 0 });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  queryClient.clear();
  backend.api = null;
});

function SignedIn() {
  const { api } = useApiContext();
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => {
    if (api) void api.getUser().then((u) => setUserId(u?.id ?? null));
  }, [api]);
  return userId ? (
    <UserIdContext.Provider value={userId}>
      <IntegrationsCard />
    </UserIdContext.Provider>
  ) : null;
}

async function renderCard(api: TavroApi): Promise<HTMLElement> {
  backend.api = api;
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider>
        <SignedIn />
      </ApiProvider>
    </QueryClientProvider>,
  );
  return screen.findByRole("region", { name: "Integrations" }, { timeout: 5000 });
}

const never = <T,>() => new Promise<T>(() => undefined);

describe("Settings > Integrations", () => {
  it("lists every provider from PROVIDERS, none as enabled, with no control", async () => {
    const card = await renderCard(demo);
    for (const name of ["Claude Code (local)", "Claude Desktop", "Cowork", "Claude (browser)"]) expect(within(card).getByRole("heading", { name })).toBeTruthy();
    expect(within(card).getAllByText("Not enabled yet")).toHaveLength(1);
    expect(within(card).getAllByText("Not supported")).toHaveLength(3);
    expect(card.textContent?.split("Active source")[1]).not.toContain("Claude Code");
    expect(within(card).queryByRole("button")).toBeNull();
  });

  it("demo: the source is the demo simulator in this browser", async () => {
    const card = await renderCard(demo);
    expect(card.textContent).toContain("Sessions come from the demo simulator in this browser.");
  });

  it("loading: says it is checking, claims no source", async () => {
    const card = await renderCard({ ...demo, kind: "supabase", listHosts: () => never() });
    await within(card).findByText("Checking your hosts…");
    expect(card.textContent).not.toContain("mock");
    expect(card.textContent).not.toContain("Demo data");
  });

  it("hosts failed: says the sources can't be shown", async () => {
    const card = await renderCard({ ...demo, kind: "supabase", listHosts: () => Promise.reject(new ApiError("down", "unavailable")) });
    await within(card).findByText("Couldn't load your hosts, so their sources can't be shown.");
  });

  it("sessions failed: says the sources can't be shown", async () => {
    const card = await renderCard({ ...demo, kind: "supabase", listSessions: () => Promise.reject(new ApiError("down", "unavailable")) });
    await within(card).findByText("Couldn't load your sessions, so their sources can't be shown.");
  });

  it("no hosts: says none are paired", async () => {
    const card = await renderCard({ ...demo, kind: "supabase", listHosts: () => Promise.resolve([]) });
    await within(card).findByText(/^No hosts paired yet/);
  });

  it("per host: names what its sessions report (demo rows as Demo data), or that it reported none", async () => {
    const hosts = await demo.listHosts({ asUser: (await demo.getUser())?.id });
    const sessions = await demo.listSessions({ asUser: (await demo.getUser())?.id });
    const [first, second] = hosts;
    if (!first || !second) throw new Error("demo needs two hosts");
    const card = await renderCard({
      ...demo,
      kind: "supabase",
      listHosts: () => Promise.resolve(hosts),
      // Only the first host reports, and only demo rows.
      listSessions: () => Promise.resolve(sessions.map((s) => ({ ...s, host_id: first.id, is_demo: true }))),
    });
    await waitFor(() => expect(within(card).getByText(first.name).parentElement?.textContent).toBe(`${first.name}Demo data`));
    expect(within(card).getByText(second.name).parentElement?.textContent).toBe(`${second.name}No active sessions`);
    expect(card.textContent).not.toContain("Connector mock provider");
  });

  // L6: the active source is what a host reports now; an ended session's provider is history.
  it("doesn't name the provider of a host's ended sessions as its active source", async () => {
    const hosts = await demo.listHosts({ asUser: (await demo.getUser())?.id });
    const sessions = await demo.listSessions({ asUser: (await demo.getUser())?.id });
    const [first, second] = hosts;
    const [s] = sessions;
    if (!first || !second || !s) throw new Error("demo needs two hosts and a session");
    const card = await renderCard({
      ...demo,
      kind: "supabase",
      listHosts: () => Promise.resolve(hosts),
      listSessions: () =>
        Promise.resolve([
          { ...s, host_id: first.id, is_demo: true, status: "running" },
          { ...s, id: "00000000-0000-4000-8000-00000000e0e0", external_id: "ended-1", host_id: second.id, provider: "claude-code", is_demo: false, status: "ended" },
        ]),
    });
    await waitFor(() => expect(within(card).getByText(first.name).parentElement?.textContent).toBe(`${first.name}Demo data`));
    expect(within(card).getByText(second.name).parentElement?.textContent).toBe(`${second.name}No active sessions`);
  });

  // L5: an unreadable row may be this host's, so "nothing reported" can't be claimed.
  it("doesn't say a host reports nothing while some sessions couldn't be read", async () => {
    const hosts = await demo.listHosts({ asUser: (await demo.getUser())?.id });
    const [first] = hosts;
    if (!first) throw new Error("demo needs a host");
    const gaps: SessionListGaps = { truncated: false, dropped: 1 };
    const card = await renderCard({
      ...demo,
      kind: "supabase",
      listHosts: () => Promise.resolve(hosts),
      // The list arrived, but its one row couldn't be read.
      listSessions: () => Promise.resolve([]),
      sessionList: { gaps: () => gaps, onChange: () => () => undefined },
    });
    await waitFor(() => expect(within(card).getByText(first.name).parentElement?.textContent).toBe(`${first.name}Unknown: 1 session couldn't be read`));
    expect(card.textContent).not.toContain("No active sessions");
    expect(card.textContent).not.toContain("No sessions reported yet");
  });
});
