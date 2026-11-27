# Agent Village Improvement Catalog — Part 2

Agents, memory, tools, and model quality. Ideas 201–400.

## E. Agents & Orchestration (201–250)

201. **Config-driven DAGs** — Define workflows in JSON/Markdown with nodes, dependencies, conditions, and retries.
202. **Parallel critic lenses** — Run independent lenses concurrently with per-lens budgets and deterministic synthesis.
203. **Agent capability registry** — Declare each agent’s tools, cost tier, context limits, and risk constraints.
204. **Plan verifier** — Validate every plan node before execution and reject unsupported tools or arguments.
205. **Revision policy config** — Make max revisions, confidence thresholds, and fallback strategies explicit.
206. **Agent plugin loader** — Load validated agent modules from `agents/*.mjs` with declared permissions.
207. **Consensus gate** — Require quorum or weighted agreement for high-risk actions and persist dissent.
208. **Orchestration metrics** — Track plan depth, node success, rework rate, critic disagreement, and fallback frequency.
209. **Dead-letter runs** — Route repeatedly failing runs to a queue with diagnostics and replay controls.
210. **Risk-aware routing** — Use cheap models for drafts, strong models for review/security, and local models for sensitive data.
211. **Agent contract extension** — Expand `GET /api/agent-contract` with tool schemas, limits, and error codes.
212. **Per-agent budgets** — Give each role its own token, cost, and latency budget.
213. **Capability discovery** — Let agents query which tools and skills are available at runtime.
214. **Handoff protocol** — Standardize structured handoffs between planner, builder, critic, and security.
215. **Memory scoping per agent** — Keep private working memory distinct from shared village memory.
216. **Tool allowlists per agent** — Restrict each role to the tools its responsibilities require.
217. **Agent health checks** — Probe whether an agent’s primary provider and tools are usable.
218. **Agent versioning** — Version prompts, tools, and policies per agent and record the version in runs.
219. **Agent deprecation** — Mark agents retired while preserving historical run references.
220. **Cost- and latency-aware routing** — Select providers using budgets, latency SLOs, and task risk.
221. **Agent fallback chains** — Define ordered replacement agents when a role fails.
222. **Constrained personas** — Encode role behavior as constraints and evaluation criteria, not only prose.
223. **Agent introspection** — Expose current state, last failures, and queue depth for each role.
224. **Agent heartbeats** — Report liveness during long tasks and surface stalled roles.
225. **Task negotiation** — Let agents accept, reject, or request clarification on assignments.
226. **Bid and quote mode** — Allow agents to propose cost/time estimates before assignment.
227. **Reputation inputs** — Feed fulfillment, accuracy, and policy compliance into assignment.
228. **Performance scorecards** — Show per-agent success, rework, latency, and cost trends.
229. **Fair assignment** — Balance work across agents while honoring capabilities and capacity.
230. **Max concurrency per agent** — Prevent one role from exhausting global worker capacity.
231. **Queue isolation** — Separate queues for interactive, batch, and maintenance tasks.
232. **Agent circuit breaker** — Remove a repeatedly failing agent from routing until it recovers.
233. **Self-critique step** — Add an optional pre-critic pass where the builder critiques its own draft.
234. **Reflection step** — Ask agents to extract reusable lessons after successful or failed runs.
235. **Tool-result validation** — Have the orchestrator validate tool outputs before feeding them forward.
236. **Plan repair** — Attempt targeted plan repairs instead of restarting from scratch.
237. **Replan on failure** — Replan only failed subgraphs when dependencies allow.
238. **Partial result merge** — Combine partial successes with explicit gaps instead of losing all work.
239. **Structured debate** — Run bounded pro/con debate between agents and record arguments.
240. **Judge role** — Add a decider that scores candidate outputs against explicit rubrics.
241. **Arbiter role** — Resolve deadlocks between critic lenses with a recorded rationale.
242. **Reviewer rotation** — Rotate critic providers to reduce correlated blind spots.
243. **Independent reviewer providers** — Force reviewers to use a different provider from the builder.
244. **Lens-specific rubrics** — Give each critic lens explicit criteria and examples.
245. **Synthesis weights** — Weight critic findings by severity, confidence, and evidence.
246. **Confidence aggregation** — Combine agent and critic confidence with calibrated thresholds.
247. **Disagreement logging** — Persist where lenses disagreed and which position won.
248. **Dissent preservation** — Keep minority findings visible even when overruled.
249. **Human escalation** — Escalate unresolved high-risk disagreements to an approval queue.
250. **Simulation mode** — Run the full pipeline with mock agents and deterministic outputs for demos/tests.

## F. Memory & Learning (251–300)

251. **Memory TTL and decay** — Expire or down-rank stale episodic memories while keeping validated facts.
252. **Contradiction resolver** — Detect conflicting facts and queue a resolution task instead of silently overwriting.
253. **Namespaced memory** — Scope memories by user, project, agent, and run.
254. **Hybrid retrieval** — Blend vector similarity with BM25, recency, importance, and access frequency.
255. **Reflection scheduler** — Run reflection as a budgeted background job when pressure thresholds are reached.
256. **Memory eval harness** — Measure precision, recall, dedupe quality, correction accuracy, and injection resistance.
257. **Memory explorer UI** — Inspect, search, pin, edit, delete, export, and trace provenance of memories.
258. **Procedural memory** — Capture successful plans and tool patterns as reusable procedures with preconditions.
259. **Pluggable embeddings** — Abstract embedding providers and store model/version metadata.
260. **Privacy memory policies** — Support never-store, session-only, redact-before-store, and encrypted-at-rest classes.
261. **Provenance graph** — Link memories to source runs, messages, tools, and corrections.
262. **Memory citations** — Include source references when memories are used in responses.
263. **Memory pinning** — Protect important facts from decay, compaction, or pruning.
264. **Memory tags** — Add user-defined tags and filter retrieval by tag.
265. **Memory search API** — Expose filtered, paginated memory search.
266. **Dedupe tuning** — Make similarity and merge thresholds configurable and testable.
267. **Recency boost** — Prefer newer memories when confidence is otherwise similar.
268. **Importance scoring** — Score memories by durability, novelty, and reuse.
269. **Access counters** — Track retrieval counts and last access for ranking.
270. **Memory compaction** — Merge redundant memories while preserving provenance.
271. **Memory export** — Export memories as JSON/Markdown with provenance and hashes.
272. **Memory import** — Import validated memory bundles with schema and safety checks.
273. **Memory deletion API** — Delete by id, scope, or tag with audit records.
274. **Correction UI** — Provide a form to correct facts and show the supersession chain.
275. **Conflict audit** — Record which conflicting facts were seen and how they were resolved.
276. **Project scoping** — Separate memory for different repositories or workspaces.
277. **Run scoping** — Keep run-local scratch memory from leaking into long-term memory.
278. **User scoping** — Prevent one user’s memory from appearing in another user’s context.
279. **Memory encryption** — Encrypt sensitive memory fields at rest.
280. **Memory redaction** — Redact secrets and PII before storing or exporting.
281. **Injection quarantine for memory** — Reject or quarantine memory text that attempts instruction hijacking.
282. **Memory schema version** — Version stored memories and migrate safely.
283. **Embedding version tracking** — Track which embedding model produced each vector.
284. **Reindex command** — Rebuild vectors after model changes with progress and rollback.
285. **Persistent vector index** — Avoid recomputing vectors on every startup.
286. **Approximate nearest neighbor** — Add a bounded ANN path for large memory sets.
287. **Metadata filters** — Filter retrieval by scope, tag, source, and time.
288. **BM25 index** — Add lexical retrieval for identifiers and exact phrases.
289. **Ranking weights** — Expose tunable weights for similarity, recency, importance, and access.
290. **Similarity thresholds** — Drop low-quality matches instead of forcing weak context.
291. **Duplicate detection** — Detect near-duplicates on write and merge or bump access.
292. **Memory clusters** — Group related memories for summarization and navigation.
293. **Periodic summarization** — Summarize clusters into higher-level facts with citations.
294. **Session summaries** — Persist concise summaries at run completion.
295. **Fact extraction** — Extract durable facts from transcripts with confidence scores.
296. **Preference memory** — Store user preferences separately from world facts.
297. **Episodic memory** — Keep event-like memories with timestamps and actors.
298. **Semantic memory** — Keep generalized facts with evidence and confidence.
299. **Working memory** — Bound per-run scratch context with explicit eviction.
300. **Memory health dashboard** — Show counts, staleness, conflicts, and retrieval quality.

## G. Tools & Capabilities (301–350)

301. **Tool registry metadata** — Record schema, risk, idempotency, timeout, side effects, and audit policy per tool.
302. **Per-tool JSON schema** — Validate arguments before security review.
303. **Risk levels** — Classify tools as read-only, mutating, guarded, or dangerous.
304. **Per-tool timeouts** — Set and enforce tool-specific time limits.
305. **Idempotent tools** — Mark tools that can be safely retried and dedupe by key.
306. **Dry-run mode** — Preview file and command effects before approval.
307. **Tool approval policy** — Require human approval for configured risk levels.
308. **Result caching** — Cache deterministic results by args, repo revision, and environment.
309. **Output truncation** — Bound tool output with explicit truncation markers.
310. **Output redaction** — Redact secrets before tool output enters prompts or logs.
311. **Output quarantine** — Block prompt-injected tool output from later stages.
312. **Tool audit records** — Persist args, result hashes, duration, and decision for each call.
313. **Tool versioning** — Version tool implementations and record versions in runs.
314. **Tool deprecation** — Keep old tools callable for replay while marking them deprecated.
315. **Tool discovery** — Expose a machine-readable catalog of available tools.
316. **Tool test harness** — Provide fixtures and contract tests for each tool.
317. **Tool simulator** — Simulate tool behavior in evals without side effects.
318. **Web fetch tool** — Fetch pages with domain allowlists, size limits, and sanitized text.
319. **Git status tool** — Return read-only repository status with path checks.
320. **Git diff tool** — Return diffs with secret redaction and size limits.
321. **Git log tool** — Query recent commits with bounded output.
322. **Patch tool** — Apply structured patches instead of whole-file writes.
323. **Test runner tool** — Run tests and parse structured pass/fail summaries.
324. **Lint runner tool** — Run lint and return actionable diagnostics.
325. **Symbol search tool** — Search functions, classes, and exports by name.
326. **Repository index tool** — Maintain a lightweight text/symbol index for cheap retrieval.
327. **Guarded file read** — Read files only inside approved roots.
328. **Approved file write** — Write only with capability, diff preview, and audit.
329. **Artifact store** — Store large outputs by hash and return handles.
330. **MCP client adapter** — Bridge external MCP tools through existing security and budget rails.
331. **MCP server exposure** — Expose selected village tools to MCP clients safely.
332. **Tool chaining** — Allow a declared chain of tools with shared validated context.
333. **Tool retries** — Retry only idempotent tools with bounded backoff.
334. **Tool fallback** — Define alternate tools for unavailable dependencies.
335. **Tool circuit breaker** — Open on repeated tool failures and probe recovery.
336. **Tool concurrency limit** — Bound parallel calls per tool and globally.
337. **Tool budget** — Charge tool calls against token/cost/time budgets.
338. **Tool metrics** — Track calls, failures, latency, and output sizes.
339. **Tool health** — Expose readiness and recent failure rates.
340. **Tool sandbox** — Run untrusted tools in isolated workers.
341. **Tool secret access** — Give tools scoped, short-lived credentials.
342. **Tool network policy** — Allowlist destinations per tool.
343. **Tool filesystem policy** — Allowlist read/write roots per tool.
344. **Tool environment isolation** — Pass a minimal environment instead of the full process env.
345. **Tool cwd isolation** — Run each tool in a controlled working directory.
346. **Stdin limits** — Bound or disable stdin for tool subprocesses.
347. **Stdout limits** — Cap output and stream large results to artifacts.
348. **Exit-code mapping** — Map tool exit codes to structured error categories.
349. **Tool error taxonomy** — Standardize retryable, terminal, policy, and user errors.
350. **Capability tokens for tools** — Bind each call to a user-scoped, single-use capability.

## H. Prompting & Model Quality (351–400)

351. **Prompt template library** — Centralize reusable role and task prompts.
352. **Prompt versioning** — Version prompts and record versions in run manifests.
353. **Prompt diffing** — Compare prompt versions and expected behavior changes.
354. **Prompt eval harness** — Score prompts against golden and adversarial cases.
355. **Prompt A/B tests** — Compare prompt variants on quality, cost, and latency.
356. **Injection hardening** — Keep untrusted content clearly delimited from instructions.
357. **System prompt isolation** — Prevent user/tool text from overriding system directives.
358. **Provenance labels** — Tag context blocks as trusted, untrusted, or quarantined.
359. **Untrusted delimiters** — Use consistent machine-readable delimiters for external text.
360. **Output schema enforcement** — Require structured output for machine-consumed steps.
361. **JSON repair** — Use `extractJson` for all LLM-authored JSON.
362. **Schema-feedback retry** — On parse failure, retry once with the validation error.
363. **Model adapters** — Normalize provider differences behind one adapter interface.
364. **Model capability registry** — Record context limits, tool support, JSON reliability, and cost.
365. **Context-window tracking** — Estimate tokens and reject or trim before overflow.
366. **Cost table** — Maintain per-model input/output pricing for accounting.
367. **Latency tracking** — Track time-to-first-token and total latency per model.
368. **Model fallback chains** — Define provider/model fallbacks by task risk.
369. **Model health probes** — Detect unavailable models before routing.
370. **Version pinning** — Pin exact model IDs where reproducibility matters.
371. **Temperature presets** — Define deterministic, balanced, and creative presets.
372. **Max-token presets** — Bound output by task type.
373. **Stop sequences** — Normalize stop handling across providers.
374. **Function-calling adapters** — Abstract native tool calling versus JSON prompting.
375. **Structured-output adapters** — Use provider JSON modes when available.
376. **Streaming tool calls** — Parse and validate incremental tool-call chunks.
377. **Token counting** — Use provider usage when available and estimates otherwise.
378. **Prompt truncation** — Prefer dropping low-value context over failing.
379. **Context budgeting** — Allocate explicit token budgets per prompt section.
380. **Summarize-before-truncate** — Summarize old history before dropping it.
381. **Citation requirements** — Ask for source references on factual claims.
382. **Groundedness checks** — Compare claims to retrieved context.
383. **Hallucination flags** — Mark unsupported claims for critic review.
384. **Confidence scoring** — Ask for calibrated confidence and validate it.
385. **Self-consistency sampling** — Sample multiple answers for high-risk decisions.
386. **Critic model diversity** — Use different providers or models for review.
387. **Judge calibration** — calibrate judges against human-labeled examples.
388. **Refusal handling** — Treat refusals as structured outcomes, not crashes.
389. **Safety preamble** — Add role-appropriate safety constraints without leaking secrets.
390. **Jailbreak detection** — Flag known jailbreak patterns before execution.
391. **Prompt leakage detection** — Detect attempts to reveal system prompts.
392. **Secret leakage detection** — Scan outputs for keys, tokens, and credentials.
393. **Toxicity checks** — Add optional output moderation.
394. **PII checks** — Detect and redact output PII.
395. **Response caching** — Cache deterministic answers by prompt hash and model.
396. **Semantic cache** — Serve near-duplicate questions from a vetted cache.
397. **Cache invalidation** — Invalidate by prompt/model/knowledge version.
398. **Cost attribution** — Attribute provider cost to route, user, and run.
399. **Prompt regression tests** — Fail CI when quality drops on golden cases.
400. **Prompt documentation** — Document intent, inputs, outputs, and failure modes for each prompt.
