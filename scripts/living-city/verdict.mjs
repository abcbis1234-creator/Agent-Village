#!/usr/bin/env node
// Phase 0 verdict writer. The only writer of verdict events.
//
// PASS iff mean(candidate) - mean(baseline) > 2 * pooled SD, using the last
// fitness event for each (gen, seed). After generation 5, if no generation has
// passed, the outcome is PAUSE.

import {
  appendEvents,
  latestEvent,
  readLedger,
  verifyLedger,
} from '../../lib/living-city/ledger.mjs';
import {
  intArg,
  listArg,
  livingCityPaths,
  parseArgs,
  printJson,
  runCli,
} from '../../lib/living-city/cli.mjs';
import {
  BASELINE_GEN,
  DEFAULT_SEEDS,
  KILL_GENERATION,
  canonicalFitness,
  evaluateVerdict,
  fitnessForSeeds,
  verdictHistory,
} from '../../lib/living-city/verdict.mjs';

function requireCompleteHuman(fitness, gen, seed) {
  if (fitness.human?.status !== 'complete' || fitness.human.samples !== 5) {
    throw new Error(
      `gen ${gen} seed ${seed} needs five human ratings before a verdict; ` +
        `record them in ratings/gen${gen}.json and re-score`,
    );
  }
}

runCli(async () => {
  const args = parseArgs();
  const gen = intArg(args, 'gen', { required: true, min: 1 });
  const baselineGen = intArg(args, 'baseline', { fallback: BASELINE_GEN, min: 0 });
  if (baselineGen >= gen) throw new Error('--baseline must be earlier than --gen');
  const seeds = listArg(args, 'seeds', [...DEFAULT_SEEDS]);
  if (seeds.length !== 3) throw new Error('--seeds must contain exactly three seeds');
  const paths = livingCityPaths(args);

  const { events, head } = await readLedger({
    ledgerPath: paths.ledgerPath,
    headPath: paths.headPath,
  });
  const check = verifyLedger(events, { head: events.length ? head : head ?? null });
  if (!check.ok) throw new Error(`ledger verification failed: ${check.errors[0]}`);

  const ended = new Set(
    events
      .filter((event) => event.type === 'run_ended')
      .map((event) => `${event.gen}:${event.seed}`),
  );
  for (const generation of [baselineGen, gen]) {
    for (const seed of seeds) {
      if (!ended.has(`${generation}:${seed}`)) {
        throw new Error(`gen ${generation} seed ${seed} is not finalized; run finalize first`);
      }
    }
  }

  const latest = canonicalFitness(events);
  const baselineEvents = fitnessForSeeds(latest, baselineGen, seeds);
  const candidateEvents = fitnessForSeeds(latest, gen, seeds);
  for (const event of baselineEvents) requireCompleteHuman(event, baselineGen, event.seed);
  for (const event of candidateEvents) requireCompleteHuman(event, gen, event.seed);

  const prior = [];
  for (let generation = 1; generation < gen; generation += 1) {
    const recorded = verdictHistory(events).find((verdict) => verdict.gen === generation);
    if (recorded) {
      prior.push(recorded.outcome);
      continue;
    }
    try {
      const baseline = fitnessForSeeds(latest, baselineGen, seeds);
      const candidate = fitnessForSeeds(latest, generation, seeds);
      const complete = [...baseline, ...candidate].every(
        (event) => event.human?.status === 'complete' && event.human.samples === 5,
      );
      if (!complete) {
        prior.push('INCOMPLETE');
        continue;
      }
      const evaluation = evaluateVerdict({
        baseline: baseline.map((event) => event.fitness),
        candidate: candidate.map((event) => event.fitness),
        baselineGen,
        gen: generation,
        priorOutcomes: prior,
      });
      prior.push(evaluation.outcome);
    } catch {
      prior.push('INCOMPLETE');
    }
  }

  const evaluation = evaluateVerdict({
    baseline: baselineEvents.map((event) => event.fitness),
    candidate: candidateEvents.map((event) => event.fitness),
    baselineGen,
    gen,
    priorOutcomes: prior,
  });

  const existing = latestEvent(events, 'verdict', (event) => event.gen === gen);
  if (existing) {
    const same =
      existing.outcome === evaluation.outcome &&
      Math.abs(existing.lift - evaluation.lift) < 1e-9;
    if (!same) {
      throw new Error(
        `gen ${gen} already has a different verdict (${existing.outcome}); refusing to rewrite history`,
      );
    }
    printJson({
      gen,
      baselineGen,
      alreadyIssued: true,
      outcome: existing.outcome,
      lift: existing.lift,
      pooledSd: existing.pooledSd,
      threshold: existing.threshold,
      head,
    });
    return;
  }

  const verdictEvent = {
    type: 'verdict',
    writer: 'verdict',
    gen,
    baselineGen,
    outcome: evaluation.outcome,
    lift: evaluation.lift,
    pooledSd: evaluation.pooledSd,
    threshold: evaluation.threshold,
    baseline: evaluation.baseline,
    candidate: evaluation.candidate,
    seeds,
    fitnessEventIds: [...baselineEvents, ...candidateEvents].map((event) => event.id),
    prior: prior.map((outcome, index) => ({ gen: index + 1, outcome })),
    kill: {
      generation: KILL_GENERATION,
      triggered: evaluation.outcome === 'PAUSE',
    },
  };

  const result = await appendEvents({
    ledgerPath: paths.ledgerPath,
    headPath: paths.headPath,
    writer: 'verdict',
    events: [verdictEvent],
  });

  printJson({
    gen,
    baselineGen,
    outcome: evaluation.outcome,
    lift: Number(evaluation.lift.toFixed(6)),
    pooledSd: Number(evaluation.pooledSd.toFixed(6)),
    threshold: Number(evaluation.threshold.toFixed(6)),
    baselineMean: Number(evaluation.baseline.mean.toFixed(6)),
    candidateMean: Number(evaluation.candidate.mean.toFixed(6)),
    seeds,
    appended: result.appended,
    head: result.head,
  });
});
