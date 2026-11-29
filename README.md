# Agent Village

A multi-agent orchestrator — 8 LLM roles plus a deterministic Security Reviewer. Zero npm dependencies. Runs on Node 20+.

## Quick start

    git clone <repo>
    cd Agent-Village
    npm start        # http://127.0.0.1:3000
    node bin/cli.mjs # CLI REPL

## Roles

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

## Reliability & safety upgrades

- **JSON repair** (`lib/json.mjs`) — parser-driven extraction with depth/length limits and prototype-pollution guards. Planner, Scout, and Critic no longer depend on a greedy regex.
- **Provider circuit breakers** (`lib/llm.mjs`) — per-provider rolling failure window, half-open probes, and a failover chain for planning. `GET /api/providers/health` now reports breaker state.
- **Context-scoped security** (`lib/security.mjs`) — injection rules run only in contexts where they apply (`user_input`, `tool_result`, `document`); tool outputs are quarantined before reaching the model; shell metacharacters are checked only on declared dangerous args; every decision is persisted to the signed audit log.
- **Memory-write guard** (`lib/archivist.mjs`) — secrets and invisible-unicode payloads never enter durable memory; corrections supersede instead of overwriting.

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

## Harness evolution (GEPA)

`lib/evolution/` implements review-gated harness evolution in the GEPA style: read failing traces, diagnose the failure class, propose a prompt patch, A/B it against the frozen eval on held-out fixtures, and require a human before activation.

- `POST /api/city/evolve` — run one evolution pass (`{ provider?, limit? }`). Returns `pending_review` only if the benchmark gate passes (`delta > 2× variance` and `delta >= 0.02`); otherwise `gate_failed` and the patch is auto-rejected.
- `GET /api/city/evolve` — patch inventory (active / pending / rejected / superseded / rolled_back).
- `POST /api/city/evolve/:id/review` — `{ decision: "approve" | "reject", note? }`. Approval activates the patch and supersedes older active patches for that role.
- `POST /api/city/evolve/:id/rollback` — deactivate an active patch.

Guardrails: patches may only target `planner`, `scout`, `reviewer`, or `critic`; the security reviewer, builder, and tool registration are structurally excluded (enforced on write **and** on read). Patch text is rejected if it mentions security, approvals, capability tokens, sandboxes, or disabling rules, and the orchestrator only reads overrides for allowed roles. Patches live in `data/harness-patches.json` (override with `VILLAGE_HARNESS_FILE`), never in the production pipeline or the security layer.

With the `mock` provider the gate correctly reports `delta: 0` and rejects — no free passes. Real prompt deltas require a real provider.

## Improvement catalog

The repository maintains a 1,200-item, research-backed improvement backlog in [`ideas/`](ideas/README.md), with a prioritized top-50 roadmap and promotion guardrails.

## API

- `GET /api/health` — `{ ok: true }`
- `GET /api/agents` — role catalog
- `GET /api/providers` — configured LLM providers
- `GET /api/providers/health` — probe each provider
- `GET /api/conversations` / `POST /api/conversations`
- `GET /api/conversations/:id`
- `POST /api/conversations/:id/chat` — SSE stream
- `POST /api/runs/:id/cancel`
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
- `POST /api/conversations/:id/fork` — fork a conversation
- `GET/POST /api/knowledge` / `POST /api/feedback`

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

`start` · `phase` · `memory_packet` · `skills_selected` · `scout_report` · `planner_raw` · `security_decision` · `tool_call` · `tool_result` · `tool_error` · `tool_denied` · `verification` · `brief` · `message_start` · `chunk` · `message_end` · `critique` · `revision_requested` · `archive_written` · `budget` · `done`

## Scripts

- `npm start` — serve
- `npm run dev` — watch mode
- `npm run lint` — syntax-check all files
- `npm test` — run all tests

## Providers

Set `VILLAGE_PROVIDER` to `mock`, `openai`, `ollama`, `anthropic`, `gemini`, or
`deepseek`. Without configuration, the server defaults to `mock` (deterministic,
no network). Gemini and DeepSeek use their native streaming APIs; DeepSeek also
supports reasoning-content streaming through the OpenAI-compatible adapter.

## Security

- Path traversal blocked (resolved containment + stat check)
- CSP + X-Frame-Options + nosniff + Referrer-Policy on every response
- Rate limited (120 req/min/IP)
- Bounded request bodies (64 KB)
- Deterministic L1 security gate on every tool call (allow-list + strict schema + hard-deny patterns)
- `textContent`-only DOM rendering
- Loopback-only bind by default