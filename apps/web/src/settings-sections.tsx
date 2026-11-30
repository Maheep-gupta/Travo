// Settings sections that report rather than configure (spec 12): Account,
// Privacy and data, Integrations, Application and Diagnostics. Every control
// here does what it says; anything Tavro can't change yet is shown as
// information instead.
import { useContext, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { LiveUpdatesStatus } from "@mc/api-client/demo";
import { MAX_SCHEMA_VERSION, MIN_SCHEMA_VERSION } from "@mc/contracts/constants";
import { MAX_STORED_ALERTS, PROVIDERS, buildDiagnosticsReport, hostSources, providerAvailability, type DiagnosticsList, type ProviderAvailability, type SourceState } from "@mc/domain";
import { forgetAlerts, useAlertStore } from "./alerts-context.js";
import { useApi, useApiContext } from "./api-context.js";
import { APP_VERSION, BUILD_MODE, installState, type InstallState } from "./app-info.js";
import { Notice } from "./components.js";
import { SignOutReportContext, useConnection, useHosts, useLiveUpdatesStatus, usePrefs, useSessionViews, useStatusClock, useUserId } from "./hooks.js";
import { IconCheck } from "./icons.js";
import { clearLocalTavroData } from "./local-data.js";
import { webStorage } from "./platform.js";
import { SESSION_NAMES_OPTION_APPROVED, loadSystemNotificationsEnabled, systemNotificationState } from "./system-notifications.js";
import { applyThemePreference } from "./theme.js";

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

/** The signed-in account's email, read from the stored session (no network call). */
function useSignedInEmail(): { loading: boolean; email: string | null } {
  const api = useApi();
  const userId = useUserId();
  const [state, setState] = useState<{ loading: boolean; email: string | null }>({ loading: true, email: null });
  useEffect(() => {
    let alive = true;
    api.getUser().then(
      (u) => alive && setState({ loading: false, email: u && u.id === userId ? u.email : null }),
      () => alive && setState({ loading: false, email: null }),
    );
    return () => {
      alive = false;
    };
  }, [api, userId]);
  return state;
}

export function AccountCard() {
  const api = useApi();
  const { choice, setChoice } = useApiContext();
  const alertStore = useAlertStore();
  const reportSignOut = useContext(SignOutReportContext);
  const schema = useQuery({ queryKey: ["schema", api.kind], queryFn: () => api.getSchemaVersion(), staleTime: Infinity });
  const account = useSignedInEmail();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const isDemo = api.kind === "demo";
  const projectHost = choice?.kind === "supabase" ? hostOf(choice.config.url) : null;

  function signOut() {
    setSigningOut(true);
    setSignOutFailed(false);
    // The session always ends here, and the auth gate returns to sign-in,
    // which unmounts this card; it says there if the server wasn't told.
    // Signing out on purpose also forgets this device's alert history (an
    // expired sign-in keeps it); other tabs see the cleared list. A rejection
    // means the session couldn't even be removed here.
    api.signOut().then(
      (result) => {
        forgetAlerts(alertStore);
        setSigningOut(false);
        reportSignOut(result);
      },
      () => {
        setSigningOut(false);
        setSignOutFailed(true);
      },
    );
  }

  return (
    <section className="card" aria-labelledby="h-account">
      <div className="card-title">
        <h2 id="h-account">Account</h2>
        <span className={`env-pill static ${isDemo ? "demo" : "live"}`}>
          <span className="dot" aria-hidden="true" />
          {isDemo ? "Demo data" : "Supabase"}
        </span>
      </div>
      <div className="kv">
        <span>Signed in as</span>
        <span>{isDemo ? "Demo user, no sign-in needed" : account.loading ? "Loading…" : (account.email ?? "Email not available")}</span>
      </div>
      <div className="kv">
        <span>Backend</span>
        <span>{isDemo ? "Demo, in this browser only" : "Your own Supabase project"}</span>
      </div>
      {projectHost && (
        <div className="kv">
          <span>Project</span>
          <span className="mono">{projectHost}</span>
        </div>
      )}
      <div className="kv">
        <span>Schema</span>
        <span className="mono">{schema.data ? `v${schema.data} (app supports ≤ v${MAX_SCHEMA_VERSION})` : "—"}</span>
      </div>
      {isDemo && (
        <div className="settings-note">
          <Notice>Everything you see is simulated. Connect a Supabase project to see real data once the security checks are complete.</Notice>
        </div>
      )}
      {signOutFailed && (
        <div className="settings-note">
          <Notice tone="error">
            <p>Couldn't sign out on this device. Try again.</p>
          </Notice>
        </div>
      )}
      <div className="row settings-actions">
        {!isDemo && (
          <button type="button" className="btn" disabled={signingOut} onClick={signOut}>
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        )}
        <button
          type="button"
          className="btn ghost"
          onClick={() => {
            forgetAlerts(alertStore);
            setChoice(null);
          }}
        >
          Change backend
        </button>
      </div>
    </section>
  );
}

/** What Tavro stores and where (spec 10.2), with a confirmed way to clear this device's part. */
export function PrivacyCard({ onCleared }: { onCleared: () => void }) {
  const api = useApi();
  const { choice } = useApiContext();
  const alertStore = useAlertStore();
  const userId = useUserId();
  const [confirming, setConfirming] = useState(false);
  const [cleared, setCleared] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const isDemo = api.kind === "demo";
  const projectHost = choice?.kind === "supabase" ? hostOf(choice.config.url) : null;

  // The button that opened the confirmation disappears, so keep keyboard focus on the dialog's safe choice and return it afterwards.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (restoreFocus.current) clearRef.current?.focus();
    restoreFocus.current = false;
  }, [confirming]);

  function close() {
    restoreFocus.current = true;
    setConfirming(false);
  }

  function clearNow() {
    clearLocalTavroData(webStorage, alertStore, api.kind, userId);
    applyThemePreference("system", document);
    setCleared(true);
    onCleared();
    close();
  }

  return (
    <section className="card" aria-labelledby="h-privacy">
      <div className="card-title">
        <h2 id="h-privacy">Privacy & data</h2>
      </div>
      <p className="card-sub">Tavro has no servers of its own and no analytics. This app only talks to the backend you chose.</p>

      <h3 className="settings-h3">Where your sessions live</h3>
      <ul className="settings-list">
        {isDemo ? (
          <li>Demo sessions, hosts and alert-type choices are generated in this tab's memory. Nothing is sent anywhere, and they reset when you reload.</li>
        ) : (
          <>
            <li>
              This is stored in your own Supabase project{projectHost ? <> (<span className="mono">{projectHost}</span>)</> : null}, where retention is up
              to you:
              <ul>
                <li>
                  Sessions: title, project label, provider and its session id, status and status reason, last event summary, capabilities, and start, end,
                  activity and update times.
                </li>
                <li>Status history: each change's status, a short summary and when it happened.</li>
                <li>
                  Hosts: name, platform, connector version, the organisation's remote-control policy, heartbeat and session-source health times, the
                  category of a source failure (such as "CLI not found", never its messages), and when it was paired or revoked. Pairing codes are kept
                  only as hashes.
                </li>
                <li>Which alert types you want.</li>
              </ul>
            </li>
            <li>Row-level security limits every row to its owner. Its automated database tests haven't run yet.</li>
          </>
        )}
        <li>Transcript text is never sent to a remote project. A connector only writes it to a database on the same machine, and only if you turn that on.</li>
      </ul>

      <h3 className="settings-h3">Stored in this browser</h3>
      <ul className="settings-list">
        <li>Alert history: up to {MAX_STORED_ALERTS} recent alerts per account, as ids, kinds, times and read state, plus a count of older alerts removed to stay within that limit. No names or session text.</li>
        <li>
          While Tavro is in the background: how many alerts of each kind it has notified you about and when, so your open tabs make one sound per burst.
          No ids or names. It is removed when you look at Tavro, and ignored after an hour without notifications.
        </li>
        <li>
          Preferences for this device: appearance and the system-notification switch
          {SESSION_NAMES_OPTION_APPROVED && <>, and for this account whether notifications may include names</>}. Alert types are saved with your data
          above, not here.
        </li>
        {isDemo ? (
          <li>That you chose demo mode.</li>
        ) : (
          <li>Your project URL and publishable key, and your sign-in session. Sign out removes the sign-in; Change backend removes the project details.</li>
        )}
      </ul>

      <h3 className="settings-h3">Notifications</h3>
      <ul className="settings-list">
        <li>
          {SESSION_NAMES_OPTION_APPROVED
            ? "System notifications say what kind of event happened. They include session and host names only if you turn that on for this account on this device, and never any transcript text."
            : "System notifications say what kind of event happened, without session or host names and without any transcript text."}
        </li>
      </ul>

      <div className="settings-actions">
        {confirming ? (
          <div className="settings-confirm" role="group" aria-labelledby="clear-confirm-text">
            <p id="clear-confirm-text">
              Clear this account's alert history on this device and reset this device's preferences (appearance, system notifications)? Other accounts'
              data on this device, your Supabase data, sign-in and connection are not affected. This can't be undone.
            </p>
            <div className="row">
              <button type="button" className="btn danger" onClick={clearNow}>
                Clear data
              </button>
              <button ref={cancelRef} type="button" className="btn ghost" onClick={close}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            ref={clearRef}
            type="button"
            className="btn danger"
            onClick={() => {
              setCleared(false);
              setConfirming(true);
            }}
          >
            Clear this account's data on this device…
          </button>
        )}
        <span role="status" aria-live="polite">
          {cleared && !confirming && (
            <span className="inline-ok">
              <IconCheck /> Cleared from this device
            </span>
          )}
        </span>
      </div>
    </section>
  );
}

const AVAILABILITY_TAG: Record<ProviderAvailability, string> = {
  simulated: "Demo",
  not_enabled: "Not enabled yet",
  not_supported: "Not supported",
};

/** Every provider Tavro knows, from PROVIDERS; the demo simulator is reported under Active source instead. */
const LISTED_PROVIDERS = Object.values(PROVIDERS).filter((p) => p.id !== "mock");

export function IntegrationsCard() {
  const isDemo = useApi().kind === "demo";
  return (
    <section className="card" aria-labelledby="h-integrations">
      <div className="card-title">
        <h2 id="h-integrations">Integrations</h2>
      </div>
      {LISTED_PROVIDERS.map((p) => (
        <div className="integration" key={p.id}>
          <div className="integration-head">
            <h3 className="settings-h3">{p.label}</h3>
            <span className="tag">{AVAILABILITY_TAG[providerAvailability(p.id)]}</span>
          </div>
          <p className="muted">
            {providerAvailability(p.id) === "not_enabled"
              ? `The real connection stays off until Tavro's database security tests have run and passed.`
              : p.limitation}
          </p>
        </div>
      ))}
      <h3 className="settings-h3">Active source</h3>
      {isDemo ? (
        <p className="muted">Sessions come from the demo simulator in this browser.</p>
      ) : (
        <HostSourceList />
      )}
      <div className="kv">
        <span>Replies & approvals</span>
        <span>Off in this release</span>
      </div>
    </section>
  );
}

/** What each paired host actually reports, from its sessions (never assumed from the release). */
function HostSourceList() {
  const hosts = useHosts();
  const views = useSessionViews();
  if (hosts.data === undefined || views.data === undefined) {
    if (hosts.data === undefined && hosts.isError) return <p className="muted">Couldn't load your hosts, so their sources can't be shown.</p>;
    if (views.data === undefined && views.sessionsError) return <p className="muted">Couldn't load your sessions, so their sources can't be shown.</p>;
    return <p className="muted">Checking your hosts…</p>;
  }
  const rows = hostSources(hosts.data, views.data);
  if (rows.length === 0) return <p className="muted">No hosts paired yet. A paired connector's source appears here.</p>;
  // An unreadable row could be any host's, so a host with none shown can't be said to have none.
  const none =
    views.dropped > 0 ? `Unknown: ${views.dropped === 1 ? "1 session" : `${views.dropped} sessions`} couldn't be read` : views.truncated ? "None among the loaded sessions" : "No active sessions";
  return (
    <>
      {rows.map((h) => (
        <div className="kv" key={h.hostId}>
          <span>{h.name}</span>
          <span>{h.sources.length > 0 ? h.sources.join(", ") : none}</span>
        </div>
      ))}
      {views.truncated && <p className="muted">Based on the most recent sessions only; older ones weren't loaded.</p>}
    </>
  );
}

const INSTALL_LABEL: Record<InstallState, string> = {
  installed: "Installed app",
  browser: "Browser tab",
  unknown: "Unknown",
};

/** Server push for session changes. Data stays current either way: the app polls every 30 s. */
const LIVE_UPDATES_LABEL: Record<LiveUpdatesStatus, string> = {
  connecting: "Connecting…",
  on: "On",
  unavailable: "Unavailable (using 30 s refresh)",
};

export function ApplicationCard() {
  const [install] = useState(() => installState());
  const live = useLiveUpdatesStatus();
  return (
    <section className="card" aria-labelledby="h-app">
      <div className="card-title">
        <h2 id="h-app">Application</h2>
      </div>
      <div className="kv">
        <span>Version</span>
        <span className="mono">{APP_VERSION}</span>
      </div>
      <div className="kv">
        <span>Build</span>
        <span className="mono">{BUILD_MODE}</span>
      </div>
      <div className="kv">
        <span>Running as</span>
        <span>{INSTALL_LABEL[install]}</span>
      </div>
      {live !== null && (
        <div className="kv">
          <span>Live updates</span>
          <span>{LIVE_UPDATES_LABEL[live]}</span>
        </div>
      )}

      <h3 className="settings-h3">Install Tavro</h3>
      <ul className="settings-list">
        <li>
          <strong>Android (Chrome):</strong> open the ⋮ menu and choose Install app or Add to Home screen.
        </li>
        <li>
          <strong>iPhone and iPad (Safari):</strong> tap Share, then Add to Home Screen. Tavro can't show system notifications on iPhone or iPad yet; in-app alerts work.
        </li>
        <li>
          <strong>Desktop (Chrome or Edge):</strong> use the install icon in the address bar, or the browser menu's Install Tavro.
        </li>
      </ul>
      <p className="muted settings-small">Installed or not, notifications only arrive while Tavro is open.</p>
    </section>
  );
}

type CopyState = "idle" | "copying" | "copied" | "manual" | "error";

/** A list query as the diagnostics report describes it (spec 3.5 states). */
function listOf<T>(state: SourceState, items: readonly T[] | undefined): DiagnosticsList<T> {
  if (state === "failed") return { state: "failed" };
  if (state === "loading" || items === undefined) return { state: "loading" };
  return { state: "ready", items, stale: state === "refresh_failed" };
}

/**
 * Settings > Diagnostics (spec Part 12, area 10): a plain-text report for a
 * support request. buildDiagnosticsReport decides what may go in it (no names,
 * titles, project URL, keys or tokens); this card only gathers the inputs
 * from what the app already has, and copies or shows the text.
 */
export function DiagnosticsCard() {
  const api = useApi();
  const schema = useQuery({ queryKey: ["schema", api.kind], queryFn: () => api.getSchemaVersion(), staleTime: Infinity });
  const prefs = usePrefs();
  const hosts = useHosts();
  const views = useSessionViews();
  const connection = useConnection(useStatusClock());
  const [copy, setCopy] = useState<CopyState>("idle");
  const [report, setReport] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const stillLoading = schema.isLoading || prefs.isLoading || views.isLoading;

  // When the automatic copy isn't possible, select the text so one keystroke copies it.
  useEffect(() => {
    if (copy === "manual") textRef.current?.select();
  }, [copy, report]);

  async function collect(): Promise<string> {
    // Names only; buildDiagnosticsReport strips user ids and project refs from them.
    let storageKeys: readonly string[] | null;
    try {
      storageKeys = webStorage.keys ? await webStorage.keys() : null;
    } catch {
      storageKeys = null;
    }
    return buildDiagnosticsReport({
      generatedAt: new Date(),
      appVersion: APP_VERSION,
      buildMode: BUILD_MODE,
      runningAs: INSTALL_LABEL[installState()],
      backend: api.kind === "demo" ? "demo" : "supabase",
      schema: schema.isError ? { state: "failed" } : schema.data === undefined ? { state: "loading" } : { state: "ready", version: schema.data },
      supportedSchema: { min: MIN_SCHEMA_VERSION, max: MAX_SCHEMA_VERSION },
      connection,
      // Read when the report is made, not subscribed to: the Application card already is.
      liveUpdates: api.liveUpdates?.status() ?? null,
      hosts: listOf(views.hosts, hosts.data),
      sessions: { ...listOf(views.sessions, views.data), truncated: views.truncated },
      notifications: {
        permission: systemNotificationState(),
        systemEnabled: loadSystemNotificationsEnabled(webStorage),
        prefs: prefs.isError && prefs.data === undefined ? { state: "failed" } : prefs.data === undefined ? { state: "loading" } : { state: "ready", value: prefs.data },
      },
      storageKeys,
    });
  }

  async function copyReport() {
    setCopy("copying");
    let text: string;
    try {
      text = await collect();
    } catch {
      // Building the report is pure; this only guards against an unexpected throw.
      setReport(null);
      setCopy("error");
      return;
    }
    setReport(text);
    try {
      // Missing outside secure contexts and in some embedded browsers; may also be refused.
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }

  async function showReport() {
    const text = await collect().catch(() => null);
    setReport(text);
    setCopy(text === null ? "error" : "idle");
  }

  return (
    <section className="card" aria-labelledby="h-diagnostics">
      <div className="card-title">
        <h2 id="h-diagnostics">Diagnostics</h2>
      </div>
      <p className="card-sub" id="diagnostics-sub">
        A text report for a support request: versions, backend kind, connection state, each host's platform, connector and health, and session counts. It
        never includes names, session titles, your project address, keys or sign-in tokens. Hosts appear as Host 1, Host 2.
      </p>
      {stillLoading && <p className="muted settings-small">Some details are still loading. The report says which.</p>}
      <div className="row settings-actions">
        <button type="button" className="btn" aria-describedby="diagnostics-sub" disabled={copy === "copying"} onClick={() => void copyReport()}>
          {copy === "copying" ? "Copying…" : "Copy report"}
        </button>
        <button type="button" className="btn ghost" onClick={() => void showReport()}>
          {report === null ? "Show report" : "Refresh report"}
        </button>
        <span role="status" aria-live="polite">
          {copy === "copied" && (
            <span className="inline-ok">
              <IconCheck /> Copied
            </span>
          )}
          {copy === "manual" && <span className="muted">Couldn't copy automatically. The report is selected below: copy it with Ctrl+C or ⌘C.</span>}
          {copy === "error" && <span className="muted">Couldn't build the report. Try again.</span>}
        </span>
      </div>
      {report !== null && (
        <>
          <span id="diagnostics-report-kind" className="sr-only">
            report
          </span>
          <textarea ref={textRef} className="diagnostics-report mono" aria-labelledby="h-diagnostics diagnostics-report-kind" readOnly rows={14} value={report} />
        </>
      )}
    </section>
  );
}
