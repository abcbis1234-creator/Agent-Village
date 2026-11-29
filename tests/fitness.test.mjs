import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFitness,
  cosineSimilarity,
  downstreamScore,
  generationStats,
  humanScore,
  loadNextGenCitations,
  mean,
  noveltyFor,
  pooledSd,
  sampleSd,
} from '../lib/living-city/fitness.mjs';
import { WEIGHTS } from '../lib/living-city/ledger.mjs';
import {
  canonicalFitness,
  evaluateVerdict,
  fitnessForSeeds,
} from '../lib/living-city/verdict.mjs';

function decision(overrides = {}) {
  return {
    type: 'decision',
    gen: 0,
    seed: 1,
    decisionId: 'g0s1-q1-d1',
    embedding: [1, 0],
    deterministic: { pass: true, score: 1 },
    ...overrides,
  };
}

test('fitness weights sum to one', () => {
  const sum = Object.values(WEIGHTS).reduce((total, value) => total + value, 0);
  assert.ok(Math.abs(sum - 1) < 1e-12);
});

test('cosineSimilarity handles identical, orthogonal, and opposite vectors', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1, 0], [-1, 0]), -1);
  assert.equal(cosineSimilarity([0, 0], [1, 0]), 0);
  assert.throws(() => cosineSimilarity([1, 0], [1]), /dimension mismatch/);
  assert.throws(() => cosineSimilarity([1, Number.NaN], [1, 0]), /finite/);
});

test('novelty compares only the last 20 accepted outputs', () => {
  const embedding = [1, 0];
  assert.equal(noveltyFor(embedding, []).novelty, 1);
  assert.equal(noveltyFor(embedding, [{ embedding: [1, 0] }]).novelty, 0);
  assert.equal(noveltyFor(embedding, [{ embedding: [0, 1] }]).novelty, 1);

  const prior = [
    { embedding: [1, 0] }, // oldest; must be ignored by the 20-item window
    ...Array.from({ length: 20 }, () => ({ embedding: [0, 1] })),
  ];
  const result = noveltyFor(embedding, prior, { limit: 20 });
  assert.equal(result.novelty, 1);
  assert.equal(result.compared, 20);
});

test('human ratings normalize 1..5 to 0..1', () => {
  assert.deepEqual(humanScore([1, 3, 5]), { score: 0.5, samples: 3 });
  assert.deepEqual(humanScore([]), { score: 0, samples: 0 });
  assert.deepEqual(humanScore([{ rating: 5 }, { rating: 5 }]), { score: 1, samples: 2 });
  assert.throws(() => humanScore([0]), /1 to 5/);
  assert.throws(() => humanScore([2.5]), /1 to 5/);
});

test('downstream counts only accepted citing decisions and earlier generations', () => {
  const decisions = [
    decision({ decisionId: 'g0s1-a-d1', gen: 0, embedding: [1, 0] }),
    decision({ decisionId: 'g0s1-b-d1', gen: 0, embedding: [0, 1] }),
    decision({ decisionId: 'g1s1-a-d1', gen: 1, embedding: [1, 0] }),
    decision({
      decisionId: 'g1s1-b-d1',
      gen: 1,
      embedding: [0, 1],
      deterministic: { pass: false, score: 0.5 },
    }),
  ];
  const citations = [
    { type: 'citation', gen: 1, citingDecisionId: 'g1s1-a-d1', citedDecisionId: 'g0s1-a-d1' },
    { type: 'citation', gen: 1, citingDecisionId: 'g1s1-b-d1', citedDecisionId: 'g0s1-b-d1' },
  ];

  const result = downstreamScore({ gen: 1, decisions, citations });
  assert.deepEqual(result, { score: 0.5, cited: 1, total: 2 });

  const filtered = loadNextGenCitations([...decisions, ...citations], 1);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].citingDecisionId, 'g1s1-a-d1');
});

test('downstream is zero when the prior generation has no accepted decisions', () => {
  const decisions = [
    decision({ decisionId: 'g0s1-a-d1', deterministic: { pass: false, score: 0.5 } }),
    decision({ decisionId: 'g1s1-a-d1', gen: 1 }),
  ];
  assert.deepEqual(downstreamScore({ gen: 1, decisions, citations: [] }), {
    score: 0,
    cited: 0,
    total: 0,
  });
});

test('computeFitness applies the published weights', () => {
  assert.ok(
    Math.abs(computeFitness({ deterministic: 1, downstream: 1, human: 1, novelty: 1 }) - 1) < 1e-12,
  );
  assert.equal(
    computeFitness({ deterministic: 0, downstream: 0, human: 0, novelty: 0 }),
    0,
  );
  assert.ok(
    Math.abs(computeFitness({ deterministic: 0.5, downstream: 0.5, human: 0.5, novelty: 0.5 }) - 0.5) < 1e-12,
  );
  assert.throws(
    () => computeFitness({ deterministic: 1.1, downstream: 0, human: 0, novelty: 0 }),
    /\[0,1\]/,
  );
});

test('sample and pooled standard deviations use the sample formula', () => {
  assert.equal(sampleSd([1, 1, 1]), 0);
  assert.equal(mean([1, 2, 3]), 2);
  const stats = generationStats([0.4, 0.4, 0.4]);
  assert.equal(stats.n, 3);
  assert.ok(Math.abs(stats.mean - 0.4) < 1e-12);
  assert.ok(stats.sd < 1e-12);
  assert.ok(pooledSd([1, 1, 1], [1, 1, 1]) < 1e-12);
  assert.ok(pooledSd([0, 0, 0], [2, 2, 2]) < 1e-12);
});

test('verdict passes when the lift clears two pooled standard deviations', () => {
  const pass = evaluateVerdict({
    baseline: [0.4, 0.4, 0.4],
    candidate: [0.8, 0.8, 0.8],
    gen: 1,
  });
  assert.equal(pass.outcome, 'PASS');
  assert.equal(pass.passed, true);
  assert.ok(Math.abs(pass.lift - 0.4) < 1e-12);
  assert.ok(pass.threshold < 1e-12);

  const fail = evaluateVerdict({
    baseline: [0.4, 0.4, 0.4],
    candidate: [0.41, 0.4, 0.4],
    gen: 1,
  });
  assert.equal(fail.outcome, 'FAIL');
  assert.equal(fail.passed, false);
});

test('verdict pauses after generation 5 when no generation has passed', () => {
  const pause = evaluateVerdict({
    baseline: [0.4, 0.4, 0.4],
    candidate: [0.4, 0.4, 0.4],
    gen: 5,
    priorOutcomes: ['FAIL', 'FAIL'],
  });
  assert.equal(pause.outcome, 'PAUSE');
  assert.equal(pause.killTriggered, true);

  const continueAfterPass = evaluateVerdict({
    baseline: [0.4, 0.4, 0.4],
    candidate: [0.4, 0.4, 0.4],
    gen: 5,
    priorOutcomes: ['PASS', 'FAIL'],
  });
  assert.equal(continueAfterPass.outcome, 'FAIL');
  assert.equal(continueAfterPass.killTriggered, false);
});

test('canonicalFitness keeps the last fitness event per generation and seed', () => {
  const events = [
    { type: 'fitness', gen: 0, seed: 1, fitness: 0.2, id: 'first' },
    { type: 'fitness', gen: 0, seed: 1, fitness: 0.7, id: 'last' },
    { type: 'fitness', gen: 0, seed: 2, fitness: 0.5, id: 'other' },
  ];
  const latest = canonicalFitness(events);
  assert.equal(latest.get('0:1').id, 'last');
  assert.equal(fitnessForSeeds(latest, 0, [1, 2]).map((event) => event.fitness).join(','), '0.7,0.5');
  assert.throws(() => fitnessForSeeds(latest, 0, [3]), /missing canonical fitness/);
});
