# Part 8 — Frontend, UX & Ops

Research date: 2026-11-30. Scope: deep web research on agentic AI frontend/UX patterns, SSE streaming infrastructure for agent UIs, reconnection/resumption, backpressure, approval & interrupt UX, plan-as-interface-object, activity streams, confidence signaling, and observability for the frontend — evaluated against the Agent Village codebase (zero-dependency Node 20+, `public/app.js` SSE client, `public/index.html` shell + sidebar + transcript + composer + palette, `public/styles.css` dark theme CSS variables, `server.mjs` `streamRun()` SSE emit path, `POST /api/conversations/:id/chat`, `GET /api/providers`/`/api/providers/health`, `GET /api/skills`, `GET /api/chronicle`, `GET /api/wants`, `POST /api/godmode`, `GET /api/town/stats`, `POST /api/town/tick`, `lib/telemetry.mjs` 9 spans/14 faults, `lib/budget.mjs` cost caps, `lib/metrics.mjs` counters + p50/p95/p99, `lib/chronicle.mjs`, `lib/wants.mjs`, `lib/town.mjs`, `lib/godmode.mjs`, `lib/agents.mjs`, `lib/archivist.mjs`, `lib/security.mjs`, `lib/skills.mjs`, `bin/cli.mjs`).

Every candidate names a primary source URL. "Maps to" uses real repo paths. Effort = S/M/L. Risk flags dependency weight, license, immaturity. Dead/hype projects are called out explicitly in the Rejected list.

Repo files referenced throughout:
- `public/app.js` — SSE client (`sseStream`), phase/memory/skills/scout/planner/security/tool/verification/critique/revision/archive/budget/error events, command palette (⌘K), town/god-mode/wants panel, zero frontend framework.
- `public/index.html` — shell: sidebar (conversations, agents, town stats, god buttons, wants, chronicle link), main (topbar, transcript, composer, status).
- `public/styles.css` — dark theme CSS variables (`--bg`, `--panel`, `--line`, `--fg`, `--muted`, `--accent`, `--ok`, `--warn`, `--err`), grid layout, chips, streaming cursor, palette dialog.
- `server.mjs` — `streamRun()` (line ~610) emits SSE frames; `POST /api/conversations/:id/chat` (line ~560); `GET /api/providers` + `/api/providers/health`; `GET /api/skills`; `GET /api/chronicle`; town/wants/god-mode routes; `beginDrain()` graceful shutdown; rate limiting + token auth.
- `lib/telemetry.mjs` — 9 span kinds, 14 fault types, `blindSpots()`.
- `lib/budget.mjs` — cost/token/latency/node/tool/llm caps with `spend()`/`check()`/`snapshot()`.
- `lib/metrics.mjs` — counters + p50/p95/p99 latency.
- `lib/chronicle.mjs`, `lib/wants.mjs`, `lib/town.mjs`, `lib/godmode.mjs` — world/event layer exposed to UI.
- `lib/agents.mjs` — 8-role agent genome.
- `lib/archivist.mjs` — guarded memory ledger.
- `lib/security.mjs` — verdicts allow/require_approval/deny/quarantine.
- `lib/skills.mjs` — SKILL.md loader + ranking.
- `bin/cli.mjs` — CLI consumer of SSE runs.
- `eval/golden.json`, `eval/run.mjs`, `eval/adversarial.json`, `eval/adversarial.mjs`.

---

## Executive summary — top 5

1. **The frontend already streams 16+ event types but surfaces them as an undifferentiated chip stream.** Research (Smashing Magazine Feb 2026, Setproduct Sep 2026, inference.sh Jan 2026) converges on the same UX contract for agentic AI: *plan before act*, *progress you can trust*, *interrupt and undo*, *confidence/uncertainty signaling*, and *actionable recovery*. Agent Village emits the raw events (phase, tool_result, security_decision, verification, critique, revision_requested, archive_written, budget) but gives the user no plan object to approve/edit, no confidence signal, no interrupt control, and no activity log separate from chatter. The highest-value frontend work is making the plan an inspectable, editable interface object before execution. Sources: https://www.smashingmagazine.com/2026/02/designing-agentic-ai-practical-ux-patterns/ , https://www.setproduct.com/blog/ai-agent-ui-design-patterns , https://inference.sh/blog/ux/agent-ux-patterns

2. **SSE reconnection/resumption is the hardest streaming infra problem and Agent Village does not solve it.** A user on a 10-minute research task who refreshes loses the stream; the server may keep running but the client cannot reattach. Production answer: three tiers — KV store mapping task_id → stream_id/lifecycle state, a stream buffer retaining events keyed by task_id+stream_id independent of client connection, and client-side Last-Event-ID reconnection with jittered backoff + a stability gate. Agent Village's `streamRun()` writes directly to the HTTP response with no event buffer, no run→event index, and no Last-Event-ID resume on `/api/conversations/:id/chat`. SSE backpressure (`res.write()` false → await `'drain'`) was flagged in Part 6 but not yet fixed. Sources: https://tianpan.co/blog/2026/04/10/streaming-real-time-agent-uis-sse-backpressure-reconnection , https://server-sent-events.com/frontend-consumption-client-patterns/non-browser-sse-clients/consuming-sse-in-nodejs/ , https://zylos.ai/en/research/2026-10-13-slow-consumer-agent-dashboards

3. **Approval/interrupt UX is missing for side-effecting tool calls.** `lib/security.mjs` returns `require_approval` verdicts but the frontend has no approval UI — the run just proceeds or fails. Research (Claude Code permission modes, Copilot Workspace plan-before-act, Devin 2.1 confidence tiers) shows tiered approval by risk level (read / reversible-internal / bulk-or-shared / external-irreversible / money-access-deletion) plus an always-visible kill switch and pause/resume. Agent Village has none of this in `public/app.js` or `server.mjs`. Sources: https://code.claude.com/docs/en/hooks-guide , https://docs.github.com/en/copilot/concepts/agent-capabilities/about-github-copilot-agents , https://www.setproduct.com/blog/ai-agent-ui-design-patterns

4. **Confidence/uncertainty signaling is absent.** Devin 2.1 (May 2025) reports green/yellow/red confidence highly correlated with task success; low confidence triggers clarifying questions instead of guessing. Agent Village's `verifier.mjs`/`critic.mjs` produce severity/calibrated verdicts but the UI never shows a confidence chip or an uncertainty prompt. This is low-effort, high-trust value. Sources: https://www.topuxdesignagencies.com/blog/agent-ux-design , https://www.andreamabellini.com/2026/09/24/designing-for-ai-agents-ux-patterns

5. **Frontend observability is a read-only log with no client-side metrics.** `lib/metrics.mjs` (p50/p95/p99) and `lib/telemetry.mjs` exist server-side, but `public/app.js` reports nothing about stream health, reconnect count, event latency, or cache hit rate. For a streaming agent UI, the client should expose seconds-since-last-event, reconnects-by-cause, queue depth, and checkpoint lag — and the server should emit a heartbeat comment frame so idle proxies don't reap the socket. Sources: https://server-sent-events.com/frontend-consumption-client-patterns/non-browser-sse-clients/consuming-sse-in-nodejs/ , https://blog.oneenv.io/articles/server-sent-events-in-node-js-reconnection-proxies-and-scaling

---

## Ranked table

Rank = priority for Agent Village given zero-dependency, local-first constraint. "Steal" = mechanism worth copying (not the dependency).

| # | Candidate | Type | License / Maturity | Mechanism worth stealing | Maps to | Effort | Risk |
|---|-----------|------|--------------------|--------------------------|---------|--------|------|
| 1 | **Plan-as-interface-object (editable, approvable plan before execution)** | UX pattern | n/a (method) | Numbered step list, each step reorderable/deletable with inline note; "Run" button below; plan stays on screen during execution and becomes the ledger; scope explicit (which files/records/account); destructive/external steps marked | `lib/orchestrator.mjs` plan phase, `public/app.js` (plan chip→plan panel), `public/index.html` | M | Low |
| 2 | **SSE reconnection + resumable stream buffer (task_id → stream_id → events)** | Streaming infra | n/a (method) | KV index task→stream/lifecycle; event buffer keyed by task_id+stream_id independent of client; client reconnects with Last-Event-ID; jittered backoff + stability gate; heartbeat comment frame | `server.mjs` `streamRun()` + run event buffer, `public/app.js` `sseStream()` reconnect | M | Low–Med |
| 3 | **SSE backpressure fix (res.write() false → await 'drain', per-client byte budget)** | Reliability | n/a (method) | Check `res.write()` return; await `'drain'` with laggard timeout; per-client ~256 KiB `writableLength` budget; drop-oldest for world_event/live, disconnect for correctness-critical run streams; resume via Last-Event-ID | `server.mjs` `streamRun()` emit path (Part 6 gap) | S | Low |
| 4 | **Tiered approval + interrupt/kill-switch UI** | UX pattern | n/a (method) | Risk tiers (read/reversible/bulk/external-irreversible/money-access-deletion); approval card names consequence, what can't be undone, first few items; always-visible stop/pause; resume where left off; `require_approval` verdict surfaces in UI | `lib/security.mjs` verdicts, `public/app.js` (approval chip→approval panel + stop button), `server.mjs` (pause/resume seam) | M | Low |
| 5 | **Confidence/uncertainty signaling** | UX pattern | n/a (method) | Confidence chip (green/yellow/red) correlated with verifier/critic verdicts; low confidence → clarifying question instead of guess; scope declaration; uncertainty as actionable statement not percentage theater | `lib/verifier.mjs`, `lib/critic.mjs`, `public/app.js` | S | Low |
| 6 | **Activity stream separate from chat transcript** | UX pattern | n/a (method) | Persistent scrollable log of what the agent did/is doing/about to do, plain language, timestamped, interruptible; link to records read/changed; notifications only for exceptions/approvals/goal-completed/deviation — not every step | `lib/telemetry.mjs` spans, `public/app.js` transcript→activity tab | M | Low |
| 7 | **Frontend health dashboard (stream health, reconnects, p50/p95, cache hit)** | Observability | n/a (method) | Seconds-since-last-event, reconnects-by-cause, queue depth, checkpoint lag, cache-hit rate, p50/p95/p99 per phase; alert on silence; heartbeat frame | `lib/metrics.mjs`, `lib/telemetry.mjs`, `public/app.js` status bar | S | Low |
| 8 | **Command palette ⌘K already exists; extend to skills/providers/tiers** | UX pattern | n/a (method) | Existing palette filters conversations; extend to jump to skill, switch provider/tier, open chronicle, toggle god mode | `public/app.js` `renderPaletteList`, `lib/skills.mjs`, `lib/llm.mjs` | S | Low |
| 9 | **Mobile-responsive shell (sidebar collapses, transcript readable)** | UX pattern | n/a (method) | Existing `@media (max-width:820px)` hides sidebar; improve transcript max-width, composer stack, touch targets, status visibility on narrow | `public/index.html`, `public/styles.css` | S | Low |
| 10 | **CLI as a first-class SSE consumer (bin/cli.mjs parity with web)** | Ops/pattern | n/a (method) | CLI consumes same `/api/conversations/:id/chat` SSE stream; `--passk`, `--tier`, `--provider` flags; JSONL event output for piping; headless CI mode | `bin/cli.mjs`, `server.mjs` | M | Low |

---

## Detailed notes

### 1. Plan-as-interface-object — highest-value UX work
Sources: https://www.setproduct.com/blog/ai-agent-ui-design-patterns ; https://www.smashingmagazine.com/2026/02/designing-agentic-ai-practical-ux-patterns/ ; https://docs.github.com/en/copilot/concepts/agent-capabilities/about-github-copilot-agents ; https://inference.sh/blog/ux/agent-ux-patterns

The cheapest place to catch a misunderstanding is before any work starts. Strong agent products show a plan first. Anthropic's engineering guide lists "prioritize transparency by explicitly showing the agent's planning steps." Devin lets the user edit its plan before work starts; Claude Code's plan mode presents the approach for approval before file changes; Replit Agent shows an adjustable plan before building.

A good plan view answers: what is the goal? what steps are proposed? which steps require external access? which are reversible? where will the agent pause for approval? what assumptions is it making? This is more useful than a streaming paragraph of "thinking."

Agent Village's planner emits a `planner_raw` event with `steps: [{tool, args}]` (app.js line ~204) but renders it as a single chip — not inspectable, not editable, not approvable. The plan should become a panel: numbered steps, each reorderable/deletable, destructive/external steps marked, an explicit "Run" / "Edit" / "Handle it myself" triad. On approval, the run executes; on edit, the plan is revised and re-validated by the verifier before execution. The plan persists as the ledger during execution (pattern: plan becomes the audit trail).

Failure state: vague plan ("I'll update the relevant items") or actions that don't match the plan. Plans that don't match actions destroy trust faster than having no plan.

Maps to `lib/orchestrator.mjs` (plan phase emits steps), `public/app.js` (plan chip → plan panel), `public/index.html` (plan panel in main). Effort M, risk Low.

### 2. SSE reconnection + resumable stream buffer
Sources: https://tianpan.co/blog/2026/04/10/streaming-real-time-agent-uis-sse-backpressure-reconnection ; https://server-sent-events.com/frontend-consumption-client-patterns/non-browser-sse-clients/consuming-sse-in-nodejs/ ; https://zylos.ai/en/research/2026-10-13-slow-consumer-agent-dashboards ; https://blog.oneenv.io/articles/server-sent-events-in-node-js-reconnection-proxies-and-scaling

Reconnection is the hardest streaming infra problem. A user starts a 10-minute research task, the browser refreshes, and the task vanishes from the client. Production solution uses three tiers:

- **Tier 1 (KV store)**: maps task_id → active_stream_id with lifecycle state (pending → ongoing → complete). This is the reconnection lookup index.
- **Tier 2 (stream buffer)**: stores all agent event chunks keyed by task_id + stream_id, independent of client connection status. Redis Streams works; for Agent Village, the existing `store.data` runs/checkpoints can buffer events per runId.
- **Tier 3 (client reconnect)**: browser EventSource sends `Last-Event-ID` on reconnect; the server replays events after that ID. Jittered backoff (base/2 + random*base/2, doubling to 30s ceiling) prevents thundering herd after a restart. A stability gate resets backoff only after the socket holds for STABLE_MS.

Agent Village's `streamRun()` (`server.mjs` line ~610) writes frames directly to `res` with no buffer and no run→event index. The client `sseStream()` (app.js line ~158) parses SSE but has no reconnection logic, no Last-Event-ID tracking, and no heartbeat watchdog. POST-based chat (no custom headers on EventSource) means auth is via the existing `VILLAGE_API_TOKEN` check on `/api/*` — reconnect GET endpoints must honor the same token.

Also: a heartbeat comment frame (`:`) keeps idle proxies from reaping the socket; the server should document the heartbeat interval as part of the stream contract.

Maps to `server.mjs` (`streamRun`, add per-run event buffer + resume endpoint), `public/app.js` (`sseStream` reconnect with Last-Event-ID + backoff + watchdog). Effort M, risk Low–Med.

### 3. SSE backpressure fix (from Part 6, still open)
Sources: https://www.server-sent-events.com/backend-stream-generation-connection-management/rate-limiting-backpressure-handling/handling-slow-consumers-with-sse-backpressure ; https://www.thenodebook.com/realtime/realtime-backpressure ; https://server-sent-events.com/frontend-consumption-client-patterns/non-browser-sse-clients/consuming-sse-in-nodejs/

Confirmed gap in `server.mjs` `emit()`: `res.write()` in try/catch, never checks the boolean return, never awaits `'drain'`, no per-client byte budget. One slow mobile client grows the Node heap without bound (documented Node failure mode).

Zero-dep fix: `if (!res.write(frame)) await once(res, 'drain')` with a laggard timeout; or track `res.writableLength`, if > ~256 KiB drop-oldest for world_event/live or disconnect for correctness-critical run streams (resume via Last-Event-ID). Keep `X-Accel-Buffering: no` (already set) and add a heartbeat comment frame.

Maps to `server.mjs` `streamRun()` emit path. Effort S, risk Low. (This duplicates Part 6 commit #1; listed here for completeness because it directly affects the frontend.)

### 4. Tiered approval + interrupt/kill-switch UI
Sources: https://code.claude.com/docs/en/hooks-guide ; https://docs.github.com/en/copilot/concepts/agent-capabilities/about-github-copilot-agents ; https://www.setproduct.com/blog/ai-agent-ui-design-patterns ; https://maniruzzamanjubayer.com/blog/agentic-ux-design-patterns

`lib/security.mjs` already returns verdicts: allow / require_approval / deny / quarantine. But `public/app.js` renders `security_decision` as a passive chip (app.js line ~208) — no approval UI, no pause, no way to grant/deny. Research shows tiered permissions by risk level:

- Level 0 Read: changes nothing; runs, appears in log.
- Level 1 Reversible-internal: easy to revert, team-only; runs; undo in toast + log.
- Level 2 Bulk-or-shared: many records or colleagues rely; preview + one approval per batch.
- Level 3 External or irreversible: leaves product / can't be recalled; approval every time; says it can't be undone.
- Level 4 Money/access/deletion: spends/refunds/grants/deletes; confirm exact amount/item; some never delegated.

The approval card names the consequence in one sentence, says what can't be undone, shows the first few items with "Review each for the rest," and says why. Always-visible stop/pause/kill switch; pausing suspends further execution; stopping explains what happens to already-completed actions. Resume where left off.

Agent Village's `require_approval` verdict should surface an approval panel (tool, args, consequence, Allow/Deny/Always), pause the run, and resume on Allow. A kill-switch button should always be visible in the topbar during a run.

Maps to `lib/security.mjs` (verdicts already exist), `public/app.js` (approval panel + stop button + pause/resume), `server.mjs` (pause/resume seam on the run). Effort M, risk Low.

### 5. Confidence/uncertainty signaling
Sources: https://www.topuxdesignagencies.com/blog/agent-ux-design ; https://www.andreamabellini.com/2026/09/24/designing-for-ai-agents-ux-patterns ; https://inference.sh/blog/ux/agent-ux-patterns

Devin 2.1 (May 2025) reports green/yellow/red confidence, highly correlated with task success — green shows twice the likelihood of a merged PR vs red. Devin waits for approval when unsure and proceeds automatically when confident. An agent that sounds equally sure about everything gives users nothing to calibrate trust against.

Confidence theater (a polished answer looks identical whether the model had strong evidence or guessed) is the anti-pattern. Uncertainty should be actionable: "I found two possible customer accounts with this name. Choose one before I update the record." Not every uncertainty needs a percentage; often a simple statement is better.

Agent Village's `verifier.mjs` produces `severity` and `critic.mjs` produces `calibrated` verdicts (app.js lines ~216-238), but the UI never shows a confidence chip or an uncertainty prompt. Add a confidence chip keyed to verifier/critic output (green/yellow/red) and surface missing-input conflicts as clarifying questions instead of silent guesses.

Maps to `lib/verifier.mjs`, `lib/critic.mjs`, `public/app.js`. Effort S, risk Low.

### 6. Activity stream separate from chat transcript
Sources: https://supik.digital/agent-ux-patterns ; https://maniruzzamanjubayer.com/blog/agentic-ux-design-patterns ; https://inference.sh/blog/ux/agent-ux-patterns

The activity stream is a persistent, scrollable log of what the agent has done, is doing, and is about to do — plain language, timestamped, interruptible. Each entry has a time, a verb, a count, and a link to the records it read or changed ("10:03 Skipped 2: dispute in customer notes"). Notifications should report exceptions, not activity: approval required, meaningful exception, risk/constraint, goal completed, material deviation from plan. Everything else belongs in the activity log — not a narrated transcript of every tool call.

Agent Village's transcript mixes user bubbles, agent streaming text, and 16 chip types (memory, skills, scout, planner, security, tool_result, verification, critique, revision, archive, budget, error). This is "activity spam disguised as transparency." Split into: (a) chat transcript (user + final agent message), (b) activity stream (tool calls, security decisions, verifications, revisions, memory writes with links to affected records), (c) notifications only for exceptions.

Maps to `lib/telemetry.mjs` (spans are the source), `public/app.js` (transcript → activity tab + notification chips), `public/index.html`. Effort M, risk Low.

### 7. Frontend health dashboard
Sources: https://server-sent-events.com/frontend-consumption-client-patterns/non-browser-sse-clients/consuming-sse-in-nodejs/ ; https://blog.oneenv.io/articles/server-sent-events-in-node-js-reconnection-proxies-and-scaling

The client should export stream state (connected/not), seconds since last event, events processed per second, queue depth, reconnects by cause, and checkpoint lag (upstream's latest id vs. checkpoint). Alert on seconds-since-last-event and on checkpoint lag growing. `lib/metrics.mjs` (p50/p95/p99) and `lib/telemetry.mjs` exist server-side but the frontend reports nothing.

Add a status panel (or extend the existing `#status`) showing: connection state, last-event age, reconnect count, p50/p95 phase latency, cache-hit rate (from Part 7). Handlers idempotent; shutdown drains queue and saves checkpoint.

Maps to `lib/metrics.mjs`, `lib/telemetry.mjs`, `public/app.js` status bar. Effort S, risk Low.

### 8–10. Palette extension, mobile responsiveness, CLI parity
- The command palette (⌘K) already filters conversations (app.js lines ~259-297). Extend to jump to a skill, switch provider/tier (ties to Part 7 router), open chronicle, toggle god mode. Effort S, risk Low.
- Mobile: existing `@media (max-width:820px)` hides the sidebar. Improve transcript max-width, composer stacking, touch targets, status visibility on narrow screens. Effort S, risk Low.
- `bin/cli.mjs` should consume the same SSE stream as the web client with `--passk`, `--tier`, `--provider` flags and JSONL event output for piping, plus a headless CI mode. Effort M, risk Low.

---

## Rejected / hype list (be explicit)

- **WebSockets for agent chat** — SSE is the right default for request-and-stream (one prompt, one streamed answer); plain HTTP works with existing auth, load balancers, CDNs, HTTP/2 multiplexing. WebSockets need upgrade support at every hop, sticky long-lived connections, and you build reconnection/replay yourself. Use WebSockets only for continuous two-way (voice, collaborative editing, user typing while agent works). Source: https://kindatechnical.com/generative-ai-llm/real-time-ai-websockets-sse-streaming-ux.html
- **EventSource with custom headers (Authorization)** — EventSource only makes GET requests and can't set custom headers. Most AI frontends POST to create a run (gets a run ID), then open EventSource on GET `/runs/{id}/events` with cookie-based session. Agent Village already authenticates `/api/*` via `VILLAGE_API_TOKEN`; reconnect GET endpoints must honor the same token. Don't bolt custom headers onto EventSource. Source: https://kindatechnical.com/generative-ai-llm/real-time-ai-websockets-sse-streaming-ux.html
- **"Show every tool call as a chip in the transcript"** — activity spam, not transparency. Users need notifications for exceptions only; everything else belongs in the activity log. Source: https://andreamabellini.com/2026/09/24/designing-for-ai-agents-ux-patterns
- **Confidence percentage theater** — a polished answer looks identical whether the model had strong evidence or guessed. Prefer actionable uncertainty statements over raw percentages. Source: https://andreamabellini.com/2026/09/24/designing-for-ai-agents-ux-patterns
- **React/Vue/Svelte frontend rewrite** — zero-dependency vanilla JS is a deliberate constraint; the current `public/app.js` (305 lines) is small and auditable. Adding a framework buys nothing for this surface and breaks the zero-dep contract. Study patterns, not frameworks. Source: AGENTS.md zero-dependency philosophy.
- **Persistent WebSocket + client-side state store (Zustand-style)** — overkill for a single-user, single-connection SSE app; the existing event-driven chip model is adequate once split into transcript/activity/notification. Source: https://gophertrunk.org/blog/deep-dives/operator-cockpit-04-sse-to-react (pattern fits a multi-panel ops cockpit, not this shell).
- **Auto-approve all tool calls** — violates the approval contract; consequential actions require an explicit approval gate (AGENT_HANDOFF.md). Source: AGENT_HANDOFF.md.

---

## Concrete next commits

Ordered by value/effort. Each is zero-dependency (Node 20+ stdlib only) unless noted.

1. **`feat(ux): plan panel — inspectable, editable, approvable plan before execution`** — `public/app.js` (render planner steps as a numbered, reorderable/deletable plan panel with Run/Edit/Handle-it-myself triad; destructive/external steps marked), `public/index.html` (plan panel in main), `lib/orchestrator.mjs` (plan phase exposes steps as an approvable artifact). Sources: Setproduct plan pattern, Smashing Magazine Intent Preview, Copilot Workspace.

2. **`fix(sse): backpressure — honor res.write() + per-client byte budget in streamRun`** — `server.mjs` `streamRun()` emit path: `if (!res.write(frame)) await once(res, 'drain')` with laggard timeout; per-client ~256 KiB `writableLength` budget; drop-oldest for world_event/live, disconnect for correctness-critical run streams; heartbeat comment frame; `X-Accel-Buffering: no` retained. Add `tests/server.test.mjs` slow-consumer case. Sources: SSE backpressure refs, Part 6.

3. **`feat(sse): reconnection + resumable stream buffer (Last-Event-ID)`** — `server.mjs`: per-run event buffer keyed by runId, lifecycle index (pending/ongoing/complete), GET resume endpoint replaying events after Last-Event-ID. `public/app.js` `sseStream()`: track last event ID, reconnect with jittered backoff + stability gate, silence watchdog (3 missed heartbeats). Sources: Tianpan streaming infra, server-sent-events Node client, Zylos slow consumers.

4. **`feat(ux): tiered approval + interrupt/kill-switch UI`** — `public/app.js`: approval panel (tool, args, consequence, Allow/Deny/Always) surfaced on `require_approval`; pause the run, resume on Allow; always-visible stop/kill-switch button in topbar during a run. `lib/security.mjs` verdicts already exist. `server.mjs`: pause/resume seam on the run. Sources: Claude Code permission modes, Setproduct approval tiers.

5. **`feat(ux): confidence/uncertainty signaling`** — `public/app.js`: confidence chip (green/yellow/red) keyed to verifier `severity` / critic `calibrated`; low confidence → clarifying question chip instead of silent guess; scope declaration for ambiguous intent. `lib/verifier.mjs`, `lib/critic.mjs` outputs already exist. Sources: Devin 2.1 confidence tiers, Andrea Mabellini uncertainty language.

6. **`feat(ux): activity stream split from chat transcript** — `public/app.js`: separate chat transcript (user + final agent message) from activity stream (tool calls, security decisions, verifications, revisions, memory writes with links to affected records); notifications only for exceptions/approvals/goal-completed/deviation. `lib/telemetry.mjs` spans are the source. Sources: SupiK activity stream, Setproduct activity log.

7. **`feat(ops): frontend health dashboard`** — `public/app.js` status bar: connection state, last-event age, reconnect count, p50/p95 phase latency, cache-hit rate (ties to Part 7). `lib/metrics.mjs`, `lib/telemetry.mjs` already emit server-side. Alert on silence and checkpoint lag. Sources: SSE client production checklist, OneEnv SSE.

8. **`feat(ux): extend command palette ⌘K to skills/providers/tiers/chronicle`** — `public/app.js` `renderPaletteList`: add entries for skills (`/api/skills`), provider/tier switching (ties to Part 7 router), chronicle (`/api/chronicle`), god-mode toggle. Sources: existing palette in app.js.

9. **`fix(ux): mobile-responsive shell improvements`** — `public/styles.css`: transcript max-width, composer stacking, touch targets, status visibility on narrow screens; existing `@media (max-width:820px)` hides sidebar — keep, polish the narrow layout. Sources: existing styles.css.

10. **`feat(ops): CLI parity with web (SSE consumer, --passk/--tier/--provider, JSONL)`** — `bin/cli.mjs`: consume same `/api/conversations/:id/chat` SSE stream; `--passk N`, `--tier`, `--provider` flags; JSONL event output for piping; headless CI mode. `server.mjs` chat endpoint already serves SSE. Sources: existing `bin/cli.mjs`, `server.mjs` streamRun.

---

## Top-10 summary

1. **Plan-as-interface-object** — editable, approvable plan before execution; the cheapest place to catch a misunderstanding. Render planner steps as a panel with Run/Edit/Handle-it-myself.
2. **SSE backpressure fix** — honor `res.write()` false → await `'drain'` + per-client byte budget; one slow client must not grow the heap. (Part 6 carry-over.)
3. **SSE reconnection + resumable buffer** — per-run event buffer + Last-Event-ID resume; jittered backoff + stability gate; heartbeat frame. The hardest streaming problem; Agent Village currently loses the stream on refresh.
4. **Tiered approval + kill switch** — `require_approval` verdicts exist server-side; add approval panel + pause/resume + always-visible stop. Consequential actions need an explicit gate (AGENT_HANDOFF.md).
5. **Confidence/uncertainty signaling** — green/yellow/red confidence chip keyed to verifier/critic; low confidence → clarifying question, not a guess.
6. **Activity stream separate from transcript** — notifications for exceptions only; everything else in a timestamped activity log with links to affected records.
7. **Frontend health dashboard** — connection state, last-event age, reconnect count, p50/p95 latency, cache-hit rate; alert on silence.
8. **Command palette extension** — ⌘K already filters conversations; add skills/providers/tiers/chronicle/god-mode.
9. **Mobile-responsive shell** — polish narrow layout; existing media query hides sidebar at 820px.
10. **CLI parity** — `bin/cli.mjs` as a first-class SSE consumer with `--passk/--tier/--provider` and JSONL output.

## Coordinate error synthesis (2026-12-01)

The coordinate error findings directly impact frontend/UX priorities:

### Feedback quality instrumentation (Law 1)
The EFC classification `{informative, valid, redundant_of, retained_into}` must be surfaced in the UI. The activity stream (item 6) should display EFC metrics per event: a feedback event that is valid, non-redundant, and retained into memory earns its token cost; redundant or un-retained events are "wasted compute." The frontend health dashboard (item 7) should show EFC rate alongside cache-hit rate. This makes the invisible coordinate visible to users and operators.

### Plan-as-interface-object becomes the topology selector (Law 2)
The plan panel (item 1) is not just a UX improvement — it is the user-visible representation of the DAG `{ω, δ, γ}` that `routeTopology()` consumes. The plan panel should expose parallelism width, critical path depth, and coupling density as inspectable properties, and allow the user to override the automatic topology selection (parallel / sequential / hierarchical / hybrid). This turns "plan before act" into "topology before execution."

### Correlated error visibility (Law 3)
The frontend health dashboard (item 7) must surface per-run effective model diversity `M` and failure clustering by provider. If failures cluster by provider, the confidence chip (item 5) should show a "correlated risk" warning (yellow/red) even if individual verdicts pass. This makes the invisible fragility visible.

### Safety primitives as UX commitments (Four primitives)
- **Provable memory integrity**: The activity stream shows memory writes with PerMIT gate status (confirmed / pending / rejected).
- **Lineage-aware corroboration**: Archive entries display lineage depth and corroboration quorum status; cloned/derived endorsements are visually distinguished from independent ones.
- **Authority extracted from model**: Every decision (including refusals) shows a "decision evidence" link to the HSM-signed, hash-chained record in immutable storage.
- **Authority resolved per hop**: Approval panels (item 4) display the resolved scope (user/tenant/workflow/requested/target-policy) rather than inherited scope.

These are not separate features — they are the *same* features (plan panel, activity stream, approval panel, confidence chip, health dashboard) with the coordinate-corrected data flowing through them.
