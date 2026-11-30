# Eval Cards: 18/18 green, 0/18 graded

**Status:** disclosed on `research/meta-eval`  
**Scope:** golden suite (`eval/run.mjs`, `eval/golden.json`, `lib/evaluation/golden-suite.mjs`)  
**Reproduce:** `npm run eval:card`

## Abstract

The golden suite reported **18/18 missions produced valid bounded results**. It
was telling the truth about a narrower thing than the sentence implied. The
suite asserted three SSE events (`done`, `message_end`, `budget`) and never read
the `expect` capability label on any mission. Running the suite while recording
what the agent actually did gives:

| Measure | Result |
|---|---:|
| Missions passing the suite | 18/18 |
| Missions with zero planner steps | 17/18 (94.4%) |
| Missions with zero tool calls | 17/18 (94.4%) |
| Missions with zero executed nodes | 18/18 (100%) |
| Generic `[mock] reviewed:` outputs | 18/18 (100%) |
| Critic verdicts of `accept` | 18/18 (100%) |
| Fallback briefs (`Tools run: none`) | 17/18 (94.4%) |
| Declared expectations actually checked | 0/18 (0%) |

A green suite and a working system are different claims. The suite was a
**liveness check**: it proved the SSE pipeline starts, emits phases, and closes.
It could not detect a planner that planned nothing, a critic that accepted
everything, or an answer that solved nothing.

## Why this happens

Two design choices compound:

1. **Envelope assertions.** The pass condition is the presence of events, not a
   property of the output. An empty plan still produces `planner_raw`, `brief`,
   `critique`, and `done`, so the envelope is intact.
2. **Dead expectations.** `eval/golden.json` carries an `expect` label
   (`calculator`, `writing`, `planning`, ...) for every mission. Nothing reads
   it. The labels look like a capability matrix but function as comments.

The mock provider makes the gap visible rather than causing it. It is a
transport stub: it returns `{"steps":[]}` for most planner prompts and
`[mock] reviewed: "..."` for reviews. That is a reasonable stub for a smoke
test. It is not a capability baseline, and the suite should not imply one.

## The Eval Card

An **Eval Card** is a machine-readable disclosure derived from the same traces
the eval runs. It separates what was asserted from what the candidate did:

```json
{
  "schema": "agent-village/eval-card@1",
  "suite": "golden",
  "provider": "mock",
  "fixtureCount": 18,
  "assertions": {
    "liveness": { "checked": true, "passed": 18, "total": 18 },
    "outcome": {
      "checked": false,
      "reason": "golden.json \"expect\" labels are not asserted; no output rubric is applied"
    },
    "declaredExpectations": { "checked": 0, "total": 18 }
  },
  "behavior": {
    "zeroStepRate": 0.944,
    "zeroToolRate": 0.944,
    "genericReviewRate": 1,
    "criticAcceptRate": 1,
    "fallbackBriefRate": 0.944
  },
  "verdict": "LIVENESS_ONLY"
}
```

`npm run eval:card` writes `reports/eval-card.json` and `reports/eval-card.md`.
The verdict is `LIVENESS_ONLY` until both conditions hold:

- the suite applies an outcome rubric, and
- every declared expectation is checked by that rubric.

A caller that has such a rubric passes
`outcome: { checked: true, passed, checkedExpectations }` to `summarizeGolden`;
the verdict becomes `OUTCOME_GRADED` only when `checkedExpectations` equals the
number of cases. The CLI does not yet supply a rubric, so today's card is
honestly `LIVENESS_ONLY`. If the SSE contract breaks, the verdict is `BROKEN`.
Because every field is derived from the same trace, the card cannot claim more
than the run supports.

## What changed

- The golden runner now shares one trace parser with the card
  (`lib/evaluation/golden-suite.mjs`), so the card and the suite cannot drift.
- The final line no longer says "produced valid bounded results". It says
  "completed the SSE contract (liveness only; outcome not graded)".
- `npm run verify` includes `npm run eval:card`, so every build publishes the
  disclosure. The build still passes: a liveness check is allowed to be a
  liveness check. It is not allowed to pretend to be an outcome eval.
- The card is a regression target. If someone adds outcome grading, the card
  flips to `OUTCOME_GRADED`; if the mock is replaced by a real provider, the
  zero-work rates move and the card shows it.

## What this does not prove

The card does **not** say the system is bad. It says this suite does not measure
whether the system is good. The mock provider is intentionally offline and
generic; a real provider would produce different behavior, but the suite's
assertions would still be envelope-only.

The next step is a real outcome rubric per declared expectation, for example:

- `calculator` — the run must contain a calculator step whose result matches an
  independently computed answer;
- `code` — the brief must contain a runnable artifact or a test plan with
  acceptance criteria;
- `planning` — the plan must expose ordered steps, owners, and a risk section.

That is a larger change than a bug fix. The Eval Card makes the gap legible
first, which is the precondition for closing it honestly.

## Files

- `lib/evaluation/golden-suite.mjs` — trace parser, suite runner, Eval Card.
- `scripts/eval-card.mjs` — writes and prints the card.
- `eval/run.mjs` — uses the shared runner and stops overclaiming.
- `tests/eval-card.test.mjs` — parser, card rates, broken-contract verdict.
- `docs/research/EVAL_SILENCE_LOOPHOLE.md` — the companion finding in the
  safety scoreboard.
