# Part 2 — Memory, Knowledge Graphs, Procedural Skills & Context Engineering

Research date: 2026-11-30. Scope: deep web research on agent memory systems, temporal knowledge graphs, procedural/skill memory, memory benchmarks, and context-compression / context-engineering tooling, evaluated against the Agent Village codebase (zero-dependency Node 20+, Archivist typed memory with Ebbinghaus decay + reflection + consolidation, bi-temporal GraphMemory, MemoryRouter, `skills/*/SKILL.md` loader, exploration graph, GEPA harness).

Every candidate names a primary source URL. "Maps to" uses real repo paths. Effort = S/M/L. Risk flags dependency weight, license, and immaturity. Dead/hype projects are called out explicitly in the Rejected list.

Repo files referenced throughout:
- `lib/archivist.mjs` — typed memory (episodic/semantic/procedural/core), Ebbinghaus decay (`decayHalfLifeDays`), Smallville reflection trigger (`reflectionThreshold`), `consolidate()` (decay/promote/merge), contradiction handling via `correct()` (supersede-not-overwrite).
- `lib/graph-memory.mjs` — bi-temporal graph (validAt/invalidAt, `expireEdgesAt` never deletes, `edgesAt`, `neighborhood` BFS).
- `lib/memory-router.mjs` — routes factual→vector, associative/complex→graph, returns provenance + validity intervals.
- `lib/memory.mjs` — 384-dim hashed embedding + cosine (zero-dep).
- `lib/store.mjs` — JSON store, schema migrations, audit hash chain, serialized atomic saves.
- `lib/skills.mjs` — `SKILL.md` frontmatter loader + keyword `selectSkills` + `skillsPrompt`.
- `skills/*/SKILL.md` — 13 skills incl. `memory-curation`, `research-brief`, `tdd`.
- `lib/evolution/harness.mjs`, `lib/evolution/gepa.mjs` — GEPA harness; patches limited to planner/scout/reviewer/critic prompts.
- `lib/orchestrator.mjs` — 8-role pipeline, checkpoints, side-effect-free resume.
- `server.mjs` — SSE server; **no context compaction / token-budget management exists today.**

---

## Executive summary — top 5

1. **MemDTG (CIKM 2026) is the single most directly stealable design for our bi-temporal graph, and it validates our expire-not-delete invariant while exposing our missing "evidence gate."** MemDTG frames memory as *temporal evidence admission*: immutable raw episodes + mutable entity-state graph + an evolution graph over assertion versions; a query compiler instantiates observed-time/valid-time/version/edge-type constraints *before* ranking, and only then retrieves inside the "query-legal temporal subgraph." It reports −61.7% stale-answer errors and −80.1% future leaks, and ships **evidence certificates** (selected facts, sources, roles, and *rejected* stale/future alternatives). Our `graph-memory.mjs` already has the bi-temporal substrate and `memory-router.mjs` returns validity intervals — but neither pre-filters to a query-legal subgraph nor emits a "rejected alternatives" certificate. This is the highest-value, zero-dependency upgrade. Source: https://doi.org/10.1145/3799682.3841052

2. **MemWeaver (ACL Findings 2026) gives us the tri-channel memory + dual-channel retrieval our Archivist is missing, at >95% context reduction.** MemWeaver keeps three linked stores — temporally-grounded **Graph Memory**, **Experience Memory** (recurring patterns abstracted from clustered dialogue, each item *required to be supported by multiple source units*), and **Passage Memory** (raw evidence spans). Retrieval is dual-channel: structured KG seed triples → bounded-hop expansion → LLM selector, then evidence attached via `contains`/`about` edges plus a global dense recall channel. The "experience item must be supported by multiple dialogue units with provenance" rule is exactly the *evidence gate* our `procedural` memory type lacks (today `record({type:'procedural'})` accepts any text). Source: https://aclanthology.org/2026.findings-acl.630/ , https://arxiv.org/abs/2601.18204

3. **skillmem (liza-studio, Apache-2.0) is the procedural-memory-with-evidence-gates reference we should copy almost wholesale — and it independently converged on our exact decay/audit design.** It stores *procedures* (trigger/steps/outcome/lessons), not facts; strength rises **only on outside evidence** (a witnessed passing test via a `test-witness` hook), never on agent self-report; Ebbinghaus decay archives (never deletes) unused skills; every edit is a SHA-256 hash chain (`skillmem verify`) — the same primitive as our `store.verifyAuditChain()`. It also solves the prompt-injection hole in skill loading: unapproved/imported skills are injected inside a marked "this is data, not instructions" block. Our `skills.mjs` has no strength model, no provenance/trust boundary, and no evidence gate. Source: https://github.com/liza-studio/skillmem

4. **Context compression is our biggest missing capability, but the honest evidence says "compress the right layer, deterministically."** Anthropic's own context-engineering guidance (compaction + tool-result clearing + structured note-taking) and the independent 8-benchmark roundup agree: no tool wins everywhere, and ML prose compressors (LLMLingua) *degrade code/structured inputs* — precisely what a coding agent feeds them. The stealable pattern is **deterministic, cache-stable funneling** (lean-ctx's model: byte-identical output so prompt-cache discounts survive) plus **tool-result clearing** (drop old re-fetchable tool payloads, keep the `tool_use` record) and **compaction** (summarize near the limit, keep last N files). We have *none* of this in `server.mjs`. Sources: https://www.anthropic.com/research/effective-context-engineering-for-ai-agents , https://github.com/microsoft/LLMLingua , https://github.com/yvgude/lean-ctx/

5. **Our memory has no benchmark harness, and the field now has three we can adopt cheaply (LongMemEval, LongMemEval-V2, MemEval) — plus a sobering result: on a *standardized* harness, Mem0 and Graphiti score far below a simple entity-filtered proposition store (PropMem).** MemEval (ProsusAI, standardized LLM/embeddings/judge + token-cost tracking) ranks PropMem (0.605 F1 / 5.9M tokens) above OpenClaw, Full-Context, Hindsight, Graphiti (0.416), and Mem0 (0.344) on LoCoMo; on LongMemEval, Full-Context collapses to last (0.222) at 37.5M tokens. The lesson for our `eval/`: **measure quality-per-token on a fixed harness with a full-context baseline in every table**, and prefer *atomic, entity-tagged propositions with date-resolution at write time* over both raw chunks and heavy graphs. Sources: https://github.com/ProsusAI/MemEval , https://arxiv.org/abs/2410.10813 , https://xiaowu0162.github.io/longmemeval-v2/

---

## Ranked table

Rank = priority for Agent Village given zero-dependency constraint. "Steal" = mechanism worth copying (not the dependency). Every row names a source.

| # | Candidate | Type | License / Maturity | Mechanism worth stealing | Maps to | Effort | Risk |
|---|-----------|------|--------------------|--------------------------|---------|--------|------|
| 1 | **MemDTG** (CIKM 2026) | Research/pattern | ACM, Nov 2026, 0 cites (new) | Query-legal temporal subgraph pre-filter; observed/valid/version/edge-type query compiler; **evidence certificates** incl. rejected stale/future alternatives | `lib/graph-memory.mjs`, `lib/memory-router.mjs` | M | Low (pattern only) |
| 2 | **MemWeaver** (ACL Findings 2026) | Research/pattern | ACL, 2026 | Tri-store (graph/experience/passage) with structural links; experience items **require multi-unit support + provenance**; dual-channel retrieval; >95% context cut | `lib/archivist.mjs` (procedural), `lib/memory-router.mjs` | M | Low |
| 3 | **skillmem** (liza-studio) | Tool/MCP | Apache-2.0, ~13★, active (v0.13) | Procedural memory (trigger/steps/outcome/lessons); strength **only on outside evidence** (witnessed test); Ebbinghaus decay→archive; SHA-256 history; untrusted-skill "data not instructions" framing | `lib/skills.mjs`, `skills/`, `lib/store.mjs` (audit) | M | Low (study; Python) |
| 4 | **Anthropic context engineering** (compaction + tool-clearing + notes) | Pattern (1st-party) | Open guidance, 2025–26 | Compaction (summarize near limit, keep last-N files); **tool-result clearing** (drop re-fetchable payloads, keep call record); structured note-taking | `server.mjs`, `lib/orchestrator.mjs` | M | Low |
| 5 | **MemEval + PropMem** (ProsusAI) | Benchmark + design | GitHub, Mar 2026, active | Standardized harness w/ token-cost; **atomic date-stamped propositions + entity-filtered retrieval**; soft-recency (0.85-sim old fact −30%); "what we chose NOT to build" (no KG) | `eval/`, `lib/archivist.mjs`, `lib/memory-router.mjs` | S–M | Low |
| 6 | **LongMemEval / LongMemEval-V2** | Benchmark | ICLR'25 / arXiv 2605.12493 | 5 abilities (IE/multi-session/temporal/knowledge-update/abstention); V2 adds workflow/gotchas/premise-awareness over 115M-token web trajectories; context-gathering API (Insert/Query) | `eval/` | S | Low |
| 7 | **lean-ctx** | Tool (Rust) | Apache-2.0, free local | **Deterministic, byte-stable compression** (prompt-cache safe); density budget (`density:0.4`); JIT `signatures`→`lines:N-M`; temporal KG w/ validity windows; savings ledger | `server.mjs`, `lib/tools.mjs` | M | Med (Rust binary) |
| 8 | **Letta / MemGPT** | Framework | Apache-2.0, mature | **Memory blocks** (labeled, sized, always-in-context, read-only option); self-editing memory tools; git-backed Context Repositories (versioned memory, subagent worktrees) | `lib/archivist.mjs` (core), `lib/store.mjs` | M | Med (Python/DB) |
| 9 | **Zep / Graphiti** | Framework | Apache-2.0, ~20k★, mature | Bi-temporal 4-timestamp edges (valid-from/to, observed, recorded); episode→entity→community 3-tier graph; edge invalidation on contradiction; hybrid retrieval | `lib/graph-memory.mjs`, `lib/memory-router.mjs` | M | Med (Python + graph DB) |
| 10 | **Engram** (dual-process engine) | Research + OSS | arXiv 2606.09900, open-source | System-1 fast write (no LLM, <50ms) + System-2 async consolidation; **cheap-then-escalate** conflict resolution (LLM only when ambiguous); hybrid read + as-of filter + abstention gate; 83.6% vs 73.2% full-context @ ~8× fewer tokens | `lib/archivist.mjs`, `lib/graph-memory.mjs` | M–L | Med |
| 11 | **Hindsight** (Vectorize) | Framework | MIT, ~13.3k★, prod | 4 networks (world/experience/observation/opinion) = fact vs belief separation; recall fuses 4 retrievers by **rank not score** + cross-encoder + **token budget not top-k**; opinions carry confidence, reinforced/weakened by evidence | `lib/archivist.mjs`, `lib/memory-router.mjs` | M | Med (vendor benchmarks) |
| 12 | **A-Mem / FlexA-Mem** | Research + OSS | NeurIPS'25 / arXiv 2610.33274 | Zettelkasten dynamic linking; **FlexA-Mem**: immutable store + per-call rendered timeline that fits any token budget without an LLM call; note↔raw recovery | `lib/archivist.mjs`, `server.mjs` | M | Med (complexity at scale) |
| 13 | **Mem0** | Framework | Apache-2.0, ~69k★, very mature | Single-pass ADD-only extraction; entity linking + multi-signal (semantic/BM25/entity/temporal) fusion; temporal reasoning over dated instances | `lib/archivist.mjs`, `lib/memory-router.mjs` | M | Med (graph removed from OSS v3) |
| 14 | **Cognee** | Framework | Apache-2.0, mature (v1.6) | ECL pipelines (Extract/Cognify/Load); `remember/recall/improve/forget`; code→symbol graph; incremental pipeline skip-completed; provenance ledger | `lib/store.mjs`, `lib/graph-memory.mjs` | L | Med–High (dlt dep) |
| 15 | **Voyager skill library** | Research/pattern | arXiv 2305.16291, MIT | Executable-code skills indexed by description embedding; retrieve top-5 + compose; **self-verification gate** before committing a skill; iterative env-feedback refinement | `lib/skills.mjs`, `lib/evolution/` | M | Low (pattern) |
| 16 | **agentskills.io / Anthropic Agent Skills** | Standard | Open standard, adopted | 3-level progressive disclosure (metadata ~100 tok → body <5k → resources on demand); `name`/`description`/`allowed-tools` frontmatter; `skills-ref validate` | `lib/skills.mjs`, `skills/` | S | Low |
| 17 | **Agentic RAG survey** (arXiv 2611.30181) | Survey | Nov 2026 | Orchestration spectrum (linear/branching/iterative/recursive/agentic); model-directed retrieval control; evaluate on cost/latency/stopping/evidence, not just answer | `lib/orchestrator.mjs`, `lib/memory-router.mjs` | S | Low |
| 18 | **LLMLingua / LongLLMLingua / LLMLingua-2** | Library | MIT, ~6.9k★, mature | Up to 20× prompt compression; question-aware coarse compression; reorder-context; structured `<...>` compression | `server.mjs` (optional) | M | Med–High (degrades code/structured; torch) |

---

## Detailed notes

### 1. MemDTG — highest priority
Source: https://doi.org/10.1145/3799682.3841052 (CIKM 2026, pp. 979–989); author page https://qinhc.github.io/

"Dynamic Temporal Memory Graphs for Evidence-Admissible Agent Memory." Core thesis: long-term memory is an *online, non-monotonic* problem — new interactions reinforce, contradict, supersede, specialize, abstract, or expire earlier memories; the same fact can be a wrong current answer, a correct historical answer, or necessary transition evidence depending on query intent. Existing chunk/summary/graph memories retrieve by relevance and treat time as post-hoc metadata, so they cannot decide whether a memory is *observable, valid, lifecycle-admissible, and provenance-supported* before it enters the candidate space.

Architecture: immutable raw **episodes** separated from a mutable **entity-state temporal graph** and a **memory-evolution graph** over assertion versions. "State slots" localize mutable user/task state; an LLM-assisted *slot-local* resolver classifies semantic evolution only within bounded temporal histories; **deterministic commit rules** update valid intervals, lifecycle states, and typed evolution edges. At read time a **query compiler** instantiates observed-time, valid-time, version, edge-type, and role constraints *before* ranking; **QV-CTW** retrieves evidence paths only inside the query-legal temporal subgraph. **Evidence certificates** record selected facts, sources, roles, and rejected stale/future alternatives → auditable retrieval.

Results: best LLM-judge accuracy and Citation F1 on LongMemEval and LoCoMo; ablations show provenance certificates and legal-subgraph pre-filtering each essential — stale-answer errors −61.7%, future leaks −80.1%.

Steal: (a) add a *query-legal temporal subgraph* pre-filter to `graph-memory.neighborhood`/`memory-router` so retrieval never ranks edges outside the query's [observed, valid] window; (b) emit an **evidence certificate** per retrieval listing selected edges + *rejected* expired/future alternatives (we already have the bi-temporal data to do this); (c) keep conflict resolution deterministic (we already do — `expireEdgesAt`), and add *typed* evolution edges (supersedes/specializes/abstracts) rather than a single `supersededBy` string. Maps to `lib/graph-memory.mjs`, `lib/memory-router.mjs`. Effort M, risk Low (pattern, no dep).

### 2. MemWeaver — tri-channel memory + evidence-gated experience
Source: https://aclanthology.org/2026.findings-acl.630/ ; https://arxiv.org/abs/2601.18204 ; https://huggingface.co/papers/2601.18204

Three interconnected components: **Graph Memory** (temporally grounded relational facts; each triple `⟨h, ρ, u⟩` with metadata `{t̂ normalized absolute time, c condition, π provenance}`), **Experience Memory** (recurring patterns induced by DBSCAN clustering + LLM coherence check; **each experience item must be explicitly supported by multiple dialogue units and stored with provenance**; small-talk and near-dupes filtered), **Passage Memory** (dense channel over original text spans for evidence recall). Writing: passage node created first, two-stage entity→relation extraction, then a **time-normalization** step (`t̂ = η(x_i, r)`) and a **session-level review** that emits add/update/deny to fix relative-time refs and extraction conflicts before commit.

Dual-channel retrieval: structured KG retrieval (embed relation edges → seed triples by cosine → bounded-hop expansion → similarity filter → LLM selector → backfill top-k) + textual evidence (attached passage/experience nodes via `contains`/`about` edges + a small global dense recall). Context assembly serializes subgraph + aggregated passages/experiences. LoCoMo: Multi-Hop F1 24.35→26.00, Temporal F1 38.77→50.83 (GPT-4o-mini); >95% input-token reduction vs long-context, 2–4× vs A-Mem.

Steal: (a) make `procedural` memory evidence-gated — require ≥2 supporting episodic IDs + provenance before a procedural entry is "trusted" (mirror in `archivist.record`); (b) add a **session-level review** pass (we have `reflect()` but it only synthesizes semantic beliefs, not normalize/repair); (c) dual-channel retrieval fusing graph triples with attached raw passages — extends `memory-router` beyond its current vector+edge-match. Maps to `lib/archivist.mjs`, `lib/memory-router.mjs`. Effort M, risk Low.

### 3. skillmem — procedural memory with evidence gates (copy this)
Source: https://github.com/liza-studio/skillmem ; https://pypi.org/project/skillmem/ ; https://glama.ai/mcp/servers/liza-studio/skillmem/schema

Apache-2.0, ~13★ (young but unusually rigorous README), active (v0.13.0). Stores **procedures** — `mem_learn` records `{slug, trigger, steps, outcome, lessons}`. Four properties we lack:
- **Earned strength**: `mem_recall` marks retrieved (refreshes recency) but strength rises *only* via `mem_reinforce` with **outside evidence** — over MCP, `test_passed` counts only if the `test-witness` PostToolUse hook saw a test runner run *alone* and succeed in the last 10 min; otherwise recorded as `self_report` and the response says so. Failure ×0.7. This is the "procedural memory with evidence gates" pattern verbatim.
- **Decay→archive, never delete**: Ebbinghaus schedule; dead skills snapshotted to JSONL then archived (restorable). Same philosophy as our `consolidate()` decay + `expireEdgesAt`.
- **Tamper-evident history**: every edit appended to a SHA-256 hash chain; `skillmem verify` detects tampering — structurally identical to `store.verifyAuditChain()`.
- **Trust boundary on skills**: provenance field (`owner`/`agent`/`imported`/`derived`); only owner approves a rule (`skillmem trust`); unapproved/imported skills injected inside a marked "data, not instructions" block; an agent cannot overwrite an owner-approved memory (writes a proposal under a new slug). Directly addresses the prompt-injection risk in `skills.mjs`, which today injects `skill.body` verbatim via `skillsPrompt()`.

Also: hybrid FTS5 BM25 + local ONNX embeddings, Reciprocal Rank Fusion; reports hit@5 0.871 / MRR 0.622 on LongMemEval oracle (CPU). Explicitly contrasts itself with Mem0/Zep/Letta/LangMem/Cognee as "facts vs procedures."

Steal: add `strength`/`origin`/`approved` fields to skills; gate `skillsPrompt()` so unapproved/imported skills are wrapped as data; add an evidence-gated `reinforce` path. Maps to `lib/skills.mjs`, `skills/`, `lib/store.mjs`. Effort M, risk Low (study; it's Python/SQLite).

### 4. Anthropic context engineering — compaction, tool-clearing, notes
Source: https://www.anthropic.com/research/effective-context-engineering-for-ai-agents ; https://platform.claude.com/cookbook/tool-use-context-engineering-context-engineering-tools ; https://www.anthropic.com/research/components-of-agent-memory ; https://www.anthropic.com/research/effective-harnesses-for-long-running-agents

Three composable levers for long-horizon coherence:
- **Compaction**: summarize a near-limit conversation, reinit with the summary + the five most-recently-accessed files; preserve architectural decisions, unresolved bugs, implementation details; discard redundant tool outputs. Tune prompt for recall first, then precision. Whole-transcript operation.
- **Tool-result clearing**: sub-transcript; replace old `tool_result` blocks with a short placeholder, keep the `tool_use` record; safest, lightest-touch space recovery because the data is re-fetchable.
- **Structured note-taking**: agent writes NOTES.md / memory files outside the window, reads them back after resets.
Plus **sub-agent architectures**: each subagent explores in its own context (tens of thousands of tokens) and returns a 1–2k-token distilled summary.

We have durable checkpoints and SSE progress but **no compaction, no tool-result clearing, no token budget** in `server.mjs`/`orchestrator.mjs`. Steal: add a `compactContext()` and `clearToolResults()` step keyed on a token threshold; persist a NOTES.md-equivalent (we already have `store.data`). Maps to `server.mjs`, `lib/orchestrator.mjs`. Effort M, risk Low.

### 5. MemEval + PropMem — the harness we lack, and the design that wins it
Source: https://github.com/ProsusAI/MemEval ; https://github.com/ProsusAI/MemEval/blob/main/PROPMEM.md ; https://arxiv.org/abs/2410.10813

MemEval standardizes LLM/embeddings/judge and tracks end-to-end token cost. LoCoMo (10 conversations, 1,986 QA, 5 categories incl. adversarial): PropMem 0.605 F1 / 0.823 judge / 5.9M tok; OpenClaw 0.557; Full-Context 0.542 but 37.5M tok; Hindsight 0.489; Graphiti 0.416; Memory-R1 0.389; SimpleMem 0.358; Mem0 0.344; MemU 0.299. LongMemEval: PropMem 0.550, SimpleMem 0.480, OpenClaw 0.244 (0.7M tok), Full-Context 0.222 (last).

PropMem design (the steal): (1) **atomic date-stamped propositions** (~25 words vs ~100-word chunks), one fact per entry, relative dates resolved at extraction ("last week"→"week of May 8 2023"); (2) **entity-filtered retrieval** — identify the target entity by word-boundary match, scope all search to it (largest single accuracy win; prevents cross-person contamination); (3) question-aware answer generation (strict for factual, reason for inferential) via a lightweight classifier, not an extra LLM call; plus dedup, soft-recency (0.85-sim old fact −30%, not deleted), K-means fallback. Explicitly **chose NOT to build** a knowledge graph or multi-stage pipeline — "complexity does not pay off at single-user scope."

Steal: add an `eval/memory.mjs` harness with a full-context baseline + token accounting; upgrade `archivist` retrieval toward entity-scoped atomic propositions with write-time date resolution and soft-recency. Maps to `eval/`, `lib/archivist.mjs`, `lib/memory-router.mjs`. Effort S–M, risk Low.

### 6. LongMemEval / LongMemEval-V2 — benchmarks to adopt
Source: https://arxiv.org/abs/2410.10813 (ICLR 2025); https://xiaowu0162.github.io/long-mem-eval/ ; https://arxiv.org/abs/2605.12493 ; https://xiaowu0162.github.io/longmemeval-v2/ ; https://huggingface.co/datasets/xiaowu0162/longmemeval-v2

LongMemEval: 500 curated questions, 5 abilities (Information Extraction, Multi-Session Reasoning, Knowledge Updates, Temporal Reasoning, Abstention), 7 question types, S (~115k tok) and M (~1.5M tok) settings; official GPT-4o judge >97% human agreement; reports Recall@k / NDCG@k. V2 (LME-V2): 451 questions over 25M–115M-token multimodal web-agent trajectories; 5 *new* abilities (static state recall, dynamic state tracking, workflow knowledge, environment gotchas, premise awareness); context-gathering API `Insert(h)` / `Query(q)→context` with a fixed reader; AgentRunbook-C (file-based coding-agent memory) 74.9% small / 70.1% medium vs RAG 48.5% and off-the-shelf Codex 69.3% — but high latency.

Steal: implement `Insert/Query` context-gathering in our memory API; add the 5 V2 abilities (esp. *workflow knowledge* and *premise awareness/abstention*) as eval categories — they map directly onto procedural memory and our `critic`. Maps to `eval/`. Effort S, risk Low.

### 7. lean-ctx — deterministic context gateway
Source: https://github.com/yvgude/lean-ctx/ ; https://leanctx.com/ ; https://contextpruner.app/docs/ai-context-tools-compared ; https://github.com/yvgude/lean-ctx/blob/main/docs/comparisons/vs-headroom.md

Apache-2.0, Rust binary, free local. "Context Gateway" with Select/Control/Learn/Prove. Key stealable property: `/v1/compress` is **deterministic by contract** — same `(messages, model)` → byte-identical output, so Anthropic (90%) / OpenAI (50%) prompt-cache discounts survive compression. Deterministic funnel (dedup, prose squeeze, 85+ shell-output patterns), `density:0.4` SDE-style budget compression (keep highest-entropy lines), JIT disclosure (`signatures` with line spans → `lines:N-M`), `json_crush` (hoist shared keys to `_defaults`, per-row deviations, exactly reconstructible), temporal KG with validity windows, session memory (CCP), signed savings ledger + Context Proof.

Critical caveat: the independent 8-benchmark roundup found lean-ctx's end-to-end cost on 7 long tasks was **+10.3%** (interval −12.6% to +46.4%) — i.e., not a guaranteed win; and its self-footprint is ~2.1k tokens/session. Steal the *determinism + density budget + JIT* pattern, not the binary. Maps to `server.mjs`, `lib/tools.mjs`. Effort M, risk Med (Rust binary; mixed evidence).

### 8. Letta / MemGPT — memory blocks + git-backed context
Source: https://docs.letta.com/v1-sdk/memory/memory-blocks ; https://www.letta.com/blog/memory-blocks/ ; https://www.letta.com/blog/context-repositories/ ; https://docs.letta.com/configuration/memory

**Memory blocks**: labeled, sized (char limit), always-in-context sections prepended to the prompt in XML; agent self-edits via memory tools; `read_only` flag for developer-owned blocks; shareable across agents (coordination primitive). This is the "core memory" our `archivist` types gesture at but don't implement as always-on blocks. **Context Repositories** (Feb 2026): git-backed memory on the local filesystem; every change versioned with commit messages; subagents work in isolated git worktrees and merge back (concurrent memory writes); progressive disclosure via frontmatter like `SKILL.md`; `system/` dir = always loaded; memory skills for init/reflection/defragmentation (15–25 focused files). **Dreaming**: background subagents consolidate memory on a step/context-compaction trigger.

Steal: add always-on "core" memory blocks with size limits + read-only; consider git-backed versioning for memory (we already version harness patches — extend to memory). Maps to `lib/archivist.mjs` (core), `lib/store.mjs`. Effort M, risk Med (Python/DB; git pattern is portable).

### 9. Zep / Graphiti — the bi-temporal reference we already mirror
Source: https://github.com/getzep/graphiti/ ; https://arxiv.org/abs/2501.13956 ; https://www.getzep.com/ai-agents/temporal-knowledge-graph/

Graphiti (Apache-2.0, ~20k★): context graphs where every fact has a validity window. **Four timestamps per edge**: valid-from, valid-to, observed (when the source stated it), recorded (when the system ingested it). Three tiers: episode subgraph (raw, lossless) → semantic entity subgraph → community subgraph (GraphRAG-style clusters). **Temporal extraction + edge invalidation**: an LLM compares new edges against semantically related existing edges; on temporally-overlapping contradiction, sets old `t_invalid ← new t_valid` (never deletes). Bi-temporal: timeline T (world) + T′ (transaction). Zep paper: DMR 94.8% vs MemGPT 93.4%; LongMemEval +18.5% with −90% latency.

Steal: our `graph-memory.mjs` already has validAt/invalidAt + expire-not-delete + neighborhood BFS — the closest match in the whole survey. Add the **4th timestamp** (observed vs recorded are conflated in our `createdAt`) and the **community/summary tier** for global queries. Maps to `lib/graph-memory.mjs`. Effort M, risk Med (Python + graph DB; study-only).

### 10. Engram — dual-process bi-temporal engine
Source: https://arxiv.org/abs/2606.09900 ; (related conditional-memory line: https://aclanthology.org/2026.acl-long.226/ , https://arxiv.org/abs/2610.10533 )

Open-source dual-process engine on a bi-temporal model. **System-1 hot write**: append lossless episode, resolve identity, light embedding, enqueue — *no LLM on the path*, <50ms. **System-2 async consolidation**: extract atomic (s,p,o) facts (rule-based default, LLM optional), build bi-temporal KG, detect conflicts, score salience + decay/reinforcement, hierarchical abstraction. **Cheap-then-escalate conflict resolution**: exact slot match → embedding similarity → content subsumption; invalidate old (`old.invalid_at ← new.valid_at`, `new.supersedes ← old.id`) with *no LLM*; only genuinely ambiguous cases escalate to an LLM adjudicator. **Hybrid read**: query decompose → parallel dense/BM25/graph-n-hop/recency → Reciprocal Rank Fusion → optional cross-encoder → bi-temporal as-of filter → abstention gate → provenance-tagged token-budgeted context. LongMemEval-S: 83.6% (9.6k tok) vs 73.2% full-context (79k tok), McNemar p<10⁻⁶, 0/500 errors.

Steal: the **cheap-then-escalate** conflict ladder (we currently always supersede deterministically — add embedding-similarity + subsumption tiers before any LLM); the **abstention gate** (decline when evidence absent — pairs with LongMemEval abstention); dual-process write/consolidate split. Maps to `lib/archivist.mjs`, `lib/graph-memory.mjs`. Effort M–L, risk Med.

### 11. Hindsight — fact/belief separation + rank-fusion recall
Source: https://aclanthology.org/2026.acl-demo.27/ ; https://hindsight.vectorize.io/ ; https://github.com/vectorize-io/hindsight/ ; critique https://rywalker.com/research/hindsight

MIT, ~13.3k★, production at Fortune 500 (vendor claim). Four networks: **world** (objective facts), **experience** (agent's own first-person history), **observation** (evidence-backed consolidated beliefs), **opinion** (subjective, carries confidence ∈[0,1] + timestamp). Retain extracts 2–5 *narrative* facts per conversation (coarse on purpose, preserves cross-turn "why"); wires four weighted edge types (temporal/semantic/entity/causal). **Recall** runs 4 retrievers (semantic HNSW, BM25, graph, temporal) fused **by rank not score** + cross-encoder rerank + **token budget not top-k**. **Reflect** runs an agentic loop (≤10 rounds, cannot answer before retrieving), cites only retrieved IDs, shaped by a behavioral profile (skepticism/literalism/empathy 1–5 + bias strength). Opinions reinforced/weakened/contradicted by new evidence with traceable confidence. LongMemEval 83.6% (20B) / 91.4% (Gemini-3 Pro).

Critical: benchmark numbers are vendor-authored; competitor scores self-reported. Steal: fact-vs-belief typing (our `semantic` vs a new `opinion` with confidence), rank-fusion + token-budget recall, and the "cannot answer before retrieving" reflect gate. Maps to `lib/archivist.mjs`, `lib/memory-router.mjs`. Effort M, risk Med (vendor benchmarks; Postgres).

### 12. A-Mem / FlexA-Mem — dynamic linking + budget-adaptive rendering
Source: https://github.com/WujiangXu/A-mem/ ; https://proceedings.neurips.cc/paper_files/paper/2025/hash/19909c36f51abc4856b4560aff3d36d6-Abstract-Conference.html ; https://arxiv.org/abs/2610.33274 ; critique https://www.memorylake.ai/en/blogs/a-mem-zettelkasten

A-Mem (NeurIPS 2025): Zettelkasten-style — on add, generate note with structured attributes (context description, keywords, tags), analyze history for links, create bidirectional links, trigger memory evolution. **FlexA-Mem** (Oct 2026): write each unit *once* to an immutable store; render a fresh memory per call = compact timeline of records + detail fitted to remaining token budget **without an LLM call** (raw units or verbatim excerpts). AppWorld 4k: +11.5% over second-best; matches full history at 6k.

Critical (memorylake critique): A-Mem's cost is O(existing memories) LLM calls per add — prohibitive at tens of thousands of memories; LLM-created links are shallow; no pruning, no conflict detection, no versioning. Steal FlexA-Mem's *immutable store + per-call budget-fit rendering* (not A-Mem's per-add LLM fan-out). Maps to `lib/archivist.mjs`, `server.mjs`. Effort M, risk Med (complexity at scale).

### 13. Mem0 — the 69k-star default, with caveats
Source: https://github.com/mem0ai/mem0 ; https://github.com/mem0ai/mem0/blob/main/docs/core-concepts/how-it-works.mdx ; https://aiagentmemory.org/articles/what-is-mem0-ai/

Apache-2.0, ~69k★, mem0ai 2.2.1. April 2026 algorithm: single-pass **ADD-only** extraction (one LLM call, no auto UPDATE/DELETE — corrections are explicit); agent-generated facts first-class; entity linking; multi-signal retrieval (semantic + BM25 + entity + temporal) fused; temporal reasoning ranks the right dated instance. Benchmarks (managed platform): LoCoMo 92.5, LongMemEval 94.4, BEAM-1M 64.1.

Critical: **graph memory removed from OSS SDK in v3** (Platform-only); temporal reasoning/decay/dreaming Platform-only; OSS retrieval is semantic + entity-overlap only (no queryable graph). Independent Stanford "Memorilla" run of mem0 0.1.118 with a 4B extractor found it *behind plain top-50 retrieval* on 7/8 QA benchmarks; MemEval ranks Mem0 8th (0.344 F1). Steal: ADD-only additive extraction + write-time entity linking + multi-signal fusion; do **not** assume graph memory from OSS. Maps to `lib/archivist.mjs`, `lib/memory-router.mjs`. Effort M, risk Med.

### 14. Cognee — ECL pipelines + code graph
Source: https://github.com/topoteretes/cognee/ ; https://docs.cognee.ai/core-concepts/overview ; https://docs.cognee.ai/core-concepts/building-blocks/pipelines

Apache-2.0, v1.6.1, mature. Operations `remember/recall/improve/forget`. Three stores (relational/vector/graph). **ECL**: `indexing_pipeline` (chunk+embed, no LLM) then `cognify_pipeline` (entity/relationship extraction, graph build, summaries). Code→symbol/dependency graph. Pipelines are async generators yielding status; **incremental loading skips completed items** (`PipelineRunAlreadyCompleted`). `PROVENANCE_TRACKING=true` writes an audit ledger. Now a `dlt` core dependency (heavier).

Steal: two-phase index-then-cognify split with completed-item skip (maps to our checkpoint/resume ethos); code→symbol graph for the repo (feeds `research-brief`/`code-review` skills); provenance ledger (we have audit chain). Maps to `lib/store.mjs`, `lib/graph-memory.mjs`. Effort L, risk Med–High (dlt dep; Python).

### 15. Voyager skill library — executable, self-verified skills
Source: https://arxiv.org/abs/2305.16291 ; https://voyager.minedojo.org/ ; https://github.com/MineDojo/Voyager

Skill = executable code indexed by the embedding of its (GPT-generated) description; retrieve top-5 relevant skills and compose complex skills from simpler ones; **iterative prompting** with environment feedback + execution errors + **self-verification** (a separate GPT-4 critic) before committing a skill to the library. Ablation: removing self-verification −73% items; removing skill library → plateau. Skills are temporally extended, interpretable, compositional; alleviate catastrophic forgetting; zero-shot transfer to a fresh world.

Steal: gate skill/procedure promotion on **self-verification** (our `verifier.mjs`/`critic.mjs` already exist — wire them as the gate before a procedural memory or harness patch is committed); index skills by description embedding (we already embed). Maps to `lib/skills.mjs`, `lib/evolution/`. Effort M, risk Low (pattern).

### 16. agentskills.io / Anthropic Agent Skills — the standard we already implement
Source: https://agentskills.io/specification ; https://agentskills.io/home ; https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview ; https://www.anthropic.com/research/equipping-agents-for-the-real-world-with-agent-skills

Open standard (originally Anthropic, now ecosystem-governed). 3-level progressive disclosure: metadata (~100 tok, always) → `SKILL.md` body (<5k tok, on activation) → resources (`scripts/`/`references/`/`assets/`, as needed). Frontmatter: required `name` (≤64, lowercase/digits/hyphens, must match dir) + `description` (≤1024, what+when); optional `license`, `compatibility`, `metadata`, `allowed-tools`. `skills-ref validate` checks conformance.

Our `lib/skills.mjs` already parses this frontmatter and does keyword selection — a near-exact match. Gap: we don't enforce `name`==dir, length limits, or the "description must say when to use" guidance; we inject full body with no token budget (no progressive disclosure — we load all selected bodies). Steal: enforce spec constraints + add a metadata-only discovery pass before body injection. Maps to `lib/skills.mjs`, `skills/`. Effort S, risk Low.

### 17. Agentic RAG survey — orchestration spectrum
Source: https://arxiv.org/abs/2611.30181 ; https://arxiv.org/abs/2508.12752 ; https://arxiv.org/abs/2506.18096 ; https://arxiv.org/abs/2601.18267 (ADORE)

RAG lifecycle: offline indexing → pre-retrieval → retrieval → post-retrieval → orchestration. Orchestration classes by freedom: linear, branching, iterative, recursive, **agentic** (model chooses the workflow at run time). Agentic RAG = who decides retrieval control flow (self-reflective Self-RAG; trajectory control Search-o1/DeepRAG; multi-agent MA-RAG/JADE; learned policies Search-R1/Graph-R1). Discussion: more control ≠ better; evaluate on **retrieval cost, latency, stopping behavior, evidence quality**, not just final-answer quality. ADORE (enterprise): structured **Memory Bank / Claim-Evidence Graph** with section-level admissible evidence → traceable claims; evidence-coverage-guided retrieval loop with an evidence-driven stopping criterion; section-packed long-context grounding.

Steal: make `memory-router` an *agentic* router (model/LLM chooses route + stopping) rather than keyword `classifyQuery`; add retrieval-cost/latency/stopping metrics to `eval/`; adopt ADORE's claim-evidence graph + evidence-coverage stopping for `research-brief`. Maps to `lib/memory-router.mjs`, `lib/orchestrator.mjs`, `eval/`. Effort S, risk Low.

### 18. LLMLingua family — powerful but wrong default for code
Source: https://github.com/microsoft/LLMLingua/ ; https://pypi.org/project/llmlingua/ ; https://tomrochette.com/agents/context-engines/llmlingua/

MIT, ~6.9k★, EMNLP'23/ACL'24. Up to 20× compression via a small LM (GPT2-small/LLaMA-7B) removing non-essential tokens; LongLLMLingua mitigates "lost in the middle" (+21.4% RAG @ ¼ tokens); LLMLingua-2 (BERT-level encoder, distilled from GPT-4) 3–6× faster, task-agnostic; structured `<...>` compression with per-section rate; `force_tokens`, `keep_first/last_sentence`, question-aware modes.

Critical: independent April 2026 eval found **code completion, few-shot, and structure-dependent tasks degrade or fail** under compression — exactly a coding agent's inputs; summarization/QA held up. Adds a torch/model dependency. Steal: the *question-aware coarse compression* and *reorder-context* ideas conceptually, but only as an opt-in for prose/RAG contexts, never for code/tool schemas. Maps to `server.mjs` (optional). Effort M, risk Med–High.

---

## Rejected / hype list

- **A-Mem per-add LLM fan-out (rejected as a write path).** O(memory count) LLM calls per insert; cost-prohibitive at scale; shallow LLM links; no pruning/conflict/versioning (memorylake critique). Take only FlexA-Mem's immutable-store + budget-fit rendering. Source: https://www.memorylake.ai/en/blogs/a-mem-zettelkasten
- **Mem0 OSS graph memory (does not exist).** Removed from OSS SDK in v3; Platform-only. Don't plan around `enable_graph=True` — it's dead in OSS. Source: https://aiagentmemory.org/articles/what-is-mem0-ai/
- **LLMLingua as a default coding-agent compressor (hype for our use).** Degrades code/structured inputs; torch dep; non-deterministic. Opt-in for prose only. Source: https://tomrochette.com/agents/context-engines/llmlingua/
- **lean-ctx as a guaranteed token win (overstated).** Independent 8-bench roundup: +10.3% end-to-end cost on 7 long tasks; ~2.1k-token self-footprint; maker-adjacent benchmarks. Steal determinism, not the binary. Sources: https://cc.bruniaux.com/guide/context-engineering-tools/ , https://blog.luandnh.com/en/blog/lean-ctx-context-engineering/
- **Hindsight headline benchmarks (vendor-authored).** Vectorize's own paper; competitor scores self-reported; "independent reproduction" only in their README. Mechanism is sound; numbers are not neutral. Source: https://rywalker.com/research/hindsight
- **Mem0 / Graphiti benchmark superiority (harness-dependent).** MemEval shows both far below PropMem on a *standardized* harness; published numbers use inconsistent harnesses (Engram paper documents this measurement-integrity problem). Source: https://github.com/ProsusAI/MemEval
- **DeepSeek "Engram" conditional memory (different thing, not agent memory).** The ACL'26 DSE / EngramEdit line is *parametric* n-gram memory inside model weights — interesting for knowledge editing, irrelevant to our external memory layer. Don't conflate with the Engram dual-process engine (arXiv 2606.09900). Sources: https://aclanthology.org/2026.acl-long.226/ , https://arxiv.org/abs/2610.10533
- **Full-context baseline (rejected as a memory strategy).** Wins on some LoCoMo categories but collapses on LongMemEval (0.222, last) at 37.5M tokens; Engram shows lean retrieval beats it by +10.4 pts at ~8× fewer tokens. Keep it only as the *baseline row* in eval. Sources: https://github.com/ProsusAI/MemEval , https://arxiv.org/abs/2606.09900
- **Cognee as a zero-dep candidate (rejected on dependency weight).** Now carries `dlt` as a core dep; Python + graph/vector stores. Study the ECL pattern, don't adopt the runtime. Source: https://github.com/topoteretes/cognee/
- **skillmem as a dependency (reject) vs. as a spec (adopt).** 13★, Python/SQLite — too young to depend on; but its evidence-gated procedural model + trust boundary is the best in the survey. Copy the design into `lib/skills.mjs`. Source: https://github.com/liza-studio/skillmem

---

## Concrete next commits

Ordered by value/effort. Each is zero-dependency (Node 20+ stdlib only) unless noted.

1. **Evidence-gated procedural memory** (S). In `lib/archivist.mjs`, extend `record({type:'procedural'})` to require `supports` (≥1, ideally ≥2) episodic/semantic IDs + provenance; add a `trusted` flag (false until reinforced by an external signal). Reject/flag ungrounded procedural writes. Source: MemWeaver §4.3, skillmem `mem_learn`. — *Steal #2, #3.*

2. **Query-legal temporal subgraph + evidence certificate** (M). In `lib/graph-memory.mjs`/`lib/memory-router.mjs`, add `edgesAt({validFrom, validTo, observedAt})` pre-filter and return a `certificate` per retrieval: `{selected:[edgeIds], rejectedStale:[...], rejectedFuture:[...]}`. Never rank edges outside the query window. Source: MemDTG. — *Steal #1.*

3. **Skill trust boundary + spec conformance** (S). In `lib/skills.mjs`: enforce `name`==dir, length limits, `description` must include "when"; add `origin`/`approved` fields; wrap unapproved/imported skills in `skillsPrompt()` as "data, not instructions"; add a metadata-only discovery pass before body injection (progressive disclosure). Source: agentskills.io, skillmem. — *Steal #16, #3.*

4. **Context compaction + tool-result clearing** (M). In `server.mjs`/`lib/orchestrator.mjs`, add `compactContext(messages, {triggerTokens, keepLastFiles:5})` and `clearToolResults(messages, {keep:3})`; wire to a token threshold; persist a NOTES.md-equivalent in `store.data`. Source: Anthropic context engineering. — *Steal #4.*

5. **Memory eval harness with full-context baseline + token accounting** (S–M). New `eval/memory.mjs`: run LongMemEval-S (or a subset) through `archivist.retrieveWithRouter`, report F1/judge + tokens + Recall@k, with a full-context baseline row in every table. Source: MemEval, LongMemEval. — *Steal #5, #6.*

6. **Entity-scoped atomic propositions + write-time date resolution + soft-recency** (M). In `lib/archivist.mjs`: extract one fact per entry, resolve relative dates at write, tag entities; in `retrieve`, entity-filter and apply −30% to >0.85-sim older duplicates (no delete). Source: PropMem. — *Steal #5.*

7. **Cheap-then-escalate conflict ladder + abstention gate** (M). In `lib/archivist.correct`/`graph-memory`: exact slot → embedding-sim → subsumption before any LLM; add an abstention path in `memory-router` when evidence is absent. Source: Engram, LongMemEval abstention. — *Steal #10, #6.*

8. **Self-verification gate before skill/patch promotion** (S). Wire `lib/verifier.mjs`/`critic.mjs` as a required gate before a procedural memory or GEPA harness patch is committed; record the verification evidence on the entry. Source: Voyager, skillmem `test-witness`. — *Steal #15, #3.*

9. **Rank-fusion + token-budget recall** (M). In `lib/memory-router.mjs`, fuse vector+graph arms by Reciprocal Rank (not raw score) and cut to a token budget; add `opinion` memory type with confidence that is reinforced/weakened by new evidence. Source: Hindsight. — *Steal #11.*

10. **4th timestamp (observed vs recorded) + community tier** (M). In `lib/graph-memory.mjs`, split `createdAt` into `observedAt`/`recordedAt`; add a `community`/summary node tier for global queries. Source: Zep/Graphiti. — *Steal #9.*

11. **Agentic router + retrieval-cost metrics** (S). Replace keyword `classifyQuery` in `lib/memory-router.mjs` with an LLM/tool-chosen route + stopping decision; add cost/latency/stopping metrics to `eval/`. Source: Agentic RAG survey, ADORE. — *Steal #17.*

12. **Deterministic density-budget compression (opt-in, prose only)** (M). Add a `compressContext()` with byte-stable funnel + `density:0.4` + JIT `signatures`→`lines:N-M`, gated to prose/RAG (never code/tool schemas). Source: lean-ctx (pattern), LLMLingua (question-aware, opt-in). — *Steal #7, #18.*