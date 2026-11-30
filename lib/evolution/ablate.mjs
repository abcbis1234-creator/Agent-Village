// Ablation arm for harness evolution.
// Every proposed harness change is tested against:
//   1. baseline — current active harness (no change)
//   2. mutant   — the proposed patch
//   3. matched  — N length-matched irrelevant variants (scrambled text, same length)
//   4. leave_one_out — active harness minus one patch (when patches exist)
// A change passes only if the mutant beats the matched variant by more than
// the noise band AND exceeds the minimum delta. This guards against
// configuration-layer changes that look like gains but are just length or
// noise (Law 1 of the Five Laws).

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../store.mjs';
import { orchestrate } from '../orchestrator.mjs';
import {
  HARNESS_ROLES, MAX_PATCH_CHARS, loadHarness, saveHarness, harnessFile,
} from './harness.mjs';

export const MIN_DELTA = 0.02;
export const NOISE_MULTIPLIER = 2;
export const DEFAULT_MATCHED_VARIANTS = 5;

function mean(values) {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function variance(values) {
  if (values.length < 2) return 0;
  const m = mean(values);
  return values.reduce((a, b) => a + (b - m) ** 2, 0) / (values.length - 1);
}

// Produce a length-matched irrelevant variant by scrambling characters. This
// preserves length (and therefore token budget) while destroying semantic
// content, so any gain from the matched variant must come from length alone,
// not from the patch's actual instruction.
function scrambleText(text) {
  const chars = text.split('');
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function generateMatchedVariant(mutantText) {
  return scrambleText(mutantText);
}

async function evaluateWithHarness({ fixtures, harnessText, evaluate, provider }) {
  const scores = [];
  for (const fixture of fixtures) {
    scores.push(Number(await evaluate({ fixture, harness: harnessText, provider })) || 0);
  }
  return scores;
}

export async function runAblation({
  fixtures,
  mutantText,
  activePatches = [],
  evaluate,
  provider = 'mock',
  matchedVariants = DEFAULT_MATCHED_VARIANTS,
} = {}) {
  if (!fixtures || !fixtures.length) {
    throw new Error('fixtures are required for ablation');
  }
  if (!evaluate) {
    throw new Error('evaluate is required for ablation');
  }

  // 1. baseline — current active harness (empty text = no patch)
  const baselineScores = await evaluateWithHarness({ fixtures, harnessText: '', evaluate, provider });

  // 2. mutant — the proposed patch
  const mutantScores = await evaluateWithHarness({ fixtures, harnessText: mutantText, evaluate, provider });

  // 3. matched — N length-matched irrelevant variants for the noise band
  const matchedResults = [];
  for (let i = 0; i < matchedVariants; i += 1) {
    const matched = generateMatchedVariant(mutantText);
    const matchedScores = await evaluateWithHarness({ fixtures, harnessText: matched, evaluate, provider });
    matchedResults.push({ id: i, matched, scores: matchedScores });
  }

  const baselineMean = mean(baselineScores);
  const mutantMean = mean(mutantScores);
  const mutantDelta = mutantMean - baselineMean;

  const matchedMeans = matchedResults.map((r) => mean(r.scores));
  const matchedMean = mean(matchedMeans);
  const matchedDelta = matchedMean - baselineMean;

  // Noise band: 2-sigma of matched variant deltas around baseline.
  const matchedDeltas = matchedResults.map((r) => mean(r.scores) - baselineMean);
  const matchedVarianceVal = variance(matchedDeltas);
  const noiseBand = Math.sqrt(matchedVarianceVal) * NOISE_MULTIPLIER;

  // 4. leave_one_out — remove one active patch, if any exist
  let leaveOneOutMean = null;
  let leaveOneOutDelta = null;
  if (activePatches.length > 0) {
    // Leave out the most recently created active patch.
    const toRemove = activePatches[activePatches.length - 1].id;
    const remaining = activePatches.filter((p) => p.id !== toRemove);
    const leaveOneOutText = remaining
      .map((p) => `\n\nHarness patch ${p.id.slice(0, 8)} (${p.kind}): ${p.text}`)
      .join('');
    const leaveOneOutScores = await evaluateWithHarness({
      fixtures, harnessText: leaveOneOutText, evaluate, provider,
    });
    leaveOneOutMean = mean(leaveOneOutScores);
    leaveOneOutDelta = leaveOneOutMean - baselineMean;
  }

  const deltaOverNoise = noiseBand > 0 ? Number((mutantDelta / noiseBand).toFixed(3)) : 0;

  // Pass: mutant beats matched by more than the noise band, and exceeds MIN_DELTA.
  const passed = mutantDelta > matchedDelta + noiseBand && mutantDelta >= MIN_DELTA;

  return {
    id: randomUUID(),
    baseline: Number(baselineMean.toFixed(4)),
    mutant: Number(mutantMean.toFixed(4)),
    matched: Number(matchedMean.toFixed(4)),
    delta: Number(mutantDelta.toFixed(4)),
    matchedDelta: Number(matchedDelta.toFixed(4)),
    leaveOneOut: leaveOneOutMean ? Number(leaveOneOutMean.toFixed(4)) : null,
    leaveOneOutDelta: leaveOneOutDelta ? Number(leaveOneOutDelta.toFixed(4)) : null,
    noiseBand: Number(noiseBand.toFixed(4)),
    deltaOverNoise,
    passed,
    matchedVariants: matchedResults.map((r) => ({
      id: r.id,
      mean: Number(mean(r.scores).toFixed(4)),
      delta: Number((mean(r.scores) - baselineMean).toFixed(4)),
    })),
  };
}

export function ablationSummary(ablation) {
  return {
    passed: ablation.passed,
    delta: ablation.delta,
    matchedDelta: ablation.matchedDelta,
    noiseBand: ablation.noiseBand,
    deltaOverNoise: ablation.deltaOverNoise,
    leaveOneOutDelta: ablation.leaveOneOutDelta,
    reason: ablation.passed
      ? 'mutant exceeds matched + noise band'
      : ablation.delta < ablation.matchedDelta + ablation.noiseBand
        ? 'mutant does not exceed matched + noise band'
        : 'mutant delta below minimum threshold',
  };
}
