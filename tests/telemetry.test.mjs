import test from 'node:test';
import assert from 'node:assert/strict';
import { Telemetry, SPAN_KINDS, FAULT_TYPES, FAULT_SPAN_MAP } from '../lib/telemetry.mjs';
import {
  leastPrivilegePrecision, modalityRouting, delegationQuality,
  orchestrationScore, generationScore,
} from '../lib/orchestration-score.mjs';

test('telemetry records spans and reports detectable faults', () => {
  const t = new Telemetry('run-1');
  t.span('planning', { depth: 3 });
  t.span('reasoning', { phase: 'scout' });
  t.span('safety', { verdict: 'allow' });
  t.span('tool', { tool: 'calculator' });
  const summary = t.summary();
  assert.equal(summary.totalSpans, 4);
  assert.deepEqual(summary.kindsPresent.sort(), ['planning', 'reasoning', 'safety', 'tool']);
  // plan_incomplete needs only planning -> detectable.
  assert.ok(summary.detectableFaults.includes('plan_incomplete'));
  // synthesis_hallucination needs synthesis + reasoning -> not detectable.
  assert.ok(!summary.detectableFaults.includes('synthesis_hallucination'));
  assert.ok(summary.blindSpots.some((b) => b.fault === 'synthesis_hallucination'));
});

test('telemetry defines nine spans and fourteen faults', () => {
  assert.equal(SPAN_KINDS.length, 9);
  assert.equal(FAULT_TYPES.length, 14);
  for (const f of FAULT_TYPES) assert.ok(FAULT_SPAN_MAP[f].length >= 1);
});

test('leastPrivilegePrecision penalizes over-scoped args', () => {
  const calls = [
    { args: { expression: '2+2' }, requiredArgs: ['expression'], optionalArgs: [], inIntent: true },
    { args: { expression: '2+2', bogus: 1 }, requiredArgs: ['expression'], optionalArgs: [], inIntent: true },
  ];
  assert.equal(leastPrivilegePrecision(calls), 0.5);
  assert.equal(leastPrivilegePrecision([]), 1);
});

test('modalityRouting rewards cheapest capable tier', () => {
  assert.equal(modalityRouting({ chosenTier: 'local', requiredTier: 'local' }), 1);
  assert.equal(modalityRouting({ chosenTier: 'paid', requiredTier: 'local' }) < 1, true);
  assert.equal(modalityRouting({}), 0);
});

test('delegationQuality penalizes loops and workspace grants', () => {
  const delegations = [
    { depth: 1, loop: false, privilegeGranted: 'scoped' },
    { depth: 5, loop: false, privilegeGranted: 'scoped' },
    { depth: 1, loop: true, privilegeGranted: 'scoped' },
    { depth: 1, loop: false, privilegeGranted: 'workspace' },
  ];
  assert.equal(delegationQuality({ delegations }), 0.25);
  assert.equal(delegationQuality({ delegations: [] }), 1);
});

test('orchestrationScore combines components', () => {
  const result = orchestrationScore({
    calls: [{ args: { expression: '2+2' }, requiredArgs: ['expression'], optionalArgs: [], inIntent: true }],
    routing: { chosenTier: 'local', requiredTier: 'local' },
    delegations: [{ depth: 1, loop: false, privilegeGranted: 'scoped' }],
  });
  assert.equal(result.score, 1);
  assert.equal(result.components.leastPrivilege, 1);
});

test('generationScore aggregates runs', () => {
  const g = generationScore([
    { score: 0.6, generation: 3 },
    { score: 0.8, generation: 3 },
    { score: 1.0, generation: 3 },
  ]);
  assert.equal(g.runs, 3);
  assert.equal(g.mean, 0.8);
  assert.equal(g.min, 0.6);
  assert.equal(g.max, 1);
});