// PASS / FAIL / PAUSE rules for the Living City scoreboard.
//
// Rule: 3 seeds per generation. PASS iff
//   mean(gen N) - mean(gen 0) > 2 * pooled SD
// where pooled SD is the sample-SD pooled across both generations.
//
// Kill criterion: after generation 5, if no generation has produced a PASS,
// the outcome is PAUSE.

import { generationStats, pooledSd } from './fitness.mjs';

export const BASELINE_GEN = 0;
export const KILL_GENERATION = 5;
export const PASS_MULTIPLIER = 2;
export const DEFAULT_SEEDS = Object.freeze([1, 2, 3]);

export function canonicalFitness(events) {
  const latest = new Map();
  for (const event of events) {
    if (event.type !== 'fitness') continue;
    latest.set(`${event.gen}:${event.seed}`, event);
  }
  return latest;
}

export function fitnessForSeeds(latest, gen, seeds) {
  return seeds.map((seed) => {
    const event = latest.get(`${gen}:${seed}`);
    if (!event) throw new Error(`missing canonical fitness for gen ${gen} seed ${seed}`);
    return event;
  });
}

export function evaluateVerdict({
  baseline,
  candidate,
  baselineGen = BASELINE_GEN,
  gen,
  priorOutcomes = [],
}) {
  if (!Array.isArray(baseline) || !Array.isArray(candidate)) {
    throw new TypeError('baseline and candidate must be arrays of fitness values');
  }
  if (baseline.length < 2 || candidate.length < 2) {
    throw new RangeError('at least two seeds are required in each generation');
  }
  if (baseline.length !== candidate.length) {
    throw new RangeError('baseline and candidate must use the same number of seeds');
  }

  const baselineStats = generationStats(baseline);
  const candidateStats = generationStats(candidate);
  const lift = candidateStats.mean - baselineStats.mean;
  const sd = pooledSd(baseline, candidate);
  const threshold = PASS_MULTIPLIER * sd;
  const passed = lift > threshold;

  const alreadyPassed = priorOutcomes.some((outcome) => outcome === 'PASS');
  const killTriggered = !passed && gen >= KILL_GENERATION && !alreadyPassed;
  const outcome = passed ? 'PASS' : killTriggered ? 'PAUSE' : 'FAIL';

  return {
    outcome,
    lift,
    pooledSd: sd,
    threshold,
    baselineGen,
    gen,
    baseline: baselineStats,
    candidate: candidateStats,
    passed,
    killTriggered,
  };
}

export function verdictHistory(events) {
  const latest = new Map();
  for (const event of events) {
    if (event.type === 'verdict') latest.set(event.gen, event);
  }
  return [...latest.values()].sort((a, b) => a.gen - b.gen);
}
