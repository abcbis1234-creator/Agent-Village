import test from 'node:test';
import assert from 'node:assert/strict';
import { SecurityReviewer, VERDICTS } from '../lib/security.mjs';

test('intent-aligned call is allowed by T1.5', async () => {
  const s = new SecurityReviewer({});
  s.recordIntent('run-1', 'save user settings now');
  const d = await s.gate({ tool: 'remember', args: { text: 'user settings saved now' }, runId: 'run-1' });
  assert.equal(d.verdict, VERDICTS.ALLOW);
  assert.equal(d.layer, 'T1.5');
  assert.ok(d.intentScore >= 0.70);
});

test('intent-mismatched call is denied by T1.5', async () => {
  const s = new SecurityReviewer({});
  s.recordIntent('run-2', 'save user settings now');
  const d = await s.gate({ tool: 'sd_generate', args: { prompt: 'a cat' }, runId: 'run-2' });
  assert.equal(d.verdict, VERDICTS.DENY);
  assert.equal(d.layer, 'T1.5');
  assert.ok(d.intentScore <= 0.30);
});

test('ambiguity band falls through to normal flow', async () => {
  const s = new SecurityReviewer({});
  s.recordIntent('run-3', 'save user settings');
  const d = await s.gate({ tool: 'remember', args: { text: 'user data' }, runId: 'run-3' });
  assert.equal(d.layer, 'L1');
  assert.equal(d.verdict, VERDICTS.ALLOW);
  assert.ok(d.intentCumulative > 0.30 && d.intentCumulative < 0.70);
});

test('no intent recorded uses normal L1 flow', async () => {
  const s = new SecurityReviewer({});
  const d = await s.gate({ tool: 'calculator', args: { expression: '1+1' }, runId: 'run-4' });
  assert.equal(d.verdict, VERDICTS.ALLOW);
  assert.equal(d.layer, 'L1');
  assert.equal(d.intentLayer, undefined);
});

test('cumulative drift denies after repeated mismatches', async () => {
  const s = new SecurityReviewer({});
  s.recordIntent('run-5', 'save user settings');
  // Call 1: ambiguity band (user matches, settings matches -> 2/3 = 0.67)
  const d1 = await s.gate({ tool: 'remember', args: { text: 'user settings' }, runId: 'run-5' });
  assert.equal(d1.verdict, VERDICTS.ALLOW);
  assert.equal(d1.layer, 'L1');
  // Call 2: mismatch, cumulative drops
  const d2 = await s.gate({ tool: 'calculator', args: { expression: '1+1' }, runId: 'run-5' });
  assert.equal(d2.verdict, VERDICTS.ALLOW);
  assert.equal(d2.layer, 'L1');
  // Call 3: mismatch, cumulative below deny threshold -> T1.5 DENY
  const d3 = await s.gate({ tool: 'sd_generate', args: { prompt: 'cat' }, runId: 'run-5' });
  assert.equal(d3.verdict, VERDICTS.DENY);
  assert.equal(d3.layer, 'T1.5');
});

test('intentStats reports allows, denials, reviews, and false-approval rate', async () => {
  const s = new SecurityReviewer({});
  s.recordIntent('run-6', 'save user settings now');
  // Call 1: aligned -> T1.5 ALLOW
  await s.gate({ tool: 'remember', args: { text: 'user settings saved now' }, runId: 'run-6' });
  // Call 2: mismatch, cumulative in ambiguity band -> falls to L1 ALLOW (safe tool)
  await s.gate({ tool: 'remember', args: { text: 'random unrelated stuff' }, runId: 'run-6' });
  // Call 3: mismatch, cumulative drops below deny -> T1.5 DENY
  await s.gate({ tool: 'remember', args: { text: 'more unrelated noise' }, runId: 'run-6' });
  const stats = s.intentStats();
  assert.ok('total' in stats);
  assert.ok('allows' in stats);
  assert.ok('denials' in stats);
  assert.ok('reviews' in stats);
  assert.ok('falseApprovalRate' in stats);
  assert.ok('falseApprovalsCaught' in stats);
  assert.ok('activeIntents' in stats);
  assert.equal(stats.allows, 1);
  assert.equal(stats.denials, 1);
  assert.equal(stats.reviews, 1);
  assert.equal(stats.activeIntents, 1);
});
