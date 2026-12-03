# Dependency-Aware Belief Revision

**Status:** implemented in `lib/archivist.mjs`; `npm run memory:audit`.
**Scope:** the Archivist / memory layer. Zero dependencies. No LLM in the retrieval path.

## The finding

A temporal-belief-reconstruction benchmark (395 scenarios, 16 system configurations
including Graphiti, Mem0, no-LLM controls, and a reference oracle) found that every
base system scored **0/29 on cascading staleness** under its standard query
interface. The failure is not on the answer — most systems return the right
surviving claim — it is on **epistemic status**: none of them flag that the claim
now rests on a superseded premise.

A query-time walk over declared `derived_from` links closes the gap on every
storage substrate tested, with no LLM in retrieval. A separate dependency-aware
state-revision study quantifies why: a flat vector store has a ~73.5%
under-invalidation rate (three in four stale memories are served as current).
Cascade revision reduces that, at a real cost in work; the trade is a benchmark
question, not an intuition. A related caution: over-invalidation (marking a valid
memory stale) and under-invalidation (serving a stale memory) are both failures;
only the second produces silent wrongness.

## What this repo does

A belief is **not** stale just because it is old, and not stale just because a
different memory exists. A belief is stale when a fact it **declared it rests on**
is no longer current.

Every memory record carries `derivedFrom: string[]`, explicit memory-id edges to
the beliefs it was derived from, plus `contentUpdatedAt`. `record` also converts
legacy `provenance` entries that resolve to real memory ids into `derivedFrom`
edges; run ids are not beliefs and are ignored. Recording the same belief twice
merges edges instead of discarding the new supports. Corrections and promotions
store the **replacing record's id** in `supersededBy`, and the replacement is not
itself stale because its ancestor is superseded by it. Legacy markers
(`corrected`, `promoted`) are recognized for old stores, but only for the actual
replacement record.

`buildDependencyIndex(memories)` is a deterministic, recursive walk. A memory is
`stale` when any of the following holds transitively:

| Reason | Meaning |
|---|---|
| `superseded` | an ancestor is superseded by another record |
| `revised_after_derivation` | an ancestor's `contentUpdatedAt` is later than this memory's content time |
| `missing_ancestor` | an explicitly declared `derivedFrom` id is absent |
| `missing_memory` | the memory itself is absent |
| `dependency_cycle` | a cycle in `derivedFrom` edges |

Stale beliefs are **flagged, not silently deleted or hidden**. `retrieve`,
`list`, `get`, `exportMemory`, and `stats` return `stale` + `staleReasons`, and
`stats().staleBeliefs` counts active stale beliefs. The orchestrator's
`memory_packet` carries `stale` + `staleReasons`, marks stale recalls in the
Planner prompt, and surfaces `(N stale)` in the UI. The goal is to stop the
system silently relying on a superseded premise, not to hide the evidence.

`update` invalidates descendants only when **text** changes. Editing `tags` or
`importance` changes metadata, not the premise a derived belief rests on.
`correct` and `forget` invalidate explicitly-derived descendants. A correction
is the replacement, not a stale descendant of its target. Consolidation
promotion and duplicate-merging set `supersededBy` to a real replacement id and
do not self-stale.

## Verification

- `tests/memory-dependency.test.mjs` — 10 scenarios against a real `Store`.
- `npm run memory:audit` — `scripts/memory-audit.mjs`, a deterministic **9/9**
  scenario matrix, no LLM, no network. Wired into `npm run verify`.
- Backward compatibility: legacy records with no `derivedFrom` still retrieve;
  a run id in `provenance` is not a missing ancestor; legacy `corrected` /
  `promoted` markers are recognized for the actual replacement record.

## Honest limits

- This is **syntactic** epistemic status, not semantic truth. A stale flag
  means a premise changed; it does not mean the surviving belief is wrong.
- `derivedFrom` is only as good as what writers declare. A belief recorded with
  no edges cannot be tracked. The reflection path passes `supports` through as
  `derivedFrom`, and orchestrator run notes use run-id provenance that is
  deliberately not a belief edge.
- We implement **query-time flagging**, not full CUPMem-style cascade revision.
  The benchmark reports a ~30x cost increase for cascade revision; here the cost
  is a bounded graph walk per query. If a user needs every descendant's text
  rewritten, that is a separate, opt-in `consolidate` step.
- Legacy stores are best-effort. Records written before `derivedFrom` used a
  non-id `supersededBy` marker can only be recognized when the replacement
  record is identifiable by its `correction` / `promoted` tag and points back.
- We do not solve **memory integrity / tamper evidence**. `agmi`-style storage
  edits are a separate gap; see the repo's backlog. This layer assumes the
  store it reads is the store that was written.
- Timestamps use `Date.now()`. Same-millisecond create + update may not set
  `revised_after_derivation`; the `superseded` reason still applies for
  corrections. Tests and the audit use a small delay.

## References

- *Can Agentic Memory Track Changing Beliefs? A Benchmark for Temporal Belief
  Reconstruction.* Cascading-staleness result (0/29; 383–388/395 after a
  `derived_from` walk); indexed-scan vs. natural-language retrieval gap.
- *A State Change Is Local, Its Consequences Are Not: Dependency-Aware State
  Revision for Long-Term Agent Memory.* Under-/over-invalidation rates; cascade
  revision; CUPMem; ~30x cost.
- MemWeaver / MemDTG: temporally grounded memory and evidence admission.
- Agent Village existing memory-write guard and correction-supersedes design in
  `lib/archivist.mjs`.
