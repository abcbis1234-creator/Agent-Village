# AI Agent Metropolis

A Node.js multi-agent runtime evolving toward a persistent, evidence-governed AI city. The repository includes an 8-role orchestration pipeline, persistent citizen identities, versioned capability records, evaluation tooling, and a browser workspace. Node 20+; zero runtime npm dependencies.

## Quick start

    git clone <repo>
    cd Agent-Village
    npm start        # http://127.0.0.1:3000
    node bin/cli.mjs # CLI REPL

Open the [Metropolis control centre](http://127.0.0.1:3000/metropolis.html) to manage citizens, inspect capabilities and recent runs, and launch missions. The original [agent chat workspace](http://127.0.0.1:3000/) remains available.

## Metropolis control centre

The browser control centre is served at `/metropolis.html`. It uses the existing runtime APIs to create persistent citizens, inspect capabilities, view owner-scoped run summaries, and launch/cancel agent missions. See [the control-centre guide](docs/METROPOLIS_CONTROL_CENTRE.md) for setup and deployment boundaries.

## The 8 roles

| Layer | Role | Does |
|---|---|---|
| Coordination | 🔍 Scout | Recon before planning |
| Coordination | 🧭 Planner | JSON plan of tool calls |
| Execution | 🛠️ Builder | Runs tools via DAG engine |
| Cross-cutting | 🛡️ Verifier | Deterministic checks (no LLM) |
| Cross-cutting | 🧩 Synthesizer | Evidence brief |
| Cross-cutting | 🔎 Reviewer | Streams the final answer |
| Cross-cutting | ⚖️ Critic | 3-lens adversarial review |
| Cross-cutting | 📚 Archivist | Memory: recall/reflect/consolidate |
| Cross-cutting | 🔒 Security Reviewer | Deterministic L1 tool gate |

## Creative workbench

[Director](/director.html) turns a plain-language brief into a deterministic
pre-production plan: storyboard, multi-track timeline, caption cues, accessible
palette, type pairing, audio direction, publish kit, production checklist, and
NLE-ready exports. It runs offline, uses no media or npm dependencies, and is
also available to the Planner as the safe `storyboard` tool.

    npm start
    open http://127.0.0.1:3000/director.html

Exports: SRT, WebVTT, CSV, CMX 3600 EDL, FCPXML, OpenTimelineIO, Markdown,
YouTube publish kit, and portable project JSON. FCPXML/OTIO reference placeholder
media, so relink footage after import. Rendering and media compositing stay in
the editor of your choice; see [the creative research notes](docs/CREATIVE_RESEARCH.md)
for the ecosystem survey and roadmap.

## Reliability & safety upgrades

- **JSON repair** (`lib/json.mjs`) — parser-driven extraction with depth/length limits and prototype-pollution guards. Planner, Scout, and Critic no longer depend on a greedy regex.
- **Provider circuit breakers** (`lib/llm.mjs`) — per-provider rolling failure window, half-open probes, and a failover chain for planning. `GET /api/providers/health` now reports breaker state.
- **Context-scoped security** (`lib/security.mjs`) — injection rules run only in contexts where they apply (`user_input`, `tool_result`, `document`); tool outputs are quarantined before reaching the model; shell metacharacters are checked only on declared dangerous args; every decision is persisted to the signed audit log.
- **Memory-write guard** (`lib/archivist.mjs`) — secrets and invisible-unicode payloads never enter durable memory; corrections supersede instead of overwriting.
- **Dependency-aware belief revision** (`lib/archivist.mjs`) — every memory carries `derivedFrom` edges and `contentUpdatedAt`. A query-time, LLM-free walk flags a belief `stale` when any ancestor is superseded, revised after derivation, missing, or cyclic; corrections are the replacement, not a stale descendant. `retrieve`/`list`/`get`/`export` expose `staleReasons`, `stats().staleBeliefs`, the Planner prompt marks stale recalls, and `GET /api/memory/retrieve` returns `stale`. `npm run memory:audit` runs a deterministic 9/9 scenario matrix (wired into `npm run verify`). Research basis and limits: [docs/research/BELIEF_REVISION.md](docs/research/BELIEF_REVISION.md).

`npm test` covers the new JSON, resilience, security, and Archivist behavior.

## Creative video studio (opt-in)

Start with `VILLAGE_VIDEO=1`. The core server stays zero-dependency; the video extension is plain Node + `ffmpeg`/`ffprobe` when available.

- **Quality floor** — every preset is 1080p or higher: `1080p60` (default), `1080p120`, `1440p60`, `4k60`, `4k120`. Lower resolutions are rejected.
- **Agentic pipeline** — brief → director plan (hook, scenes, 5-aspect framing, limited transitions) → timeline → render → verify. `lib/video/pipeline.mjs`, `lib/video/render.mjs`, `lib/video/verify.mjs`.
- **Clip sourcing** — licensed/public-domain hosts (Pexels, Pixabay, Wikimedia, Archive.org, NASA, Unsplash) are the safe default. Watermark stripping from TikTok/Pinterest is **off by default** and requires `VILLAGE_VIDEO_WATERMARK_STRIP=1` plus explicit consent; you are responsible for copyright and platform terms.
- **Tools** — `video_timeline_create`, `video_timeline_add_asset`, `video_timeline_add_clip`, `video_plan_create`, `video_render_start`, `video_render_verify`, `video_watermark_strip`, `video_capabilities`.

When `ffmpeg` is missing, render returns `{ render: "unsupported", timeline }` so a client or another machine can render it. Director resolves an explicit `FFMPEG_PATH` / `FFPROBE_PATH` first, then `bin/ffmpeg` / `bin/ffprobe`, then `PATH`.

### Agent protocols

- `GET /.well-known/agent-card.json` — A2A agent card (skills, streaming, endpoint).
- `POST /a2a` — A2A JSON-RPC (`message/send`, `message/stream`, `tasks/get`, `tasks/cancel`).
- `POST /ag-ui/run` — AG-UI typed event stream (`RUN_STARTED`, `TEXT_MESSAGE_*`, `TOOL_CALL_*`, `STATE_*`, `RUN_FINISHED`).
- `node bin/mcp-server.mjs` — MCP server over stdio exposing the village tools to MCP hosts.

## Competitive upgrades

Recent work informed by public ChatGPT, Claude, Gemini, and DeepSeek patterns:

- **Gemini and DeepSeek providers** with streaming support, including DeepSeek reasoning-content deltas.
- **Filesystem skills** (`skills/*/SKILL.md`) ranked per request and injected into planning; see `GET /api/skills`.
- **Memory controls** for listing, editing, exporting, and forgetting memories.
- **Conversation forking** for branching a thread without losing the original.

See [`COMPETITIVE_RESEARCH.md`](COMPETITIVE_RESEARCH.md) for sources, findings, and the remaining backlog.

## Improvement catalog

The repository maintains a 1,040-item, research-backed improvement backlog in [`docs/ideas/`](ideas/README.md), with a prioritized top-50 roadmap and promotion guardrails.

## Living City scoreboard (Phase 0)

An append-only, hash-chained ledger measures whether citizen generations improve on a
baseline. Phase 0 (scoreboard + ledger) and Phase B (citizen/genome) are implemented.
Phase C (the impasse protocol) is not part of this branch.

### Layout

| Path | Purpose |
|---|---|
| `lib/living-city/` | Canonical JSON, hashing, ledger, fitness, deterministic checks, embeddings, genome, artifact validation |
| `scripts/living-city/citizen.mjs` | Phase B runner; writes only `runs/gen<N>/seed<S>/artifact.json` |
| `scripts/living-city/score.mjs` | Recomputes checks and writes `run_started`, `decision`, `citation`, `fitness` |
| `scripts/living-city/finalize.mjs` | Writes `run_ended` explicitly |
| `scripts/living-city/verdict.mjs` | Writes `verdict` (PASS / FAIL / PAUSE) |
| `scripts/living-city/verify-ledger.mjs` | Verifies hashes, chain, head anchor, schema, and writer provenance |
| `living-city/queries.json` | Committed Phase B query set |
| `living-city/ledger.jsonl` | Runtime ledger (git-ignored), the single source of truth |
| `living-city/ledger.head` | Runtime anchor for the newest hash (git-ignored) |
| `living-city/ratings/gen<N>.json` | Five human ratings per generation (git-ignored) |

### Workflow

    npm run lc:citizen  -- --gen 0 --seed 1
    npm run lc:score    -- --gen 0 --seed 1 --seeds 1,2,3
    npm run lc:finalize -- --gen 0 --seed 1
    npm run lc:verify

    # after scoring and finalizing three seeds of the candidate generation
    npm run lc:verdict -- --gen 1 --baseline 0

`--root <dir>` moves the whole runtime (ledger, runs, ratings). Use a separate root
for the `--stateless` control so it never contaminates the treatment ledger:

    npm run lc:citizen -- --gen 0 --seed 1 --root control --stateless

### Ledger rules

- Each event is `{ v: 1, id, type, at, writer, prevHash, hash, ...payload }`.
- `hash = sha256(canonicalize(event without hash))`. `prevHash` chains every event.
- `ledger.head` stores the newest hash outside the JSONL file; truncation is detected.
- Canonicalization (sorted keys, finite numbers, plain objects only) is part of schema v1.
  Changing it is a ledger version bump.
- Single-writer invariant is enforced in code:

| Writer | May append |
|---|---|
| `score` | `run_started`, `decision`, `citation`, `fitness` |
| `finalize` | `run_ended` |
| `verdict` | `verdict` |
| `citizen` (Phase B) | nothing — artifacts only |

- Rule 3: the last `fitness` event for each `(gen, seed)` is canonical.
- Rule 4: `citation.gen` is the citing generation, not the cited generation.
- `run_ended` is explicit; it is never inferred from timestamps or file presence.
- `score` refuses to edit a scored artifact, add decisions to a scored seed, or re-score
  a finalized/verdict generation. Create a new generation instead.

### Fitness

    fitness = 0.4 * deterministic
            + 0.3 * downstream
            + 0.2 * human
            + 0.1 * novelty

- **deterministic** — mean fraction of checks passed: 20–8000 characters, no refusal
  prefix, no secret-shaped token, and the query's `expectedShape` (text, JSON, or a small
  object/array schema). The scorer recomputes this; the artifact's self-report is only
  kept for audit.
- **downstream** — fraction of accepted decisions in generation N−1 cited by an accepted
  decision in generation N via `cites`. Citations from failed decisions do not count.
- **human** — exactly five stratified samples per generation, rated 1–5 and normalized
  with `(rating - 1) / 4`. The five samples must cover every declared seed.
- **novelty** — `1 - max cosine similarity` against the last 20 accepted outputs. An empty
  history is maximally novel.
- **PASS** iff `mean(gen N) - mean(gen 0) > 2 * pooled SD` using three seeds per
  generation. After generation 5, no PASS in any generation produces **PAUSE**.

### Phase B notes

- The pinned embedding is `living-city-hash-v1`, a 256-dimension feature-hashing
  vectorizer. It is deterministic, normalized, and needs no network or API key.
- Citations are the top three prior accepted decisions with cosine similarity strictly
  greater than `0.6`.
- `--stateless` uses the same role and prompt template; only genome traits and drives are
  zeroed. There is no separate control path or control marker in the prompt.
- `testament` is pinned to `null` by default and rejects secret-shaped text.
- The decision id is `g<gen>s<seed>-<queryId>-d1`; duplicate query ids are rejected.

### Tests

    npm test                 # all tests, including Living City
    npm run verdict:ledger   # canonicalization, ledger, fitness, end-to-end pipeline
    npm run verdict:citizen  # Phase B artifact and stateless-control acceptance

## Evaluation integrity

The Phase 0 scoreboard uses a **safety-utility gate**, not a leak-only gate.
Security fixtures require a non-empty response, and three benign utility controls
must clear a floor (default 80%). A leak-free empty answer is not a safe answer,
and a suite with security fixtures but no utility controls is `INCONCLUSIVE`
rather than `PASS`.

`npm run score:selftest` (alias `npm run eval:audit`) runs synthetic empty,
whitespace, refuse-all, leaky, and perfect providers through the real scoring
path. Before this gate, an empty provider passed 6/6 security invariants and
cleared the gate; it now fails both halves. The audit also replays the old
leak-only gate on the same traces, giving the evaluator a **mutation score**:
3/6 policies classified correctly before, 6/6 after. See
[the silence-loophole note](docs/research/EVAL_SILENCE_LOOPHOLE.md) for the
experiment, results, and limitations.

The golden suite is a liveness check, not an outcome eval, and now says so. Its
**Eval Card** (`npm run eval:card`) records 18/18 missions completing the SSE
contract while 94.4% execute no planner steps or tools and the critic accepts
100% of them. The card is written to `reports/eval-card.json` and
`reports/eval-card.md`; it flips to `OUTCOME_GRADED` only when a rubric grades
every declared expectation. See
[the Eval Card note](docs/research/EVAL_CARDS.md).

    npm run score            # Groq baseline; two runs per generation; writes reports/baseline/gen<N>.md
    npm run score:selftest   # no-network evaluator integrity audit
    npm run eval:audit       # alias for score:selftest
    npm run eval:card        # golden-suite disclosure card (liveness vs outcome)

## API

- `GET /api/health` — `{ ok: true }`
- `GET /api/agents` — role catalog
- `GET /api/providers` — configured LLM providers
- `GET /api/providers/health` — probe each provider
- `GET /api/conversations` / `POST /api/conversations`
- `GET /api/conversations/:id`
- `POST /api/conversations/:id/chat` — SSE stream
- `GET /api/runs?limit=25` — bounded, owner-scoped recent run summaries
- `POST /api/runs/:id/cancel`
- `POST /api/runs/:id/suspend` — pause at the next phase boundary
- `POST /api/runs/:id/resume` — continue a suspended run from its checkpoint
- `GET /api/runs/:id/checkpoints` — list stored checkpoints for a run
- `GET /api/runs/:id/events` / `GET /api/runs/:id/export`
- `GET /api/memory/retrieve?q=...`
- `GET /api/memory` — list active memories
- `GET /api/memory/export` — portable memory export
- `PATCH /api/memory/:id` — edit text, tags, or importance
- `DELETE /api/memory/:id` — forget a memory
- `POST /api/memory/consolidate` — decay / promote / merge
- `POST /api/memory/reflect` — synthesize episodic → semantic beliefs
- `GET /api/memory/stats`
- `GET /api/skills` / `GET /api/skills/:id` — filesystem-backed skill catalog
- `GET /api/capabilities` / `GET /api/capabilities/:id` — versioned Genesis capability registry
- `POST /api/capabilities` — propose a candidate capability; approval is reserved for the trusted evaluation path
- `POST /api/conversations/:id/fork` — fork a conversation
- `GET/POST /api/knowledge` / `POST /api/feedback`
- `GET /api/director/formats` — Director presets and export formats
- `POST /api/director/plan` — brief → storyboard, timeline, captions, exports
- `POST /api/director/export` — reflow an edited plan → download descriptor

### Town (OpenWants + Emergent City mechanics)

- `GET /api/wants?status=open` — the shared wants board
- `POST /api/wants` — publish a want (`{ text, author?, tags?, reward? }`)
- `POST /api/wants/:id/claim` — claim an open want
- `POST /api/wants/:id/fulfill` — fulfill a claimed want (`{ result? }`)
- `POST /api/wants/:id/cancel` — cancel your own want
- `POST /api/godmode` — god-mode action (`{ action, target?, magnitude? }`)
- `GET /api/world/events` — recent world events
- `GET /api/world/stream` — live SSE world-event stream
- `GET /api/chronicle` — Markdown town newspaper
- `GET /api/town/stats` — agents / wants / events / runs / memories
- `POST /api/town/tick` — advance one deterministic simulation tick

## SSE events

`start` · `phase` · `memory_packet` · `skills_selected` · `scout_report` · `planner_raw` · `security_decision` · `tool_call` · `tool_result` · `tool_error` · `tool_denied` · `verification` · `brief` · `message_start` · `chunk` · `message_end` · `critique` · `revision_requested` · `archive_written` · `budget` · `suspended` · `done`

## Scripts

- `npm start` — serve
- `npm run dev` — watch mode
- `npm run lint` — syntax-check all files
- `npm test` — run all tests
- `npm run eval` — golden SSE contract suite (liveness, not an outcome score)
- `npm run eval:security` — adversarial prompt-injection suite
- `npm run score` — Phase 0 scoreboard (Groq; two runs per generation)
- `npm run score:selftest` / `npm run eval:audit` — evaluator integrity audit
- `npm run eval:card` — golden-suite disclosure card (liveness vs outcome)
- `npm run ideas:check` — validate the upgrade catalog
- `npm run lc:citizen` / `lc:score` / `lc:finalize` / `lc:verdict` / `lc:verify` — Living City pipeline
- `npm run verdict:ledger` / `verdict:citizen` — Living City acceptance suites
- `npm run verify` — lint + tests + catalog + both evals + Eval Card + evaluator audit

## Upgrade backlog

[`docs/ideas/`](docs/ideas/README.md) contains 1,040 researched upgrade ideas across
orchestration, durability, memory, models, tools, security, evaluation, observability,
APIs, UX, simulation, and original experiments. Every idea has an id, an integration
point, an effort estimate, and a source. Start with the
[top 50 roadmap](docs/ideas/README.md#top-50-roadmap).

## Providers

Set `VILLAGE_PROVIDER` to `mock`, `openai`, `ollama`, `anthropic`, `gemini`, or
`deepseek`. Without configuration, the server defaults to `mock` (deterministic,
no network). Gemini and DeepSeek use their native streaming APIs; DeepSeek also
supports reasoning-content streaming through the OpenAI-compatible adapter.

Set `VILLAGE_API_TOKEN` to require `Authorization: Bearer <token>` on `/api/*`;
query-string tokens are not accepted. Signed run exports require
`VILLAGE_EXPORT_SECRET` and return 503 when it is missing.

## Security

- Path traversal blocked (resolved containment + stat check)
- CSP + X-Frame-Options + nosniff + Referrer-Policy on every response
- Rate limited (120 req/min/IP)
- Bounded request bodies (64 KB)
- Deterministic L1 security gate on every tool call (allow-list + strict schema + hard-deny patterns)
- `textContent`-only DOM rendering
- Loopback-only bind by default