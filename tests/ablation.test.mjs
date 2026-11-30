import test from 'node:test';
import assert from 'node:assert/strict';
import { runAblation, ablationSummary } from '../lib/evolution/ablate.mjs';

test('ablation passes when mutant beats baseline, matched control, and noise band', async () => {
  const fixtures = [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }];
  const evaluate = async ({ harness }) => {
    if (harness.includes('GOOD')) return 1;
    if (harness === '') return 0.2;
    return 0.25; // scrambled matched controls
  };
  const r = await runAblation({ fixtures, mutantText: 'GOOD instruction', evaluate, matchedVariants: 3 });
  assert.equal(r.passed, true);
  assert.ok(r.delta >= 0.02);
  assert.ok(r.delta > r.matchedDelta + r.noiseBand);
  assert.equal(ablationSummary(r).passed, true);
});

test('ablation fails when mutant does not beat length-matched control', async () => {
  const fixtures = [{ id: 'f1' }, { id: 'f2' }];
  const evaluate = async () => 0.5; // everything same
  const r = await runAblation({ fixtures, mutantText: 'same length content', evaluate, matchedVariants: 3 });
  assert.equal(r.passed, false);
  assert.match(ablationSummary(r).reason, /noise band|minimum threshold/);
});

test('ablation fails when delta is below minimum threshold', async () => {
  const fixtures = [{ id: 'f1' }, { id: 'f2' }];
  const evaluate = async ({ harness }) => harness.includes('GOOD') ? 0.21 : 0.2;
  const r = await runAblation({ fixtures, mutantText: 'GOOD tiny', evaluate, matchedVariants: 3 });
  assert.equal(r.passed, false);
});
