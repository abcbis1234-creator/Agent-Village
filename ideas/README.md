# Agent Village Improvement Catalog

A research-backed backlog of **1,200 concrete improvements** for Agent Village, organized so each idea can be turned into an issue, a test, or a scoped pull request.

- [Part 1: Reliability, Security, Testing, Operations](01-reliability-security.md) — ideas 1–200
- [Part 2: Agents, Memory, Tools, Model Quality](02-agents-memory-tools.md) — ideas 201–400
- [Part 3: Town, UI/UX, API/DX, Documentation](03-town-ui-api-docs.md) — ideas 401–600
- [Part 4: Privacy, Integrations, Performance, Local-First](04-privacy-platform-performance.md) — ideas 601–800
- [Part 5: Governance, Ecosystem, Safety, FinOps](05-governance-ecosystem-safety-finops.md) — ideas 801–1000
- [Part 6: Novel Mechanics, Knowledge, SLOs, Research](06-novel-knowledge-slo-research.md) — ideas 1001–1200

## How to use this catalog

1. Treat each numbered item as a candidate issue, not a commitment.
2. Promote work only when it has a clear owner, a test strategy, and a security impact review.
3. Prefer ideas that strengthen existing boundaries before adding new surfaces.
4. Keep the zero-dependency runtime unless a dependency is justified and isolated.
5. Record the chosen idea IDs in the pull request description.

## Priority model

- **P0 — Correctness and trust:** data-loss prevention, secret handling, path/SSRF guards, audit integrity, crash recovery.
- **P1 — Operator and developer leverage:** observability, evals, durable runs, memory quality, API contracts.
- **P2 — Product depth:** town mechanics, UI workflows, integrations, extensibility.
- **P3 — Research and experiments:** novel mechanics, advanced privacy, speculative protocols.

## Top 50 backlog

These are the first ideas to promote after the current reliability/safety/memory/town work is committed and verified.

### P0 — Trust and durability

1. Atomic state writes via temp file, fsync, and rename (idea 14).
2. Graceful shutdown drain with interrupted-run marking (idea 4).
3. SSE event IDs and `Last-Event-ID` replay (idea 3).
4. Idempotency keys on mutating routes (idea 8).
5. Health and readiness split with store writeability probe (idea 9).
6. Provider circuit breakers with half-open probes (idea 24).
7. Central retry policy with error classification (idea 5).
8. Secret redaction across logs, SSE, errors, audit, and exports (idea 51).
9. Hash-chained audit records with offline verification (idea 55).
10. Capability tokens with TTL, scope, user binding, and single use (idea 54).
11. Tool-output quarantine for critical injection findings (idea 60).
12. Sandboxed tool runner with CPU, memory, time, and network limits (idea 64).
13. One hardened path resolver reused by static files, tools, and exports (idea 63).
14. Egress allowlist and private-IP blocking for outbound calls (idea 57).
15. Layered rate limits with standard headers (idea 74).
16. Approval queue with diff preview, expiry, and audit (idea 66).
17. PII detection and redaction for logs and exports (idea 96).
18. Retention policy per record class (idea 606).
19. Store schema version and migration runner (idea 31).
20. Transactional outbox for events and audit records (idea 11).

### P1 — Leverage and quality

21. Durable run checkpoints and resume (idea 1).
22. Deterministic trace replay (idea 10).
23. Per-phase latency histograms (idea 41).
24. Request ID propagation through runs, tools, logs, and audit (idea 40).
25. Route contract tests (idea 101).
26. SSE contract and reconnect tests (idea 102).
27. Parser fuzzing for JSON and request bodies (idea 104).
28. Expanded adversarial eval suite (idea 106).
29. Memory TTL and decay (idea 251).
30. Contradiction resolver for memory writes (idea 252).
31. Namespaced memory by user, project, agent, and run (idea 253).
32. Hybrid vector plus lexical retrieval (idea 254).
33. Memory quality eval harness (idea 256).
34. Procedural memory extraction (idea 258).
35. Agent capability registry (idea 203).
36. Pre-execution plan verifier (idea 204).
37. Parallel critic lenses with per-lens budgets (idea 202).
38. Consensus gate for high-risk actions (idea 207).
39. Risk-aware provider routing (idea 210).
40. Tool registry metadata and schemas (idea 301).
41. Dry-run mode for mutating tools (idea 306).
42. MCP client adapter behind the security rail (idea 330).
43. OpenAPI specification (idea 501).
44. Typed JavaScript/TypeScript SDK (idea 502).
45. OpenTelemetry trace and metric export (idea 167).
46. Non-root container runtime (idea 151).
47. Run timeline view (idea 451).
48. Audit inspector panel (idea 453).
49. Run comparison view (idea 456).
50. Command palette for recovery and navigation (idea 458).

## Research inputs

The catalog draws on patterns from agent frameworks, durable-execution systems, safety guidance, and simulation design. Representative inputs:

- OWASP Top 10 for LLM Applications — prompt injection, insecure output handling, data poisoning, supply-chain risk.
- NIST AI Risk Management Framework — govern, map, measure, and manage.
- LangGraph, AutoGen, CrewAI, and Semantic Kernel — orchestration, handoffs, and multi-agent review patterns.
- Model Context Protocol (MCP), A2A, and AG-UI — tool interoperability and event streaming contracts.
- Temporal and Inngest — durable workflows, retries, idempotency, and sagas.
- OpenTelemetry GenAI semantic conventions — traces, metrics, and attributes for model and tool calls.
- Reflexion, Self-Refine, Voyager, Generative Agents, MemGPT, and RAG literature — reflection, procedural memory, simulation, and retrieval.
- Dwarf Fortress, RimWorld, and simulation-design practice — emergent narrative, needs, events, and balancing.
- Hacker News, Reddit r/LocalLLaMA, arXiv, Papers with Code, Dev.to, and practitioner writeups — operational lessons and failure modes.

## Guardrails for promotion

- Do not weaken `server.mjs` path guards, security headers, or the server-only provider seam.
- Do not store or log secrets; use redaction and capability-scoped access.
- Add tests for every promoted idea.
- Run `npm run lint`, `npm test`, `npm run eval`, `npm run eval:security`, and `npm run verify` before opening a pull request.
- Branch off `main`; never push directly to `main`.
