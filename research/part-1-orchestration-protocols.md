# Part 1 — Multi-Agent Orchestration, Workflow Engines & Interop Protocols

Research date: 2026-11-30. Scope: deep web research on orchestration frameworks, durable-execution engines, and agent interop protocols, evaluated against the Agent Village codebase (zero-dependency Node 20+, 8-role pipeline, SSE server, deterministic security gate, GEPA harness, bi-temporal graph memory + router, 9-span telemetry, orchestration score, video/image stubs).

Every candidate names a primary source URL. "Maps to" uses real repo paths. Effort = S/M/L. Risk flags dependency weight, license, and immaturity. Dead/hype projects are called out explicitly in the Rejected list.

Repo files referenced throughout:
- `lib/orchestrator.mjs` — 8-role pipeline (Archivist→Scout→Planner→Builder→Verifier→Synthesizer→Reviewer→Critic→Archivist), checkpoint/resume, pre-execution plan verify.
- `lib/workflow.mjs` — DAG engine (nodes/edges/deps, cancel, checkpoint resume, approval policy hook).
- `lib/protocol/agent-card.mjs` — A2A agent card (spec v1.0 shape).
- `lib/protocol/ag-ui.mjs` — AG-UI event translation (SSE→AG-UI).
- `bin/mcp-server.mjs` — MCP stdio server (JSON-RPC 2.0, `initialize`/`tools/list`/`tools/call`).
- `lib/tools.mjs`, `lib/security.mjs`, `lib/policy.mjs` — tool registry + deterministic security gate.
- `lib/orchestration-score.mjs` — orchestration score (already cites WorkflowArena + ClawArena-Team).
- `lib/telemetry.mjs` — 9-span telemetry.
- `lib/memory.mjs`, `lib/memory-router.mjs`, `lib/archivist.mjs`, `lib/store.mjs` — bi-temporal graph memory + router.
- `lib/evolution/harness.mjs` — GEPA harness + ablation arm.
- `lib/godmode.mjs`, `lib/town.mjs` — world/event layer.
- `server.mjs` — SSE server + `handleRequest` route seam.

---

## Executive summary — top 5

1. **MCP `2026-07-28` is a breaking rewrite of the protocol our `bin/mcp-server.mjs` speaks.** It removes the `initialize`/session handshake, makes the protocol stateless, replaces server-initiated requests with Multi Round-Trip Requests (`resultType:"input_required"`), and drops SSE resumability. Our server is pinned to `2024-11-05`. This is the single highest-value, lowest-dependency upgrade: a version-negotiation shim plus `server/discover` keeps us current without any npm dependency. Source: https://blog.modelcontextprotocol.io/posts/2026-07-28/ , https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http

2. **A2A v1.0 (Mar 2026, Linux Foundation) is real but adoption is thin and our card is already v1.0-shaped.** Independent crawls find ~0.027% of the top-million web serves a card, none in the top 1,000, and 83% of card publishers also run MCP (the card is becoming a front door to MCP, not a live A2A mesh). Keep the card, add `supportedInterfaces` + signed-card fields, but do **not** build an A2A client. Sources: https://a2a-protocol.org/latest/specification/ , https://emissar.ai/learn/a2a-adoption-2026 , https://apievangelist.com/2026/09/21/427-agent-cards-how-they-talk-and-what-they-do/

3. **AG-UI 1.0 (Sep 2026) is the most directly stealable protocol for our SSE surface.** It standardizes exactly what `lib/protocol/ag-ui.mjs` already translates: run/step lifecycle, text deltas, tool calls, state snapshot/delta (JSON Patch), reasoning, subagents, `RUN_FINISHED.outcome` (success/interrupt/cancelled). Our translator covers ~6 of 31 event types and lacks `outcome`, reasoning, and subagent attribution. High value, zero dependency. Source: https://docs.ag-ui.com/spec/1.0 , https://www.copilotkit.ai/blog/ag-ui-1.0

4. **Durable execution is the biggest architectural gap, but the heavy engines (Temporal/Restate) are the wrong dependency weight for a zero-dep repo.** The stealable idea is the *pattern*, not the runtime: journal each step, replay completed steps, never re-run side effects (we already do this with `saveCheckpoint`/`cachedPhase` and "tools with side effects are never re-run"). DBOS (MIT, Postgres-backed library) is the only engine that fits our dependency philosophy if we ever add one. Sources: https://temporal.io/blog/durable-flexible-multi-agent-systems , https://github.com/dbos-inc/dbos-transact-ts , https://revisit.tech/blog/durable-execution-in-2026-revisit-temporal-restate-and-dbos-before-you-hand-roll-retries-sagas-and-cron-jobs/

5. **WorkflowArena + ClawArena-Team (2026) validate our orchestration-score design and reveal its blind spot.** WorkflowArena: orchestration quality is a *distinct, transferable* capability (Opus-authored workflows add ~6.4 pts to weaker executors). ClawArena-Team: the management bottleneck is **least-privilege granting** (no model exceeds 50% workspace-permission precision). Our `orchestration-score.mjs` already encodes least-privilege + modality routing + bounded delegation — but it has no *transfer* test and no subagent privilege-precision metric. Add both. Sources: https://arxiv.org/abs/2611.12856 , https://arxiv.org/abs/2606.31174

---

## Ranked table

Rank = priority for Agent Village given zero-dependency constraint. "Steal" = mechanism worth copying (not the dependency).

| # | Candidate | Type | License / Maturity | Mechanism worth stealing | Maps to | Effort | Risk |
|---|-----------|------|--------------------|--------------------------|---------|--------|------|
| 1 | **MCP 2026-07-28** (stateless + MRTR + `server/discover`) | Protocol | Open / AAIF "Impact", very mature | Stateless requests, `server/discover` version probe, `resultType:"input_required"` instead of server-push, deterministic tool ordering for prompt-cache | `bin/mcp-server.mjs` | M | Low (spec churn; must keep legacy fallback) |
| 2 | **AG-UI 1.0** | Protocol | Open / CopilotKit+Google+MS, frozen 1.0 | 8 event families, `RUN_FINISHED.outcome`, `STATE_DELTA` JSON-Patch, reasoning + subagent attribution, interrupt→resume | `lib/protocol/ag-ui.mjs`, `server.mjs` | S–M | Low |
| 3 | **WorkflowArena** | Benchmark/research | arXiv 2611.12856 / Einsia+Navers | Orchestration as a measurable, transferable capability; shared wall-clock budget makes coordination *cost* visible | `lib/orchestration-score.mjs`, `eval/` | S | Low |
| 4 | **ClawArena-Team** | Benchmark/research | arXiv 2606.31174 / aiming-lab | Least-privilege precision (TPP/WPP/ROC) as the real management metric; modality-routing accuracy; execution-based (no LLM judge) scoring | `lib/orchestration-score.mjs`, `lib/policy.mjs` | S | Low |
| 5 | **A2A v1.0** | Protocol | Open / Linux Foundation, v1.0 Mar 2026 | `supportedInterfaces[]` (multi-transport), `AgentCardSignature` (JWS), `TASK_STATE_INPUT_REQUIRED`, `contextId` | `lib/protocol/agent-card.mjs` | S | Low–Med (thin real adoption) |
| 6 | **LangGraph (JS)** | Framework | MIT / 45.6k★, 4.5M weekly dl, mature | Checkpointer = per-super-step durable snapshot + pending-writes recovery; `interrupt()`/`Command(resume)`; `Send` map-reduce; durability modes exit/async/sync | `lib/workflow.mjs`, `lib/orchestrator.mjs` (resume) | M | Med (pulls @langchain/core; study-only) |
| 7 | **DBOS Transact (TS)** | Durable lib | MIT / 1.45k★, mature | Postgres-journaled `runStep` with *no* external orchestrator; step = idempotency boundary; version-hash recovery | `lib/store.mjs`, `lib/workflow.mjs` | M | Med (adds Postgres + lib) |
| 8 | **OpenAI Agents SDK** | Framework | MIT / ~26k★, production | Guardrails as parallel/blocking tripwires (input/output/tool); sessions as pluggable storage; handoff `input_filter` (context isolation) | `lib/security.mjs`, `lib/orchestrator.mjs` (critic/reviewer handoff) | M | Med (Python-first) |
| 9 | **Restate (durable coroutines)** | Engine | BSL 1.1 server / MIT SDKs | Generator-based deterministic scheduler; per-step journaling at ms overhead; steering signals mid-run; `select()` race of tools vs. user input | `lib/workflow.mjs`, `lib/orchestrator.mjs` | L | High (BSL + server) |
| 10 | **Temporal (+ LangGraph/ADK plugins)** | Engine | MIT / very mature | Activities = the *only* place nondeterministic I/O lives; replay determinism; durable timers/signals for approvals; cross-framework orchestration | `lib/orchestrator.mjs`, `lib/workflow.mjs` | L | High (server + learning curve) |
| 11 | **CrewAI (Flows)** | Framework | MIT / 100k+ certified, 1.0 GA | `@start/@listen/@router` event-driven control; `@persist` state; `@human_feedback` (v1.8+) as approval gate; `or_/and_` combinators | `lib/workflow.mjs` | M | Med (Python) |
| 12 | **Google ADK 2.0** | Framework | Apache-2.0 / GA May 2026 (Py), Aug (TS) | Graph-based Workflow runtime: routing, fan-out/fan-in, loops, retry, dynamic nodes, HITL; `output_key` state passing; `exit_loop`; OpenAPI/MCP/AgentTool | `lib/workflow.mjs`, `lib/tools.mjs` | M–L | Med (large surface; TS port exists) |
| 13 | **Microsoft Agent Framework (ex-SK/AutoGen)** | Framework | MIT / 1.0 Apr 2026 | Typed graph Workflow (sequential/concurrent/handoff/groupchat/magentic) + checkpoint/pause-resume; Process Framework patterns (Fan In/Out, Cycle, Map-Reduce) | `lib/workflow.mjs` | L | Med–High (churn; SK→MAF migration) |
| 14 | **AG2 (v1.x)** | Framework | Apache-2.0 / v1.3.4, active | Hub + typed channels (conversation/consulting/discussion/workflow); write-ahead log + audit trail per channel; `Agent.as_tool` | `lib/bus.mjs`, `lib/workflow.mjs` | M | Med (Python; Classic split) |
| 15 | **Inngest AgentKit** | Engine+lib | Apache-2.0 / EA→GA | `step.run` durable steps; `step.waitForEvent` approvals; `step.invoke` sub-agents; Network `state.kv` + router; trajectory = trace for free | `lib/workflow.mjs`, `lib/telemetry.mjs` | L | High (platform) |
| 16 | **A2UI 1.0** | Protocol | Open / Google, v1.0 Nov 2026 | Declarative-generative-UI: `createSurface`/`updateComponents`/`updateDataModel`/`deleteSurface`; data-not-code (UI-injection safe); catalog of trusted components | `public/app.js`, `lib/protocol/ag-ui.mjs` (CUSTOM) | M | Med (new; renderer SDKs) |
| 17 | **OpenAPI→tool import (curated)** | Pattern | n/a (method) | Curate to 5–15 outcome tools, not 1:1 ops; spec is source of truth for names/descriptions/schemas; keep auth out of tool input | `lib/tools.mjs`, `lib/security.mjs` | S | Low |
| 18 | **AAIF governance (MCP/A2A/Agent Skills/AGENTS.md)** | Foundation | Linux Foundation | Vendor-neutral stewardship; Agent Skills as portable `SKILL.md` (we already do this); Open Responses multi-provider schema | `skills/`, `AGENTS.md`, `lib/llm.mjs` | S | Low |

---

## Detailed notes

### 1. MCP 2026-07-28 — highest priority
Source: https://blog.modelcontextprotocol.io/posts/2026-07-28/ ; https://modelcontextprotocol.io/specification/2026-07-28 ; changelog https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/changelog.mdx

What changed (all breaking vs our `2024-11-05`):
- **Stateless**: no `initialize`/`notifications/initialized`. Every request carries `io.modelcontextprotocol/protocolVersion` + `clientCapabilities` in `_meta`; `MCP-Protocol-Version` header must match.
- **`server/discover`** (new, MUST): advertise versions/capabilities/identity; clients probe it for version selection.
- **Multi Round-Trip Requests (MRTR)** replaces server-initiated `sampling`/`elicitation`/`roots`: server returns `resultType:"input_required"` with `inputRequests`; client retries original request with `inputResponses`. All results now carry required `resultType`.
- **`subscriptions/listen`** single long-lived POST-stream replaces GET stream + `resources/subscribe`.
- Removed `ping`, `logging/setLevel`, `notifications/roots/list_changed`, `Last-Event-ID` resumability, protocol sessions.
- `tools/list` SHOULD return deterministic order (enables prompt-cache hits) — directly relevant to our token budget.
- Registry is in preview, reverse-DNS names, no security scanning (delegated to npm/PyPI/aggregators). https://www.aiagentsinfo.com/reports/mcp-next-6-months

Steal: implement `server/discover` + `_meta` version echo + `resultType` on every result, keep `initialize` path for legacy clients (dual-support). Deterministic tool ordering in `tools/list` is a one-line win. Maps to `bin/mcp-server.mjs`. Effort M, risk Low.

### 2. AG-UI 1.0
Source: https://docs.ag-ui.com/spec/1.0 ; https://docs.ag-ui.com/spec/1.0/schema ; https://www.copilotkit.ai/blog/ag-ui-1.0 ; https://www.copilotkit.ai/blog/developers-guide-to-the-ag-ui-protocol

31 event types in 8 families: runs/steps, text messages, tool calls, reasoning, state, activity, subagents, custom/raw. Schema is authoritative for structure; prose spec authoritative for behavior. Key additions vs our translator:
- `RUN_FINISHED.outcome` ∈ {success, interrupt, cancelled}; next run resumes with `outcome:"resume"`.
- `STATE_SNAPSHOT` / `STATE_DELTA` (RFC 6902 JSON Patch) — we only emit `STATE_SNAPSHOT` on plan verification and `STATE_DELTA` on metrics.
- Reasoning family (`REASONING_*`, `REASONING_ENCRYPTED_VALUE`) — maps to DeepSeek `reasoning_content` we already stream.
- Subagent family (`SUBAGENT_STARTED/FINISHED/ERROR` with `subagentRunId`) — maps to our delegation spans.
- Security section explicitly: model output is untrusted, validate tool args, never render streamed content as executable markup — aligns with `lib/security.mjs`.

Steal: extend `lib/protocol/ag-ui.mjs` with `outcome`, reasoning passthrough, and subagent events; emit `MESSAGES_SNAPSHOT` on resume. Effort S–M, risk Low. Adopted by Google, Microsoft, Amazon, Oracle; LangChain/Mastra/Claude Managed Agents. This is the cleanest fit for our SSE surface.

### 3. WorkflowArena
Source: https://arxiv.org/abs/2611.12856 ; https://github.com/Einsia/WorkflowArena ; https://lab.einsia.ai/workflowarena/home.html

145 long-horizon tasks, 8 domains, hidden verifier, shared 4h wall-clock budget across main agent + workers (so coordination has a *cost*). Findings: no config wins everywhere; Claude Code delegates less often in larger groups, GPT/Codex more often in smaller units; Opus-authored workflows add +6.4 (static) / +6.3 (dynamic) points to weaker executors (Kimi 35.75→46.61, DeepSeek 18.37→25.24); Astra workflows transfer *negatively* (−2.53 static) despite Astra being a stronger solo system. "Orchestration quality differs from task performance."

Steal: our `orchestration-score.mjs` already cites this. Add a **transfer experiment** to `eval/`: freeze a plan authored by a strong provider, replay it on a weaker executor, measure delta. Also adopt the shared-budget framing in `lib/budget.mjs`. Effort S, risk Low.

### 4. ClawArena-Team
Source: https://arxiv.org/abs/2606.31174 ; https://github.com/aiming-lab/ClawArena

41 scenarios, 258 rounds, fixed local subagent pool (so management is the only variable). Composite **SMS = TCR × (TPP+ROC+WPP+MCA)/4**. Findings: bottleneck is **privilege granting**, not perception — WPP never exceeds 50% for any model (subagents get ~2× the files they touch); cost and management quality decoupled (>100× cost, <4× score); cheap open models on the Pareto frontier; scores cluster in a 9.9-pt band while behaviors diverge >10×. Execution-based scoring, no LLM judge.

Steal: our `leastPrivilegePrecision()` is exactly TPP/WPP. Add **ROC** (read-only compliance: was a mutating tool granted to a read-only step?) and **MCA** (modality-choice accuracy: was an image request routed to a vision-capable tier?) to `lib/orchestration-score.mjs` + `lib/policy.mjs`. The "verify result, not method" principle validates our deterministic verifier over LLM-judge. Effort S, risk Low.

### 5. A2A v1.0
Source: https://a2a-protocol.org/latest/specification/ ; https://a2a-protocol.org/latest/blog/2026/03/12/a2a-protocol-ships-v10-production-ready-standard-for-agent-to-agent-communication/ ; adoption reality: https://emissar.ai/learn/a2a-adoption-2026 , https://webofmike.com/a2a-reality-check/ , https://apievangelist.com/2026/09/21/427-agent-cards-how-they-talk-and-what-they-do/

v1.0 (Mar 2026) adds: `supportedInterfaces[]` (ordered multi-transport: JSONRPC/GRPC/HTTP+JSON), `AgentCardSignature` (RFC 7515 JWS), native multi-tenancy (`tenant`), `contextId`, `TASK_STATE_INPUT_REQUIRED`/`AUTH_REQUIRED`, formal RFC 8785 canonical JSON. Our `agent-card.mjs` uses the older single-`url`/`preferredTransport` shape and unsigned card.

Reality check (be critical): 274 cards / 999,550 domains = 0.027%, none in top 1,000; 58.5% of GitHub cards owned by one templated-content account; 83% of card publishers also run MCP (card is a front door, not a mesh); Anthropic/OpenAI/xAI/DeepSeek don't use A2A in their own products; heavy version churn (0.3→1.0 breaking within a year). Verdict: keep the card as a discovery/identity artifact, upgrade its shape, but A2A *client* work is not worth it now. Effort S, risk Low–Med.

### 6. LangGraph (JS)
Source: https://github.com/langchain-ai/langgraphjs ; https://docs.langchain.com/oss/javascript/langgraph/checkpointers ; https://docs.langchain.com/oss/python/langgraph/interrupts ; https://temporal.io/blog/temporal-langgraph-plugin-durable-execution

MIT, 45.6k★ (Python) / 3.4k★ (JS), 4.5M weekly npm downloads, used by Replit/Uber/LinkedIn/GitLab. Mechanisms:
- **Checkpointer**: snapshot per super-step + per-task `checkpoint_writes` ("pending writes") so a failed node in a parallel batch doesn't re-run succeeded siblings — exactly our `cachedPhase`/`checkpoint` model, but more granular (per-node, not per-phase).
- **Durability modes** `exit`/`async`/`sync` — a tunable durability/perf knob we lack.
- **`interrupt()` + `Command(resume=...)`** — dynamic, conditional pause anywhere (vs our static phase checkpoints).
- **`Send`** — runtime fan-out (map-reduce / orchestrator-worker) with reducer merge.
- Caveat (from Temporal): checkpoints are durable *data*, not durable *execution* — a crashed process doesn't auto-restart; you still need an orchestration layer.

Steal (study-only; do not add @langchain/core to a zero-dep repo): per-node pending-writes in `lib/workflow.mjs`, a durability-mode knob in `lib/store.mjs`, and conditional interrupts in `lib/orchestrator.mjs`. Effort M, risk Med (dependency weight).

### 7. DBOS Transact (TS)
Source: https://github.com/dbos-inc/dbos-transact-ts ; https://revisit.tech/blog/durable-execution-in-2026-revisit-temporal-restate-and-dbos-before-you-hand-roll-retries-sagas-and-cron-jobs/ ; https://varcore.dev/blog/durable-execution-temporal-restate-and-dbos-compared/

MIT library (1.45k★), Postgres-backed, **no external orchestration server** — the only durable engine that fits a lightweight philosophy. `DBOS.runStep` journals each step; on restart, PENDING workflows resume skipping checkpointed steps. Steps do **not** retry by default (`retries_allowed=False`) — opposite of Temporal. Version-hash recovery gotcha: change one line → old version's PENDING workflows aren't recovered. Conductor control plane is proprietary.

Steal: the "library, not server" model + step-as-idempotency-boundary. If we ever add durable execution, DBOS is the candidate — but it still pulls Postgres, which violates zero-dep. For now, copy the *pattern* into `lib/store.mjs` (already JSON-file checkpointed). Effort M, risk Med.

### 8. OpenAI Agents SDK (+ Swarm lineage)
Source: https://openai.github.io/openai-agents-python/ ; https://openai.github.io/openai-agents-python/handoffs/ ; https://openai.github.io/openai-agents-python/tracing/ ; https://github.com/openai/swarm ; https://www.respan.ai/articles/openai-agents-sdk-vs-swarm

MIT, ~26k★, production (v0.26.0 Nov 2026). Mechanisms:
- **Guardrails** three kinds: input (first agent, parallel or blocking), output (final agent), tool input/output (every guarded call). Blocking is the safe default for side-effecting tools — maps to `lib/security.mjs` gate. 0.26.0 fix: stop queued function tools after input-guardrail rejection (we already drop denied steps).
- **Handoffs** as tools (`transfer_to_<agent>`) with `input_filter` for context isolation — maps to our reviewer→critic revision handoff; `input_filter` is the "subagent sees only what it needs" pattern ClawArena-Team says models are bad at.
- **Sessions** pluggable (SQLite/Redis/SQLAlchemy/Mongo/Dapr/OpenAI) + `OpenAIResponsesCompactionSession` — maps to `lib/store.mjs` + `lib/memory.mjs`.
- **Tracing**: traces/spans tree (agent/generation/function/guardrail/handoff) with `trace_include_sensitive_data` toggle — maps to `lib/telemetry.mjs` 9-span model.
- **Swarm is dead** (educational, superseded, last push Apr 2026, no releases) — do not depend; read only for the handoff mental model.

Steal: tool-level guardrails + handoff `input_filter` + sensitive-data toggle on telemetry. Effort M, risk Med (Python-first).

### 9. Restate
Source: https://restate.dev/ ; https://restate.dev/blog/durable_coroutines ; https://docs.restate.dev/ai/patterns/durable-agents ; https://github.com/restatedev/agentlib

Server is **BSL 1.1** (converts to Apache-2.0 4 yrs after each release); SDKs MIT. Durable coroutines (Nov 2026): generator-based deterministic scheduler, P50 2.5ms / P99 9ms per durable step at >10k actions/s. Agent loop example races tool `spawn()` tasks against a `steer` signal via `select()` — mid-run steering + parallel tools + durable journal. `agentlib` (2★, new Sep 2026) wraps tools/steering/MCP/approval.

Steal: generator-scheduler determinism + `select()` (race tools vs. user steering) — relevant if we add interactive steering to `lib/orchestrator.mjs`. Risk High (BSL + server). Study-only.

### 10. Temporal (+ plugins)
Source: https://temporal.io/blog/durable-flexible-multi-agent-systems ; https://go.temporal.io/platform-hub/ai-engineering/ai-reference-architecture ; https://docs.temporal.io/ai ; https://docs.temporal.io/develop/python/integrations/openai-agents

MIT (Java SDK Apache-2.0), very mature (Server 1.32.x). Core rule: **all nondeterministic I/O (LLM, tools, DB) lives in Activities, never in the Workflow body** — replay determinism. Durable timers/signals for approvals (wait days at zero compute). Plugins run LangGraph graphs / ADK / OpenAI Agents SDK as durable workflows; cross-framework orchestration (ADK child → LangGraph child). 51,200 events / 50 MB per history limit → Continue-as-New. Six CVEs Apr–Sep 2026 (self-host floor 1.30.7/1.31.3/1.32.x).

Steal: the Activities-vs-Workflow determinism boundary (our `runTool` side-effects are already isolated and never re-run on resume — we're aligned). Risk High (server + learning curve). Study-only.

### 11. CrewAI (Flows)
Source: https://docs.crewai.com/edge/en/introduction ; https://docs.crewai.com/edge/en/concepts/flows ; https://github.com/crewaiinc/crewai ; https://crewai.com/blog/crewai-oss-1-0---we-are-going-ga

MIT, 1.0 GA Oct 2025, 100k+ certified. Flows = event-driven backbone (`@start`/`@listen`/`@router`, `or_`/`and_` combinators), `@persist` state, Pydantic structured state, `@human_feedback` (v1.8+) approval gate. Crews = autonomous role agents. MCP/A2A support.

Steal: `@router` conditional routing + `@human_feedback` as a first-class approval decorator — maps to `lib/workflow.mjs` `requiresApproval` + `lib/policy.mjs`. Effort M, risk Med (Python).

### 12. Google ADK 2.0
Source: https://github.com/google/adk-python ; https://adk.dev/2.0/ ; https://adk.dev/agents/workflow-agents/ ; https://github.com/google/adk-js

Apache-2.0, GA May 2026 (Py) / Aug 2026 (TS). ADK 2.0 moves from hierarchical executors to a **graph-based Workflow runtime**: routing, fan-out/fan-in, loops, retry, dynamic nodes, HITL, nested workflows; `output_key` state passing; `exit_loop` + `max_iterations`; OpenAPI/MCP/`AgentTool`; `adk-js` is ESM/CJS/web with Zod. Template `Sequential/Parallel/Loop` agents deprecated in favor of graph workflows.

Steal: `output_key` state-passing + `exit_loop`/`max_iterations` loop guard (we have a one-retry revision gate, not a bounded loop) — maps to `lib/workflow.mjs` + `lib/orchestrator.mjs` revision gate. The TS port (`adk-js`) is the only mainstream framework with a clean Node story. Effort M–L, risk Med.

### 13. Microsoft Agent Framework (ex-Semantic Kernel / AutoGen)
Source: https://devblogs.microsoft.com/foundry/introducing-microsoft-agent-framework-the-open-source-engine-for-agentic-ai-apps/ ; https://learn.microsoft.com/en-us/semantic-kernel/frameworks/agent/agent-orchestration/ ; https://learn.microsoft.com/en-us/semantic-kernel/frameworks/process/process-core-components ; https://agentradar.cc/blog/microsoft-agent-framework-vs-semantic-kernel

MIT, MAF 1.0 Apr 2026 (successor to SK + AutoGen; SK maintained to ≥Apr 2027). Typed graph Workflow (sequential/concurrent/handoff/groupchat/magentic) + checkpoint/pause-resume. Process Framework patterns: **Fan In, Fan Out, Cycle, Map Reduce**, stateful Steps, CloudEvents, Orleans/Dapr runtimes, OTel throughout.

Steal: the named Process patterns (Fan In/Out, Cycle, Map-Reduce) as a vocabulary for `lib/workflow.mjs` topologies; magentic re-planning orchestrator. Risk Med–High (framework churn, SK→MAF migration in flight). Study-only.

### 14. AG2 (v1.x)
Source: https://github.com/ag2ai/ag2 ; https://codehalwell.github.io/AgentGuides/ag2-guide/ ; https://docs.ag2.ai/llms-full.txt

Apache-2.0, v1.3.4 (Nov 2026), active; Classic (`autogen.*`) in maintenance. **Network = Hub (registry + write-ahead log + audit trail) + typed channels** (conversation / consulting / discussion / workflow `TransitionGraph`). `Agent.as_tool`, sub-task delegation with isolated streams, OpenTelemetry, Redis-backed history/streams, HITL, MCP + A2A.

Steal: the **Hub write-ahead log + audit trail per channel** — maps to `lib/bus.mjs` + `lib/store.mjs` event log; `consulting` channel (strict one-question-one-reply, auto-closing) is a clean pattern for bounded critic calls. Effort M, risk Med (Python; Classic split confusing).

### 15. Inngest AgentKit
Source: https://github.com/inngest/agent-kit ; https://www.inngest.com/docs/durable-execution/durable-agents ; https://agentkit.inngest.com/

Apache-2.0 (AgentKit), platform. `step.run` durable steps, `step.waitForEvent` approvals, `step.invoke`/`step.sendEvent` sub-agents, Network `state.kv` + deterministic/LLM router, trajectory = trace for free, `step.score()`. State capped 32 MiB/run.

Steal: trajectory-as-trace + `step.score()` (score the *trajectory*, not just the answer) — maps to `lib/telemetry.mjs` + `lib/orchestration-score.mjs`. Risk High (platform lock-in). Study-only.

### 16. A2UI 1.0
Source: https://a2ui.org/specification/v1.0-a2ui/ ; https://developers.googleblog.com/en/a2ui-10-build-delightful-fast-reliable-agentic-experiences/

Open (Google), v1.0 Nov 2026. Declarative generative UI streamed as JSON: `createSurface`/`updateComponents`/`updateDataModel`/`deleteSurface` + bidirectional `callRendererFunction`/`callAgentFunction`. **Data, not code** — client keeps a trusted component catalog, so agent can't inject arbitrary UI (explicitly a UI-injection mitigation). Renderers: React/Angular/Lit/Flutter/SwiftUI/Compose; works inside MCP Apps (Claude/Gemini). Adopters: Atlassian, Alation, Bloomberg, ByteDance.

Steal: the data-not-code catalog model for our deliverable cards in `public/app.js` — emit A2UI `updateComponents` as an AG-UI `CUSTOM` event. Effort M, risk Med (new, renderer SDKs). Maps to `lib/protocol/ag-ui.mjs` (CUSTOM passthrough already exists).

### 17. OpenAPI → tool import (curated)
Source: https://riviera.so/guides/openapi-to-mcp-conversion ; https://github.com/mcp-use/mcp-use/blob/main/skills/openapi-to-mcp/SKILL.md ; https://tyk.io/blog/one-tool-three-surfaces-from-an-openapi-file-to-an-mcp-server-without-writing-it-twice/

Method (no dependency): only ~23% of OpenAPI ops convert cleanly; 200 auto-generated tools make agents *dumber* (context cost per step + atomicity anti-pattern). Curate to 5–15 outcome-oriented tools; spec is source of truth for names/descriptions/schemas; auth lives outside the tool input; validate spec first (operationId, required bodies, local `$ref`, one security scheme). Maps to `lib/tools.mjs` + `lib/security.mjs` (schema validation already in `verifyPlan`). Effort S, risk Low.

### 18. AAIF governance + Agent Skills / Open Responses
Source: https://aaif.io/about ; https://www.anthropic.com/news/donating-the-model-context-protocol-and-establishing-of-the-agentic-ai-foundation ; https://www.linuxfoundation.org/press/agentic-ai-foundation-announces-four-new-projects-agent-skills-open-responses-openenv-and-opensandbox ; https://safeguard.sh/resources/blog/agentic-ai-foundation-explained-linux-foundation-governance-for-mcp-and-agent-standards

AAIF (Linux Foundation directed fund, Dec 2025) now hosts 10 projects: MCP, goose, AGENTS.md, A2A, Agent Router, agentgateway, Agent Skills, Open Responses, OpenEnv, OpenSandbox. Relevant steals: **Agent Skills** = portable `SKILL.md` (we already implement `skills/*/SKILL.md` — we're aligned with the standard); **Open Responses** = multi-provider schema/streaming based on OpenAI Responses API (relevant to `lib/llm.mjs` provider adapters). Effort S, risk Low.

---

## Rejected / hype list (be explicit)

- **OpenAI Swarm** — DEAD. Superseded by Agents SDK, last push Apr 2026, no releases, README says "not for production." Read for the handoff concept only; never depend. https://github.com/openai/swarm
- **IBM ACP (Agent Communication Protocol)** — ARCHIVED. Merged into A2A Aug 2025; repo read-only; BeeAI renamed Agent Stack on A2A. Do not implement. https://github.com/i-am-bee/acp
- **Semantic Kernel (standalone)** — DEPRECATED-in-favor-of MAF. Still maintained to ≥Apr 2027 but "Semantic Kernel is now Microsoft Agent Framework"; new features go to MAF. Don't build new on SK. https://raw.githubusercontent.com/microsoft/semantic-kernel/main/python/README.md
- **A2A as a live agent mesh** — HYPE relative to reality. 0.027% web penetration, none in top 1,000, 58.5% of GitHub cards from one templated account, no signature on any crawled card, big vendors absent. Keep the card as identity/discovery; do **not** build an A2A client or a cross-org delegation flow. https://emissar.ai/learn/a2a-adoption-2026 , https://webofmike.com/a2a-reality-check/
- **MCP official registry as a trust/security layer** — HYPE. In preview, "deliberately unopinionated," no security scanning (delegated to npm/PyPI/aggregators), hosts must use a marketplace not the registry directly. Don't treat registry presence as vetting. https://www.aiagentsinfo.com/reports/mcp-next-6-months
- **Temporal / Restate / Inngest as dependencies** — REJECT for this repo. All require an external server/platform, violating zero-dependency. Restate server is BSL 1.1 (not OSS). Steal the *patterns* (Activities boundary, durable steps, trajectory scoring), not the runtimes. https://revisit.tech/blog/durable-execution-in-2026-revisit-temporal-restate-and-dbos-before-you-hand-roll-retries-sagas-and-cron-jobs/
- **"MCP 2.0" branding** — HYPE/noise. The spec is versioned by date (`2026-07-28`), never "2.0"; the real change (statelessness) is bigger than the name suggests. Don't chase the label, chase the spec. https://dev.to/heinrichneb/everyone-calls-it-mcp-20-the-spec-never-does-and-the-real-change-is-bigger-1383
- **LLM-as-judge for orchestration scoring** — REJECT (for the deterministic parts). ClawArena-Team and WorkflowArena both use execution-based verification precisely to avoid judge drift; our deterministic verifier is the right call. Reserve LLM-judge for free-form deliverable grading only. https://arxiv.org/abs/2606.31174
- **1:1 OpenAPI→MCP conversion** — ANTI-PATTERN. 200 tools poison the agent (context cost + atomicity). Curate to 5–15 outcomes. https://tyk.io/blog/one-tool-three-surfaces-from-an-openapi-file-to-an-mcp-server-without-writing-it-twice/

---

## Concrete next commits

Ordered by value/effort. Each is zero-dependency unless noted.

1. **`feat(mcp): add server/discover + stateless version negotiation (2026-07-28), keep legacy initialize fallback`** — `bin/mcp-server.mjs`. Add `_meta` version echo, `resultType:"complete"` on all results, deterministic `tools/list` order. Add `tests/mcp.test.mjs` cases for both protocol versions. (Source: MCP 2026-07-28.)

2. **`feat(agui): emit RUN_FINISHED.outcome, reasoning passthrough, and subagent events`** — `lib/protocol/ag-ui.mjs` + `server.mjs`. Map `done`→`outcome:"success"`, revision gate→`"interrupt"`, cancel→`"cancelled"`; map DeepSeek `reasoning_content`→`REASONING_*`; map delegation spans→`SUBAGENT_*`. (Source: AG-UI 1.0.)

3. **`feat(score): add read-only-compliance (ROC) and modality-choice-accuracy (MCA) to orchestration score`** — `lib/orchestration-score.mjs` + `lib/policy.mjs`. ROC = no mutating tool on a read-only step; MCA = image/video request routed to a vision-capable tier. (Source: ClawArena-Team.)

4. **`test(eval): add workflow-transfer experiment (strong-plan → weak-executor delta)`** — `eval/`. Freeze a plan from a strong provider, replay on a weaker executor, assert positive delta; guards against the Astra-style negative-transfer failure. (Source: WorkflowArena.)

5. **`feat(workflow): per-node pending-writes + durability-mode knob (exit/async/sync)`** — `lib/workflow.mjs` + `lib/store.mjs`. Checkpoint succeeded nodes within a parallel batch so a sibling failure doesn't re-run them; expose a durability knob. (Source: LangGraph checkpointer.)

6. **`feat(workflow): bounded loop guard (max_iterations + exit condition) for revision`** — `lib/orchestrator.mjs` revision gate + `lib/workflow.mjs`. Replace the single-retry gate with a bounded loop (`max_iterations`, `exit_loop` tool) for iterative refine cycles. (Source: Google ADK 2.0 LoopAgent.)

7. **`feat(protocol): upgrade agent card to v1.0 shape (supportedInterfaces[], AgentCardSignature, contextId, INPUT_REQUIRED)`** — `lib/protocol/agent-card.mjs`. Keep serving it; do not add an A2A client. (Source: A2A v1.0.)

8. **`feat(tools): OpenAPI/curated tool-import doc + 5–15 outcome-tool guideline`** — `lib/tools.mjs` + `CONTRIBUTING.md`. Document the curation rule and spec-as-source-of-truth; add a `tools/list` determinism test. (Source: OpenAPI→MCP curation.)

9. **`feat(a2ui): emit deliverable cards as A2UI updateComponents via AG-UI CUSTOM`** — `lib/protocol/ag-ui.mjs` + `public/app.js`. Data-not-code catalog; no executable agent UI. (Source: A2UI 1.0.)

10. **`docs(research): record durable-execution pattern study (Activities boundary, trajectory scoring) — no runtime added`** — `research/` + `REFERENCE_NOTES.md`. Capture Temporal/Restate/DBOS patterns as design notes; explicitly record the zero-dependency rejection of the runtimes. (Sources: Temporal, Restate, DBOS.)