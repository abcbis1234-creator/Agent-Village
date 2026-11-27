# Agent Village Improvement Catalog — Part 1

Reliability, security, testing, and operations. Ideas 1–200.

## A. Reliability & Durable Execution (1–50)

1. **Durable run checkpoints** — Persist phase state after each orchestrator stage in `store.checkpoints`, keyed by `runId`, and resume from the last completed phase.
2. **Idempotent run IDs** — Accept a caller-supplied run key and dedupe retries so a network retry cannot start a second run or duplicate side effects.
3. **SSE event IDs and replay** — Emit `id:` frames and honor `Last-Event-ID` on `/api/run` and `/api/world/stream`.
4. **Graceful shutdown drain** — On SIGTERM, stop accepting new runs, flush store writes, notify SSE clients, and mark in-flight runs interrupted.
5. **Central retry policy** — Classify errors (rate limit, timeout, 5xx, parse, auth) and apply per-stage backoff, jitter, and max attempts from one module.
6. **Provider hedging** — After a configurable delay, start a secondary provider in parallel, keep the first usable stream, cancel the loser, and account both budgets.
7. **Bounded queues** — Cap active runs, queued runs, SSE clients, and pending tool calls; reject excess work with 429/503 and `Retry-After`.
8. **Idempotency keys** — Support `Idempotency-Key` on chat, want creation, godmode, tick, and event-emitting routes with stored request hashes.
9. **Health and readiness split** — Add `/healthz` for process liveness and `/readyz` for store readability/writability, provider probes, and queue capacity.
10. **Deterministic trace replay** — Record provider and tool events in a trace file and replay them in tests and debugging without live calls.
11. **Transactional outbox** — Stage events and audit records in an outbox and commit them after the primary state write succeeds.
12. **Saga orchestration** — Model multi-step mutations across wants, godmode, and store as sagas with explicit compensations.
13. **Dead-letter queue** — Move repeatedly failing runs/nodes to a dead-letter store with error context and a replay CLI command.
14. **Atomic state writes** — Write `state.json` to a temp file, fsync, then rename to avoid truncated state on crash.
15. **Append-only journal** — Record events to a JSONL journal and compact into `state.json` periodically for crash recovery.
16. **Run watchdog** — Abort phases that exceed a per-phase deadline and record a structured timeout reason.
17. **Long-call heartbeats** — Emit heartbeat events during slow provider calls and tool execution so clients can distinguish slow from dead.
18. **Per-provider timeouts** — Allow provider-specific timeout and cancellation settings instead of one global value.
19. **Disconnect propagation** — Cancel the provider stream and tool work when the client disconnects, and persist a cancellation reason.
20. **Separate retry budget** — Bound retries independently from token/cost budgets to prevent retry storms.
21. **Per-provider concurrency limits** — Enforce fair queue limits for each provider and tool with observable queue depth.
22. **Run priorities** — Add interactive, normal, and batch priorities with fair scheduling and starvation protection.
23. **Retry-After awareness** — Parse provider `Retry-After` headers and delay the next attempt accordingly.
24. **Provider circuit breakers** — Track rolling failures, open the circuit, probe with a single half-open request, and expose state in metrics.
25. **Bulkhead isolation** — Give planner, critic, security, and town workloads separate concurrency pools so one cannot starve another.
26. **Load shedding** — Return 503 with `Retry-After` when queue depth, event-loop lag, or memory pressure crosses a threshold.
27. **Degradation modes** — Define explicit modes for disabling critic, falling back to mock, or returning partial results when dependencies fail.
28. **Feature flags** — Gate risky orchestration and UI features behind config flags with audit records on change.
29. **Durable cancellations** — Persist cancellation records so an interrupted run cannot be resumed accidentally.
30. **Conversation snapshots for reconnect** — On SSE reconnect, send a snapshot plus events after the cursor instead of relying only on replay.
31. **Store schema version** — Add a schema version to state and a migration runner that backs up before upgrading.
32. **Read-only maintenance mode** — Reject mutating routes with a clear 503 while allowing health and read APIs.
33. **Plan preflight validation** — Validate every plan node for tool existence, schemas, policy, and budget before starting execution.
34. **Upfront budget estimation** — Estimate plan cost and reject infeasible plans before any provider call.
35. **Step-level attempt caps** — Limit attempts per plan node and classify terminal versus retryable failures.
36. **Artifact retention** — Store large outputs as hashed artifacts with per-run retention and garbage collection.
37. **Clock abstraction** — Route all timeout, cooldown, and tick calculations through a clock so tests can control time.
38. **Seed injection** — Use a per-run random seed for deterministic town ticks, retries, and simulation tests.
39. **Structured error codes** — Return stable machine-readable codes with remediation hints alongside human messages.
40. **Request ID propagation** — Carry `X-Request-Id` through orchestrator, provider calls, tool calls, logs, and audit records.
41. **Phase latency histograms** — Measure planner, critic, security, tool, and persistence latency separately.
42. **In-flight tracking** — Track active requests and streams for graceful shutdown and diagnostics.
43. **Restart-safe SSE sessions** — Persist enough session metadata to reconnect after a server restart.
44. **Leak detection** — Add tests and diagnostics for file descriptors, sockets, and timers that survive requests.
45. **Event-loop lag monitor** — Expose lag in metrics and use it as a load-shedding signal.
46. **Memory guardrails** — Reject oversized bodies and cap in-memory event buffers with clear 413/503 responses.
47. **Stream size limits** — Bound provider stream bytes and tool output bytes with truncation markers.
48. **Request coalescing** — Merge identical concurrent read requests into one provider/tool call where safe.
49. **Recovery CLI** — Add `recover list`, `recover replay`, and `recover abandon` commands for interrupted runs.
50. **Run state machine documentation** — Document valid run states and transitions, then test them as invariants.

## B. Security & Trust (51–100)

51. **Secret redaction everywhere** — Redact secrets from logs, SSE frames, errors, audit exports, and chronicles.
52. **Secret scanning at write boundaries** — Scan memory writes, tool args, tool outputs, and ingested documents before persistence.
53. **Strict tool schemas** — Validate every tool argument against a schema and reject unknown fields.
54. **Capability TTLs and scopes** — Add expiry, resource scope, issuer, user binding, and single-use enforcement to capabilities.
55. **Hash-chained audit log** — Chain audit records with `prevHash` and `hash`, and verify the chain offline.
56. **Signed run manifests** — Sign inputs, provider IDs, tool calls, budgets, security decisions, and outputs for each run.
57. **Egress allowlist** — Restrict outbound HTTP and provider base URLs to configured hosts.
58. **DNS rebinding defense** — Resolve and pin outbound addresses, then reject private/link-local results.
59. **Private IP blocking** — Deny loopback, RFC1918, link-local, and metadata-service ranges for fetch tools.
60. **Tool-output quarantine** — Quarantine critical injection findings and prevent quarantined text from entering later prompts.
61. **Context-aware injection rules** — Use different rules for user input, documents, tool results, memory writes, and model output.
62. **Unicode smuggling detection** — Normalize and flag invisible, bidi, and tag characters in untrusted text.
63. **Path traversal defense** — Reuse one hardened path resolver for static files, tools, attachments, and exports.
64. **Sandboxed tool runner** — Execute untrusted tools with CPU, memory, time, filesystem, and network limits.
65. **No shell by default** — Require explicit capability, approval, and audit for shell-like tools.
66. **Approval queue** — Queue guarded actions with argument diff, risk score, approving user, and reason.
67. **Approval expiry** — Expire stale approvals and revoke them on policy or key changes.
68. **Per-route permissions** — Check user roles for godmode, exports, cancellation, and admin routes.
69. **Multiple API tokens** — Support labeled, independently revocable API tokens with rotation.
70. **TLS and HSTS guidance** — Document production TLS termination and enable HSTS when behind HTTPS.
71. **CSRF protection** — Protect browser-origin mutating routes with origin checks and CSRF tokens.
72. **CSP hardening** — Replace broad script/style allowances with nonces or hashes where possible.
73. **Security header regression tests** — Assert all hardened headers on every static and API response.
74. **Layered rate limits** — Limit by token, IP, and route with standard rate-limit headers.
75. **Login throttling** — Throttle and lock out repeated authentication failures if auth is added.
76. **Session rotation** — Rotate session identifiers after privilege changes and login.
77. **Encrypted sensitive store sections** — Encrypt memories, tokens, and audit data at rest with key versioning.
78. **Vault/KMS adapter** — Load secrets and signing keys from a managed secret store instead of files.
79. **Key rotation playbook** — Rotate signing/encryption keys and verify old signatures during the overlap window.
80. **Export verification endpoint** — Verify signed exports through API and CLI with explicit failure reasons.
81. **Dependency scanning** — Run `npm audit` and container scanning in CI.
82. **SBOM generation** — Produce and retain CycloneDX SBOMs per release.
83. **License compliance** — Check dependency and asset licenses before release.
84. **Supply-chain pinning** — Pin CI actions and container images by digest.
85. **Non-root container** — Run the server as a non-root user with a read-only root filesystem where possible.
86. **Docker secrets** — Support Docker/Kubernetes secrets rather than plaintext environment variables.
87. **Security review checklist** — Add a PR template checklist for secrets, boundaries, and path guards.
88. **Threat model** — Document trust boundaries, assets, actors, and data flows.
89. **Red-team corpus** — Cover injection, exfiltration, SSRF, tool misuse, and memory poisoning.
90. **Security merge gate** — Block merges when adversarial evals regress.
91. **Quarantine review UI** — Let reviewers inspect, release, or delete quarantined outputs.
92. **Output encoding** — Encode Markdown, HTML, JSON, and CSV exports for their target context.
93. **Safe links** — Sanitize rendered URLs and use `rel="noopener noreferrer"`.
94. **Upload validation** — Check content type, magic bytes, size, and filename before accepting files.
95. **Metadata stripping** — Strip EXIF and other metadata from stored/exported media.
96. **PII detection** — Detect and redact PII in logs, exports, and optional memory writes.
97. **Retention classes** — Define retention per record type and prune automatically.
98. **Erasure workflow** — Support deleting or anonymizing memories, runs, and related audit references.
99. **Consent and purpose tracking** — Record why data was stored and which policy permits it.
100. **Incident response runbook** — Define severity levels, owners, containment, and notification steps.

## C. Testing, Evals & Observability (101–150)

101. **Route unit tests** — Cover every route with success, validation, auth, and error cases.
102. **SSE contract tests** — Assert event names, payload schemas, ordering, and heartbeat behavior.
103. **Store property tests** — Verify no lost records and valid status transitions under random sequences.
104. **Parser fuzzing** — Fuzz `extractJson`, request bodies, and SSE payload parsing.
105. **Golden routing evals** — Keep prompt-to-capability expectations in `eval/golden.json`.
106. **Expanded adversarial suite** — Grow the security corpus to at least 50 injection and exfiltration cases.
107. **Seeded eval harness** — Make evals deterministic with fixed seeds and recorded provider traces.
108. **Mutation testing** — Mutate security, budget, JSON, and orchestrator code to find weak tests.
109. **Coverage thresholds** — Set per-file thresholds for critical modules.
110. **Load tests** — Measure concurrent runs, SSE clients, tool calls, and store writes.
111. **Soak tests** — Run long town ticks and repeated runs to catch leaks and drift.
112. **Browser E2E** — Cover run, cancel, wants, godmode, tick, and chronicle flows.
113. **Accessibility checks** — Add automated WCAG checks for core screens.
114. **Visual regression** — Snapshot Town and Station layouts at desktop and mobile sizes.
115. **Provider contract tests** — Simulate partial chunks, malformed JSON, rate limits, and aborts.
116. **Chaos tests** — Inject provider failures, disk errors, and slow responses.
117. **Deterministic time tests** — Use a fake clock for cooldowns, expiry, and ticks.
118. **Chronicle snapshots** — Assert deterministic Markdown output for fixed fixtures.
119. **Response schema tests** — Validate API payloads against declared shapes.
120. **Security decision tests** — Cover allow, deny, quarantine, capability, and audit paths.
121. **Metrics tests** — Verify counters, histograms, labels, and reset behavior.
122. **Audit tamper tests** — Detect modified, deleted, or reordered audit records.
123. **Signature rotation tests** — Verify exports across old and new keys.
124. **Idempotency tests** — Replay duplicate POSTs and assert one side effect.
125. **Rate-limit boundary tests** — Test exact window and burst boundaries.
126. **Backpressure tests** — Saturate queues and assert clean 429/503 responses.
127. **Shutdown tests** — Send SIGTERM with in-flight runs and check drain behavior.
128. **Crash-recovery fixtures** — Start from truncated and journal-only stores.
129. **Memory retrieval evals** — Measure precision, recall, ranking, and stale-memory rate.
130. **Reflection quality evals** — Check groundedness and usefulness of reflected memories.
131. **Critic loop tests** — Cover disagreement, revision acceptance, and revision exhaustion.
132. **Planner fallback tests** — Fail the primary planner and assert fallback behavior.
133. **Approval flow tests** — Cover request, approve, deny, expire, and replay.
134. **Memory injection tests** — Attempt prompt injection through `remember` and correction.
135. **Path traversal tests** — Exercise encoded, absolute, and mixed-separator paths.
136. **SSRF tests** — Exercise metadata IPs, redirects, and DNS rebinding fixtures.
137. **Cancellation tests** — Abort during provider, tool, and persistence phases.
138. **SSE reconnect tests** — Verify cursor replay and snapshot fallback.
139. **Trace export tests** — Validate OpenTelemetry or JSON trace shape.
140. **Log schema tests** — Assert structured fields and redaction.
141. **Request ID tests** — Verify propagation to logs, audit, and errors.
142. **Performance benchmarks** — Track latency and memory for critical paths in CI.
143. **Flaky-test quarantine** — Label, isolate, and report flaky tests instead of ignoring them.
144. **Test factories** — Add builders for users, runs, wants, events, and memories.
145. **Failing store double** — Simulate disk-full, permission, and partial-write failures.
146. **Scriptable fake provider** — Let tests choose chunks, errors, and delays per call.
147. **Fake clock utility** — Centralize time control for all modules.
148. **CLI integration tests** — Exercise `bin/cli.mjs` and `bin/admin.mjs` end to end.
149. **Docker smoke test** — Build and hit health/readiness in CI.
150. **Release checklist automation** — Script lint, test, evals, SBOM, and changelog checks.

## D. Operations & Deployment (151–200)

151. **Multi-stage Dockerfile** — Use a pinned Node base image and a non-root runtime user.
152. **Mock-only Compose profile** — Start the app with no external providers for local development.
153. **Local Ollama profile** — Add a Compose profile for a local model server.
154. **Container healthchecks** — Define healthcheck commands for server readiness.
155. **Graceful stop timeout** — Set stop grace periods in Compose and Kubernetes.
156. **Kubernetes manifests** — Provide Deployment, Service, ConfigMap, and Secret examples.
157. **Resource requests and limits** — Document CPU/memory guidance for the server and store.
158. **Pod disruption budget** — Keep availability during voluntary disruptions.
159. **Scaling notes** — Explain stateless serving versus shared store/event requirements.
160. **SSE behind load balancers** — Document buffering, idle timeout, and sticky-session settings.
161. **Reverse proxy example** — Provide Nginx or Caddy config with SSE buffering disabled.
162. **TLS guide** — Show certificate, HSTS, and secure-cookie configuration.
163. **Backup CLI** — Add snapshot, verify, restore, and prune commands.
164. **Snapshot verification** — Check checksums and optional signatures before restore.
165. **Retention job** — Prune old runs, events, and artifacts by policy.
166. **Log rotation** — Document rotation and shipping for JSON logs.
167. **OpenTelemetry example** — Provide a Collector config for traces and metrics.
168. **Prometheus and Grafana assets** — Ship scrape config and a starter dashboard.
169. **Alert rules** — Alert on error rate, latency, queue depth, provider health, and disk usage.
170. **SLO definitions** — Define SLIs, targets, and error budgets.
171. **Incident runbook** — Include rollback, mitigation, and communication steps.
172. **Release versioning** — Document semver, tags, and changelog generation.
173. **Signed releases** — Sign artifacts and publish checksums.
174. **Canary checklist** — Define traffic ramp and rollback criteria.
175. **Blue-green notes** — Document store compatibility and cutover steps.
176. **Feature-flag rollout** — Stage risky features by flag and cohort.
177. **Maintenance mode** — Provide a banner and mutating-route rejection.
178. **Writeability probe** — Make readiness check an actual store write test.
179. **Startup self-test** — Validate config, directories, permissions, and provider credentials.
180. **Config validation** — Fail fast with field-specific configuration errors.
181. **Env example sync test** — Ensure `.env.example` covers documented variables.
182. **Secret rotation runbook** — Rotate provider keys and API tokens safely.
183. **Dependency update cadence** — Schedule automated dependency PRs with review.
184. **Patch SLA** — Define response times for critical vulnerabilities.
185. **Disaster recovery targets** — Document RPO/RTO and restore drills.
186. **Migration guide** — Explain schema changes and rollback.
187. **Zero-downtime migrations** — Use dual writes and compatibility windows.
188. **Store repair command** — Detect corruption and offer safe repair.
189. **Artifact garbage collection** — Add dry-run and retention-aware cleanup.
190. **Support bundle** — Collect logs, config, metrics, and versions with redaction.
191. **Support bundle redaction** — Strip secrets and PII before sharing.
192. **Staging seed** — Load deterministic users, runs, wants, and events.
193. **Post-deploy smoke test** — Hit key routes and a mock run after deploy.
194. **Automatic rollback trigger** — Roll back when smoke tests or SLOs fail.
195. **Capacity worksheet** — Estimate runs/day, tokens, storage, and SSE clients.
196. **Cost dashboard** — Track provider spend by route and user.
197. **Quota monitoring** — Alert before provider quotas are exhausted.
198. **Multi-region notes** — Document data residency and latency tradeoffs.
199. **Air-gapped guide** — Support offline installs with bundled models or mocks.
200. **Runbook index** — Link operational docs from the README.
