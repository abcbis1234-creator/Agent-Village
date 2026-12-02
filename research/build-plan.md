# Build Plan — Agent Village (Synthesis of Research Parts 1–8)

Research date: 2026-11-30. This document synthesizes parts 1–8 into a single, dependency-ordered roadmap of concrete next commits. Every commit is zero-dependency (Node 20+ stdlib only) unless explicitly noted. Each entry states: scope, changed files, effort (S/M/L), risk, source part, and definition of done.

Repo state at synthesis: `npm run lint` clean; `npm test` 204/204 pass; `npm run eval` and `npm run eval:security` run clean. Zero-dependency contract intact (`AGENTS.md`, `AGENT_HANDOFF.md`).

Source research parts:
- Part 1 — Orchestration protocols (MCP 2026-07-28, AG-UI 1.0, A2A v1.0, WorkflowArena, ClawArena-Team, durable-execution patterns).
- Part 2 — Memory & skills (MemDTG, MemWeaver, skillmem, context compression, MemEval/PropMem, long-memory benchmarks).
- Part 3 — Self-evolution & eval (null results: updating≠benefit, skills erosion, pass^k, LLM-judge MVVP, AgentTelemetry, OTel GenAI, GEPA Pareto).
- Part 4 — *(not yet written)*
- Part 5 — Coding agents & IDE/CLI (Claude Code hooks/subagents, Cursor checkpoints, Codex sandbox+approvals, Copilot Workspace plan-before-act, agent profiles).
- Part 6 — Simulation, media & reliability (worldsim, Stanford Generative Agents, SSE backpressure, idempotency keys, circuit breaker+EWMA, media license matrix).
- Part 7 — Model providers, routing & cost (prompt caching, free-tier refresh, cascade escalation, rule-based router, DeepSeek off-peak, cost-per-task).
- Part 8 — Frontend, UX & Ops (plan-as-interface-object, SSE reconnection+buffer, backpressure fix, tiered approval+kill switch, confidence signaling, activity stream, frontend health dashboard).

---

## How to read this plan

Commits are grouped into four waves. Within a wave, order by value/effort. Waves are sequential where a later commit depends on an earlier one (noted in "Depends on"). All commits are scoped to existing files — no new runtime dependencies, no new provider keys exposed to the browser, no shell execution, no weakening of `server.mjs` path guards/security headers.

Wave A — Reliability & cost (zero-dep, highest ROI, lowest risk)
Wave B — Orchestration & memory (protocol + memory upgrades)
Wave C — Evolution & eval science (null-result-informed, gated)
Wave D — Frontend & UX (plan object, SSE reconnection, approval UI)

---

## Wave A — Reliability & cost (start now)

### A1. `fix(sse): honor res.write() backpressure + per-client byte budget` (S, Low)
- Files: `server.mjs` `streamRun()` emit path; `tests/server.test.mjs` (slow-consumer case).
- Depends on: none.
- Source: Part 6 (#1), Part 8 (A3 equivalent).
- Done when: `emit()` checks `res.write()` return, awaits `'drain'` with laggard timeout, tracks per-client `writableLength` ~256 KiB budget, drop-oldest for world_event/live + disconnect for correctness-critical run streams, heartbeat comment frame emitted, `X-Accel-Buffering: no` retained, slow-consumer test passes.

### A2. `feat(llm): pass prompt-cache-control headers + record cachedTokens` (S, Low)
- Files: `lib/llm.mjs` `chatStream` (Anthropic `cache_control`+`anthropic-beta: prompt-caching-2024-07-31`, OpenAI/DeepSeek automatic), `lib/telemetry.mjs` (`cacheHit('reasoning')` on cachedTokens>0, `SPAN_KINDS` unchanged), `lib/telemetry.mjs` Telemetry class (`cacheHit()` method).
- Depends on: none.
- Source: Part 7 (#1).
- Done when: Anthropic `cache_control` + `anthropic-beta` header sent when `cacheControl=true`; OpenAI/DeepSeek automatic caching via stable prefixes; `cachedTokens` parsed from final stream chunk and `telemetry.cacheHit('reasoning')` called; `cacheHit()` method on Telemetry class.

### A3. `fix(routing): refresh free-tier model list; remove stale groq/llama-3.3-70b` (S, Low)
- Files: `lib/routing/free-first.mjs` `TIERS` + `COST_PER_1M_TOKENS`; `lib/llm.mjs` `PROVIDERS`.
- Depends on: none.
- Source: Part 7 (#2).
- Done when: `groq/llama-3.3-70b` removed (dead since Aug 2026); replaced with `groq/gpt-oss-120b`/`groq/gpt-oss-20b`/`groq/qwen3.8-27b` (Groq), Google Gemini Flash/Flash-Lite; OpenRouter `:free` variants as separate free-api entry; per-provider RPM/RPD/TPM/TPD stored in `TIERS[1].rateLimits`; free-vs-paid status surfaced in `/api/providers`.

### A4. `feat(eval): report cost per golden mission` (S, Low)
- Files: `eval/run.mjs` (per-mission cost + aggregate per 100 missions); `lib/budget.mjs` (expose per-mission snapshot).
- Depends on: none.
- Source: Part 7 (#6).
- Done when: `eval/run.mjs` reports `budget.spend('cost')` per mission alongside pass/fail; per-mission cost visible in output.

### A5. `feat(budget): time-of-day tier hint for deferrable work` (S, Low)
- Files: `lib/routing/free-first.mjs` (DeepSeek off-peak preference when `context.deferrable`); `lib/budget.mjs` (`deferrable` flag).
- Depends on: A3.
- Source: Part 7 (#5).
- Done when: non-interactive eval/regression runs route to DeepSeek off-peak (half price, 133/168 hours); interactive runs stay on flat-rate tiers.

### A6. `docs(research): record 2025–2026 provider price sheet + router taxonomy` (S, Low)
- Files: `research/` + `REFERENCE_NOTES.md`.
- Depends on: none.
- Source: Part 7 (#7).
- Done when: per-provider input/output/cached-input prices (Claude 5.x, GPT-6.x, Gemini 4.x, DeepSeek V4.x, Grok-4.7), free-tier limits, cache multipliers, routing paradigm definitions (predictive/cascade/bandit/generative) recorded.

---

## Wave B — Orchestration & memory

### B1. `feat(mcp): add server/discover + stateless version negotiation (2026-07-28), keep legacy initialize fallback` (M, Low)
- Files: `bin/mcp-server.mjs` (`_meta` version echo, `resultType:"complete"` on all results, deterministic `tools/list` order, `server/discover`); `tests/mcp.test.mjs` (both protocol versions).
- Depends on: none.
- Source: Part 1 (#1).
- Done when: dual-protocol server (2024-11-05 legacy + 2026-07-28 stateless), `server/discover` advertised, `resultType` on every result, deterministic tool ordering, tests pass for both versions.

### B2. `feat(agui): emit RUN_FINISHED.outcome, reasoning passthrough, subagent events` (S–M, Low)
- Files: `lib/protocol/ag-ui.mjs` + `server.mjs`.
- Depends on: none.
- Source: Part 1 (#2).
- Done when: `done`→`outcome:"success"`, revision gate→`"interrupt"`, cancel→`"cancelled"`; DeepSeek `reasoning_content`→`REASONING_*`; delegation spans→`SUBAGENT_*`; `MESSAGES_SNAPSHOT` on resume.

### B3. `feat(score): add read-only-compliance (ROC) and modality-choice-accuracy (MCA)` (S, Low)
- Files: `lib/orchestration-score.mjs` + `lib/policy.mjs`.
- Depends on: none.
- Source: Part 1 (#3).
- Done when: `ROC` (no mutating tool on read-only step) and `MCA` (image/video request routed to vision-capable tier) added to orchestration score; `leastPrivilegePrecision()` unchanged (already TPP/WPP).

### B4. `test(eval): add workflow-transfer experiment (strong-plan → weak-executor delta)` (S, Low)
- Files: `eval/` (new transfer test).
- Depends on: none.
- Source: Part 1 (#4).
- Done when: plan frozen from strong provider, replayed on weaker executor, positive delta asserted; guards against negative transfer.

### B5. `evidence-gated procedural memory` (S, Low)
- Files: `lib/archivist.mjs` (`record({type:'procedural'})` requires `supports` IDs + provenance, `trusted` flag).
- Depends on: none.
- Source: Part 2 (#1).
- Done when: procedural writes require ≥1 supporting episodic/semantic ID + provenance; ungrounded writes rejected/flagged; `trusted` flag false until reinforced by external signal.

### B6. `query-legal temporal subgraph + evidence certificate` (M, Low)
- Files: `lib/graph-memory.mjs` + `lib/memory-router.mjs` (`edgesAt` pre-filter, `certificate` per retrieval: selected + rejected stale/future).
- Depends on: none.
- Source: Part 2 (#2).
- Done when: retrieval never ranks edges outside the query [observed, valid] window; certificate lists selected edges + rejected expired/future alternatives.

---

## Wave C — Evolution & eval science (null-result-informed, gated)

### C1. `feat(evolution): add token/diff-size cap + runtime-activation check to ablation gate` (S, Low)
- Files: `lib/evolution/ablate.mjs` (`maxTokens`/`maxDiffChars`); `lib/telemetry.mjs` (`patch_activation` span); `tests/ablation.test.mjs`.
- Depends on: none.
- Source: Part 3 (#1, #2).
- Done when: mutants exceeding token/diff budget rejected; `patch_activation` records whether override text appeared in role prompt and behavior changed; tests pass.

### C2. `feat(eval): add pass^k reliability mode to golden runner` (S, Low)
- Files: `eval/run.mjs` (`--passk N`); `eval/golden.json` split into `diagnosis`/`heldout`.
- Depends on: none.
- Source: Part 3 (#4).
- Done when: each golden mission runs k× (mock provider), reports pass^k per mission + aggregate; held-out split used for GEPA gating.

### C3. `feat(evolution): Pareto-frontier candidate selection in GEPA` (M, Low–Med)
- Files: `lib/evolution/gepa.mjs` (read `exploration.mjs` records as pool, `proposePatch` samples non-dominated parent); `lib/evolution/exploration.mjs` (`dominates()` helper).
- Depends on: none.
- Source: Part 3 (#8).
- Done when: parent sampled from non-dominated set (best on ≥1 task), not always fallback; Pareto selection escapes local optima.

### C4. `feat(evolution): structured failure signature + two-split acceptance` (M, Low)
- Files: `lib/evolution/gepa.mjs` `classifyFailure` (`(planOk, toolErr, secVerdict, critiqueOverall, errorWhere)`); gate accepts only if held-in ≥0 AND held-out ≥0 AND max>0.
- Depends on: C2 (held-out split).
- Source: Part 3 (#9).
- Done when: failures clustered by exact signature, not surface symptom; two-split acceptance enforced.

### C5. `feat(telemetry): OTel GenAI compatibility mapping (content capture OFF by default)` (M, Low)
- Files: `lib/telemetry.mjs` (`gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.usage.*` alongside `kind`; map 9 kinds to OpenInference span kinds); `tests/telemetry.test.mjs` (9-kind necessity); content behind `VILLAGE_TELEMETRY_CONTENT=1` (default off).
- Depends on: none.
- Source: Part 3 (#7), Part 6 (#10).
- Done when: spans emit OTel-compatible attrs; 9-kind necessity self-test passes; content capture off by default.

### C6. `feat(evolution): priority clamp + mandatory-injection immunity for patches` (M, Low)
- Files: `lib/evolution/harness.mjs` (clamp patch priority ≤40, forbid `mandatory` tag, safety invariants 90–100); `tests/evolution.test.mjs`.
- Depends on: none.
- Source: Part 3 (#20, BEAR).
- Done when: no patch can acquire `mandatory` tag; priority clamped; safety ceiling enforced; tests pass.

### C7. `feat(skills): mark out-of-prior content + forbid feedback-free skill mutation` (S, Low)
- Files: `lib/skills.mjs` (`outOfPrior` marker, SkillDiff-style); `lib/evolution/harness.mjs` (skills never mutable role); `lib/archivist.mjs` (memory-write fidelity metric).
- Depends on: none.
- Source: Part 3 (#3, #6).
- Done when: skills treated as read-mostly (not in `HARNESS_ROLES`); out-of-prior content marked; memory-write fidelity recorded (RSE-Bench N_Rec/N_Bind).

---

## Wave D — Frontend & UX

### D1. `feat(ux): plan panel — inspectable, editable, approvable plan before execution` (M, Low)
- Files: `public/app.js` (plan panel: numbered reorderable/deletable steps, Run/Edit/Handle-it-myself triad, destructive/external steps marked); `public/index.html` (plan panel in main); `lib/orchestrator.mjs` (plan phase exposes approvable artifact).
- Depends on: none.
- Source: Part 8 (#1), Part 5 (#5).
- Done when: planner emits plan as inspectable object before execution; user can approve/edit/reject; plan persists as ledger during execution; Run/Edit/Handle-it-myself triad present.

### D2. `feat(sse): reconnection + resumable stream buffer (Last-Event-ID)` (M, Low–Med)
- Files: `server.mjs` (per-run event buffer keyed by runId, lifecycle index pending/ongoing/complete, GET resume endpoint replaying after Last-Event-ID); `public/app.js` `sseStream()` (track last event ID, reconnect with jittered backoff + stability gate, silence watchdog).
- Depends on: A1 (backpressure fix).
- Source: Part 8 (#2), Part 6 (#3).
- Done when: client can reconnect after refresh and resume from last event ID; server buffers events per run independent of client connection; jittered backoff prevents thundering herd; heartbeat frame keeps idle proxies from reaping socket.

### D3. `feat(ux): tiered approval + interrupt/kill-switch UI` (M, Low)
- Files: `public/app.js` (approval panel on `require_approval`: tool, args, consequence, Allow/Deny/Always; pause/resume; always-visible stop button); `server.mjs` (pause/resume seam on run); `lib/security.mjs` (verdicts already exist — surface `require_approval`).
- Depends on: none.
- Source: Part 8 (#4), Part 5 (#3).
- Done when: `require_approval` verdict surfaces an approval panel; run pauses, resumes on Allow; stop/kill-switch always visible during a run; pause explains what happens to completed actions.

### D4. `feat(ux): confidence/uncertainty signaling` (S, Low)
- Files: `public/app.js` (confidence chip green/yellow/red keyed to verifier `severity`/critic `calibrated`; low confidence → clarifying question chip); `lib/verifier.mjs`, `lib/critic.mjs` (outputs already exist).
- Depends on: none.
- Source: Part 8 (#5).
- Done when: confidence chip shown per verdict; low confidence prompts user question instead of silent guess; scope declaration for ambiguous intent.

### D5. `feat(ux): activity stream split from chat transcript` (M, Low)
- Files: `public/app.js` (separate chat transcript vs activity stream: tool calls, security decisions, verifications, revisions, memory writes with links to affected records); notifications only for exceptions/approvals/goal-completed/deviation.
- Depends on: none.
- Source: Part 8 (#6).
- Done when: transcript shows user + final agent message only; activity stream is timestamped, scrollable, interruptible; notifications reserved for exceptions.

### D6. `feat(ops): frontend health dashboard` (S, Low)
- Files: `public/app.js` status bar (connection state, last-event age, reconnect count, p50/p95 phase latency, cache-hit rate); `lib/metrics.mjs`, `lib/telemetry.mjs` (already emit server-side).
- Depends on: A2 (cache-hit rate).
- Source: Part 8 (#7).
- Done when: status bar shows stream health; alert on silence and checkpoint lag; reconnects-by-cause tracked.

### D7. `feat(ux): extend command palette ⌘K to skills/providers/tiers/chronicle` (S, Low)
- Files: `public/app.js` `renderPaletteList` (skills `/api/skills`, provider/tier switching ties to Wave A router, chronicle `/api/chronicle`, god-mode toggle).
- Depends on: A2/A3 (providers/tiers data).
- Source: Part 8 (#8).
- Done when: ⌘K palette offers skills, providers, tiers, chronicle, god-mode in addition to conversations.

### D8. `fix(ux): mobile-responsive shell improvements` (S, Low)
- Files: `public/styles.css` (transcript max-width, composer stacking, touch targets, status visibility on narrow); existing `@media (max-width:820px)` retained.
- Depends on: none.
- Source: Part 8 (#9).
- Done when: narrow layout readable; touch targets sized; composer stacks; status visible.

### D9. `feat(ops): CLI parity with web — SSE consumer, --passk/--tier/--provider, JSONL` (M, Low)
- Files: `bin/cli.mjs` (consume `/api/conversations/:id/chat` SSE stream; `--passk N`, `--tier`, `--provider` flags; JSONL output; headless CI mode).
- Depends on: A2/A3 (provider/tier data), C2 (pass^k).
- Source: Part 8 (#10).
- Done when: CLI consumes same SSE stream as web; flags for passk/tier/provider; JSONL event output pipeable; headless CI mode works offline (mock provider).

---

## Wave ordering rationale

- **Wave A first**: all zero-risk, zero-dependency, highest-ROI (caching 41%–80%, free-tier fix prevents 404s, cost-per-task gives visibility). No dependencies — can start immediately.
- **Wave B second**: MCP/AG-UI protocol upgrades and memory evidence gates. MCP `server/discover` is the highest-value protocol upgrade (Part 1 #1). Memory upgrades (evidence-gated procedural, temporal subgraph) harden the core differentiator.
- **Wave C third**: evolution/eval changes are gated on null results (updating≠benefit, skills erosion) — they add instrumentation (pass^k, Pareto, OTel mapping, priority clamp) without changing the core loop aggressively. C4 depends on C2 (held-out split).
- **Wave D last**: frontend UX builds on Wave A infrastructure (backpressure fix enables SSE reconnection; cache headers enable cache-hit dashboard). Plan object (D1) is the highest-value UX work and can start in parallel with Wave B, but listed last because it benefits from the streaming reliability foundation.

Total effort estimate: ~12 S + ~13 M + ~1 L ≈ 3–4 months part-time, or ~6 weeks focused. All zero-dependency except where noted (none actually require new npm deps — all are pattern ports into existing stdlib-only modules).

---

## Rejected / carry-forward (do not build)

These were explicitly rejected in parts 1–8 and should NOT appear in future commits:
- OpenAI Swarm (dead), IBM ACP (archived→A2A), Semantic Kernel standalone (deprecated→MAF), MCP registry as trust layer (hype), Temporal/Restate/Inngest as deps (external server, violates zero-dep), LLM-as-judge for deterministic scoring (rejected — execution-based verification), 1:1 OpenAPI→MCP conversion (anti-pattern), per-query prompt compression (breaks caching prefix), learned router before logged data (MLflow guidance), OpenRouter as primary router (third-party dep), WebSockets for agent chat (SSE is right default), EventSource custom headers (GET-only), React/Vue/Svelte rewrite (zero-dep contract), auto-approve all tool calls (violates approval contract), skillmem as a dependency (13★ Python — study design only), Mem0 OSS graph memory (removed in v3), A-Mem per-add LLM fan-out (O(n) cost), full-context as memory strategy (collapses on LongMemEval), Ouroboros SOTA claims (self-reported, no ablation), Deno Sandbox/Firecracker/Wasmtime (infra; AGENTS.md forbids shell), MetaGPT/ChatDev 1.0/AgentVerse/CYMONIA (immature/unmaintained), XTTS v2/ComfyUI/AUTOMATIC1111/FLUX-dev/SD 3.5/HunyuanVideo/MiniMax H3 (license traps), Wan 2.5+/Kling/Seedance/Veo/Sora (closed/API-only), bandit/online routing (needs sustained traffic), generative LLM-router (needs labeled data + router model cost).

---

## Definition of done for the full plan

- `npm run lint` clean; `npm test` 204/204 pass; `npm run eval` and `npm run eval:security` run clean.
- No new npm dependencies; no provider keys in browser; no shell execution; `server.mjs` path guards/security headers intact.
- Each commit has a corresponding test where behavior changed (per AGENTS.md review checklist).
- Every commit maps to a numbered source in parts 1–8 with a primary URL.
