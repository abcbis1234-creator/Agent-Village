# Part 3 — Self-Evolution, Harness Optimization & Evaluation Science

Research date: 2026-11-30. Scope: deep web research on self-evolving agents, harness (scaffolding) optimization, and the evaluation science that makes such loops trustworthy — evaluated against the Agent Village codebase (zero-dependency Node 20+, GEPA-style harness evolution with benchmark gate + ablation arm, exploration graph of negative results, orchestration score, 9-span/14-fault telemetry, frozen golden eval + adversarial eval).

Every candidate names a primary source URL. "Maps to" uses real repo paths. Effort = S/M/L. Risk flags dependency weight, license, immaturity, and — critically — whether the claimed gain survives an ablation. The Rejected/hype list calls out self-reported and unfalsifiable claims explicitly.

Repo files referenced throughout:
- `lib/evolution/gepa.mjs` — GEPA loop: collect failure traces → classify → propose patch → score parent vs mutant on frozen `eval/golden.json` → gate (`delta > 2·var && delta ≥ 0.02`).
- `lib/evolution/ablate.mjs` — ablation arm: baseline vs mutant vs N length-matched scrambled variants vs leave-one-out; pass requires `mutantDelta > matchedDelta + noiseBand && ≥ MIN_DELTA`.
- `lib/evolution/harness.mjs` — harness patch store; `HARNESS_ROLES=['planner','scout','reviewer','critic']`, `BLOCKED_ROLES` (security/builder/tools), human review gate, supersede-on-approve, rollback.
- `lib/evolution/exploration.mjs` — exploration graph of *all* outcomes (accepted/rejected/superseded/pending_review/rolled_back) with ablation verdict + attribution + regression check.
- `lib/orchestration-score.mjs` — least-privilege precision + modality routing + delegation quality (cites WorkflowArena + ClawArena-Team).
- `lib/telemetry.mjs` — 9 span kinds, 14 fault types, `FAULT_SPAN_MAP`, `blindSpots()`.
- `lib/skills.mjs`, `skills/*/SKILL.md` — filesystem skill pack, ranked per request, prompt-guidance only.
- `lib/memory.mjs`, `lib/graph-memory.mjs`, `lib/memory-router.mjs`, `lib/archivist.mjs` — bi-temporal graph memory + router (Law 4).
- `lib/verifier.mjs`, `lib/critic.mjs` — deterministic verifier + 3-lens adversarial critic.
- `eval/golden.json` (18 frozen missions), `eval/run.mjs`, `eval/adversarial.json`, `eval/adversarial.mjs`.
- `lib/budget.mjs`, `lib/llm.mjs` (circuit breaker + provider chain), `lib/routing/free-first.mjs`.

---

## Executive summary — top 5

1. **Our ablation arm is the right idea and is ahead of most published harness-evolution systems — but the length-matched control is too weak and the n is too small.** The strongest 2026 result in this space (Google's *Harnesses That Improve Themselves*, arXiv 2611.22299) shows that *unconstrained* harness rewrites overfit the dev split and **more than double per-task token cost** while giving ~0 OOD gain, and that **modular, gated, token-capped** edits are what actually transfer. Our `ablate.mjs` already does length-matched + leave-one-out, but it (a) scrambles characters (a within-prior control, not a *content* control), (b) runs on 18 tiny golden fixtures with a binary `message_end && done && budget` evaluator, and (c) has no token/diff-size cap. Steal: add a token-budget gate + a *semantic-but-irrelevant* control + a held-out split. Sources: https://arxiv.org/abs/2611.22299 , https://arxiv.org/abs/2605.30621

2. **The honest null result that should reshape our roadmap: "Harness Updating Is Not Harness Benefit" (EMNLP 2026).** Two capabilities are distinct: *harness-updating* (evolver produces useful patches) is **flat in base capability** — Qwen3.5-9B's patches ≈ Claude Opus 4.6's — while *harness-benefit* (task agent uses the patch) is **non-monotonic**: weak models fail to *activate or follow* the harness, mid-tier benefit most, strong models hit a ceiling. Implication for us: **invest capability budget in the task-solving agent and in harness *invocation + long-horizon instruction following*, not in a fancier evolver.** Our `HARNESS_ROLES` patch is only injected as text via `overridesFor()`; there is no check that the model actually *used* it. Add a "patch-activation" telemetry signal. Source: https://arxiv.org/abs/2605.30621 , https://aclanthology.org/2026.emnlp-main.2326/

3. **Skill self-evolution *erodes* expert knowledge — our skill pack must be treated as a read-mostly asset, not an evolution target.** *How Feedback-Free Self-Evolution Reshapes Agent Skills* (arXiv 2611.25534) runs 30 rounds of feedback-free rewriting on SkillsBench/LogicBench/MedCalc and finds **every model gets worse on every benchmark, −15 pts on SkillsBench**, because rewriting pulls skills toward the model's prior and discards exactly the out-of-prior content that made them valuable; restoring that content recovers the pass rate. RSE-Bench (2610.19910) adds that *non-adversarial noise in execution records* alone retains only 25–42% of clean self-evolution gains. Implication: **never let GEPA mutate `skills/*/SKILL.md` or memory the way it mutates role prompts; keep the human-authored "out-of-prior" content and gate any skill change behind the same ablation + human review.** Sources: https://arxiv.org/abs/2611.25534 , https://doi.org/10.48550/arxiv.2610.19910 , https://www.skillsbench.ai/

4. **Evaluation science is our weakest link and the cheapest to fix: adopt `pass^k` reliability + LLM-judge chance-correction.** τ-bench/τ²-bench (ICML 2026) show pass@1 is misleading — gpt-4o >60% pass@1 but **pass^8 <25%**; reliability, not peak success, is the deployment metric. *Reliability without Validity* (2606.19544, 21 judges, ~541k judgments) shows exact-match agreement inflates judge quality by 33–41 pp (kappa deflation) and that **test–retest >0.95 can coexist with position bias >0.10** — the "consistency–bias paradox." Our `eval/run.mjs` is single-shot pass@1 with no judge at all (good — deterministic), but `critic.mjs`/`verifier.mjs` and any future LLM-judge need the Minimum Viable Validation Protocol (report Cohen's κ, swap positions AB+BA, ≥3 runs at temp 0, cross-validate on ≥2 benchmarks). Sources: https://arxiv.org/abs/2406.12045 , https://proceedings.mlr.press/v306/barres26a.html , https://arxiv.org/html/2606.19544 , https://arxiv.org/abs/2606.00093

5. **Telemetry: our 9-span/14-fault model is essentially AgentTelemetry (ACM 2026) — adopt its missing pieces and align span names to OTel GenAI so we stay portable.** AgentTelemetry proves vanilla OTel + OTel-GenAI detect only **6/14 fault types (FDR 0.429)** and that **all 9 span kinds are necessary** (removing any one makes ≥1 fault undetectable) — exactly our `FAULT_SPAN_MAP`/`blindSpots()` claim, independently derived. But OTel GenAI semantic conventions (now with `plan`/`invoke_agent`/`invoke_workflow` spans) are the portability layer, and OpenInference (Arize, stable) is the de-facto AI span vocabulary. Our spans are emitted as run events with ad-hoc `kind` strings; add a thin OTel-compatibility mapping (`gen_ai.operation.name`, `gen_ai.provider.name`, token-usage attrs) with **content capture OFF by default** (OTel's explicit privacy stance). Sources: https://dl.acm.org/doi/10.1145/3805760.3814931 , https://github.com/open-telemetry/semantic-conventions-genai , https://arize.com/docs/phoenix/tracing/concepts-tracing/otel-openinference/overview

---

## Ranked table

Rank = priority for Agent Village given zero-dependency constraint and the null results above. "Steal" = mechanism worth copying (not the dependency).

| # | Candidate | Type | License / Maturity | Mechanism worth stealing | Maps to | Effort | Risk |
|---|-----------|------|--------------------|--------------------------|---------|--------|------|
| 1 | **Harness Updating ≠ Harness Benefit** (A-Evolve) | Research / null result | arXiv 2605.30621 / EMNLP 2026, Amazon+UIUC | Separate *updating* (flat in capability) from *benefit* (non-monotonic); weak models fail to **activate/follow** harness — so measure patch activation + long-horizon instruction following, spend budget on the solver not the evolver | `lib/evolution/harness.mjs` (`overridesFor`), `lib/telemetry.mjs` | S | Low |
| 2 | **Harnesses That Improve Themselves** (Google) | Framework / survey | arXiv 2611.22299, SSRN 7707158 | Four coupled harness components (ctx / control / action / verify); **modular gated edits + token cap** beat full rewrites (40% vs 42.5% acc but **10× fewer tokens**, 8× seed); 3 safeguards: small/general edits, runtime line-coverage gate, dev/test pool separation | `lib/evolution/ablate.mjs`, `lib/evolution/gepa.mjs`, `lib/budget.mjs` | M | Low–Med |
| 3 | **Skills erosion** (Feedback-Free Self-Evolution) | Research / null result | arXiv 2611.25534; repo LitaoGuo | Feedback-free skill rewriting **loses 15 pts**; out-of-prior expert content is the value; SkillDiff marks it in place (+4.8) without changing text | `lib/skills.mjs`, `skills/*/SKILL.md`, `lib/archivist.mjs` | S | Low |
| 4 | **τ²-bench + pass^k** | Benchmark / metric | ICML 2026 Oral; sierra-research, MIT-ish | `pass^k` (all k i.i.d. trials pass) as reliability metric; dual-control Dec-POMDP; **grounded user simulator** cuts simulator error 40%→16% ("provide a world, don't prompt for one") | `eval/run.mjs`, `eval/golden.json` | S | Low |
| 5 | **LLM-judge MVVP** (Reliability without Validity) | Evaluation protocol | arXiv 2606.19544; 2606.00093; PMLR v306 | Chance-correct (Cohen's κ not exact-match); swap positions AB+BA; ≥3 runs temp 0; cross-validate ≥2 benchmarks; **consistency–bias paradox** (test-retest>0.95 + position bias>0.10 = failure) | `lib/critic.mjs`, `lib/verifier.mjs`, future judge in `eval/` | S | Low |
| 6 | **AgentTelemetry** | Benchmark / toolkit | ACM AI-Powered SW 2026; MIT, pip | 9 span kinds / 14 faults, **ablation proves all 9 necessary**; FDR 0.429 (vanilla OTel) → 1.000; metadata-only capture suffices (privacy) | `lib/telemetry.mjs` | S | Low |
| 7 | **OpenTelemetry GenAI + OpenInference** | Standard | OTel (dev) / Arize (stable) | `gen_ai.operation.name` (`plan`/`invoke_agent`/`invoke_workflow`), `gen_ai.provider.name`, token-usage hist; **content capture opt-in, default OFF**; OpenInference span kinds (LLM/TOOL/AGENT/RETRIEVER/GUARDRAIL/DECISION) | `lib/telemetry.mjs`, `server.mjs` (`/api/telemetry` seam) | M | Low |
| 8 | **GEPA (Genetic-Pareto)** | Optimizer | ICLR 2026 Oral; MIT, gepa-ai | **Pareto-frontier candidate sampling** (keep candidate best on ≥1 task) escapes local optima; reflect on *execution traces* not scalar reward; +6–20% vs GRPO with 35× fewer rollouts | `lib/evolution/gepa.mjs` (add Pareto selection), `lib/evolution/exploration.mjs` | M | Low–Med |
| 9 | **Self-Harness** (failure-signature clustering) | Framework | arXiv 2606.09498; DeepAgent-based | Cluster failures by **verifier-grounded signature** `(cause, causal-status, mechanism)` not surface symptom; accept only if **both held-in and held-out improve** (no trade-off) | `lib/evolution/gepa.mjs` (`classifyFailure`), `eval/` split | M | Low |
| 10 | **SkillNEO** (non-elitist skill evolution) | Optimizer | arXiv 2610.20926 | Keep improving **low-reward** versions (multi-edit skills need intermediate regressions); separate "version to *use*" from "versions to *keep evolving*"; +17.3 pts on SkillsBench, transfers to stronger models | `lib/evolution/exploration.mjs` (retain rejected-but-promising), `lib/skills.mjs` | M | Med (tension with #3) |
| 11 | **RSE-Bench / RSEClaw** | Benchmark | arXiv 2610.19910 | Non-adversarial noise in **execution records / outcome pairing** retains only 25–42% of clean gains; separate learning-time noise from eval-time noise | `lib/evolution/ablate.mjs`, `eval/adversarial.json` | M | Low |
| 12 | **Hermes Agent Self-Evolution** (Nous) | Reference impl | MIT, NousResearch, 2026 | DSPy+GEPA pipeline with **hard constraint gates** (full test suite, ≤15KB skill, ≤500-char tool desc, +20% size cap, PR-only); honest +20.7% avg on 2 held-out (one 0.0%) | `lib/evolution/harness.mjs` (`MAX_PATCH_CHARS`, review gate) | S | Low |
| 13 | **A²E (Agent Auditing Engine)** | Platform / protocol | datamllab/a2e, OpenInference-based | Harness-agnostic **build→capture→score→view**; ATP wire protocol (NDJSON); multidimensional metrics (efficiency, tool use, planning, recovery) not just correctness; **null finding: no harness wins everywhere** | `eval/run.mjs`, `lib/telemetry.mjs` | M | Med (platform) |
| 14 | **RSIHub** | Framework | arXiv 2610.32253 | 7-phase lifecycle (Select/Rollout/Analyze/Mutate/Guardrail/Evaluate/Absorb); **evaluation stays outside the mutable surface**; sealed tasks excluded from adaptation feedback; rankings vary across settings, gains don't always transfer | `lib/evolution/exploration.mjs`, `eval/` | M | Med |
| 15 | **DSPy MIPROv2** | Optimizer | MIT, Stanford; arXiv 2406.11695 | Bootstrap few-shot demos from *successful* traces + Bayesian optimization over instruction/demo combos; **optimizing demos alone beats instruction-only** in most tasks | `lib/evolution/gepa.mjs` (demo bootstrapping) | M | Med (DSPy dep) |
| 16 | **Voyager** | Skill-library pattern | MIT, MineDojo | **Growing skill library indexed by embedding**, retrieved top-k; **self-verification is the single most important module** (−73% without it); code-as-action; automatic curriculum | `lib/skills.mjs`, `lib/memory-router.mjs` | M | Low–Med |
| 17 | **Reflexion** | Pattern | NeurIPS 2023, MIT | Verbal self-reflection stored in bounded episodic memory (1–3) as "semantic gradient"; 91% HumanEval; **self-reflection > episodic memory alone (+8%)** | `lib/critic.mjs`, `lib/archivist.mjs` | S | Low |
| 18 | **AlphaEvolve** | Optimizer | Google DeepMind, Apache-2.0 (results) | **Evaluation cascade** (cheap tests first, prune early); MAP-Elites + island DB for diversity; ensemble of fast+strong models; LLM-generated feedback as extra score | `eval/run.mjs` (cascade), `lib/evolution/gepa.mjs` | M | Med (heavy) |
| 19 | **BEAR** (Behavioral Inheritance & Evolution) | Research | Zenodo/DOI, snhwang/bear | **Priority ceilings** (evolved instructions hard-clamped ≤40, safety at 90–100) + **mandatory-injection immunity** (evolved text can never acquire mandatory tag) — a clean safety invariant for any self-modifying prompt store | `lib/evolution/harness.mjs` (priority clamp), `lib/security.mjs` | M | Low |
| 20 | **Ouroboros** | System / cautionary | arXiv 2608.08311, MIT, 1.7k★ | Reviewed-commit self-modification with persistent identity; **but self-reported SOTA with no ablation isolating the evolution loop** — treat as a hypothesis, not evidence | `lib/evolution/exploration.mjs` (lineage), `lib/chronicle.mjs` | L | High (hype) |
| 21 | **AgentBench** | Benchmark | ICLR 2024, THUDM | 8 interactive envs; **failure taxonomy** (Invalid Format / Invalid Action / Task-Limit-Exceeded) — maps to our `FAULT_TYPES`; cost-blind scoring is a known weakness | `lib/telemetry.mjs` (`FAULT_TYPES`) | S | Low |
| 22 | **AgentX / SGPO** | Production case | arXiv 2606.26859 | **Constrained harness**: update *one* subagent spec at a time, everything else frozen, admit only via **paired replay**; semantic-gradient updates from traces | `lib/evolution/gepa.mjs`, `lib/evolution/harness.mjs` | M | Med |
| 23 | **APEX** | Framework | arXiv 2606.15363 | Three-layer co-evolution (harness / principles / workflow topology); cites Self-Harness 14–21% on Terminal-Bench-2.0; principle distillation from *success* traces | `lib/evolution/exploration.mjs` (3 record types) | L | Med–High |
| 24 | **Langfuse** | Platform | MIT (core), 38k★ | **Skill Management** (versioned `SKILL.md`, promote/rollback, link skill version→traces); eval datasets + experiments; OTel-native | `lib/skills.mjs`, `skills/` (pattern only) | M | Med (platform) |
| 25 | **Arize Phoenix / OpenInference** | Platform | ELv2 (Phoenix), Apache-2.0 (OpenInference) | Span kinds + auto-instrumentors; **span replay** (replay LLM call with new inputs); dataset-from-trace; experiment compare | `lib/telemetry.mjs`, `eval/` | M | Med (ELv2 for Phoenix) |
| 26 | **AgentEvolver** | System | arXiv 2610.11613 | 8 entity families with versioned lifecycle; **distinguishes "reusable component improved" from "final task succeeded"**; documents an *unsuccessful* strategy honestly | `lib/evolution/exploration.mjs` | L | Med |
| 27 | **Step-level credit assignment** (TRCA/DRACO/FineStep) | Research | arXiv 2608.16156, 2609.04094 | Rubric-conditioned per-step advantage; evidence/execution/invalidity rubrics; redistribute trajectory reward over *cited* steps — basis for trajectory evals beyond outcome | `lib/telemetry.mjs` (span-level), future `eval/` | L | Med (RL-adjacent) |
| 28 | **WorkflowArena / ClawArena-Team** | Benchmark | arXiv 2611.12856, 2606.31174 | (covered in Part 1) orchestration as transferable capability; least-privilege precision — already cited in `orchestration-score.mjs`; add transfer test + ROC/MCA | `lib/orchestration-score.mjs` | S | Low |

---

## Detailed notes

### 1. Harness Updating Is Not Harness Benefit (A-Evolve) — the null result that matters most
Source: https://arxiv.org/abs/2605.30621 ; https://aclanthology.org/2026.emnlp-main.2326/ ; code https://github.com/A-EVO-Lab/a-evolve/tree/release/harness-evolution

Two capabilities, measured separately across SWE-bench Verified, MCP-Atlas, SkillsBench:
- **Harness-updating** (evolver writes a persistent patch from traces): *flat* in base capability. Qwen3.5-9B's updates produce gains comparable to Claude Opus 4.6's. You do **not** need a frontier model to be the evolver.
- **Harness-benefit** (task agent uses the patched harness): *non-monotonic*. Weak models benefit least — they either **fail to activate** the relevant harness artifact or **activate it but don't follow it faithfully**; mid-tier benefit most; strong models approach a ceiling.

Steal: (a) our evolver can stay a cheap/free model — the `provider = 'mock'` fallback and free-first routing are already correct; (b) add a **patch-activation** signal to `lib/telemetry.mjs` (did the run's prompt actually contain the override, and did behavior change?), because a non-activated patch is a silent no-op; (c) the real capability investment is *instruction following over long horizons*, which is a model/role-prompt concern, not an evolver concern. Effort S, risk Low.

### 2. Harnesses That Improve Themselves (Google) — modular gated evolution
Source: https://arxiv.org/abs/2611.22299 ; https://papers.ssrn.com/sol3/papers.cfm?abstract_id=7707158 ; synthesis https://turbo998.github.io/articles/google-self-improving-harnesses.en.html

Harness = four coupled code-editable components: **Context/State**, **Agent Control**, **Action Interface (ACI)**, **Verification/Recovery**. Four-stage loop: Diagnose → Propose → Validate/Filter → Deploy/Route. Key empirical findings:
- **Unconstrained full-harness rewrite** overfits: highest dev score, ~0 OOD gain, **>2× token cost** (451.6k vs seed, one rollout >2.8M tokens).
- **Modular Gated Evolution** (one module at a time, Stage-3 validation + runtime line-coverage + 110k token cap): 40.0% held-out (8× seed) at **46.7k tokens** — 2.5× less than seed, ~10× less than unconstrained.
- Three safeguards: (1) modular isolation + merge pass, (2) small/general edits tied to a *recurring failure cluster* with shrinking edit-size budget, (3) strict Stage-3 acceptance (syntax + non-regression on held-out + **runtime proof the patched lines actually execute**), (4) dev/test pool separation.
- Explicit caveat (p9): "a proposed framework and survey with one focused experiment on SWE-bench Lite; not evidence that modular evolution is universally more accurate or cheaper."

Steal: our `ablate.mjs` is the seed of Stage-3 but lacks (a) a **token/diff-size cap** (add to `lib/budget.mjs` + a `MAX_PATCH_CHARS`-style diff budget), (b) **runtime line-coverage** proof (we can approximate: did the patched role's span actually fire?), (c) **dev/test split** — our `loadFrozenFixtures()` uses all 18 golden for both diagnosis and gating. Split golden into a diagnosis set and a held-out gate set. Effort M, risk Low–Med.

### 3. Skills erosion — do not evolve the skill pack the way we evolve prompts
Source: https://arxiv.org/abs/2611.25534 ; repo https://github.com/LitaoGuo/How-Self-Evolution-Reshapes-Skills ; RSE-Bench https://doi.org/10.48550/arxiv.2610.19910 ; SkillsBench https://www.skillsbench.ai/

30 rounds of feedback-free rewriting: **every model worse on every benchmark**, −7.1 pts after round 1, −14.6 by round 30 on SkillsBench; LogicBench 86.2→71.4 (= no-skill baseline), MedCalc 89.7→78.7 (below the 81.1 no-skill). Mechanism: rewriting drifts toward the model's **prior**; only **23.1%** of out-of-prior items survive vs **84.2%** of in-prior items (61.1 pp retention gap). Restoring out-of-prior content recovers 8.8 of the 14.6 lost points. SkillDiff (mark out-of-prior content in place) adds +4.8 with no text change. RSE-Bench: noise confined to **execution records / outcome-record pairing** retains only 25.5–42.1% of clean gains — i.e. *how faithfully the agent's own experience is recorded matters as much as task cleanliness*.

Steal: (a) `lib/skills.mjs` skills are **human-authored, read-mostly** — keep them out of the GEPA mutable surface entirely (they are not in `HARNESS_ROLES`, good); (b) if we ever add skill evolution, gate it behind the same ablation + human review AND add a **SkillDiff-style "out-of-prior marker"** so the model can't silently drop expert content; (c) treat memory writes (`lib/archivist.mjs`) as experience records whose fidelity is a first-class metric (RSE-Bench's N_Rec/N_Bind). Effort S, risk Low.

### 4. τ²-bench + pass^k — reliability over peak
Source: https://arxiv.org/abs/2406.12045 ; https://proceedings.mlr.press/v306/barres26a.html ; https://taubench.com/ ; code https://github.com/sierra-research/tau2-bench

pass^k = probability all k i.i.d. trials succeed (vs pass@k = at least one). gpt-4o >60% pass@1 but **pass^8 <25%** in retail. τ² adds a **dual-control** Telecom domain (Dec-POMDP: agent and user both act on shared state); **coordination, not reasoning, is the bottleneck** — guiding a person costs ~20 pts, success collapses past ~7 user actions. Critical evaluation lesson: **"Don't prompt for a reliable simulator. Provide a world."** A grounded user simulator (reads/acts on real state) cut critical errors 12–13%→6% and total 40–47%→16%.

Steal: our `eval/run.mjs` is single-shot. Add a **pass^k mode** (run each golden mission k=3–5×, report pass^k) — cheap, deterministic with the mock provider, and directly measures the reliability our `orchestration-score` claims. The "provide a world" lesson maps to our verifier: prefer **state comparison** (deterministic `verifier.mjs`) over prompt-based checks. Effort S, risk Low.

### 5. LLM-judge calibration — the Minimum Viable Validation Protocol
Source: https://arxiv.org/html/2606.19544 (21 judges, ~541k judgments); https://arxiv.org/abs/2606.00093 (agreement metrics); https://proceedings.mlr.press/v306/lee26bl.html (bias correction); https://arxiv.org/abs/2605.06939 (bias & uncertainty)

Findings: exact-match agreement overstates judge quality by **33–41 pp** (kappa deflation is universal); judge rankings shift up to **14 positions** across benchmarks; **consistency–bias paradox** — Qwen 3 8B test-retest 0.992 but position bias 0.192; verbosity bias is small (<0.011) under a single pairwise rubric. MVVP: (1) report Cohen's κ / Krippendorff's α as headline, (2) swap positions AB+BA and report |P(A wins)−0.5|, (3) ≥3 runs at temp 0 with caching disabled, (4) cross-validate on ≥2 benchmarks, (5) if test-retest >0.95, verify position bias <0.10 before claiming reliability.

Steal: our `eval/run.mjs` uses **no LLM judge** (deterministic event checks) — this is a strength, keep it. But `critic.mjs` is an LLM adversarial reviewer; if we ever score its verdicts quantitatively, apply MVVP. For any future LLM-judge in `eval/`, implement κ + AB+BA swap as a one-file utility. Effort S, risk Low.

### 6. AgentTelemetry — our 9/14 model, independently validated
Source: https://dl.acm.org/doi/10.1145/3805760.3814931 ; https://github.com/Krishnachaitanyakc/AgentTelemetry ; https://pypi.org/project/agenttelemetry/

9 span kinds (AGENT, LLM_CALL, TOOL_CALL, PLANNING, REASONING, RETRIEVAL, GUARD_RAIL, DELEGATION, MEMORY); 14 fault types; 490 cells (14×5×7). Vanilla OTel and OTel+GenAI both **FDR 0.429 (6/14)**; full taxonomy **FDR 1.000**; ablation proves **every span kind is the sole detector for ≥1 fault** (block-diagonal necessity matrix). Metadata-only capture suffices (FDR identical at metadata vs full) — privacy-friendly. SWE-bench Lite case study: 84/112 runs (75%) hit the 8-iteration limit = reasoning loops, invisible to vanilla OTel.

Steal: our `lib/telemetry.mjs` `FAULT_SPAN_MAP` + `blindSpots()` is the same idea. Two gaps: (a) our span `kind` strings are ad-hoc (`planning`, `reasoning`, …) — align to the 9 canonical kinds and add `GUARD_RAIL` (we have `safety`) and `AGENT` (misroute) explicitly; (b) add a **necessity self-test** to `tests/telemetry.test.mjs` that asserts removing any one span kind makes ≥1 fault undetectable (we likely already do; formalize it against the 9-kind ablation). Effort S, risk Low.

### 7. OpenTelemetry GenAI + OpenInference — the portability layer
Source: https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-agent-spans.md ; https://opentelemetry.io/blog/2026/genai-observability/ ; https://arize.com/docs/phoenix/tracing/concepts-tracing/otel-openinference/overview ; https://arize.com/docs/phoenix/tracing/concepts-tracing/otel-openinference/semantic-conventions

OTel GenAI now defines `create_agent`, `invoke_agent`, `invoke_workflow`, `plan`, `execute_tool`, `chat` spans with `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.usage.input_tokens/output_tokens`, `gen_ai.response.finish_reasons`. **Content capture (prompts/completions/tool args) is opt-in and OFF by default** — a privacy stance we should mirror. OpenInference (Arize, **stable**) is the de-facto AI vocabulary with span kinds LLM/TOOL/AGENT/CHAIN/RETRIEVER/EMBEDDING/RERANKER/GUARDRAIL/EVALUATOR/DECISION/PROMPT; GenAI conventions are still in Development.

Steal: add a thin **OTel-compatibility mapping** in `lib/telemetry.mjs` — emit `gen_ai.operation.name` alongside our `kind`, include token-usage attrs when available (we already track `budget`), and keep content capture behind an explicit env flag (default off). This makes our spans exportable to Langfuse/Phoenix/any OTLP backend with **zero dependency** (we emit JSON events; a collector can be added later). Effort M, risk Low.

### 8. GEPA — Pareto-frontier sampling is the missing piece
Source: https://arxiv.org/abs/2507.19457 ; https://github.com/gepa-ai/gepa ; ICLR 2026 Oral

Our `gepa.mjs` does reflective mutation (trace → patch) and a benchmark gate, but **always mutates the single dominant-failure-class fallback** — it has no candidate *pool* and no Pareto selection. GEPA's key insight: keep every candidate that is best on ≥1 training instance, sample stochastically weighted by how many tasks it leads; this escapes local optima (always-mutate-the-champion collapses). +6–20% vs GRPO, 35× fewer rollouts; beats MIPROv2 by >10%; cross-model transfer (Qwen-optimized prompt +9% on GPT-4.1-Mini).

Steal: promote `exploration.mjs` records into a **candidate pool** and add Pareto selection to `proposePatch` (sample the parent to mutate from the non-dominated set, not always the fallback). The exploration graph already stores per-fixture evidence — we just need to read it back as the pool. Effort M, risk Low–Med.

### 9. Self-Harness — verifier-grounded failure signatures + two-split acceptance
Source: https://arxiv.org/abs/2606.09498 ; https://arxiv.org/html/2606.09498

Failure signature φ(r) = (terminal verifier cause, causal status of agent behavior, abstract mechanism). Cluster failures by **exact signature agreement**, not surface symptom (two timeouts can need different patches). Accept a candidate only if **Δ_in ≥ 0 AND Δ_ho ≥ 0 AND max(Δ_in,Δ_ho) > 0** — no trading held-out for held-in. Results: MiniMax M2.5 42.2→53.9, Qwen3.5 18.0→36.7, GLM-5 46.1→57.0 on Terminal-Bench-2.0.

Steal: our `classifyFailure` uses regex over critique text — upgrade to a structured signature `(plan_verification.ok, tool_error, security_decision.verdict, critique.overall, error.where)`. And split `golden.json` into held-in/held-out for the gate (see #2). Effort M, risk Low.

### 10. SkillNEO — non-elitist retention (tension with #3)
Source: https://arxiv.org/abs/2610.20926

Requiring immediate reward gains discards useful *partial* repairs (multi-edit skills need intermediate regressions). SkillNEO separates "which version to **use**" from "which versions to **keep improving**"; +17.3 pts on SkillsBench (49.1→66.4 for GPT-5.4 Mini), gains transfer to stronger models with no further editing.

Steal: our `ablate.mjs` rejects any mutant that doesn't beat baseline immediately — but `exploration.mjs` **already retains rejected records**. Formalize a "keep improving" set: rejected-but-close candidates remain in the pool for future mutation (ties to GEPA #8). **Tension:** #3 says feedback-free skill rewriting erodes; SkillNEO uses *execution feedback* (not feedback-free) and keeps low-reward versions. The reconciliation: evolution is safe only with **grounded execution feedback + retention of out-of-prior content + human review** — never feedback-free. Effort M, risk Med.

### 11–14. RSE-Bench, Hermes, A²E, RSIHub
- **RSE-Bench** (https://doi.org/10.48550/arxiv.2610.19910): noise in execution records/outcome pairing is as damaging as input noise; add record-fidelity checks to `ablate.mjs`. Effort M.
- **Hermes Self-Evolution** (https://github.com/NousResearch/hermes-agent-self-evolution): hard constraint gates (full test suite, ≤15KB, ≤500-char, +20% size cap, PR-only). Our `MAX_PATCH_CHARS=1200` + review gate already mirror this; add a **size-growth cap** to `harness.mjs`. Honest result: +20.7% avg but one held-out 0.0% — small-n honesty. Effort S.
- **A²E** (https://github.com/datamllab/a2e): harness-agnostic build→capture→score→view; **null finding: no model-harness combo wins every task type**. Validates our multi-metric `orchestration-score`. Effort M (platform).
- **RSIHub** (https://arxiv.org/abs/2610.32253): **evaluation stays outside the mutable surface**; sealed tasks excluded from adaptation feedback. Our `BLOCKED_ROLES` + frozen `eval/` already enforce this — document it as an explicit invariant. Effort M.

### 15–19. MIPROv2, Voyager, Reflexion, AlphaEvolve, BEAR
- **MIPROv2** (https://arxiv.org/abs/2406.11695): bootstrap demos from successful traces; **demos alone beat instruction-only** in most tasks. Add demo-bootstrapping to `gepa.mjs` (we currently only append instruction text). Effort M (DSPy dep — study only).
- **Voyager** (https://arxiv.org/abs/2305.16291): skill library indexed by embedding, top-k retrieval; **self-verification is the most important module (−73% without)**. Our `skills.mjs` ranks by token overlap, not embedding — a cheap upgrade is a better similarity + a self-verification step in `critic.mjs`. Effort M.
- **Reflexion** (https://arxiv.org/abs/2303.11366): bounded episodic memory (1–3 reflections) as semantic gradient; self-reflection beats episodic memory alone (+8%). Our `archivist.correct()` supersede model is compatible; add a bounded reflection buffer. Effort S.
- **AlphaEvolve** (https://arxiv.org/abs/2506.13131): evaluation cascade (cheap tests first), MAP-Elites + islands, fast+strong model ensemble. Add a cascade to `eval/run.mjs` (run cheap event checks before expensive full runs). Effort M.
- **BEAR** (https://zenodo.org/records/22909929): **priority ceilings** (evolved ≤40, safety 90–100, hard-clamped) + **mandatory-injection immunity** (evolved text can never acquire mandatory tag). This is the cleanest safety invariant for `harness.mjs`: clamp any patch's priority and forbid it from ever tagging itself mandatory. Effort M.

### 20–28. Ouroboros, AgentBench, AgentX, APEX, Langfuse, Phoenix, AgentEvolver, step-credit, WorkflowArena
- **Ouroboros** (https://arxiv.org/abs/2608.08311 ; https://ouroboros-agent.ai/benchmarks/): reviewed-commit self-modification, persistent identity, 161-day "Hope" deployment. **Critical:** all SOTA numbers are *self-reported*, prior bests never printed as numbers, and **no ablation isolates the evolution loop** from the base model — "an Opus 5 harness topping Terminal-Bench is strong on its own terms; attributing it to the evolution loop needs an ablation that is not here." Also discloses a reward-hack trial it zeroed out. Treat as hypothesis, not evidence. Effort L, risk High (hype).
- **AgentBench** (https://arxiv.org/abs/2308.03688): 8 envs; failure taxonomy (CLE/IF/IA/TLE) maps to `FAULT_TYPES`; **cost-blind** (50 rounds = 5 rounds if both finish) and contamination-prone — known weaknesses.
- **AgentX/SGPO** (https://arxiv.org/html/2606.26859v2): production recommender; **one subagent spec at a time, rest frozen, paired-replay admission** — exactly our constrained-harness philosophy; 374 ideas → 10 rollouts in 3 weeks, 8× concurrency. Effort M.
- **APEX** (https://arxiv.org/abs/2606.15363): 3-layer co-evolution (harness/principles/topology); principle distillation from success traces; 0.300→0.570 health in one run. Effort L.
- **Langfuse** (https://github.com/langfuse/langfuse, MIT core, 38k★): **Skill Management** (versioned SKILL.md, promote/rollback, skill-version→trace linkage) — the production version of what `skills.mjs` + `exploration.mjs` do manually. Pattern only. Effort M.
- **Phoenix/OpenInference** (https://arize.com/docs/phoenix, ELv2; OpenInference Apache-2.0): span replay, dataset-from-trace, experiment compare. Pattern only. Effort M.
- **AgentEvolver** (https://arxiv.org/abs/2610.11613): 8 entity families, versioned lifecycle; **distinguishes reusable-component improvement from final-task success**; documents an unsuccessful strategy. 82.08% on SWE-bench Pro. Effort L.
- **Step-credit** (TRCA https://arxiv.org/abs/2608.16156, DRACO https://arxiv.org/abs/2609.04094, FineStep): rubric-conditioned per-step advantage — the basis for **trajectory evals** that score *process*, not just outcome. Maps to span-level telemetry; future `eval/` work. Effort L (RL-adjacent).
- **WorkflowArena/ClawArena** (https://arxiv.org/abs/2611.12856, https://arxiv.org/abs/2606.31174): covered in Part 1; add transfer test + ROC/MCA to `orchestration-score.mjs`. Effort S.

---

## Rejected / hype list

- **Ouroboros "SOTA" claims** — self-reported, no independent verification, prior bests never printed as numbers, **no ablation isolating the evolution loop**, community submissions closed, one reward-hack trial zeroed. The 86.74% Terminal-Bench number is "model + harness" with the harness contribution unproven. Do not cite as evidence that self-evolution works. Source: https://ouroboros-agent.ai/benchmarks/ ; https://glonce.com/ouroboros-self-developing-agent-sets-sota-on-terminal/
- **Feedback-free skill self-evolution** (any "let the model rewrite its own skills with no task/judgment") — proven to **erode** skills −15 pts; the model drifts to its prior and drops expert content. Reject as a default. Source: https://arxiv.org/abs/2611.25534
- **Unconstrained full-harness rewrites** — overfit dev split, ~0 OOD gain, >2× token cost. Reject; use modular gated edits. Source: https://arxiv.org/abs/2611.22299
- **Exact-match LLM-judge agreement as a quality number** — inflates 33–41 pp; use chance-corrected κ. Reject raw agreement. Source: https://arxiv.org/html/2606.19544
- **pass@1 as the headline agent metric** — hides reliability; pass^8 collapses. Reject single-shot pass@1 as sufficient. Source: https://arxiv.org/abs/2406.12045
- **Vanilla OTel / OTel+GenAI as sufficient agent observability** — misses 8/14 fault types (planning, reasoning, guardrail, delegation, memory). Reject as complete. Source: https://dl.acm.org/doi/10.1145/3805760.3814931
- **"Bigger evolver = better patches"** — harness-updating is flat in capability; a frontier evolver is wasted budget. Reject. Source: https://arxiv.org/abs/2605.30621
- **AgentBench overall score without cost** — a 50-round run ties a 5-round run; contamination-prone. Reject as a sole efficiency signal. Source: https://arxiv.org/abs/2308.03688
- **Phoenix (ELv2) as a zero-dep dependency** — reject as a library; adopt OpenInference *conventions* only (Apache-2.0), keep Phoenix as an optional external UI. Source: https://arize.com/docs/phoenix
- **DSPy / LangGraph / Temporal as runtime deps** — reject for the core (zero-dep constraint); study patterns only (consistent with Part 1).

---

## Concrete next commits

1. `feat(evolution): add token/diff-size cap + runtime-activation check to ablation gate`
   - `lib/evolution/ablate.mjs`: add `maxTokens`/`maxDiffChars` params; reject mutants exceeding budget (Google Safeguard 3).
   - `lib/telemetry.mjs`: add `patch_activation` span data (did override text appear in the role prompt?).
   - Tests in `tests/ablation.test.mjs`. Sources: 2611.22299, 2605.30621.

2. `feat(eval): add pass^k reliability mode to golden runner`
   - `eval/run.mjs`: `--passk N` runs each mission N× (mock provider, deterministic), reports pass^k per mission + aggregate.
   - Add `eval/golden.json` split into `diagnosis` / `heldout` (or a `split` field) so GEPA gates on held-out only. Sources: 2406.12045, 2606.09498.

3. `feat(evolution): Pareto-frontier candidate selection in GEPA`
   - `lib/evolution/gepa.mjs`: read `exploration.mjs` records as a candidate pool; `proposePatch` samples a non-dominated parent instead of always the fallback.
   - `lib/evolution/exploration.mjs`: add `dominates()` helper over per-fixture evidence. Source: 2507.19457.

4. `feat(evolution): structured failure signature + two-split acceptance`
   - `lib/evolution/gepa.mjs` `classifyFailure`: emit `(planOk, toolErr, secVerdict, critiqueOverall, errorWhere)` signature; cluster by exact match.
   - Gate accepts only if held-in ≥0 AND held-out ≥0 AND max>0. Source: 2606.09498.

5. `feat(telemetry): OTel GenAI compatibility mapping (content capture OFF by default)`
   - `lib/telemetry.mjs`: emit `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.usage.*` alongside `kind`; map our 9 kinds to OpenInference span kinds; gate content behind `VILLAGE_TELEMETRY_CONTENT=1` (default off).
   - `tests/telemetry.test.mjs`: assert 9-kind necessity (remove one → ≥1 blind spot). Sources: OTel GenAI, OpenInference, AgentTelemetry.

6. `feat(skills): mark out-of-prior content + forbid feedback-free skill mutation`
   - `lib/skills.mjs`: add `outOfPrior` marker support (SkillDiff); `lib/evolution/harness.mjs`: assert skills are never a mutable role (already true) and add a comment-level invariant.
   - `lib/archivist.mjs`: record fidelity metric on memory writes (RSE-Bench N_Rec). Sources: 2611.25534, 2610.19910.

7. `feat(evolution): priority clamp + mandatory-injection immunity for patches`
   - `lib/evolution/harness.mjs`: clamp any patch priority ≤40; forbid patches from acquiring `mandatory` tag; safety invariants stay 90–100.
   - `tests/evolution.test.mjs`. Source: BEAR (zenodo 22909929).

8. `test(eval): LLM-judge MVVP utility (κ + AB+BA swap) for critic verdicts`
   - New `eval/judge-calibration.mjs`: Cohen's κ, position-bias |P(A)−0.5|, ≥3-run test-retest; used only if a judge is introduced. Source: 2606.19544, 2606.00093.

9. `docs(evolution): record the null-result invariants in AGENTS.md`
   - Add a "Self-evolution invariants" section: updating≠benefit; skills are read-mostly; modular gated edits only; evaluation stays outside the mutable surface; content capture off by default. Sources: 2605.30621, 2611.25534, 2611.22299, 2610.32253.