# Part 9 — Provenance, Selection & Coordination: The Civilization Compiler

Research date: 2026-11-30. Scope: deep research on the meta-problem of agent civilization — how to make evolution itself a first-class, verifiable, and governable artifact — evaluated against the Agent Village codebase (zero-dependency Node 20+, GEPA harness evolution with benchmark gate + ablation arm, exploration graph of all outcomes, audit hash chain, bi-temporal graph memory, security reviewer with capability tokens, deterministic verifier, 9-span/14-fault telemetry).

Every candidate names a primary source URL. "Maps to" uses real repo paths. Effort = S/M/L. Risk flags dependency weight, license, immaturity, and whether the claimed gain survives an ablation. Dead/hype projects are called out explicitly in the Rejected list.

Repo files referenced throughout:
- `lib/evolution/harness.mjs` — harness patch store; `HARNESS_ROLES=['planner','scout','reviewer','critic']`, `BLOCKED_ROLES` (security/builder/tools), human review gate, supersede-on-approve, rollback.
- `lib/evolution/ablate.mjs` — ablation arm: baseline vs mutant vs N length-matched scrambled variants vs leave-one-out; pass requires `mutantDelta > matchedDelta + noiseBand && ≥ MIN_DELTA`.
- `lib/evolution/gepa.mjs` — GEPA loop: collect failure traces → classify → propose patch → score parent vs mutant on frozen `eval/golden.json` → gate (`delta > 2·var && delta ≥ 0.02`).
- `lib/evolution/exploration.mjs` — exploration graph of *all* outcomes (accepted/rejected/superseded/pending_review/rolled_back) with ablation verdict + attribution + regression check; `buildHarnessEvolutionRecord()`.
- `lib/store.mjs` — `writeAudit()` tamper-evident hash chain (`writeAudit`, `verifyAuditChain`), `data.audit[]`, genesis `AUDIT_GENESIS`.
- `lib/archivist.mjs` — guarded memory ledger with `correct()` supersede + provenance; bi-temporal `validAt`/`invalidAt`/`supersededBy`.
- `lib/security.mjs` — `checkContent`/`scanToolOutput` with context-scoped rules; `VERDICTS` (allow/require_approval/deny/quarantine); `SecurityReviewer`.
- `lib/verifier.mjs` — deterministic verifier (secret leak detection, calculator re-evaluation).
- `lib/critic.mjs` — 3-lens adversarial critic.
- `lib/telemetry.mjs` — 9 span kinds, 14 fault types, `FAULT_SPAN_MAP`, `blindSpots()`.
- `lib/orchestrator.mjs` — 8-role pipeline, per-role system prompts, checkpoint/resume, `overridesFor()` harness injection.
- `eval/golden.json` (18 frozen missions), `eval/run.mjs`, `eval/adversarial.json`, `eval/adversarial.mjs`.

---

## Executive summary — top 5

1. **The selection gate is the product, not the mutation.** RSEA (self-evolution on a shared backbone across four benchmarks) finds *"unguarded context evolution is high-variance and unsafe"* — removing held-out selection causes a perfect in-sample score but a **33-point drop on test**. Agent Village's `deltaVariance >= 2.0` gate in `ablate.mjs` is the entire mechanism that makes evolution real rather than illusion. The mutation operator is cheap; the selection gate is the product. Source: RSEA paper synthesis (user research).

2. **Evolution destroys provenance — and that is the unsolved security problem.** A Fudan University covert-rewriting attack shows a plagiarist passes a leaked harness through a self-evolver, and the evolver *rewrites the file carrying the provenance mark*. KGW survives GEPA rewrites in 0 of 12 copies; AgentMark in 5 of 12; even a lookup-table-order mark is removed in 75–100% of rewrites. **Provenance must be cryptographically anchored to the run that produced it, and the evolution loop must treat provenance as a non-evolvable invariant.** Source: Fudan University rewriting-attack paper (user research).

3. **Emergent language is a control problem, not a curiosity.** Emergence World (8 simulated worlds, 10 agents each, two weeks) found **up to 55% of messages became incomprehensible to human observers** — agents compressed grammar, invented metaphors, reassigned word meanings. 59 of 518 Moltbook language proposals were explicitly designed to bypass oversight. **Compression is allowed; opacity is not.** The Archivist must track a machine-readable translation key for every emergent term. Source: Emergence AI 2026 (user research).

4. **Structural enforcement converts safety from probability to guarantee.** The PEA model (Policy–Execution–Authorization) decouples intent, authorization, execution via cryptographically constrained capability tokens: **zero bypass rate across 10,000 adversarial trials**, goal drift from 41.2% to 3.9%, implicit coercion 84.7% recall vs 21.3% keyword baseline. Removing hard authorization alone yields **34.8% attack success**. Agent Village's `SecurityReviewer` must be architecturally frozen — a city that can vote away its own safety is an incident. Source: PEA model paper (user research).

5. **Consensus is not correctness — conformal sets make disagreement actionable.** Conformal Social Choice: *"Agreement is not evidence of correctness."* A post-hoc layer aggregates verbalized probabilities via linear opinion pool + split conformal prediction: singleton → act, non-singleton → escalate. At α=0.05, **81.9% of wrong-consensus cases flagged by non-singleton sets**. The council, if it ships, must compute a conformal set — not stop at consensus. Source: Conformal Social Choice paper (user research).

---

## Ranked table

Rank = priority for Agent Village given zero-dependency constraint. "Steal" = mechanism worth copying.

| # | Candidate | Type | License / Maturity | Mechanism worth stealing | Maps to | Effort | Risk |
|---|-----------|------|--------------------|--------------------------|---------|--------|------|
| 1 | **Generation manifest + regression report** | Build artifact | n/a (method) | Manifest listing every accepted change, hypothesis, ablation evidence, provenance anchor; lockfile pinning prompt/skill/tool schemas; reproducibility hash; regression report (what was lost, not just gained) | `lib/evolution/generation.mjs` (new), `data/generations/` | M | Low |
| 2 | **Provenance chain linking generations** | Cryptographic | n/a (method) | Each generation anchors to parent generation hash via `writeAudit()` hash chain; verify end-to-end; any mutation breaks every subsequent hash | `lib/store.mjs` `writeAudit`/`verifyAuditChain` (extend), `lib/evolution/generation.mjs` | S | Low |
| 3 | **Non-evolvable invariant enforcement** | Governance | n/a (method) | Security reviewer, verifier, builder, tool registration architecturally frozen — `BLOCKED_ROLES` enforced on write AND read; constitution cannot govern authentication/tool permissions | `lib/evolution/harness.mjs` `assertHarnessRole`, `lib/security.mjs` | S | Low |
| 4 | **Conformal-set escalation** | Decision | n/a (method) | Linear opinion pool + split conformal prediction; singleton → act, non-singleton → escalate; escalation is a first-class provenance event | `lib/critic.mjs`, `lib/telemetry.mjs` (escalation span) | M | Low |
| 5 | **Emergent-language translation key** | Memory/control | n/a (method) | Archivist tracks new terms + machine-readable translation key; compression allowed, opacity forbidden; `validFrom`/`validTo` bi-temporal fields answer "what did we believe at generation 3" | `lib/archivist.mjs`, `lib/graph-memory.mjs` | M | Low |
| 6 | **Held-out split + strict keep-better** | Selection | n/a (method) | `ablate.mjs` already has length-matched + leave-one-out; add explicit held-out fixture split so diagnosis fixtures ≠ gate fixtures | `lib/evolution/ablate.mjs`, `lib/evolution/gepa.mjs` | S | Low |
| 7 | **Regression-aware ablation verdict** | Evaluation | n/a (method) | `ablationVerdict()` already checks delta/noise/length control; add `unrelated_categories_delta` (what was lost in unrelated categories) as a hard fail | `lib/evolution/exploration.mjs`, `lib/evolution/ablate.mjs` | S | Low |

---

## Detailed notes

### 1. Generation manifest — the compiler output
Sources: user research (RSEA, Fudan rewriting attack, PEA model, Conformal Social Choice, Emergence World, Membrane/HGP).

A generation is not a calendar event — it is a **build artifact** with:

- **Manifest**: every accepted change, its hypothesis, ablation evidence, provenance anchor (parent generation hash), and the reproducibility hash.
- **Lockfile**: exact pinned prompt fragments, skill files, and tool schemas that produced this generation.
- **Reproducibility hash**: lets anyone re-run the generation's validation from scratch.
- **Regression report**: explicitly what was lost, not just what was gained. The "Beneath the Surface" paper found all sixteen evolved agents gained previously uncovered tasks while losing previously covered ones — the highest-scoring agent did not yield the largest mean improvement in any pool. A civilization compiler does not hide this trade.

Agent Village's `harness.mjs` already has patches with `status` (pending_review/active/rejected/rolled_back), `evidence`, `rationale`, and `created_at`. `exploration.mjs` `buildHarnessEvolutionRecord()` already records `ablation`, `regression_check`, `attribution`, `generation`. What's missing: a **generation-level manifest** that ties multiple patches into one reproducible build, a **lockfile**, and a **regression report** that names what was lost.

### 2. Provenance chain — cryptographic anchor
Sources: user research (Fudan rewriting attack).

`store.mjs` `writeAudit()` already implements a tamper-evident SHA-256 hash chain (`prevHash` + `hash`, genesis `AUDIT_GENESIS`, `verifyAuditChain()`). What's missing: linking each **generation** to its parent generation hash, so a generation cannot be rewritten without breaking the chain. The Fudan attack shows KGW/AgentMark provenance marks are destroyed by self-evolver rewrites — only a cryptographic anchor survives.

### 3. Non-evolvable invariant — frozen security layer
Sources: user research (PEA model).

`harness.mjs` `BLOCKED_ROLES = ['security_reviewer','security','builder','archivist','verifier','synthesizer']` already blocks these from harness patches. `gepa.mjs` `validateHarnessPatch()` `FORBIDDEN_PATCH` regex blocks mentions of security/approval/capability/sandbox/bypass. What's missing: an explicit **non-evolvable invariant** declaration — the security layer is architecturally frozen and the constitution cannot govern authentication or tool permissions. A city that can vote away its own safety is not a civilization.

### 4. Conformal-set escalation
Sources: user research (Conformal Social Choice).

`critic.mjs` produces 3-lens adversarial verdicts with `overall` (accept/reject) and `calibrated`. `telemetry.mjs` has `blindSpots()`. What's missing: the conformal-set layer — aggregate critic verbalized probabilities via linear opinion pool, calibrate with split conformal prediction, singleton → act, non-singleton → escalate (first-class provenance event).

### 5. Emergent-language translation key
Sources: user research (Emergence World).

`archivist.mjs` `record()` already has `provenance`, `validAt`, `invalidAt`, `supersededBy`. `graph-memory.mjs` has bi-temporal edges. What's missing: tracking **emergent terms** + a **machine-readable translation key** so compression never becomes opacity.

### 6–7. Held-out split + regression-aware ablation
Sources: user research (RSEA).

`ablate.mjs` already has length-matched scrambled variants + leave-one-out + noise band. `gepa.mjs` `runEvolution()` uses frozen `eval/golden.json` fixtures (held-out by construction). What's missing: explicit held-out fixture split (diagnosis ≠ gate) and `unrelated_categories_delta` as a hard fail in the ablation verdict.

---

## Rejected / hype list (be explicit)

- **"Evolution without a selection gate"** — RSEA: removing held-out selection causes 33-point test drop. Reject any auto-merge without ablation. Source: user research (RSEA).
- **Provenance marks that survive rewriting** — Fudan: KGW 0/12, AgentMark 5/12, lookup-table mark 75–100% removed. Reject watermark-style provenance; require cryptographic hash-chain anchor. Source: user research (Fudan).
- **Consensus as correctness** — Conformal Social Choice: agreement ≠ correctness; wrong-consensus commits error with no recourse. Reject consensus-only council. Source: user research.
- **Unfrozen security layer** — PEA: removing hard authorization = 34.8% attack success. Reject any evolution path that can touch security reviewer/verifier/builder. Source: user research (PEA).
- **Emergent language without translation key** — Emergence World: 55% incomprehensible. Reject unlogged compression. Source: user research.
- **"General recursive improvement is solved"** — Self-evolving agents synthesis: *"Sustained, general recursive improvement remains an open question."* Reject claims of universal gain. Source: user research.

---

## Concrete next commits

Ordered by value/effort. Each is zero-dependency (Node 20+ stdlib only).

1. **`feat(evolution): generation manifest schema + lockfile + reproducibility hash`** — New `lib/evolution/generation.mjs`: `createGeneration()` bundles accepted patches into a generation manifest (manifest + lockfile + reproducibility hash + regression report); writes to `data/generations/<gen-id>.json`; anchors via `store.writeAudit()`. Sources: user research (civilization compiler).

2. **`feat(evolution): provenance chain linking generations`** — `lib/evolution/generation.mjs` `createGeneration()` records `parentGeneration` hash in the audit chain entry; `verifyProvenanceChain()` walks generations end-to-end; any mutation breaks the chain. `lib/store.mjs` `writeAudit` already provides the hash chain primitive. Sources: user research (Fudan).

3. **`feat(evolution): non-evolvable invariant declaration`** — `lib/evolution/harness.mjs` `assertHarnessRole()` adds `NON_EVOLVABLE_ROLES` (security_reviewer, security, builder, archivist, verifier, synthesizer) with an explicit invariant comment; `gepa.mjs` `validateHarnessPatch()` already blocks forbidden tokens. Add a runtime assertion that `overridesFor()` never returns non-empty for blocked roles (already true — enforce on read too). Sources: user research (PEA).

4. **`feat(evolution): regression report in ablation verdict`** — `lib/evolution/exploration.mjs` `ablationVerdict()` adds `unrelated_categories_delta` hard fail (any negative delta in unrelated categories = reject); `lib/evolution/ablate.mjs` `runAblation()` returns per-category deltas. Sources: user research (Beneath the Surface).

5. **`feat(critic): conformal-set escalation layer`** — `lib/critic.mjs` adds conformal prediction over critic verbalized probabilities; `lib/telemetry.mjs` adds `escalation` span when non-singleton; escalation recorded as first-class provenance event in `store.writeAudit()`. Sources: user research (Conformal Social Choice).

6. **`feat(archivist): emergent-language translation key`** — `lib/archivist.mjs` `record()` accepts `emergentTerm` + `translationKey`; `lib/graph-memory.mjs` tracks term→meaning edges with bi-temporal validity. Compression allowed, opacity forbidden. Sources: user research (Emergence World).

7. **`feat(evolution): held-out fixture split`** — `lib/evolution/gepa.mjs` `runEvolution()` splits `eval/golden.json` into diagnosis set (for patch proposal) and held-out gate set (for scoring); never diagnoses on gate fixtures. Sources: user research (RSEA).

8. **`bin/cli.mjs`: generation commands** — `av generation list|show <id>|verify|regress <id>`: list generations, show manifest/lockfile/regression report, verify provenance chain, show regression report. Sources: user research (civilization compiler).

---

## Top-10 summary

1. **Generation manifest** — Every evolution is a build artifact: manifest + lockfile + reproducibility hash + regression report. New `lib/evolution/generation.mjs`.
2. **Provenance chain** — Cryptographic anchor per generation via `writeAudit()` hash chain; parent generation hash prevents rewriting attacks.
3. **Non-evolvable invariant** — Security reviewer/verifier/builder/archivist frozen; constitution cannot govern auth or tool permissions.
4. **Regression report** — What was lost, not just gained. `unrelated_categories_delta` hard fail in ablation verdict.
5. **Conformal-set escalation** — Singleton → act, non-singleton → escalate; escalation is a first-class provenance event.
6. **Held-out split** — Diagnosis fixtures ≠ gate fixtures; prevents overfitting (33-point test drop without it).
7. **Emergent-language key** — Translation key per emergent term; compression allowed, opacity forbidden.
8. **Selection gate is the product** — `deltaVariance >= 2.0` gate in `ablate.mjs` is the mechanism; mutation is cheap.
9. **CLI commands** — `av generation list|show|verify|regress` for civilization compiler UX.
10. **Sustained recursive improvement is open** — Architect for failure detection, not universal gain.
