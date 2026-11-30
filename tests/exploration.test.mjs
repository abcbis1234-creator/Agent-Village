import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  emptyExploration, loadExploration, appendExplorationRecord, updateExplorationRecord,
  buildHarnessEvolutionRecord, normalizeAblation, ablationVerdict, explorationSummary,
} from '../lib/evolution/exploration.mjs';

function tmpFile(dir) { return join(dir, 'exploration-graph.json'); }

test('exploration graph records accepted, rejected, and superseded outcomes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-explore-'));
  const file = tmpFile(dir);
  const a = buildHarnessEvolutionRecord({ changeId: 'a1', targetRole: 'planner', hypothesis: 'h1', status: 'pending_review' });
  const b = buildHarnessEvolutionRecord({ changeId: 'b1', targetRole: 'planner', hypothesis: 'h2', status: 'rejected' });
  await appendExplorationRecord(a, file);
  await appendExplorationRecord(b, file);
  await updateExplorationRecord('a1', { status: 'superseded' }, file);
  const state = await loadExploration(file);
  const sum = explorationSummary(state);
  assert.equal(sum.total, 2);
  assert.equal(sum.byStatus.superseded, 1);
  assert.equal(sum.byStatus.rejected, 1);
});

test('ablation verdict rejects missing controls and noise-floor failures', () => {
  const bad = ablationVerdict({ baseline: 0.6, matched: 0.62, length_control: 0.63, leave_one_out: 0.61, noise_band: 0.04 });
  assert.equal(bad.pass, false);
  assert.ok(bad.reasons.includes('fails_length_control'));
  assert.ok(bad.reasons.includes('within_noise_band'));

  const good = ablationVerdict({ baseline: 0.6, matched: 0.75, length_control: 0.61, leave_one_out: 0.60, noise_band: 0.04 });
  assert.equal(good.pass, true);
  assert.equal(good.reasons.length, 0);
});

test('normalizeAblation handles camelCase and computes derived fields', () => {
  const n = normalizeAblation({ baseline: 0.5, matched: 0.7, lengthControl: 0.52, leaveOneOut: 0.5, noiseBand: 0.05 });
  assert.equal(n.length_control, 0.52);
  assert.equal(n.leave_one_out, 0.5);
  assert.equal(n.delta, 0.19999999999999996);
  assert.ok(n.delta_over_noise > 2);
});

test('empty exploration file loads cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-explore-'));
  const state = await loadExploration(tmpFile(dir));
  assert.deepEqual(state, emptyExploration());
});
