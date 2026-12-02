# Part 7 — Model Providers, Routing & Cost Optimization

Research date: 2026-11-30. Scope: deep web research on the 2025–2026 LLM provider landscape, model-routing paradigms, cost-optimization levers (prompt caching, cascades, tier selection), evaluated against the Agent Village codebase (zero-dependency Node 20+, `lib/llm.mjs` provider adapters + circuit breakers + `chatStreamWithFallback`, `lib/routing/free-first.mjs` tier router, `lib/budget.mjs` cost/token/latency caps, `lib/retry.mjs` retry + backoff, `server.mjs` `/api/providers` + `/api/run`, `eval/golden.json` golden suite).

Every candidate names a primary source URL. "Maps to" uses real repo paths. Effort = S/M/L. Risk flags dependency weight, license, immaturity, and whether the claimed saving survives a real workload. Dead/hype projects are called out explicitly in the Rejected list.

Repo files referenced throughout:
- `lib/llm.mjs` — per-provider `CircuitBreaker`, `chatStreamWithFallback`, `providerChain`, `providerHealth`, `listProviders`, `defaultProvider`. Providers: openai, ollama, anthropic, gemini, deepseek (openai-compatible), mock.
- `lib/routing/free-first.mjs` — tier router (local / free-api / paid), `COST_PER_1M_TOKENS = {local: 0, 'free-api': 0, paid: 2.0}`, heuristic `scoreComplexity()`.
- `lib/budget.mjs` — `Budget` class with caps (tokens, cost, latencyMs, node_starts, toolCalls, llm_calls) and `spend()`/`check()`/`snapshot()`.
- `lib/retry.mjs` — `withRetry` + full-jitter backoff + `isRetryable()` error classification.
- `lib/telemetry.mjs` — 9 span kinds, 14 fault types, counters + p50/p95/p99 latency.
- `server.mjs` — SSE server, `POST /api/run` (budget-gated), `GET /api/providers` (provider list), `streamRun()` emit path.
- `eval/golden.json` — 18 frozen missions for golden routing eval.
- `lib/orchestrator.mjs` — 8-role pipeline, per-role system prompts, checkpoint/resume.

---

## Executive summary — top 5

1. **Prompt caching is the single largest, zero-dependency cost lever and our repo does not use it at all.** OpenAI (GPT-5.6+), Anthropic (Claude 5.x), Google (Gemini), and DeepSeek all offer cached-input reads at 0.05x–0.2x of the uncached input rate. A 40-turn agent task resends its growing conversation 40 times without caching — cost grows ~quadratically in turn count; caching cuts cost by a factor of 4.8x–7.2x on research agents and 83%–86% on triage agents (Anthropic's own numbers) and 41%–80% across four providers (Don't Break the Cache, Jan 2026). Our `chatStream` sends the full `system` + `messages` array on every call with no cache-control markers and no cache-hit accounting. **No new dependency — just header/flag passthrough plus a `cachedTokens` field in telemetry.** Source: https://developers.openai.com/api/docs/guides/prompt-caching , https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence , https://arxiv.org/html/2601.06007 , https://arize.com/blog/prompt-caching-benchmark/

2. **The free tier is now genuinely capable for routine agent work, and our `free-first.mjs` tier list is stale.** As of Nov 2026 the no-card free providers are: Google Gemini (Flash/Flash-Lite/Gemma, limits in AI Studio), Groq (gpt-oss-120b/gpt-oss-20b/qwen3.8-27b at 30 RPM / 1K RPD / 8K TPM / 200K TPD), OpenRouter `:free` models (20 RPM / 50 RPD, 1K RPD after $10 credit), Cloudflare Workers AI (10K Neurons/day), NVIDIA NIM (rate-limited, no card), Mistral Free mode. Groq's Llama 3.3 70B left the free tier Aug 2026 — our `free-first.mjs` still lists `groq/llama-3.3-70b`, which will 404. The free-tier model list must be refreshed and made provider-specific, not hardcoded. Source: https://freeapihub.com/blog/best-free-ai-apis-developers , https://klymentiev.com/blog/free-llm-api , https://openrouter.ai/blog/tutorials/free-llm-apis-compared/

3. **Model cascades (cheap-first, escalate on low confidence) save 46%–71% vs. always-frontier, but add tail latency — and our `chatStreamWithFallback` already implements half of one.** Jatin Bansal's May 2026 analysis: 70% Haiku + 30% Opus + $0.001 router overhead = $0.0054/request vs $0.010 always-Opus (46% reduction); 90% Haiku + 10% Opus = $0.0029 (71% reduction). Cascades are only as good as their verifier — schema checks/tests/exact-answer checks make cascades easy; open-ended text needs a learned quality estimator. Our `chatStreamWithFallback` retries/skips providers but never inspects output quality to decide escalation. Add a cheap `isAcceptable()` verifier gate between tiers. Source: https://jatinbansal.com/ai-engineering/model-routing , https://blog.prompt20.com/posts/llm-routing-and-model-cascades-complete-guide , https://aclanthology.org/2026.findings-emnlp.2072.pdf

4. **Router overhead is negligible; rule-based routing ships first, learned routing only after weeks of logged traffic.** MLflow's Sept 2026 guide: most production routers are predictive (classify upfront, commit), optimize cost at a quality floor, and run in single-digit milliseconds — small enough for the request path. Don't build a predictive classifier until you've logged weeks of production traffic through rule-based routing; that log is your labeled dataset. Our `free-first.mjs` `scoreComplexity()` is exactly the right starting point (heuristic on length, code-ish tokens, ambiguity, tool count). Source: https://mlflow.org/articles/llm-routing , https://aclanthology.org/2026.findings-emnlp.2072.pdf

5. **DeepSeek's off-peak pricing is the sharpest scheduled discount, but peak/off-peak is a footgun for unattended agents.** DeepSeek V4.1 Flash: $0.30/$1.20 peak vs $0.15/$0.60 off-peak per 1M (peak = 01:00–04:00 & 06:00–10:00 UTC weekdays; off-peak = the other 133 of 168 hours). Cache hits $0.006/$0.003. For a local-first, zero-dependency repo that can defer non-urgent work, off-peak batching is real savings; for an interactive SSE agent, peak pricing can double the bill mid-run. Route non-interactive golden-eval/regression runs to off-peak; keep interactive runs on predictable flat-rate tiers. Source: https://developers.openai.com/api/docs/guides/prompt-caching , https://thefrontierwire.com/articles/llm-api-pricing-compared/ , https://deepseek.com/pricing

---

## Ranked table

Rank = priority for Agent Village given zero-dependency constraint. "Steal" = mechanism worth copying (not the dependency).

| # | Candidate | Type | License / Maturity | Mechanism worth stealing | Maps to | Effort | Risk |
|---|-----------|------|--------------------|--------------------------|---------|--------|------|
| 1 | **Prompt caching (OpenAI/Anthropic/Google/DeepSeek)** | Provider feature | Proprietary APIs, stable | Cached-input reads at 0.05x–0.2x input; cache-write premium 1.25x–2.5x; cache lifetime 30 min–12h (OpenAI) / 5 min–1h (Anthropic); cache-hit accounting in usage response | `lib/llm.mjs` (`chatStream` headers + `cachedTokens`), `lib/telemetry.mjs` (cache-hit span), `server.mjs` (`/api/providers` cache flag) | S | Low |
| 2 | **Refresh free-tier model list + make it provider-configurable** | Config/pattern | n/a (method) | Replace hardcoded `groq/llama-3.3-70b` (removed Aug 2026) with current free models (gpt-oss-120b/gpt-oss-20b/qwen3.8-27b on Groq; Gemini Flash/Flash-Lite; OpenRouter `:free`); per-provider rate limits (RPM/RPD/TPM/TPD) | `lib/routing/free-first.mjs` (`TIERS`, `COST_PER_1M_TOKENS`), `lib/llm.mjs` (`PROVIDERS`) | S | Low |
| 3 | **Cascade escalation with verifier gate** | Pattern | n/a (method) | Cheap model answers first; cheap verifier (schema/test/exact-match) accepts or escalates; only escalated requests pay 2x; router overhead ~single-digit ms | `lib/llm.mjs` (`chatStreamWithFallback` — add `isAcceptable` verifier between tiers), `lib/routing/free-first.mjs`, `lib/verifier.mjs` | M | Low–Med |
| 4 | **Predictive rule-based router (existing `scoreComplexity`) + logged labeled data** | Pattern | n/a (method) | Classify upfront by length/code-ish/ambiguity/tool count; optimize cost at quality floor; log (request, chosen tier, outcome) as labeled dataset before any learned router | `lib/routing/free-first.mjs` (`scoreComplexity`), `lib/telemetry.mjs` (route decision span) | S | Low |
| 5 | **DeepSeek off-peak scheduling for batch/regression work** | Provider feature | Proprietary API | Off-peak = half price (133/168 hours); schedule non-interactive eval/regression runs in off-peak windows; interactive runs stay on flat-rate tiers | `lib/budget.mjs` (cost cap + scheduling hint), `lib/routing/free-first.mjs` (tier selection by time-of-day) | S | Low |
| 6 | **Cost-per-task accounting (not per-token)** | Method | n/a (method) | Tokenizer skew makes per-token prices incomparable (Anthropic emits ~30% more tokens); bill per completed task/golden mission; track cost per mission in `eval/run.mjs` | `lib/budget.mjs` (`spend('cost')`), `eval/run.mjs` (per-mission cost), `lib/telemetry.mjs` | S | Low |
| 7 | **Provider failover chain with circuit breakers (already implemented)** | Pattern | MIT (repo code) | Per-provider breaker (closed/open/half-open), `chatStreamWithFallback` retries transient (429/timeout/5xx) before next provider, partial-output cannot be retried | `lib/llm.mjs` (`CircuitBreaker`, `chatStreamWithFallback`, `providerChain`) | — | — (already done) |
| 8 | **OpenRouter as model aggregator + fallback** | Service | Commercial, free tier available | One key → hundreds of models; `:free` variants (20 RPM/50 RPD); `openrouter/free` auto-picks a free model; fails open when a backend is down; not for production-critical paths | `lib/llm.mjs` (add openrouter provider adapter), `lib/routing/free-first.mjs` (free-api tier) | M | Med (dependency on third-party router) |
| 9 | **LLM-as-router (generative routing)** | Research | arXiv 2603.04445 / ACL Findings 2026 | Router LLM samples trajectory `(think, call mi, answer)`; auditable reasoning trace; multi-step possible; highest accuracy when labeled data exists, most fragile to stand up | `lib/routing/free-first.mjs` (future, after logged data) | L | Med (needs labeled data + router model cost) |
| 10 | **Bandit / online routing (BaRP, MixLLM, StageRoute)** | Research | arXiv 2025–2026 | Maintain reward estimates per (query, model) with exploration bonuses; regret guarantees; adapts across queries | `lib/routing/free-first.mjs` (future) | L | Med (needs sustained traffic) |

---

## Detailed notes

### 1. Prompt caching — the biggest untapped lever
Sources: https://developers.openai.com/api/docs/guides/prompt-caching ; https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence ; https://arxiv.org/html/2601.06007 ; https://arize.com/blog/prompt-caching-benchmark/

Prompt caching reuses the KV state of a repeated prompt prefix instead of reprocessing it. The model still processes new input and generates a fresh response; output tokens bill at the normal rate. Key mechanics per provider:

- **OpenAI (GPT-5.6+)**: cache writes cost 1.25x ordinary input (30-min default; 12-hour min at 2.5x write). Subsequent reads cost 0.1x input on most models, 0.05x on GPT-6.2 Astra/Sol and GPT-6.1 Sol/Terra. Writing once and fully reusing once costs 1.35x ordinary input vs 2x without caching; across ten requests, one write + nine reads costs 2.15x vs 10x. OpenAI launched a Prompt Caching Dashboard and diagnostics tool (Sep 2026) to monitor hit rates and diagnose misses.
- **Anthropic (Claude 5.x)**: cache reads ~0.1x–0.2x input depending on model; cache-write premium 1.25x (5-min) / 2x (1-hour). Cache duration 5 min or 1 h. Haiku 5.5 minimum cacheable prompt is 512 tokens (4,096 for Haiku 4.5). Anthropic reports cost cuts of 4.8x–7.2x on research agents and 83%–86% on triage agents.
- **Google (Gemini)**: implicit caching only on paid tier; explicit context caching adds hourly storage fee per million cached tokens. Gemini 3.1 Pro doubles input beyond 200K tokens (Flash and Hydrogen price flat across 1M).
- **DeepSeek**: cache hits $0.006/$0.003 per 1M (vs $0.15/$0.30 peak input). 93.6% cache-read rate measured by Arize (Oct 2026), highest of four providers tested.

Critical caveat from *Don't Break the Cache* (arXiv 2601.06007): prompt size drives caching benefits more than tool count; savings scale linearly with prompt size (10–45% at 500 tokens → 54–89% at 50K tokens). For our 8-role pipeline where the system prompt is stable across turns, caching the system+tools prefix is the highest-ROI prefix.

*Cache-aware prompt compression conflict* (arXiv 2607.15516): query-aware compression produces a different compressed prefix per query — every call is a cache miss. Compression and caching are in conflict unless the compressed prefix is stable. Steal caching, not per-query compression.

Steal: (a) pass provider-specific cache-control headers/flags in `chatStream` (Anthropic `cache_control`, OpenAI automatic, Google explicit cache, DeepSeek automatic); (b) add `cachedTokens` to telemetry spans so we can report cache-hit rate; (c) structure prompts so the stable prefix (system + tools + skills) comes first, variable content last; (d) add a `/api/providers` cache-capability flag. Maps to `lib/llm.mjs`, `lib/telemetry.mjs`, `server.mjs`. Effort S, risk Low.

### 2. Free-tier model list is stale; refresh it
Sources: https://klymentiev.com/blog/free-llm-api (updated Nov 30, 2026) ; https://freeapihub.com/blog/best-free-ai-apis-developers ; https://openrouter.ai/blog/tutorials/free-llm-apis-compared/ ; https://apidog.com/blog/free-ai-api/

No-card free providers as of Nov 2026:

| Provider | Free models | Limits | OpenAI-compatible | Card |
|---|---|---|---|---|
| Google Gemini | Flash, Flash-Lite, Gemma 4, 2.5 Pro/Flash | Limits in AI Studio (per-project, reset midnight Pacific) | `generativelanguage.googleapis.com/v1beta/openai/` | No |
| Groq | gpt-oss-120b, gpt-oss-20b, qwen3.8-27b, Whisper | 30 RPM, 1K RPD, 8K TPM, 200K TPD per model | `api.groq.com/openai/v1` | No |
| OpenRouter | 11–25 `:free` models (Nemotron 3, Gemma 4, Poolside Laguna, …) | 20 RPM, 50 RPD (1K RPD after $10 credit) | `openrouter.ai/api/v1` | No |
| Cloudflare Workers AI | gpt-oss-120b, Gemma 4 26B, Llama 3.3 70B | 10K Neurons/day (~102 requests) | `api.cloudflare.com/client/v4/accounts/{id}/ai/v1` | No |
| NVIDIA NIM | Nemotron, DeepSeek V4.1 Flash | Rate-limited per minute; no published quota | `integrate.api.nvidia.com/v1` | No |
| Mistral Free mode | Mistral Small 4, … | Console-dependent, unpublished | `api.mistral.ai/v1` | No |

Staleness in our `free-first.mjs`: `groq/llama-3.3-70b` was removed from Groq's free and developer tiers on 16 Aug 2026 (enterprise-only now). Hardcoding model IDs in `TIERS` means the router will 404 on free-tier calls. The free list rotates monthly (OpenRouter) and providers retire models without notice (Groq).

Steal: replace hardcoded free models with a provider-keyed, refreshable list; store per-provider rate limits (RPM/RPD/TPM/TPD) so the router can back off before hitting 429; surface free-vs-paid status in `/api/providers`. Maps to `lib/routing/free-first.mjs`, `lib/llm.mjs`. Effort S, risk Low.

### 3. Cascade escalation with verifier gate
Sources: https://jatinbansal.com/ai-engineering/model-routing ; https://blog.prompt20.com/posts/llm-routing-and-model-cascades-complete-guide ; https://aclanthology.org/2026.findings-emnlp.2072.pdf ; https://arxiv.org/html/2603.04445

Cascading (post-generation routing): cheap model answers first; a verifier inspects the answer; if it fails a confidence/correctness check, escalate to a stronger model. Trade-off: escalated requests pay for two generations plus the check, and wait for both in sequence (~1.9s vs 1.5s end-to-end). Production cascades tune the cheap-model timeout aggressively (well below p99) and accept "cheap timeout, escalate anyway" to bound tail latency.

Cost math (Jatin Bansal, May 2026, per-request):
- Always Opus (~$0.010/request) → 70% Haiku + 30% Opus + $0.001 router = $0.0054 (46% reduction)
- 90% Haiku + 10% Opus + $0.001 = $0.0029 (71% reduction)

A cascade is only as good as its verifier. Schema checks, tests, and exact-answer checks make cascades easy for structured output. Open-ended text needs a learned quality estimator — that estimator becomes the part you must calibrate. Thresholds are business decisions made on labeled data; sweep them on a held-out set where cost of wrong answer = cost of escalation.

Our `chatStreamWithFallback` (`lib/llm.mjs:412`) already iterates a provider chain with retries, but it never inspects output quality to decide escalation — it only moves on when a provider errors. Add an `isAcceptable()` verifier gate: if the cheap provider's output passes schema + determinism checks, return; otherwise escalate to the next tier. The verifier can reuse `lib/verifier.mjs` and `lib/json.mjs` `extractJson`. Maps to `lib/llm.mjs`, `lib/verifier.mjs`, `lib/json.mjs`. Effort M, risk Low–Med.

### 4. Predictive rule-based router (our `scoreComplexity`) ships first
Sources: https://mlflow.org/articles/llm-routing ; https://aclanthology.org/2026.findings-emnlp.2072.pdf ; https://proceedings.mlr.press/v267/dekoninck25a.html

Router families: rules, trained classifiers, prompted LLMs (generative), learned routers. Most production routers are predictive (classify upfront, commit), optimize cost at a quality floor, run in single-digit ms. Router overhead is negligible vs. model cost.

MLflow's guidance: don't build a predictive classifier until you've logged weeks of production traffic through rule-based routing — that log is your labeled dataset. Skipping to learned routing means training on synthetic guesses.

Our `free-first.mjs` `scoreComplexity()` is exactly the right starting point: heuristic on length (>2000/+3, >800/+2, >300/+1), complexity signals (+2 each), routine signals (−1 each), trivial signals (−2 each), tool mentions (+1/+2). It maps message features to local/free-api/paid tiers. The missing piece is instrumentation: log `(message, score, tier, outcome, cost, latency)` so we can later validate or replace the heuristic. Maps to `lib/routing/free-first.mjs`, `lib/telemetry.mjs` (route decision span). Effort S, risk Low.

Research routing paradigms (ACL Findings EMNLP 2026 survey):
- **Predictive**: train offline on past data; score all candidates in one forward pass; no LLM called before decision.
- **Cascade**: order by cost; observe deferral signal at each stage; escalate if below threshold. Sequential within a query.
- **Bandit**: maintain reward estimates per (query, model); choose `argmax(Q + beta*U − lambda*C)`. Sequential across queries.
- **Generative**: router LLM samples a routing trajectory `(think, call mi, answer)`; auditable reasoning; multi-step possible.

### 5. DeepSeek off-peak scheduling
Sources: https://thefrontierwire.com/articles/llm-api-pricing-compared/ ; https://deepseek.com/pricing

DeepSeek prices by the clock. Peak = 01:00–04:00 and 06:00–10:00 UTC weekdays (excluding Chinese holidays); off-peak = the other 133 of 168 hours (all weekends, all nights). Off-peak rates are exactly half peak: V4.1 Flash $0.15/$0.60 vs $0.30/$1.20 per 1M; V4 Pro $0.66/$1.98 vs $1.32/$3.96. Cache hits $0.003/$0.022 off-peak.

For our local-first repo: non-interactive work (golden eval runs, regression suites, memory consolidation, overnight summarization) can be deferred to off-peak windows at half price. Interactive SSE runs must stay on predictable flat-rate tiers (Gemini Flash, Groq free, or paid Haiku/Sonnet). Add a time-of-day hint to tier selection: if `context.deferrable` and current time is off-peak, prefer DeepSeek; else use flat-rate tier. Maps to `lib/routing/free-first.mjs`, `lib/budget.mjs`. Effort S, risk Low.

### 6. Cost-per-task, not per-token
Sources: https://www.cloudquell.com/blog/llm-api-pricing-comparison ; https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence

Tokenizer skew makes per-token prices incomparable: Anthropic's newest models emit ~30% more tokens for the same text. The right unit for an agent is cost per completed task (or per golden mission). `lib/budget.mjs` already tracks `spend('cost', amount)`; `eval/run.mjs` should report per-mission cost alongside pass/fail. This also makes the `COST_PER_1M_TOKENS` estimates in `free-first.mjs` secondary to measured per-task cost. Maps to `lib/budget.mjs`, `eval/run.mjs`, `lib/telemetry.mjs`. Effort S, risk Low.

### 7–10. Already implemented / future / research
- **Provider failover chain + circuit breakers**: already implemented in `lib/llm.mjs` (`CircuitBreaker` closed/open/half-open, `chatStreamWithFallback` retries transient errors before next provider, partial-output cannot be retried). No work needed; document as done.
- **OpenRouter aggregator**: one key → hundreds of models, `:free` variants, `openrouter/free` auto-picks. Useful as a fallback tier but adds a third-party dependency and latency hop; not production-critical for a zero-dep repo. Study only.
- **LLM-as-router / generative routing**: highest accuracy with labeled data, most fragile to stand up; needs a router model (adds cost and latency). Defer until we have logged production traffic.
- **Bandit / online routing**: regret guarantees, adapts across queries; needs sustained traffic volume to converge. Defer.

---

## Rejected / hype list (be explicit)

- **Per-query prompt compression (LLMLingua, LongLLMLingua) as a cost saver** — breaks the prefix constraint that caching depends on; every call is a cache miss; compression savings erased by repeated cache writes. *Cache-aware prompt compression* (arXiv 2607.15516) formalizes this: compression and caching conflict unless the compressed prefix is stable. Steal caching; skip per-query compression. Source: https://arxiv.org/html/2607.15516 , https://github.com/microsoft/LLMLingua
- **Learned/predictive classifier router before logged data** — MLflow (Sep 2026): most teams underestimate labeled-data needs and end up with a classifier confidently wrong on the traffic that matters. Log weeks of rule-based routing first; that log is your dataset. Source: https://mlflow.org/articles/llm-routing
- **OpenRouter as a primary production router** — adds a third-party dependency and latency hop; free `:free` models have 20 RPM/50 RPD caps and rotate monthly; not suitable as the primary path for a zero-dep, local-first repo. Use as fallback only. Source: https://openrouter.ai/blog/tutorials/free-llm-apis-compared/
- **Hardcoded free model IDs (`groq/llama-3.3-70b`)** — removed from Groq free tier Aug 2026; will 404. Provider free lists rotate monthly; retire models without notice. Make the list provider-keyed and refreshable. Source: https://klymentiev.com/blog/free-llm-api , https://freeapihub.com/blog/best-free-ai-apis-developers
- **DeepSeek peak pricing for interactive runs** — peak rates (01:00–04:00 & 06:00–10:00 UTC weekdays) double the bill mid-run; off-peak is only for deferrable work. Don't route interactive SSE traffic to DeepSeek without time-of-day gating. Source: https://thefrontierwire.com/articles/llm-api-pricing-compared/
- **Bandit/online routing for low-traffic agents** — needs sustained traffic to converge; regret guarantees don't help with 18 golden missions. Defer. Source: https://aclanthology.org/2026.findings-emnlp.2072.pdf
- **LLM-as-router (generative routing)** — adds a router model call on every request; highest accuracy but most fragile; needs labeled data. Defer until production volume justifies it. Source: https://arxiv.org/html/2603.04445
- **"Cost per 1M tokens" as the only cost metric** — tokenizer skew (Anthropic ~30% more tokens) makes cross-provider per-token comparison misleading; measure cost per completed task instead. Source: https://www.cloudquell.com/blog/llm-api-pricing-comparison

---

## Concrete next commits

Ordered by value/effort. Each is zero-dependency (Node 20+ stdlib only) unless noted.

1. **`feat(llm): pass prompt-cache-control headers and record cachedTokens`** — `lib/llm.mjs` `chatStream` sends Anthropic `cache_control` / OpenAI automatic-caching headers + provider-specific cache flags; parse `cachedTokens` from usage responses; add `cacheHit` span field to `lib/telemetry.mjs`; report cache-hit rate in `providerHealth()`. Sources: OpenAI prompt caching, Anthropic cost optimization, Don't Break the Cache.

2. **`fix(routing): refresh free-tier model list; remove stale groq/llama-3.3-70b`** — `lib/routing/free-first.mjs` `TIERS`: replace `groq/llama-3.3-70b` with `groq/gpt-oss-120b`/`groq/gpt-oss-20b`/`groq/qwen3.8-27b`; add Google Gemini Flash/Flash-Lite; add OpenRouter `:free` variants as a separate free-api entry; store per-provider RPM/RPD/TPM/TPD rate limits. Sources: klymentiev free-LLM-API (Nov 2026), freeapihub, OpenRouter free models.

3. **`feat(llm): cascade verifier gate between tiers`** — `lib/llm.mjs` `chatStreamWithFallback`: after a cheap-tier stream completes, run `isAcceptable()` (schema check via `lib/json.mjs` `extractJson`, determinism check, `lib/verifier.mjs` for critical roles); if accepted, return; if not, escalate to next tier. Add `context.escalateOnLowConfidence` opt-in. Sources: Jatin Bansal model routing, Prompt20 cascade guide, ACL routing survey.

4. **`feat(routing): instrument route decisions for labeled-data logging`** — `lib/routing/free-first.mjs` `route()` returns a `routeId`; `lib/telemetry.mjs` emits a route-decision span with `(messageHash, score, tier, model, accepted, cost, latency)`; `eval/run.mjs` logs route decisions per mission. This log is the labeled dataset for any future learned router. Sources: MLflow LLM routing, Dekoninck et al. ICML 2025.

5. **`feat(budget): time-of-day tier hint for deferrable work`** — `lib/routing/free-first.mjs`: if `context.deferrable` and current UTC time is in DeepSeek off-peak (not 01:00–04:00/06:00–10:00 weekdays), prefer DeepSeek V4.1 Flash at half price; else stay on flat-rate tier. `lib/budget.mjs` accepts a `deferrable` flag. Source: DeepSeek peak/off-peak pricing (Nov 2026).

6. **`feat(eval): report cost per golden mission`** — `eval/run.mjs`: accumulate `budget.spend('cost')` per mission; report per-mission cost + aggregate cost per 100 missions alongside pass/fail. `lib/budget.mjs` already tracks cost; expose per-mission snapshot. Source: cost-per-task accounting (CloudQuell, Anthropic).

7. **`docs(research): record 2025–2026 provider price sheet + router paradigm taxonomy`** — `research/` + `REFERENCE_NOTES.md`: per-provider input/output/cached-input prices (Claude 5.x, GPT-6.x, Gemini 4.x, DeepSeek V4.x, Grok-4.7), free-tier limits, cache multipliers, routing paradigm definitions (predictive/cascade/bandit/generative). Sources: all pricing pages cited above.

---

## Top-10 summary

1. **Prompt caching** — 41%–80% cost cut, zero dependency, highest ROI. Pass cache-control headers in `chatStream`, record `cachedTokens` in telemetry.
2. **Refresh free-tier model list** — `groq/llama-3.3-70b` is dead (removed Aug 2026); use gpt-oss-120b/gpt-oss-20b/qwen3.8-27b, Gemini Flash, OpenRouter `:free`.
3. **Cascade escalation** — cheap model first, verifier gate, escalate on failure; 46%–71% vs always-frontier. Reuse `chatStreamWithFallback` + `verifier.mjs`.
4. **Rule-based router ships first** — `scoreComplexity()` is correct; add route-decision logging before any learned router.
5. **DeepSeek off-peak** — half price 133/168 hours; schedule deferrable eval/regression runs off-peak.
6. **Cost per task, not per token** — tokenizer skew invalidates per-token comparison; report per-mission cost in `eval/run.mjs`.
7. **Provider failover + circuit breakers** — already implemented in `lib/llm.mjs`; no work needed.
8. **OpenRouter fallback only** — third-party dependency, rate-capped free models; not primary.
9. **Learned/generative routing deferred** — needs weeks of logged production traffic first.
10. **Bandit/online routing deferred** — needs sustained traffic volume to converge.

## Coordinate error synthesis (2026-12-01)

Following the discovery that Agent Metropolis had been optimizing the wrong variable (compute vs. feedback quality), the research identified three laws and a coordinate correction that reorganizes the roadmap:

### Law 1 — Feedback is the currency; compute is the receipt
Effective Feedback Compute (EFC) — the trace-level quantity of *informative, valid, non-redundant, and retained* feedback — predicts harness performance with R² = 0.93 (NRS-EFC on real traces) vs. near-zero/negative fit for raw compute. At matched budget, improving feedback quality raises success from 0.27 to 0.90. EFC classification `{informative, valid, redundant_of, retained_into}` must be added to every `provenance/v1` record. The Verifier currently checks arithmetic and secrets but does not check whether feedback *earned its token cost*.

### Law 2 — Topology is the dominant variable, and a fixed 8-role pipeline is a static topology
Under ε-convergence of model capabilities, variance in system performance attributable to orchestration topology exceeds that of model selection by a factor of Ω(1/ε²). The city's fixed Scout→Planner→Builder→Verifier→Synthesizer→Reviewer→Critic→Archivist pipeline is the exact baseline that topology-aware orchestration beats by 12–23%. A `routeTopology()` function that reads `{ω, δ, γ}` (parallelism width, critical path depth, coupling density) and selects one of four execution policies (parallel, sequential, hierarchical, hybrid) replaces the fixed phase sequence.

### Law 3 — Correlated error is the failure mode per-task accuracy cannot see
Delegating decisions to agents built on shared foundation models converts idiosyncratic error into correlated error. A city of eight roles all running on the same provider family has a correlated blind spot that per-role accuracy metrics cannot detect. Every run records effective model diversity `M` (distinct provider families weighted by call share), and the benchmark reports per-run error clustering by provider.

Four safety primitives become possible once the frame is right:
- **Provable memory integrity (PerMIT)** — machine-checked Lean 4 proofs guarantee memory reaches sensitive actions only if confirmed at a gate.
- **Lineage-aware corroboration** — reduces unsafe decisions 4.8× by enforcing runtime invariants over append-only logs; clones echoing a claim do not count toward quorum.
- **Authority extracted from the model** — every decision (including refusals) recorded as HSM-signed, hash-chained evidence written to immutable storage before any permitted bytes are released.
- **Authority resolved per hop, not inherited** — scope resolved from user, tenant, workflow, requested scope, and target-specific policy rather than inherited from caller.

Concrete next commits (in dependency order, from the coordinate error document):
1. EFC classification on every feedback event `{informative, valid, redundant_of, retained_into}` — predicts harness performance with R² > 0.9.
2. Lineage-aware corroboration in the archive — prevents self-corroboration of inherited errors.
3. Fresh-scope delegation at every handoff — fixes privilege-granting bottleneck; near-local overhead.
4. Topology routing from the Planner's DAG (`ω, δ, γ → parallel / sequential / hierarchical / hybrid`) — 12–23% at identical models.
5. Per-run effective diversity `M` + failure clustering by provider — correlated error is the fragility per-task accuracy cannot see.
6. HSM-signed, hash-chained decision evidence released before action — difference between "we log refusals" and "no bytes move until the refusal is durable."

Maps to: `lib/llm.mjs`, `lib/routing/free-first.mjs`, `lib/budget.mjs`, `lib/orchestrator.mjs`, `lib/telemetry.mjs`, `lib/security.mjs`, `eval/run.mjs`, `server.mjs`. Effort M–L, risk Med (new classification logic, topology selector, diversity tracking).
