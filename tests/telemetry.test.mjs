import test from 'node:test';
import assert from 'node:assert/strict';
import { ReasoningLoopDetector } from '../lib/telemetry/reasoning-loop.mjs';
import { SPAN_KINDS, startSpan, finishSpan } from '../lib/telemetry/spans.mjs';

test('tool-action fingerprints are stable across object key ordering', () => {
  const detector = new ReasoningLoopDetector();
  const a = detector.checkToolAction({ tool: 'calculator', args: { expression: '2+2', precision: 2 } });
  const b = detector.checkToolAction({ tool: 'calculator', args: { precision: 2, expression: '2+2' } });
  assert.equal(a.actionHash, b.actionHash);
  assert.equal(b.repeats, 2);
});

test('third identical tool action is blocked while distinct arguments remain allowed', () => {
  const detector = new ReasoningLoopDetector({ maxRepeatActions: 3 });
  assert.equal(detector.checkToolAction({ tool: 'calculator', args: { expression: '2+2' } }).ok, true);
  assert.equal(detector.checkToolAction({ tool: 'calculator', args: { expression: '2+2' } }).ok, true);
  const blocked = detector.checkToolAction({ tool: 'calculator', args: { expression: '2+2' } });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.type, 'repeated_tool_action');
  assert.equal(blocked.repeats, 3);
  assert.equal(detector.checkToolAction({ tool: 'calculator', args: { expression: '3+3' } }).ok, true);
  assert.equal(detector.snapshot().toolLoopBlocks, 1);
});

test('reviewer state stagnation is detected without exposing the state text', () => {
  const detector = new ReasoningLoopDetector();
  assert.equal(detector.observeState({ scope: 'reviewer', state: 'same answer' }).detected, false);
  const detected = detector.observeState({ scope: 'reviewer', state: 'same answer' });
  assert.equal(detected.detected, true);
  assert.equal(detected.type, 'state_stagnation');
  assert.equal('state' in detected, false);
  assert.ok(detected.stateHash);
});

test('empty states do not create false loop detections', () => {
  const detector = new ReasoningLoopDetector();
  detector.observeState({ scope: 'reviewer', state: '' });
  detector.observeState({ scope: 'reviewer', state: '' });
  assert.equal(detector.snapshot().reasoningLoops, 0);
});

test('span taxonomy and lifecycle are validated and sanitized', () => {
  assert.deepEqual(SPAN_KINDS, [
    'AGENT', 'LLM_CALL', 'TOOL_CALL', 'PLANNING', 'REASONING',
    'RETRIEVAL', 'GUARD_RAIL', 'DELEGATION', 'MEMORY',
  ]);
  let now = 100;
  const span = startSpan({
    traceId: 'run-1', name: 'tool.calculator', kind: 'TOOL_CALL',
    attributes: { tool: 'calculator', message: 'do not persist this', attempt: 1 },
    now: () => now,
  });
  now = 125;
  const completed = finishSpan(span, { status: 'ok', now: () => now });
  assert.equal(completed.durationMs, 25);
  assert.equal(completed.parentSpanId, null);
  assert.equal('message' in completed.attributes, false);
  assert.equal(completed.attributes.tool, 'calculator');
  assert.throws(() => startSpan({ traceId: 'x', name: 'bad', kind: 'UNKNOWN' }), /unsupported span kind/);
});
