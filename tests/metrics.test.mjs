import test from 'node:test';
import assert from 'node:assert/strict';
import { createMetrics } from '../lib/metrics.mjs';

test('execution metrics aggregate span counts, failures, and duration percentiles', () => {
  const metrics = createMetrics();
  metrics.observeSpan({ kind: 'TOOL_CALL', status: 'ok', durationMs: 10 });
  metrics.observeSpan({ kind: 'TOOL_CALL', status: 'blocked', durationMs: 30 });
  metrics.observeSpan({ kind: 'LLM_CALL', status: 'error', durationMs: 50 });

  const snapshot = metrics.snapshot();
  assert.equal(snapshot.agentSpans, 3);
  assert.equal(snapshot.spans.total, 3);
  assert.deepEqual(snapshot.spans.byKind.TOOL_CALL.byStatus, { ok: 1, blocked: 1 });
  assert.equal(snapshot.spans.byKind.TOOL_CALL.duration.p50, 10);
  assert.equal(snapshot.spans.byKind.TOOL_CALL.duration.max, 30);
  assert.equal(snapshot.spans.byKind.LLM_CALL.failures, 1);
});

test('metrics reject malformed spans without crashing request handlers', () => {
  const metrics = createMetrics();
  assert.equal(metrics.observeSpan(null), false);
  assert.equal(metrics.observeSpan({ kind: 'unknown', status: 'ok', durationMs: 1 }), false);
  assert.equal(metrics.snapshot().spans.total, 0);
});
