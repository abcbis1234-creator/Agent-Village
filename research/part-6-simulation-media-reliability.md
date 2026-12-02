# Part 6 — Agent Simulation/City, Media Generation & Reliability Primitives

Research date: 2026-11-30. Scope: deep web research on generative-agent simulation frameworks, agent economies/governance, image/video/TTS generation stacks, and reliability primitives (durable execution, idempotency, circuit breaking, JSON repair, context compression, SSE backpressure, observability, sandboxed execution, rate limiting), evaluated against the Agent Village codebase (zero-dependency Node 20+, village/city metaphor, Town/Station/Workbench UI, board, god mode, chronicle, agent genome/citizen/ledger, video/image stubs, SSE, checkpoint/resume, circuit breakers, JSON repair, fallback routing, MCP server).

Every candidate names a primary source URL. "Maps to" uses real repo paths. Effort = S/M/L. Risk flags dependency weight, license, and immaturity. Dead/hype projects and license traps are called out explicitly in the Rejected list.

Repo files referenced throughout:
- `lib/town.mjs` — deterministic simulation tick (OpenWants + Emergent City-inspired); agents notice/claim open wants.
- `lib/godmode.mjs` — player-as-god world actions (airdrop/smite/weather/blackout/rumor/festival) → world events.
- `lib/chronicle.mjs` — Markdown town newspaper from world events/runs/wants.
- `lib/wants.mjs` — open-want economy (open→claimed→fulfilled).
- `lib/agents.mjs` — 8-role agent genome (id/name/role/system/maxTokens).
- `lib/archivist.mjs` — guarded memory ledger with `correct()` supersede + provenance.
- `lib/store.mjs` — persistence: world[], wants[], runs{}, checkpoints{}, audit[], video{}.
- `lib/memory.mjs`, `lib/memory-router.mjs`, `lib/graph-memory.mjs` — bi-temporal graph memory + router.
- `lib/json.mjs` — parser-driven JSON extraction/repair (already cites jsonrepair family).
- `lib/retry.mjs` — `withRetry` + full-jitter backoff + error classification.
- `lib/llm.mjs` — per-provider `CircuitBreaker`, `chatStreamWithFallback`, `providerHealth`.
- `lib/routing/free-first.mjs` — free-first tier router (cost/latency heuristics).
- `lib/budget.mjs` — token/cost/latency/node/tool caps.
- `lib/metrics.mjs` — counters + p50/p95/p99 latency.
- `lib/telemetry.mjs` — 9 agent-specific span kinds + 14 fault types.
- `lib/video/*` — pipeline, sources, render (ffmpeg), effects, keyframes, audio, music, captions.
- `lib/tools.mjs` — tool registry incl. `sd_generate` (Stable Diffusion stub).
- `server.mjs` — SSE server; `streamRun()` emit path (line ~625), world_event stream (line ~460).
- `bin/ffmpeg`, `bin/ffprobe` — repo-local media binaries.

---

## Executive summary — top 5

1. **francemazzi/worldsim is the single most directly stealable simulation engine for a zero-dep Node repo.** MIT, TypeScript, Node-native, and it already implements the exact primitives our `lib/town.mjs` lacks: a perception layer (Stimulus→Perception→Attention→Topic→Needs→Affordance), a `ControlAgent` governance verdict loop (allowed/warned/blocked), a `BatchExecutor` semaphore so one agent failure never crashes a tick, an `ActivityScheduler` (`activeTickRatio`, sleep cycles, cooldown) for 1000+ agents, `controlSamplingRate` to cut governance LLM calls 70–90%, and proximity-scoped broadcast radius. We steal the *design*, not the dependency (it pulls LangGraph). Source: https://github.com/francemazzi/worldsim , https://francemazzi.github.io/worldsim/architecture , https://francemazzi.github.io/worldsim/scaling

2. **Stanford Smallville's memory stream is the canonical mechanism behind our memory + chronicle, and its three-score retrieval is a concrete upgrade to `lib/memory-router.mjs`.** score = recency (exp decay 0.995/hr since last access) + importance (LLM 1–10 at creation) + relevance (embedding similarity), equal weights; reflection fires when accumulated recent importance crosses ~150, writing cited higher-level memories back into the stream; daily recursive planning (day→hour→5–15 min). The ablation proves each component matters. Source: https://arxiv.org/abs/2304.03442 , https://dl.acm.org/doi/10.1145/3586183.3606763 , code (Apache-2.0) https://github.com/joonspk-research/generative_agents

3. **Media licensing is a minefield where the model *weights* license, not the UI license, decides commercial use — and our `sd_generate`/video stubs must encode a commercial-safe allowlist.** Safe: FLUX.1 [schnell] (Apache-2.0), SDXL 1.0 (OpenRAIL++-M, commercial w/ use restrictions), Wan 2.2 (Apache-2.0), Kokoro-82M & Qwen3-TTS (Apache-2.0). Traps: FLUX.1/2 [dev] (non-commercial), SD 3.5 (<$1M rev), HunyuanVideo 1.5 (excludes EU/UK/SK), LTX-2.5 (<$10M rev), MiniMax H3 (excludes US/EU/UK/SK), XTTS v2 (non-commercial, Coqui dead — no clearance path), ComfyUI (GPL-3.0), AUTOMATIC1111 (AGPL-3.0). Sources: https://localaimaster.com/blog/local-image-model-licenses-commercial-use , https://quantacloud.net/guides/open-source-video-generation-models , https://www.cartesia.ai/learn/open-source-tts

4. **Our SSE emit path has a real backpressure hole: `server.mjs` `emit()` calls `res.write()` in try/catch but never checks the return value, never waits for `'drain'`, and enforces no per-client byte budget.** A single slow consumer grows the Node heap without bound (the documented Node failure mode). The fix is small and zero-dep: check `res.write()` → if false, await `'drain'` (or drop-oldest past a ~256 KiB `writableLength` budget and let the client resume via `Last-Event-ID`, which we already support). Sources: https://www.server-sent-events.com/backend-stream-generation-connection-management/rate-limiting-backpressure-handling/handling-slow-consumers-with-sse-backpressure , https://www.thenodebook.com/realtime/realtime-backpressure

5. **Reliability primitives split cleanly into "steal the pattern" (zero-dep) vs "reject the runtime."** Steal: idempotency keys derived deterministically as `runId:nodeId` (Temporal/AWS pattern) for our checkpoint/side-effect boundary; EWMA health + single half-open probe + priority admission tiers for `lib/llm.mjs`/`lib/routing/free-first.mjs`; `JSON.parse` fast-path + streaming repair for `lib/json.mjs`; offload-large-tool-results + summarize-at-threshold for context compression. Reject as dependencies: Temporal/Restate/Inngest (external server), Deno Sandbox/Firecracker (infra), Wasmtime (only if we ever add a code tool — and AGENTS.md currently forbids shell). Sources: https://temporal.io/blog/idempotency-and-durable-execution , https://github.com/fragompul/llmgateway , https://docs.aws.amazon.com/durable-execution/patterns/best-practices/idempotency/

---

## Ranked table

Rank = priority for Agent Village given the zero-dependency constraint. "Steal" = mechanism worth copying, not the dependency.

| # | Candidate | Type | License / Maturity | Mechanism worth stealing | Maps to | Effort | Risk |
|---|-----------|------|--------------------|--------------------------|---------|--------|------|
| 1 | **francemazzi/worldsim** | Simulation engine | MIT / TS, active (v1.5.0) | Perception stack (Stimulus→Perception→Attention→Topic→Needs→Affordance); ControlAgent verdicts (allowed/warned/blocked); BatchExecutor semaphore; ActivityScheduler (activeTickRatio/sleep/cooldown); controlSamplingRate; proximity broadcast radius | `lib/town.mjs`, `lib/godmode.mjs`, `lib/policy.mjs`, `lib/security.mjs` | M | Low (study-only; pulls LangGraph) |
| 2 | **Stanford Generative Agents** | Research/paper+code | Apache-2.0 / canonical | Memory stream; 3-score retrieval (recency+importance+relevance); reflection threshold ~150 with cited write-back; recursive daily planning | `lib/memory.mjs`, `lib/memory-router.mjs`, `lib/archivist.mjs`, `lib/chronicle.mjs` | M | Low |
| 3 | **SSE backpressure (Node pattern)** | Reliability pattern | n/a (method) | Check `res.write()` return; await `'drain'`; per-client byte budget (~256 KiB `writableLength`); drop-oldest vs disconnect; laggard timeout | `server.mjs` `streamRun()` emit | S | Low |
| 4 | **Idempotency keys (Temporal/AWS)** | Reliability pattern | n/a (method) | Deterministic key `runId:nodeId` constant across retries; at-least-once + idempotency = effectively-once; sliding-window dedup; generate key *inside* the step | `lib/store.mjs`, `lib/orchestrator.mjs`, `server.mjs` | S–M | Low |
| 5 | **Circuit breaker + EWMA + priority routing** | Reliability pattern | MIT (llmgateway) / OSS | EWMA health per provider; single half-open probe; failure_threshold/success_threshold/timeout; priority admission tiers (premium/standard/bulk); cost/latency/quality strategies | `lib/llm.mjs`, `lib/routing/free-first.mjs`, `lib/budget.mjs` | M | Low–Med |
| 6 | **Google DeepMind Concordia** | Simulation library | Apache-2.0 / mature (1.4k commits) | Game Master pattern (GM resolves player actions, checks plausibility) = our god mode; entity-component + prefabs; run_loop role assignment | `lib/godmode.mjs`, `lib/town.mjs`, `lib/agents.mjs` | M | Low (Python; study-only) |
| 7 | **a16z-infra/ai-town** | Simulation starter kit | MIT / 10.8k★, active | `tick()` agent loop; `inProgressOperation` (one op at a time); memory w/ reflection; conversation/proximity; activities plugin | `lib/town.mjs`, `lib/store.mjs` | M | Med (Convex dep; study-only) |
| 8 | **Context compression (Deep Agents/ACON)** | Reliability pattern | MIT/Apache (SDK) / research | Offload tool results >20k tokens to FS w/ preview; summarize at 85% window, retain 10% recent; recency-prune whole tool call/response pairs + summarize; ACON iterative guideline refinement (26–54% fewer tokens) | `lib/memory.mjs`, `lib/memory-router.mjs`, `lib/budget.mjs`, `lib/orchestrator.mjs` | M | Low–Med |
| 9 | **jsonrepair + llm-json-repair** | JSON repair lib | ISC / MIT, zero-dep | `JSON.parse` fast-path (no repair overhead on clean input); streaming parser; fenced-content preference; idempotent repair | `lib/json.mjs` | S | Low |
| 10 | **OpenTelemetry GenAI semconv** | Observability spec | Apache-2.0 / Development | `gen_ai.*` attrs; agent spans (invoke_agent client/internal, create_agent, execute_tool, invoke_workflow, plan, retrieval, memory); `gen_ai.client.operation.duration`; `gen_ai.conversation.compacted` | `lib/telemetry.mjs`, `lib/metrics.mjs` | M | Med (spec churn) |
| 11 | **FLUX.1 [schnell] / SDXL** | Image model | Apache-2.0 / OpenRAIL++-M | Commercial-safe default image backend; use-restriction pass-through for SDXL derivatives | `lib/tools.mjs` (`sd_generate`), `lib/video/sources.mjs` | S | Low (license) |
| 12 | **Wan 2.2 (Apache-2.0)** | Video model | Apache-2.0 / open weights | Commercial-safe open video; TI2V-5B fits 24 GB (8 GB offload); I2V-A14B for image→video | `lib/video/sources.mjs`, `lib/video/pipeline.mjs` | M | Med (GPU weight) |
| 13 | **ffmpeg `filter_complex`** | Media pipeline | LGPL/GPL (binary) | File-based graph via `-/filter_complex script.txt` to dodge `MAX_ARG_STRLEN` (128 KB); `split`/`overlay`/`concat`; `scale=...:-2` even dims | `lib/video/render.mjs`, `effects.mjs`, `keyframes.mjs`, `audio.mjs` | S–M | Low |
| 14 | **Hosted video APIs (Runway/Pika/Luma/Kling)** | Media API | Commercial per-second | Per-second billing adapters; commercial terms; model-router pattern (Runway Model Router) | `lib/video/sources.mjs` | M | Med (cost) |
| 15 | **AgentCity (constitutional governance)** | Governance research | arXiv / CC | 4 primitives: immutable rule substrate, economic substrate, tamper-evident audit ledger, verifiable transparency; separation of power | `lib/policy.mjs`, `lib/archivist.mjs` (ledger), `lib/godmode.mjs` | M | Low (design) |
| 16 | **TTS: Kokoro-82M / Qwen3-TTS** | Voice model | Apache-2.0 | Commercial-safe TTS adapter; voice-clone from 3s ref; ducking under voice (we already spec it) | `lib/video/audio.mjs`, `lib/video/music.mjs` | S–M | Low (license) |
| 17 | **Rate limiting (token bucket + priority)** | Reliability pattern | n/a (method) | Token-bucket per caller; priority admission (premium/standard/bulk thresholds); per-caller token budgets charged up front | `lib/budget.mjs`, `server.mjs` | S | Low |
| 18 | **Magentic Marketplace (Microsoft)** | Agent-economy env | MIT (open-source) | Two-sided agent market lifecycle (search→inquiry→negotiate→transact); manipulation/bias eval harness | `lib/wants.mjs`, `eval/` | M | Med (research) |
| 19 | **ChatDev 2.0 (DevAll)** | Multi-agent platform | Apache-2.0 / active | Zero-code agent/workflow config; "Evolving Orchestration" (puppeteer, NeurIPS 2025) | `lib/workflow.mjs`, `lib/evolution/gepa.mjs` | M | Med (Python) |
| 20 | **AgentVerse** | Multi-agent framework | Apache-2.0 / ~4.5k★ | Environment/agent/rule/recorder abstraction; dynamic expert recruitment; dual task-solving/simulation | `lib/orchestrator.mjs`, `lib/town.mjs` | M | Med (Python; refactor churn) |
| 21 | **miniverse (ianscott313)** | Pixel-world sim | MIT / 296★ | Framework-agnostic REST act API (`/api/act`, inbox, webhook); agent state machine (working/thinking/speaking/idle/sleeping) | `lib/town.mjs`, `server.mjs`, `public/app.js` | S–M | Low |
| 22 | **miniverse (miniverse-ai)** | Sim library | (repo) / alpha | Deterministic physics + partial observability + memory strategies (simple/BM25/semantic); world-engine LLM vs deterministic | `lib/town.mjs`, `lib/memory-router.mjs` | M | Med (alpha APIs) |
| 23 | **MetaGPT** | Multi-agent framework | MIT / ~71k★ but slowing | SOP-as-code; structured intermediate artifacts (requirements→design→tasks→code→QA) as handoff contract | `lib/orchestrator.mjs`, `lib/agents.mjs` | M | Med (last rel. Apr 2024) |
| 24 | **Economy of Minds** | Agent-economy research | arXiv | Auction-for-the-right-to-act; wealth-based agent selection/mutation (evolutionary) | `lib/wants.mjs`, `lib/evolution/gepa.mjs` | L | Med (research) |
| 25 | **Deno Sandbox / Firecracker / Wasmtime** | Sandbox | Apache/MIT / infra | Capability-based WASM (~0.2ms, deny-by-default); microVM (<1s, secrets never in env, egress allowlist) | (none yet; future code tool) | L | High (infra; AGENTS.md forbids shell) |
| 26 | **CYMONIA (SignalLayerLabs)** | Agent sim | Unclear / tiny | Persistent human-linked "Citizen" with public evolution; GitHub-auth identity | `lib/agents.mjs` (citizen/genome) | M | High (license unclear, unproven) |

---

## Detailed notes

### 1. francemazzi/worldsim — highest priority
Sources: https://github.com/francemazzi/worldsim ; https://francemazzi.github.io/worldsim/architecture ; https://francemazzi.github.io/worldsim/scaling ; https://francemazzi.github.io/worldsim/perception ; https://www.npmjs.com/package/worldsim

MIT, TypeScript, Node-native, published on npm (v1.5.0). This is the closest existing analogue to what `lib/town.mjs` wants to become, and it is built in our exact runtime.

Mechanisms worth stealing (all map to `lib/town.mjs` + `lib/godmode.mjs` + `lib/policy.mjs`):
- **Perception layer** (opt-in): `Stimulus → Perception → Attention → Topic → Needs → Affordance`. Speech and entity events become stimuli an agent must physically perceive before reacting; strict mode drops unheard speech. This is the "agents only know what they sense" upgrade our current broadcast-to-all tick lacks.
- **ControlAgent governance**: ingests rules at bootstrap, `evaluateActions()` returns `allowed | warned | blocked`, and has a `control_agent` tool to pause/resume/stop other agents autonomously. Maps directly onto `lib/security.mjs` + `lib/policy.mjs` verdict shape.
- **BatchExecutor** uses `executeSettled()` so one agent's failure never crashes the tick — exactly the resilience our tick needs before it runs on a timer.
- **ActivityScheduler**: `defaultActiveTickRatio` (e.g. 0.1 = 10% of agents active per tick for 10k+ agents), per-agent `sleepCycle`, `cooldownTicks`, `actionsPerHour`; agents with pending messages bypass the gate.
- **controlSamplingRate** (0.1–0.3): evaluate only a fraction of actions, auto-approve the rest — cuts governance LLM calls 70–90%.
- **defaultBroadcastRadius**: proximity-scoped messaging instead of global broadcast.

Effort M, risk Low (study-only; it pulls LangGraph + Convex-style stores, which we do not adopt).

### 2. Stanford Generative Agents — the canonical memory/chronicle mechanism
Sources: https://arxiv.org/abs/2304.03442 ; https://dl.acm.org/doi/10.1145/3586183.3606763 ; https://github.com/joonspk-research/generative_agents (Apache-2.0)

The architecture our `lib/memory.mjs` + `lib/archivist.mjs` + `lib/chronicle.mjs` already gesture at:
- **Memory stream**: append-only log of natural-language observations, each with creation time, last-access time, importance (1–10).
- **Retrieval score** = recency + importance + relevance (equal weights). Recency = `0.995^h` (h = game hours since last retrieval); clock resets on retrieval. Relevance = embedding similarity. This is a concrete, cheap upgrade to `lib/memory-router.mjs` (which today routes on heuristics).
- **Reflection**: when accumulated importance of recent observations crosses ~150, the agent asks the LLM for the 3 most salient questions, retrieves evidence, and writes 5 cited higher-level insights back into the stream — building a reflection tree. Maps to `lib/chronicle.mjs` (the "story" artifact) and `lib/archivist.mjs` `correct()`.
- **Planning**: day plan → hour → 5–15 min, revised when a new observation warrants reaction. The ablation (full > no-reflection > no-reflection-or-planning > crowdworker) proves each part matters.

Effort M, risk Low. Note the honest caveat from multiple analyses: "believable" ≠ correct; 25 agents / 2 days is a small result.

### 3. SSE backpressure — concrete gap in `server.mjs`
Sources: https://www.server-sent-events.com/backend-stream-generation-connection-management/rate-limiting-backpressure-handling/handling-slow-consumers-with-sse-backpressure ; https://www.thenodebook.com/realtime/realtime-backpressure ; https://server-sent-events.com/frontend-consumption-client-patterns/non-browser-sse-clients/consuming-sse-in-nodejs/

Confirmed by reading `server.mjs` (~line 620–635): `emit()` does `try { res.write(...) } catch { closed = true }`. It never inspects the boolean return of `res.write()`, never awaits `'drain'`, and keeps no per-client byte budget. Per the Node docs and multiple 2026 references, ignoring the `false` return grows the internal write buffer until OOM — one slow mobile client is enough.

Zero-dep fix (maps to `server.mjs` `streamRun()`):
- Wrap writes: `if (!res.write(frame)) await once(res, 'drain')` (with a laggard timeout).
- Or fan-out policy: track `res.writableLength`; if it exceeds ~256 KiB, drop-oldest (for world_event/live) or disconnect (for correctness-critical run streams) and rely on the `Last-Event-ID` replay we already implement (line ~630).
- Keep `X-Accel-Buffering: no` (already set) and add a heartbeat comment frame for idle proxies.

Effort S, risk Low.

### 4. Idempotency keys — durable-execution pattern for our checkpoint boundary
Sources: https://temporal.io/blog/idempotency-and-durable-execution ; https://docs.temporal.io/best-practices/error-handling ; https://docs.aws.amazon.com/durable-execution/patterns/best-practices/idempotency/ ; https://learn.temporal.io/tutorials/typescript/standalone-activities

We already "never re-run tools with side effects" and `saveCheckpoint(runId, node, data)`. The missing piece is a *stable idempotency key*:
- Derive `idempotencyKey = ${runId}:${nodeId}` (Temporal's `workflowRunId + activityId`). It is constant across retries, unique per run — so a re-executed node is deduped by the store/sink, not by hope.
- Generate the key *inside* the step (AWS warning: a key generated outside a step changes on replay and defeats dedup).
- At-least-once (our retry) + idempotency (our key) = effectively-once side effects.
- Bound the dedup window (sliding-window store, ~3 days) so state does not grow forever (claydon.co lesson).

Maps to `lib/store.mjs` (`saveCheckpoint`/`getCheckpoint`), `lib/orchestrator.mjs` (node execution), `server.mjs` (`POST /api/run` create — add `Idempotency-Key` header support). Effort S–M, risk Low.

### 5. Circuit breaker + EWMA + priority routing
Sources: https://github.com/fragompul/llmgateway (MIT, pure-stdlib Python, AdaptiveRouting EWMA); https://developer.konghq.com/ai-gateway/load-balancing (peak EWMA, lowest-latency/lowest-usage/priority); http://dvarahq.com/docs/routing (EWMA latency-aware, priority admission tiers); https://github.com/lbougan/distributed-inference-router (sliding 1s buckets, single half-open probe, backpressure 429); https://www.ferrolabs.ai/features/circuit-breaker (per-provider failure_threshold/success_threshold/timeout)

Our `lib/llm.mjs` `CircuitBreaker` + `lib/routing/free-first.mjs` tiers are the right skeleton. Concrete steals:
- **EWMA health** per provider+model instead of a plain failure count (Kong peak-EWMA; llmgateway AdaptiveRouting) — picks up regional congestion within a handful of samples.
- **Single half-open probe** (distributed-inference-router) rather than a probe flood.
- **Priority admission tiers**: premium (throttle at 100% load), standard (80%), bulk (50%), returning HTTP 429 `priority_throttled` (DVARA). Maps onto `lib/budget.mjs` + a new admission gate in `server.mjs`.
- **Fallback only before first token** for streams (ai-gateway pattern) — we already stream; encode the rule.

Effort M, risk Low–Med.

### 6. Google DeepMind Concordia — Game Master = god mode
Source: https://github.com/google-deepmind/concordia (Apache-2.0); https://arxiv.org/abs/2312.03664

Concordia's central abstraction is a **Game Master (GM)** entity that simulates the environment and translates player natural-language actions into plausible outcomes (checking physical plausibility). This is precisely `lib/godmode.mjs` generalized: instead of a fixed `GOD_ACTIONS` enum, a GM entity adjudicates arbitrary actions against world rules. The entity-component + prefab model (instantiate a prefab, override name/instructions/goal) maps to `lib/agents.mjs` genome. `run_loop` assigns player/GM roles per call (roles, not classes) — a clean pattern for our tick. Effort M, risk Low (Python; study-only).

### 7. a16z-infra/ai-town — tick loop + single in-flight op
Source: https://github.com/a16z-infra/ai-town (MIT, 10.8k★); https://deepwiki.com/a16z-infra/ai-town/3-agent-system

The `Agent.tick()` model with `inProgressOperation` (one async op at a time, often an LLM call) and `toRemember`/`lastConversation` is a clean, battle-tested loop. Memory has reflection; conversations are proximity/invite based. Maps to `lib/town.mjs` + `lib/store.mjs`. Effort M, risk Med (Convex backend dependency — study the design, do not adopt Convex).

### 8. Context compression
Sources: https://www.langchain.com/blog/context-management-for-deepagents ; https://proceedings.mlr.press/v306/kang26b.html (ACON); https://arxiv.org/html/2606.10209 (Less Context, Better Agents); https://www.llmlingua.com/

Production pattern from Deep Agents (maps to `lib/memory.mjs` + `lib/orchestrator.mjs` context assembly + `lib/budget.mjs`):
- Offload any tool result >20,000 tokens to the filesystem, substitute a path + 10-line preview.
- At 85% of the model window, truncate old write/edit tool args to pointers.
- When offloading is exhausted, summarize (structured: intent, artifacts, next steps) and write the full transcript to FS as canonical record.
- "Less Context, Better Agents": recency-prune *whole* tool call/response pairs + summarize evicted pairs → 62.7% fewer tokens, +20 pts task success.
- ACON: iteratively refine compression guidelines from failure analysis (no fine-tuning) → 26–54% peak-token reduction.

Effort M, risk Low–Med.

### 9. jsonrepair + llm-json-repair
Sources: https://github.com/josdejong/jsonrepair (ISC, 5.7M weekly dl, zero-dep, streaming); https://www.npmjs.com/package/llm-json-repair (MIT, zero-dep, schema validation); https://pypi.org/project/json-repair (MIT)

Our `lib/json.mjs` already cites this family. Two concrete steals:
- **`JSON.parse` fast-path**: llm-json-repair returns already-valid input unchanged (same string instance) and only repairs when needed — 91k ops/s clean vs 7k for naive repair. We should short-circuit `JSON.parse` before the parser.
- **Streaming repair** for truncated LLM output (jsonrepair streams infinitely large docs).
- **Fenced-content preference**: prefer ` ```json ` fenced blocks over prose braces (the .NET LlmJson "extraction picks first plausible candidate" honesty note).

Effort S, risk Low.

### 10. OpenTelemetry GenAI semantic conventions
Sources: https://opentelemetry.io/blog/2026/genai-observability ; https://github.com/open-telemetry/semantic-conventions-genai ; https://john-hodge.com/blog/opentelemetry-genai-semantic-conventions

Status: **Development** (not stable) — "OpenTelemetry-compatible is not yet a sufficient schema contract." Our `lib/telemetry.mjs` has 9 custom span kinds; the OTel agent spans to align to: `gen_ai.invoke_agent.client`/`.internal`, `gen_ai.create_agent.client`, `gen_ai.execute_tool.internal`, `gen_ai.invoke_workflow.internal`, `gen_ai.plan.internal`, `gen_ai.retrieval` (new), `gen_ai.memory.client`. Attributes: `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`/`output_tokens`, `gen_ai.response.finish_reasons`, `gen_ai.conversation.id`, `gen_ai.conversation.compacted` (positive indicator of compaction — directly relevant to our context-compression work). Metrics: `gen_ai.client.operation.duration`, `gen_ai.client.token.usage`. Effort M, risk Med (spec churn; pin a version).

### 11–14. Media generation stack
Sources: https://localaimaster.com/blog/local-image-model-licenses-commercial-use ; https://huggingface.co/black-forest-labs/FLUX.1-schnell ; https://quantacloud.net/guides/open-source-video-generation-models ; https://github.com/Wan-Video/Wan2.2 ; https://www.ffmpeg-micro.com/blog/ffmpeg-filter-complex-explained ; https://gitbib.github.io/ffmpeg-wrap/guide ; https://aibizhub.io/articles/runway-vs-kling-vs-pika-vs-luma/ ; https://dev.runway.com/pricing

- **Image**: default `sd_generate` to FLUX.1 [schnell] (Apache-2.0) or SDXL 1.0 (OpenRAIL++-M, commercial with use restrictions). Never default to FLUX [dev] (non-commercial) or SD 3.5 (revenue-capped). Encode a commercial-safe allowlist in `lib/tools.mjs` + `lib/video/sources.mjs`.
- **Video (open)**: Wan 2.2 (Apache-2.0) is the only unrestricted open family; TI2V-5B runs on 24 GB (8 GB with ComfyUI offload). LTX-2.5 (<$10M rev), HunyuanVideo 1.5 (territory-excluded), MiniMax H3 (territory-excluded) are conditional.
- **Video (hosted)**: Runway/Pika/Luma/Kling bill per second; commercial terms vary (Pika commercial only on Creator+; Luma from Plus; Runway from Standard). Add adapters behind `lib/video/sources.mjs`. Note: OpenAI removed the Sora Videos API on 2026-09-24.
- **ffmpeg**: use `-/filter_complex script.txt` (ffmpeg 7.0+) to load the graph from a file and avoid `MAX_ARG_STRLEN` (128 KB) `E2BIG` failures on large graphs; `split`/`asplit` to reuse a stream; `scale=...:-2` for even dimensions. Maps to `lib/video/render.mjs`, `effects.mjs`, `keyframes.mjs`, `audio.mjs`.

### 15–17. Governance, TTS, rate limiting
Sources: https://arxiv.org/html/2604.07007 (AgentCity); https://arxiv.org/abs/2510.25779 (Magentic Marketplace); https://www.cartesia.ai/learn/open-source-tts ; https://quantacloud.net/guides/open-source-tts-models

- **AgentCity**: four governance primitives — immutable rule substrate, incentive-compatible economic substrate, tamper-evident audit ledger, verifiable transparency. Maps to `lib/policy.mjs` + `lib/archivist.mjs` (the ledger is literally our audit[] + provenance) + `lib/godmode.mjs`.
- **TTS**: Kokoro-82M (Apache-2.0, 82M, CPU) for fixed voices; Qwen3-TTS (Apache-2.0, 3s cloning) for cloning; Piper (GPL-3.0 engine + per-voice licenses) for edge. We already spec `ducking` in `lib/video/audio.mjs`/`music.mjs`; add a TTS adapter that feeds the ducking reference track.
- **Rate limiting**: token-bucket per caller + priority admission tiers (premium/standard/bulk) + per-caller token budgets charged up front (inference-gateway pattern). Maps to `lib/budget.mjs` + `server.mjs`.

---

## Rejected / hype list (be explicit)

- **AUTOMATIC1111 (stable-diffusion-webui)** — AGPL-3.0 **and stale** (last release v1.10.1 Feb 2025; last push Mar 2026). AGPL §13 network copyleft means hosting a modified version obliges source disclosure; importing it into our app makes our app part of the combined work. Only draw is the ControlNet extension ecosystem. Do not embed; if we need ControlNet, call a separate unmodified process over HTTP. https://github.com/AUTOMATIC1111/stable-diffusion-webui , https://hysenlabs.com/compare/comfyui-vs-stable-diffusion-webui
- **ComfyUI as a library** — GPL-3.0. Running it unmodified as a separate server process and talking HTTP is lower risk; **importing** it into our Node app is not an option without opening our code. Use only as an out-of-process renderer. https://github.com/Comfy-Org/ComfyUI
- **FLUX.1 / FLUX.2 [dev]** — **non-commercial weights** (outputs usable commercially, but the model may not be used for commercial/production purposes without a BFL license). The single most common licensing trap because every tutorial uses [dev]. Swap to [schnell] (Apache-2.0) or route through a licensed hosted API. https://bfl.ai/legal/non-commercial-license-terms
- **XTTS v2 (Coqui)** — **non-commercial, and Coqui shut down Jan 2024** — there is no one left to buy a commercial license from; the CPML license URL now 404s. Treat as personal/research only. Use Kokoro / Qwen3-TTS / Chatterbox instead. https://localaimaster.com/blog/xtts-coqui-commercial-license
- **SD 3.5 / SDXL Turbo / Krea 2** — Stability **Community License**, free only under $1M annual revenue (org-wide, not project). Fine for a hobby repo; a trap for a funded product. https://www.krea.ai/blog/is-stable-diffusion-free-where-to-get-it-and-what-it-costs-in-2026
- **HunyuanVideo 1.5 / MiniMax H3** — **territory-excluded** (EU/UK/South Korea; H3 also US) and revenue-gated. Not safe as a default for a global product. https://imaginode.ai/en/blog/best-open-source-ai-video-models
- **Wan 2.5 / 3.0, Kling, Seedance, Veo, Sora** — **closed / API-only**. Wan 2.5–3.0 publish no weights; OpenAI removed the Sora Videos API 2026-09-24. Do not plan around open weights that do not exist. https://www.cinemadrop.com/blog/open-source-ai-video-generator
- **Temporal / Restate / Inngest as dependencies** — REJECT for this repo (external server, violates zero-dep; Restate server is BSL 1.1). Steal the *patterns* (idempotency keys, activities boundary, durable steps), not the runtimes. https://revisit.tech/blog/durable-execution-in-2026-revisit-temporal-restate-and-dbos-before-you-hand-roll-retries-sagas-and-cron-jobs/
- **Deno Sandbox / Firecracker / Lambda MicroVMs** — REJECT as dependencies (cloud/infra). Wasmtime is the only zero-infra option *if* we ever add a code-execution tool — and `AGENTS.md` currently forbids shell/arbitrary execution, so this is a future-only note. https://docs.deno.com/sandbox , https://github.com/IronSecCo/awesome-agent-sandboxing
- **MetaGPT** — MIT and famous (~71k★) but **slowing**: last commit Jan 2026, last release v0.8.1 Apr 2024. Read for the SOP-as-code artifact-handoff idea; do not depend. https://enterprisedna.co/directories/open-source/metagpt
- **ChatDev 1.0** — superseded by ChatDev 2.0 (DevAll) Jan 2026; 1.0 is on a maintenance branch. Do not build on 1.0. https://github.com/OpenBMB/ChatDev
- **AgentVerse** — Apache-2.0 but mid-refactor ("we're refactoring the code"; simulation only on `release-0.1`). Research-grade, not production. https://github.com/OpenBMB/AgentVerse
- **CYMONIA (SignalLayerLabs)** — license unclear, tiny/unproven, "persistent human-linked Citizen" is a strong claim with no visible maturity. High risk; do not adopt until license + activity are verified. https://githubhelp.com/SignalLayerLabs/CYMONIA
- **Civitas / CivSim / emergent-civ-sim / SyntheticCiv** — a cluster of small (0–2★, few commits) research repos. Interesting governance/economy ideas but no maturity; treat as inspiration only, never depend. https://github.com/Crynge/CivSim
- **"Open weights = free for commercial use"** — the most common category error. Code license ≠ weights license (TTS, image, video all split them). Always read the *weights* license. https://builderai.tools/blog/open-weight-text-to-speech-models-2026
- **LLM-as-judge for simulation believability / economic alignment** — useful for research eval (Agent Bazaar EAS, Smallville interviews) but nondeterministic; keep our deterministic verifier for anything that gates a run. https://arxiv.org/html/2605.17698

---

## Concrete next commits

Ordered by value/effort. Each is zero-dependency unless noted.

1. **`fix(sse): honor res.write() backpressure + per-client byte budget in streamRun`** — `server.mjs`. Await `'drain'` (with laggard timeout) or drop-oldest past ~256 KiB `writableLength`; correctness-critical run streams disconnect and rely on existing `Last-Event-ID` replay. Add `tests/server.test.mjs` slow-consumer case. (Source: SSE backpressure refs.)

2. **`feat(town): add BatchExecutor semaphore + ActivityScheduler to the tick`** — `lib/town.mjs`. `maxConcurrentAgents`, `defaultActiveTickRatio`, per-agent `sleepCycle`/`cooldownTicks`; one agent failure must never crash a tick (executeSettled). (Source: worldsim.)

3. **`feat(town): add ControlAgent governance verdicts (allowed/warned/blocked) + controlSamplingRate`** — `lib/town.mjs` + `lib/policy.mjs`. Deterministic rule eval first; optional sampled LLM governance. (Source: worldsim / Concordia GM.)

4. **`feat(memory): upgrade memory-router to 3-score retrieval (recency+importance+relevance)`** — `lib/memory-router.mjs` + `lib/memory.mjs`. Exp decay 0.995/hr, LLM importance 1–10 at write, embedding relevance; equal weights. (Source: Stanford Generative Agents.)

5. **`feat(archivist): reflection write-back with cited memories + threshold trigger`** — `lib/archivist.mjs` + `lib/chronicle.mjs`. When accumulated recent importance crosses a threshold, synthesize cited higher-level memories via `correct()`. (Source: Stanford Generative Agents.)

6. **`feat(reliability): deterministic idempotency key `${runId}:${nodeId}` on checkpoint/side-effect boundary`** — `lib/store.mjs` + `lib/orchestrator.mjs` + `server.mjs`. Bounded sliding-window dedup; `POST /api/run` accepts `Idempotency-Key`. (Source: Temporal / AWS Durable Execution.)

7. **`feat(llm): EWMA provider health + single half-open probe + priority admission tiers`** — `lib/llm.mjs` + `lib/routing/free-first.mjs` + `lib/budget.mjs`. Replaces plain failure count; premium/standard/bulk thresholds → 429 `priority_throttled`. (Source: Kong / llmgateway / DVARA.)

8. **`feat(json): JSON.parse fast-path + streaming truncation repair in extractJson`** — `lib/json.mjs`. Short-circuit valid input; prefer fenced blocks; stream-repair truncated output. Add fuzz cases. (Source: jsonrepair / llm-json-repair.)

9. **`feat(memory): context compression — offload >20k tool results to FS + summarize at 85% window`** — `lib/memory.mjs` + `lib/orchestrator.mjs` + `lib/budget.mjs`. Retain 10% recent; write canonical transcript to store. (Source: Deep Agents / ACON.)

10. **`feat(media): commercial-safe model allowlist + TTS/ducking adapter behind sd_generate and video sources`** — `lib/tools.mjs` + `lib/video/sources.mjs` + `lib/video/audio.mjs`. Default FLUX-schnell/SDXL + Wan 2.2; Kokoro/Qwen3-TTS; encode license allowlist and ffmpeg `-/filter_complex script.txt` for large graphs. (Sources: FLUX/Wan/Kokoro/ffmpeg refs.)

11. **`docs(research): record license matrix (image/video/TTS) + rejected-runtimes rationale`** — `research/` + `REFERENCE_NOTES.md`. Capture the weights-vs-code license split and the zero-dependency rejection of Temporal/Deno/Firecracker. (Sources: license guides in Rejected list.)