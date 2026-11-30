# Tavro final completion audit

**Date:** 2026-11-30. **Repo state:** `main` at `e9f68cc`, equal to `origin/main`. Two uncommitted files: `apps/web/e2e/harness/checks.js` and `apps/web/e2e/README.md`.
**Method:** Six independent read-only reviews ran in parallel: spec Parts 1–6, Parts 7–12, Parts 13–23 plus the test suite, security, release and deployment, and architecture. The main session re-checked the highest-impact claims in the code and re-ran the checks. No source, migration or configuration was changed by this audit.
**Status words:** COMPLETE (implemented and adequately verified for what it claims), PARTIAL, NOT BUILT, BLOCKED (a real external restriction), NEEDS INVESTIGATION. "Unit" or "jsdom" means verified only by automated tests without a real browser, database or CLI.

---

## Phase 1 result (2026-11-30, after the audit)

The founder accepted this audit and authorized Phase 1: all local fixes needing no external service, payment, policy change or data transfer. The sections below A–H are the **original audit**, kept as the baseline. This section records what changed since, and only what was verified.

**Fixed, each with a regression test shown failing before the fix:**
- **P0:** P0-3 (false "All clear"), P0-4 (ended sessions keep their identity), P0-5 (mock data can't complete setup).
- **P1:** P1-2 (session writes only on change or every 5 min, coalesced refetches, a bounded `loadKnownSessions`, live sessions no longer cut from a capped list), P1-4 (alert eviction honesty), P1-5 (Integrations card from data), P1-8 (atomic exclusive credential write, data-folder guard, `**/host.json` ignored).
- **P2:** P2-1 through P2-8 and P2-10. Details are in GAP_ANALYSIS "Phase 1".

**Found and fixed during Phase 1:**
- Attention cards lost their keyboard focus ring (CSS specificity). Caught by the corrected e2e focus check.
- After P2-1, running sessions with no activity time sorted last and would be cut first from a capped list (QA High). The list now orders by `updated_at`.
- The deployment runbook told operators to use a data folder that the new guard refuses (security M1). Fixed to `.data/smoke`.
- The credential temp file could follow a planted symlink (security M2). It now uses an exclusive create.

**Security findings now:**
- **Open:**
  - F1 (prefs grant): not fixed, it needs your approval.
  - F2 (plaintext credentials): partly fixed, POSIX permissions and the write path. Windows ACLs and keychain storage are still open.
  - F4 (tokens in localStorage and a report-only CSP): documented, waits on deployment.
  - F5 (pair-host): not fixed, needs execution (Docker or a hosted project).
  - F7, F9, F10, F11, F13: unchanged, Info.
- **Fixed:** F3 (data folder), F6 (doc accuracy), F8 (documented as SECURITY risk 9).
- **F12** (personal email in the public repo): your call.

**Follow-up local work (after Phase 1, same day):**
- **F5 / P1-7, partly:**
  - pair-host now rejects null, non-object and oversized (over 1 KB) bodies with 400/413 instead of crashing.
  - It validates the code alphabet strictly and returns one uniform 400 for every invalid, used or in-progress code; the 409 oracle is gone.
  - Setup errors are caught.
  - Pure validation module, unit-tested. **The function has still never executed** (Deno, Docker). Rate limiting is still open.
- **F2, Windows:**
  - The host.json ACL is cut to the current user's SID (inheritance removed) before the password is written. It fails closed if icacls can't run.
  - Verified on this laptop: a plain file in the same folder grants Authenticated Users Modify; host.json shows only the user.
  - Still plaintext; DPAPI/Keychain later.
- **Performance:**
  - Migration `20261130000001_sessions_list_index.sql` adds `(owner_id, updated_at desc, id)` and drops the redundant `sessions_owner_idx`. Schema version stays 4.
  - The pinned list query now filters `owner_id` explicitly, so Postgres can read the index in order. RLS alone ORs two policies and forces a sort; RLS still decides access.
  - Planner use is shown on PGlite only.

**Verified on 2026-11-30 at the Phase 1 commit:**
- Typecheck and lint pass.
- 1423 tests pass, 1 skipped (POSIX permission test on Windows), across 76 files: `--project unit --project dom --project sql --maxWorkers=2`.
- Build plus `check:dist` pass at 244.7 kB of 270 kB gzip.
- `npm run test:e2e` passes 140/140: headless desktop Chrome, synthetic events, demo data, 360/390/768/1280 px.

**Still not verified:** everything in section D's "Never run" table. That is `test:db`, the real CLI, pairing end to end, devices, keyboard and screen reader, Lighthouse, `npm audit`, served headers and CI.

**Still open locally:**
- **P2-9:** rollback rehearsal. It needs a scratch project.
- **P2-11:** splitting large components. No user value; deferred.
- **QA L4:** a session that ended before a connector restart and then reappears gets no event. Documented in `connector.ts`.
- **CLAUDE.md:** its baseline line still says automated browsers are killed. It needs your approval to change, because it is in the protected section.

**Ratings after Phase 1:**

| Area | Before | Now | Why it moved |
|---|---|---|---|
| Product | 3 | 3 | No change: the real-data path is still gated. |
| Implementation | 6 | **7** | Four of the five P0/P1 bugs found by the audit are fixed. F1 waits on approval. |
| Test confidence | 5 logic / 2 real-world | **6 / 2** | False-pass e2e checks closed, regression tests added. Still nothing on real infrastructure. |
| Security | 5 | 5 | Credential hygiene improved. Isolation is still unverified on the real stack; F1 is open. |
| Mobile | 2 | 2 | Touch fixes are unseen on a device. |
| Production | 1 | 1 | Unchanged. |

**Critical path:** section F decisions 1–5.

---

## A. Executive summary

**Tavro is a well-built demo, not yet a working product.**

**What works:**
- The web app, the domain rules and the database design are substantial and carefully tested at the logic level: 1349 automated tests pass today.
- In demo mode, every journey works: dashboard, sessions, alerts, hosts, setup, settings and diagnostics.

**The core promise has never been delivered to a real user.** That promise is "know what your real Claude Code sessions are doing, and when one needs you".
1. **No real session data path exists.** The Claude Code adapter is disabled (`REAL_ADAPTER_ENABLED = false`, `apps/connector/src/config.ts:24`). It has never run against the real CLI. Its input format (`claude agents --json`) was observed once, by hand, on one version. All test fixtures are synthetic, and the version bounds are placeholders.
2. **Even when enabled, it can't see most of what the product promises.**
   - The CLI reports only `busy` and `idle`. "Needs approval" and "Failed" need Claude Code hooks, which are unbuilt and need your approval to edit `~/.claude/settings.json`. "Completed" is not detectable.
   - Every finished turn maps to "Waiting for you", so real alerts would be noisy.
3. **Nothing is deployed or provisioned:** no Supabase project, no hosting, no CI, no licence. The database security suite (`test:db`, 41 cases) and the pairing Edge Function have **never run**, because Docker is unresponsive on this laptop.
4. **There is no phone access yet.** Alerts exist only while a tab is open, because there is no background push.
5. **This audit found five real bugs** that the test suite misses (section C, P0/P1). They include settings that can never be saved in Supabase mode, and a setup checklist that can claim "Setup complete" on mock data.

**What stops it being finished** is mostly not code. It is:
- a database test environment (Docker or CI);
- your authorization to run the real CLI and to install Claude Code hooks;
- provisioning decisions (Supabase and Cloudflare accounts, a plan, a licence);
- a person with a real phone.

The local code work left is roughly 2–3 cycles. Everything after that is gated.

---

## B. Requirements completion matrix

Evidence paths are relative to the repo root. A "Real?" column marks whether the row holds with **real** data (R), **demo or mock only** (D), or is not applicable (–).

### Part 1–2: vision, structure, navigation
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 1.1 | Know which sessions are working/finished/need you/errored/stopped | PARTIAL | D | `DashboardPage.tsx`, `domain/status.ts` | Real CLI sees only Working/Waiting/Unknown/Ended. Nothing works while the app is closed. |
| 1.2 | Never show outdated info as live | PARTIAL | D | `freshness.ts`, `session-views.ts` | Headline can say "All clear" on a truncated list (bug C-P0-3). |
| 1.2 | Privacy by default | COMPLETE (unit) | – | `alerts.ts:370`, `content-guard.ts`, `claude-code.ts:156` | — |
| 1.2 | Mobile first | PARTIAL | – | `mobile.css`, tab bar | Never on a device. |
| 1.2 | Honest states; unsupported labelled | COMPLETE (jsdom) | D | `SessionPage.tsx:406-434` | Some copy misleading (see the Part 4 and 12 rows). |
| 1.2 | Minimal friction, extensible, local-first, premium | NEEDS INVESTIGATION | – | — | Subjective; not checkable without real use. |
| 2 | Ten product areas | PARTIAL | – | `App.tsx:412-421` routes | No Integrations area. Diagnostics lives inside Settings. |
| 2.1 | Desktop nav, account and connection status | PARTIAL | – | `App.tsx:387-407` | Account status only inside Settings. |
| 2.1 | Mobile compact nav, no horizontal scroll | PARTIAL | – | `mobile.css`; e2e overflow checks at 360/390 | No device or tablet widths. |

### Part 3: dashboard
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 3.1 | Total and per-state counts | COMPLETE (jsdom) | D | `DashboardPage.tsx:229-259`, `dashboard.ts:45` | Approval and Completed are mock-only for real data. |
| 3.1 | Disconnected / source-unavailable counts | COMPLETE (jsdom) | D | `dashboard.ts:252` | — |
| 3.1 | Unread alerts | PARTIAL | D | `DashboardPage.tsx:179` | A link, not a stat. Per device (localStorage). |
| 3.1 | No misleading aggregates | PARTIAL | D | `dashboard.ts:217-231` | `dashboardHeadline` ignores truncation and dropped rows (bug). |
| 3.2 | Card fields (name, provider, project, host, state, activity) | PARTIAL | D | `DashboardPage.tsx:509-566` | Title falls back to the raw `external_id`. A working session's "last activity" is the poll time (`claude-code.ts:151`). |
| 3.2 | Last successful source update | PARTIAL | D | `freshness.ts:100-139` | A derived upper bound; labelled as such only in a tooltip. |
| 3.2 | No absolute paths / home names | COMPLETE (unit) | – | `claude-code.ts:218` | The folder name still leaves the machine (by design, needs IT clearance). |
| 3.3 | State filter chips; filters compose; invalid params ignored | COMPLETE (jsdom) | D | `dashboard.ts:110-181` | — |
| 3.3 | Host/provider/project/recent-activity filters | PARTIAL | D | `DashboardPage.tsx:306-357` | No recent-activity filter. |
| 3.3 | Filters persist; Back/Forward predictable | PARTIAL | D | `dashboard.ts:280` | Persist only through Back; the "Sessions" tab resets them. Real history checked only by synthetic e2e. |
| 3.4 | Five sorts, deterministic | COMPLETE (unit) | – | `sessions.ts:96-137` | — |
| 3.5 | Empty, loading, error, partial, offline, source-unavailable, auth-expired states | COMPLETE (jsdom) | D | `DashboardPage.tsx:186-438`, `partial-data.dom.test.tsx` | Real outages and real token expiry never exercised. |
| 3.5 | Demo clearly identified | COMPLETE | D | DemoTag on card, detail and alert | — |

### Part 4: session management
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 4.1 | Seven states; state separate from source health; failed read ≠ completed | COMPLETE (unit) | D | `status.ts:10-22`, `connector.ts:166-181` | Real adapter yields 4 of 7. |
| 4.2 | Transition rules, no duplicates, out-of-order, missing vs negative evidence | COMPLETE (unit) | D | `transitions.ts`, 49-pair table test | DB ordering guard verified at SQL level only. |
| 4.2 | No false transitions after sleep | PARTIAL | D | D-024, `sleep-resume.test.ts` ×3 | Synthetic clocks. A sleep under 90 s can still give a disconnect/reconnect pair. |
| 4.2 | Recover after connector restart | PARTIAL | D | `connector.ts:198` | Never against a real database. `loadKnownSessions` has no limit. |
| 4.3 | Detail: identity, health, last update, history, related alerts | COMPLETE (jsdom) | D | `SessionPage.tsx:198-609` | Related alerts are per device, created only while open. |
| 4.3 | No transcripts / prompt contents | PARTIAL | – | `SessionPage.tsx:300-338` gated by `read_messages` | A transcript UI exists behind a capability; D-022 pending. |
| 4.4 | View details, open alerts, filter by host/provider, dismiss | COMPLETE (jsdom) | D | `SessionPage.tsx:179-403` | "Dismiss" deletes the alert (no dismissed state). |
| 4.4 | Navigate to the local environment where safe | NOT BUILT | – | text only, `SessionPage.tsx:355` | Optional ("where safely supported"). |
| 4.4 | No remote commands | COMPLETE | – | `capabilities.ts:70-75`; DB check | — |

### Part 5: alerts
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 5.1 | Alerts from genuine transitions | PARTIAL | D | `alerts.ts:157-251`, `alerts-context.tsx` | Only while a tab is open; a reload re-baselines, so missed events are never raised. |
| 5.2 | Input required / approval / completed | PARTIAL | D | `alerts.ts:13-21` | Real CLI produces only "input required", and it fires on every finished turn. |
| 5.2 | Session disconnected | PARTIAL | D | host-level `host_disconnected` | No per-session alert. |
| 5.2 | Source unavailable, recovered | COMPLETE (unit) | D | `alerts.ts:184-193` | — |
| 5.2 | Important connector error | NOT BUILT | – | — | Auth failure or a stale connector shows only as "disconnected". |
| 5.3 | Alert lifecycle fields; per-user | COMPLETE (unit) | – | `alerts.ts:23-37`, `alert-store.ts:196` | — |
| 5.4 | Dedupe, multi-tab, sleep, user isolation | PARTIAL | D | `alert-store.ts`, `alerts.dom.test.tsx` | Tabs are synthetic (jsdom with shared fake storage). |
| 5.4 | Never lose new alerts at capacity | PARTIAL | – | `alerts.ts:261-281` (cap 50) | Oldest, including unread, are evicted silently. A batch over 50 drops new ones. |
| 5.5 | Notification centre | COMPLETE (jsdom) | D | `AlertsPage.tsx` | The "N total" count is capped at 50 with no notice. Host alerts link to the list, not the host. |
| 5.6 | System notifications: opt-in, permission handling, generic, honest about foreground-only | COMPLETE (jsdom) | – | `system-notifications*.ts(x)` | Never in a real browser or device. |
| 5.7 | Per-category prefs, grouping | COMPLETE (unit) | D | `alert-bursts.ts` | Prefs cannot be saved in Supabase mode (bug F1). |
| 5.7 | Push, quiet hours, delivery diagnostics | BLOCKED | – | — | Needs a push architecture plus cloud and IT approval. |

### Part 6: hosts
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 6.1 | Name, state, heartbeat, activity, count, version | COMPLETE (jsdom) | D | `HostsPage.tsx:105-138` | No provider shown per host. |
| 6.2 | Connected, disconnected, source not responding; never "online" from last-known | COMPLETE (unit) | D | `hosts.ts`, `session-views.ts:53` | — |
| 6.2 | Connecting | NOT BUILT | – | — | Covered only by "never connected". |
| 6.2 | Authentication required | NOT BUILT (UI) | – | `connector.ts:156` is connector-local only | The web shows a refused connector as "disconnected". |
| 6.3 | Host detail, diagnostics, recovery | PARTIAL | D | `HostPage.tsx` | No "recovered at" history. |
| 6.4 | Multiple hosts, independent health, isolation | PARTIAL | D | SQL-level tests | RLS never on real Postgres. No test with two real connectors. |

### Part 7–8: Claude Code integration, future providers
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 7.1 | Provider abstraction; UI never sees raw CLI output | COMPLETE | – | `connector/src/types.ts:27`, `claude-code.ts` | — |
| 7.2 | Read `claude agents --json` | PARTIAL | — | `claude-code-process.ts:410` | Never run against the real CLI. |
| 7.2 | Verify real CLI behaviour and schema | BLOCKED | — | INTEGRATIONS.md checklist (11 steps, unrun) | Needs your approval plus `test:db`. |
| 7.2 | Version differences | PARTIAL | — | `claude-code-version.ts:11` "UNVERIFIED" | Bounds are guesses. |
| 7.2 | Missing CLI, permissions | PARTIAL | — | `resolveOnPath`, `batch_shim` | **Windows npm installs give `claude.cmd`, which is refused, and `MC_CLAUDE_PATH` is not wired.** Likely breaks on this exact laptop. |
| 7.2 | Timeout, malformed, unreadable, interrupted | COMPLETE (unit) | — | `claude-code-process.ts`, `claude-code.ts` | Synthetic only. |
| 7.2 | Partial results | PARTIAL | — | `claude-code.ts:136` fails the whole read | One bad entry freezes every session. Decide once the real format is known. |
| 7.3 | No paths, home names, raw output, transcripts, credentials | COMPLETE (unit) | — | `claude-code.ts:218,271`, allow-listed child env | Env allow-list adequacy unverified. Host password is plaintext on disk (F2). |
| 7.4 | Health distinctions (CLI missing/timeout/invalid…) reach the UI | COMPLETE (unit) | D | schema v4, `source-failure.ts` | Connector-process crash can't self-report (shows as host offline). |
| 7.5 | Real adapter disabled until 7 gates pass | COMPLETE (the control) | — | `config.ts:24`, `cli.ts:77` | Gates: security review PARTIAL; CLI compat, identity, isolation, DB tests all BLOCKED. |
| 7.5 | No remote-control relay | COMPLETE | — | read-only capabilities, DB check | — |
| 8 | Extensible providers; never claim support before verified | COMPLETE | — | `domain/capabilities.ts` | Only mock and claude-code have code (by design). |

### Part 9–10: authentication, data, sync
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 9.1 | Sign-in, errors, expiry, sign-out, restoration | COMPLETE (jsdom + real supabase-js on stubbed fetch) | — | `supabase-api.ts`, `App.tsx:125-176`, `auth.dom.test.tsx` | Real GoTrue never ran. No password reset (BYOS by design). |
| 9.1 | Account switching | PARTIAL | — | `asUser` pinning | No switcher; it's sign-out/sign-in. |
| 9.2 | No cross-account alerts, prefs, sessions, stale data | COMPLETE (client, jsdom) / PARTIAL (server) | — | `alert-store`, `local-data.ts`, `pinnedToken` | Server side is PGlite only. |
| 9.2 | Never trust client user ids | COMPLETE (SQL level) | — | `owner_uid()` fails closed | Real JWTs unverified. |
| 9.3 | Lifecycle tests incl. multi-tab, network interruption | PARTIAL | — | `auth.dom.test.tsx` | Tabs and network synthetic. |
| 10.1 | Layered architecture | COMPLETE | — | workspaces; lint-enforced domain | — |
| 10.2 | Store nothing unnecessary; define what's persisted | PARTIAL | — | schema v1; PrivacyCard | **No retention**: tables grow forever, manual purge only. |
| 10.3 | Never overwrite newer with stale; stable ids; dedupe | COMPLETE (SQL level) | — | migration `20261103000001`, unique keys | The PostgREST upsert path (the one actually used) never ran. |
| 10.3 | — | **Bug** | — | `connector.ts:276-292` | An ended session's upsert nulls `title`, `project_label`, `started_at` and `capabilities` (C-P0-4). |
| 10.4 | DB review; ownership; cross-user tests | PARTIAL | — | 79 PGlite tests | `rls.test.ts` (41 cases) **never run**. |
| 10.4 | Migration rollback or recovery | NOT BUILT | — | forward-only migrations | No down-migrations, no rehearsed recovery. |

### Part 11–12: onboarding, settings
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 11.1 | Explains purpose, data collected, local vs remote, unavailable features | COMPLETE (jsdom) | — | `SetupPage.tsx:73-100` | "How sessions are discovered" and "available integrations" are thin. |
| 11.2 | Account, notifications and verification steps | COMPLETE (jsdom) | D | `setup-checklist.ts` | — |
| 11.2 | Install and configure the connector | NOT BUILT | — | `.env.example` and docs only | Needs a repo clone and `npm`: no package, installer, autostart or updates. |
| 11.2 / 11.3 | Seeing the first session; never pretend success | **PARTIAL (bug)** | — | `setup-checklist.ts` never reads `is_demo` | Mock-provider rows in a real backend give "Setup complete" (C-P0-5). |
| 11.3 | CLI missing, auth required, connector silent, bad config | COMPLETE (unit) | D | `source-failure.ts` | Reachable only with a real provider. No Node/OS check in the connector. |
| 12 | Account card | PARTIAL | — | `settings-sections.tsx:43-134` | No change-password. |
| 12 | Notification categories | PARTIAL | — | `SettingsPage.tsx:98` | **Cannot be saved in Supabase mode (F1).** Approval, Completed and Failed toggles do nothing for real sessions. |
| 12 | Integrations card | PARTIAL (misleading) | — | `settings-sections.tsx:289-294` | "Active source: Connector mock provider" and the capability text are hardcoded. |
| 12 | Appearance, privacy, local data, application, diagnostics | COMPLETE (jsdom) | — | ThemeCard, PrivacyCard, DiagnosticsCard | "Retention is up to you" has no tool. |
| 12 | Quiet hours | BLOCKED | — | — | Needs push. |

### Part 13–14: design, accessibility, PWA
| Ref | Requirement | Status | Real? | Evidence | Remaining |
|---|---|---|---|---|---|
| 13.1 | Dark-first visual language | PARTIAL | — | `theme.ts:23` defaults to **System** | Record a decision or default to dark. Never seen rendered on a device. |
| 13.2 | Phones, tablets, desktops; no overflow; touch targets | PARTIAL | — | e2e 360/390 px only | Tablet and desktop widths unchecked. Sticky hover and iOS tap highlight not fixed. |
| 13.3 | Keyboard, focus, names, announcements, contrast | PARTIAL | — | jsdom axe (contrast disabled); `contrast.test.ts` token table | No keyboard or screen-reader pass. The e2e focus and name checks have false-pass holes (D1, D2). |
| 13.3 | Reduced motion | PARTIAL | — | `styles.css:345,423,574` | **No test.** |
| 13.4 | Feedback, no silent failure | COMPLETE (jsdom) | — | Save/Saved, announcements | — |
| 14.1 | Manifest, icons, theme colour, install guidance | COMPLETE (static) | — | `manifest.webmanifest`, icons, `check-dist` | — |
| 14.1 | Installability / correct launch | BLOCKED | — | — | Needs an HTTPS deployment and a device. |
| 14.2 | Offline indication; no stale-as-live | COMPLETE (jsdom) | — | `offline-banner.tsx` | Cold offline launch shows the browser's error page (no service worker, by decision D-011). |
| 14.3 | Android, iOS, permissions, foreground notifications | BLOCKED | — | — | Real devices. |
| 14.4 | Expo only with genuine need | COMPLETE (decision) | — | — | No Expo code exists. |

### Part 15–19, 21: security, reliability, performance, testing, readiness, acceptance
| Ref | Requirement | Status | Evidence | Remaining |
|---|---|---|---|---|
| 15.1 | Least privilege, isolation, secure defaults, safe errors | PARTIAL | RLS on all 7 tables; column grants | Real-stack verification blocked. F1 grant bug. |
| 15.2 | Never expose secrets, paths, transcripts | COMPLETE (unit) | `check-dist`, diagnostics allowlist, D-025 | Pattern-based secret scan. |
| 15.3 | Dependency review | BLOCKED | licence inventory only | `npm audit` needs your approval. |
| 15.3 | Network/build/deploy config | PARTIAL | `_headers` template; CSP Report-Only | Never served. |
| 15.4 | No bypasses | COMPLETE | `run.mjs` flag set, adapter off | — |
| 16 | Sleep, network loss, DB paused, auth expiry, tabs, timeouts, backoff | PARTIAL / COMPLETE (unit) | D-019, D-020, D-024 | All synthetic. Crash between upsert and event insert loses an event. |
| 17 | Lazy loading, small bundles | COMPLETE | `check:dist` 242.7/270 kB gzip (2026-11-12) | — |
| 17 | Fast load, stable memory | NEEDS INVESTIGATION | — | Never measured (no Lighthouse, no profiling). |
| 17 | Minimal network activity | PARTIAL | — | **Every live session is re-upserted every 5 s even when unchanged.** Each change triggers a 500-row refetch per open tab. About 4 live sessions would exhaust the Supabase Free Realtime quota. |
| 18.1–18.2 | Unit and component tests | COMPLETE | 17 domain files, 22 jsdom files | — |
| 18.3 | Integration tests | PARTIAL | stubbed fetch, PGlite, memory transport | No real persistence or real tabs. |
| 18.4 | Security / DB policy tests | PARTIAL | PGlite | `rls.test.ts` never run. `pair-host` has zero executed tests. |
| 18.5 | Browser and device tests | PARTIAL | e2e harness: see section D | Synthetic, headless desktop Chrome, demo only. No device. |
| 19 | Product, security, reliability, UX, release readiness | PARTIAL / BLOCKED | — | No licence. Nothing deployed. Status vocabulary in GAP_ANALYSIS diverges from Part 19's labels. |
| 21.1 | Purpose understandable | COMPLETE | SetupPage | — |
| 21.2 | Onboarding completable | PARTIAL (demo only) | — | Real pairing never ran. |
| 21.3–21.5 | Hosts/sessions correct, accurate state, attention identifiable | PARTIAL (demo only) | — | Real attention states not observable. |
| 21.6–21.8 | Alerts reliable, read/dismiss, prefs work | PARTIAL | — | Only while open. Prefs save broken in Supabase mode. |
| 21.9 | No cross-account leaks | PARTIAL | — | Server side PGlite only. |
| 21.10 | Connector failures honest | PARTIAL | — | Never with a real CLI or database. |
| 21.11 | Mobile and desktop layouts | PARTIAL | — | Headless 360/390 only. |
| 21.12 | Errors recoverable | COMPLETE (jsdom + e2e chunk failure) | — | — |
| 21.13 | Core accessibility | PARTIAL | — | No keyboard, screen-reader or reduced-motion test. |
| 21.14–21.16 | Functionality tested; integration security verified; release documented and verified | PARTIAL / BLOCKED | — | `test:db` never run. Release documented, never executed. |
| 22–23 | Process: gap analysis, continuation, escalation | PARTIAL | `GAP_ANALYSIS.md` | 18 days stale; e2e statements contradict the uncommitted harness. |

---

## C. Remaining implementation backlog

Complexity: S = under a day, M = 1–3 days, L = more than 3 days or gated.

### P0: wrong behaviour today, or blocks any real use
| ID | Work | Files | Depends on | Acceptance criteria | Size |
|---|---|---|---|---|---|
| P0-1 | **Fix notification-prefs save in Supabase mode (F1).** PostgREST upsert updates `owner_id`, but UPDATE isn't granted on it, so every save fails with 42501. | new migration (`grant update (owner_id)`), `supabase/sql-tests/migrations.test.ts`, `supabase/tests/rls.test.ts` | **Your approval: it is a DB grant** | PostgREST-shaped upsert passes at SQL level for first and repeat save. Cross-owner still refused. `rls.test.ts` gains an `.upsert()` case. | S |
| P0-2 | **Run the database security gate** (`test:db`, `db:reset`, `db:lint`). | `supabase/tests/rls.test.ts`, docs/DB_TESTING.md | Docker working, or CI (your decision) | 41+ cases pass on real Supabase at a recorded SHA. Result recorded in QUALITY.md. | M (gated) |
| P0-3 | **Dashboard headline must not say "All clear" when the list is truncated or rows were dropped.** | `packages/domain/src/dashboard.ts:217`, `DashboardPage.tsx`, `dashboard-headline.test.ts` | — | A truncated or dropped-row list never yields "All clear"/"Nothing needs you". Tests cover both. | S |
| P0-4 | **Ended sessions keep their title, project and start time.** The ended upsert sends nulls that overwrite them. | `apps/connector/src/connector.ts:276-292`, `transports/memory.ts`, connector tests | — | After a session ends, title, project label, started_at and capabilities are unchanged. The memory transport merges like PostgREST, so the test would have caught it. | S |
| P0-5 | **Setup must not claim success on mock or demo data in a real backend.** | `packages/domain/src/setup-checklist.ts`, `SetupChecklistPage.dom.test.tsx` | — | `is_demo` sessions never satisfy "first session" or "Setup complete" outside demo mode, and the step explains why. Tested. | S |
| P0-6 | **Verify the real Claude Code CLI** (the INTEGRATIONS.md live checklist): output shape, `--version`, auth wording, env allow-list, identity across resume, interactive sessions listed, empty list. Then wire `MC_CLAUDE_PATH` so a Windows `claude.exe` can be used (`.cmd` shims are refused). | `apps/connector/src/providers/*`, `config.ts`, INTEGRATIONS.md | **Your approval to run the CLI**; P0-2 | A committed, scrubbed fixture from a real run. Version bounds set from evidence. Adapter reads real sessions on this laptop. | M (gated) |
| P0-7 | **Enable the real adapter** (`REAL_ADAPTER_ENABLED`) once its 7 gates pass. | `apps/connector/src/config.ts` | P0-2, P0-6, security sign-off | All SECURITY.md "before real data" items done and recorded. | S (gated) |

### P1: needed for the product to keep its promise
| ID | Work | Files | Depends on | Acceptance criteria | Size |
|---|---|---|---|---|---|
| P1-1 | **Attention states from the real CLI.** Design and build hook-based events (Notification/permission_prompt, StopFailure) for "Needs approval" and "Failed". Decide what `idle` means, so not every finished turn is "Waiting for you". | connector providers, contracts `StatusSource "hook"`, INTEGRATIONS.md | **Your approval to edit `~/.claude/settings.json`**; P0-6 | Real approval and failure states appear within one poll. An idle-after-turn session is not an alert unless it truly waits. | L (gated) |
| P1-2 | **Stop write amplification.** Skip the session upsert when nothing changed, and debounce or narrow the Realtime-triggered refetch. | `connector.ts:242-264`, `apps/web/src/api-context.tsx:104` | — | A steady session causes no UPDATE per poll. A Realtime burst causes at most one refetch per window. Budget documented against Free-tier quotas. | M |
| P1-3 | **Host "authentication required" state and an "important connector error" alert** (spec 5.2, 6.2). | contracts, heartbeat or a new signal, `alerts.ts`, HostPage | DB change (schema v5) | A refused or revoked connector shows "Authentication required" with guidance, not just "Disconnected". An alert fires once. | M |
| P1-4 | **Alert capacity honesty.** Indicate when older alerts were evicted, and never drop new alerts in a large batch. | `packages/domain/src/alerts.ts:261-281`, `AlertsPage.tsx` | — | Eviction is visible. A batch over 50 keeps all new ones up to the cap, with a notice. | S |
| P1-5 | **Replace hardcoded Integrations card text** with provider data and host-derived state. | `settings-sections.tsx:289-294`, `domain/capabilities.ts` | — | No string claims a source that isn't the actual one. | S |
| P1-6 | **Retention.** A purge tool or scheduled job for old sessions and events, and for revoked hosts' auth users. Bound `loadKnownSessions`. | supabase (function or migration), `transports/supabase.ts:94` | Your decision on a retention period | Data older than the chosen window is removable from the app or an automated job. The connector load is bounded. | M |
| P1-7 | **pair-host hardening.** Reject a non-object body (now a 500), cap body size, return one uniform failure response, handle an existing login on re-pair (409). Executed tests in Deno or `test:db`. | `supabase/functions/pair-host/index.ts`, `rls.test.ts` | P0-2 for execution | Function tests run and pass. Malformed bodies get 400. | S–M |
| P1-8 | **Credential hygiene.** chmod after write (or temp file plus rename). Ignore `**/host.json` everywhere. Refuse an in-repo `MC_DATA_DIR`. Later: OS keychain or DPAPI. | `apps/connector/src/credentials.ts`, `config.ts`, `.gitignore` | — | Re-pair narrows permissions. A host file can't land in a tracked path. | S |
| P1-9 | **Connector distribution.** A documented or packaged install for a non-developer: per-OS autostart, update procedure, Node check. | apps/connector, README, docs | Your decision on packaging or publishing | A fresh laptop goes from nothing to a paired, running connector by following one page. | M–L |
| P1-10 | **Licence.** | `LICENSE` | **Your decision** | Licence file committed. | S |

### P2: quality and honesty fixes
| ID | Work | Files | Acceptance criteria | Size |
|---|---|---|---|---|
| P2-1 | Working-session "last activity" must not be fabricated as "now". Use a real timestamp or show "unknown". | `claude-code.ts:151-157` | A stuck working session doesn't look active. | S |
| P2-2 | Don't show the raw `external_id` as a title. Use a generated label. | `DashboardPage.tsx:541`, `SessionPage.tsx:203` | No raw ids on cards. | S |
| P2-3 | Copy fixes: Alerts empty state and Settings toggles promise approval/completed/failed for real sessions; "Live status updates: Not available"; "Remote control: Allowed" without "Tavro still sends nothing". | AlertsPage, SettingsPage, SessionPage, HostsPage | Copy matches real capabilities. | S |
| P2-4 | Host alerts should link to the host page. The "Sessions" tab should keep filters. | `alerts-context.tsx:75`, `App.tsx:317` | — | S |
| P2-5 | e2e harness defects: focus-ring false pass (D1), select/search name exemption (D2). Add tablet and desktop widths. Commit the harness with a captured run log. | `apps/web/e2e/harness/checks.js` | Removing a focus style fails the check. An unlabeled select fails. | S |
| P2-6 | Reduced-motion test. Dark-first default decision. | styles, `theme.ts`, tests | — | S |
| P2-7 | Load-sensitive tests: warm the first jsdom test per file in a hook; relax wall-clock asserts in `claude-code-process.test.ts` to ceilings, not tight bounds. | test files | `npm run check` passes on a busy laptop without raising ceilings. | S |
| P2-8 | Doc drift: INTEGRATIONS.md ("Not wired yet" is false), DEPLOYMENT.md:52 (title is not verbatim), SECURITY.md:76 (`session_messages` has no `is_demo`), GAP_ANALYSIS vocabulary and e2e statements, QUALITY e2e row. | docs | Docs match code. | S |
| P2-9 | Rollback plan for migrations (down scripts or a rehearsed restore). | supabase, DEPLOYMENT.md | Recovery rehearsed on a scratch project. | M |
| P2-10 | Mobile leftovers: sticky hover after tap, iOS tap highlight. | CSS | — | S |
| P2-11 | Split the largest components (SessionPage 609 lines, DashboardPage 588, settings-sections 492). | apps/web | No behaviour change. | M |

### P3: later, optional or future
- Background push and quiet hours (needs an architecture plus cloud and IT approval).
- A "Connecting" host state.
- A recent-activity filter.
- A deep link to the local environment.
- Other providers.
- An Expo app.
- Cross-device read state for alerts.

---

## D. Verification backlog

### Actually run during this audit (2026-11-30)
| Check | Result |
|---|---|
| `npm run typecheck` | Pass |
| `npm run lint` | Pass |
| `vitest` unit + dom + sql projects (`--maxWorkers=2`, because the laptop was at 100% CPU with 4 GB free) | **71 files, 1349/1349 pass** |
| `vitest --project sql` (security reviewer) | 79/79 pass |
| F1 reproduction (PGlite scripts in the session scratchpad) | Reproduced 42501 on a PostgREST-shaped upsert |
| `npm run test:e2e` (headless Chrome, demo, synthetic events) | **85/85 pass**, with the uncommitted harness. The log is saved outside the repo; the harness has holes D1 and D2 (P2-5). |

`npm run check` as one command did **not** pass on this laptop earlier: it timed out, then ran out of memory under heavy load from unrelated processes. The same tests pass with 2 workers. This is load sensitivity (P2-7), not a code failure.

### Never run
| Check | Blocker | Proves |
|---|---|---|
| `npm run test:db` (`rls.test.ts`, 41 cases) | Docker unresponsive | RLS, grants and Realtime on real Supabase |
| `npm run db:reset`, `db:lint` | Docker | Migrations apply; security advisors |
| `pair-host` Edge Function, any execution | Docker or a hosted project | Pairing works at all |
| Real `claude agents --json` / `claude --version` | Your approval (7.2) | The adapter's input contract |
| Pairing and revocation end to end | Docker plus a connector | The primary onboarding journey |
| Real browser with real input: keyboard, screen reader (NVDA/VoiceOver) | Manual | Accessibility |
| Android and iOS: install, notifications, offline, safe areas, CSP | Device, HTTPS deployment, a Mac for iOS CSP | Mobile readiness |
| Lighthouse or real-network load; memory profiling | Browser and deployment | Performance claims |
| `npm audit` | Your approval (sends the dependency list to npm) | Known CVEs |
| CSP and `_headers` served | Deployment | Header policy works |
| CI on GitHub | Your approval to activate | Gates on every push |

### What the passing tests do NOT prove
- **PGlite SQL tests are not `test:db`:** they run behind a hand-written shim without PostgREST, GoTrue or Realtime.
- **"Integration" tests use stubbed fetch, fake auth buses and in-memory transports.** The memory transport replaced whole rows, which hid bug P0-4.
- **The e2e harness is headless desktop Chrome with synthetic events on demo data.** At most it is "browser-verified (synthetic)", never "device verified".

---

## E. Security and privacy findings

No Critical or High findings. The baseline holds: adapter disabled, no command channel, no relay, no service worker or push, transcripts loopback-only and DB-gated, publishable key only.

| ID | Sev | Finding | Mitigation | Documented before? |
|---|---|---|---|---|
| F1 | Medium | Notification-prefs upsert always fails in Supabase mode (missing `UPDATE (owner_id)` grant). Fails closed, no isolation impact. | P0-1 | No |
| F2 | Low | Host password stored as plaintext JSON. `mode 0o600` applies only on create and does nothing on Windows. | P1-8; OS keychain later | Partly (SECURITY gap 2) |
| F3 | Low | `MC_DATA_DIR` can place `host.json` in a tracked path of a public repo. | P1-8 | No |
| F4 | Low | Sign-in tokens in localStorage, and the CSP starts report-only, so any XSS gives account takeover, including pairing an attacker's host. No XSS sink found. | Enforce CSP per DEPLOYMENT step 10; note the residual risk | Partly |
| F5 | Low | `pair-host` is unauthenticated with no rate or size limit. A `null` body gives an unhandled 500. | P1-7 | Rate limit only (gap 5) |
| F6 | Low | Docs overstate what leaves the machine (DEPLOYMENT.md:52 says the title is "verbatim"; the code generates it) and misstate SECURITY.md:76. Could mislead an IT review. | P2-8 | No |
| F7 | Info | Project folder names will leave the machine once enabled. | IT clearance (gap 6) | Yes |
| F8 | Info | The transcript "local database" rule trusts loopback, which an SSH tunnel defeats. The DB gate is the second control. | Document | No |
| F9 | Info | The pairing command is copied to the clipboard (OS history or sync). Codes are 10-min, single-use. | Accept | No |
| F10 | Info | Revoked hosts keep a usable Auth login (no data access). | Cleanup function (gap 4) | Yes |
| F11 | Info | Sign-out doesn't remove PKCE slots (swept later; password flow). | Accept | No |
| F12 | Info | Your personal email is in the public repo (CLAUDE.md, DECISIONS.md D-010, commit metadata). The docs describe corporate controls publicly. | Your call | No |
| F13 | Info | The Edge Function's transitive deps are unpinned (no `deno.lock`). The connector runs via the dev dependency `tsx`. No CVE check run. | Add `deno.lock`; `npm audit` with approval | Partly |

**Before real data, item by item (SECURITY.md):**
1. `db:reset` clean: NOT DONE.
2. `test:db` passes: NOT DONE. It also needs an F1 case.
3. `db:lint` clean: NOT DONE.
4. Pairing and revocation end to end: NOT DONE.
5. Adapter reviewed: PARTIAL, by code reading only.

---

## F. External blockers and founder decisions

Only items that genuinely need you:
1. **Database test environment:** an approved Docker machine, or GitHub Actions (DB_TESTING options A/B/C). Unblocks P0-2, P0-6, P0-7 and P1-7.
2. **Approve the F1 migration** (a new column grant).
3. **Run the real Claude Code CLI** on this laptop (the INTEGRATIONS live checklist), and may `connector doctor` run?
4. **Claude Code hooks:** may Tavro add hooks to `~/.claude/settings.json` for approval and failure events? Without them "Needs approval" can never work.
5. **IT and Claude-admin clearance** for project folder names and session metadata leaving the laptop for a cloud database.
6. **Provisioning:** a Supabase project (Free has no backups, pauses when idle, 1-day logs; Pro is $25/month) and Cloudflare Pages (`*.pages.dev`, or a paid domain). Enable MFA on both accounts.
7. **Licence**, since the public repo is currently all-rights-reserved.
8. **`npm audit`** (sends the dependency list to the npm registry).
9. **Retention period** for sessions and events.
10. **Connector distribution:** stay with git clone plus npm, or publish or package it.
11. **Background push stance:** accept foreground-only alerts (Android Chrome can't show page notifications without a service worker), or approve a push architecture.
12. **Device testing:** someone with a real Android phone, an iPhone and a Mac runs DEPLOYMENT step 9.
13. **Push and tag** a release.
14. Optional: the personal email in the public repo (F12).

---

## G. Recommended execution sequence

1. **Local fixes now, no approval needed (1 cycle):**
   - P0-3 (headline), P0-4 (ended sessions), P0-5 (setup on mock data);
   - P1-2 (write amplification), P1-4 (alert capacity), P1-5 (Integrations text), P1-8 (credentials);
   - all of P2, which includes committing the e2e harness with a captured log.
2. **With your approval of the grant:** P0-1, the F1 migration, with SQL-level tests.
3. **Unblock the database (your decision 1):**
   - run `test:db`, `db:reset` and `db:lint`;
   - fix what they find;
   - P1-7, pair-host executed tests.
4. **Real CLI (decision 3):**
   - P0-6 live checklist, `MC_CLAUDE_PATH`, fixtures from evidence;
   - then decision 4 and P1-1 (hooks for real attention states);
   - P0-7, enable the adapter behind its gates.
5. **Product gaps:** P1-3 (auth-required state, connector-error alert, schema v5), P1-6 (retention, decision 9), P1-9 (connector install, decision 10).
6. **Provision and deploy (decisions 5–7, 13):** DEPLOYMENT steps 0–11, CSP enforcement, then CI.
7. **Device and real-browser verification (decision 12):**
   - keyboard and screen-reader pass;
   - Android and iOS install, notifications and offline;
   - Lighthouse.
8. **Release:** walk the QUALITY.md M9 checklist with real results, tag it, and have one real user run it for a week.

---

## H. Final readiness assessment

| Area | Rating (0–10) | Why |
|---|---|---|
| Product completeness | **3** | The demo experience is complete. The core promise (real sessions, real attention, on a phone) is undelivered: no real data path, attention states undetectable, alerts only while open, no phone access. |
| Implementation completeness | **6** | Most local code exists and is careful. Missing: the real-data path, hooks, retention, connector distribution and the connector-error and auth states. Five real bugs (P0-1, P0-3, P0-4, P0-5 and the write amplification). |
| Test confidence | **5 for logic, 2 for real-world** | 1349 passing unit, jsdom and PGlite tests cover the rules well. Zero tests have run against real Supabase, the real CLI, a real device or real input. Known false-pass and load-sensitive tests. |
| Security confidence | **5** | The design and code review are strong, with no High findings. Isolation has never been verified on the real stack, the pairing function has never run, the CSP has never been served, and one Medium grant bug exists. |
| Mobile readiness | **2** | The code is responsive and safe-area aware, but has never been seen on a phone. No install, no background notifications, no offline cold start. |
| Production readiness | **1** | Nothing is provisioned, deployed or licensed. The database gate has never run. CI is inactive. The real adapter is off. |

**Bottom line:** Tavro is a strong foundation and an honest demo. To become a product it needs about one more local cycle of bug fixes, then your decisions 1–5. Those decisions, not code, are the critical path.
