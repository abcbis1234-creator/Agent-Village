import test from 'node:test';
import assert from 'node:assert/strict';
import { agentCard } from '../lib/protocol/agent-card.mjs';
import { toAgUiEvents, runStarted, runFinished, runError, sseFrame } from '../lib/protocol/ag-ui.mjs';

test('agent card has A2A identity, endpoint, and streaming capability', () => {
  const card = agentCard({ baseUrl: 'http://village.test' });
  assert.equal(card.protocolVersion, '1.0');
  assert.equal(card.url, 'http://village.test/a2a');
  assert.equal(card.capabilities.streaming, true);
  assert.ok(card.skills.some((s) => s.id === 'orchestrate'));
  assert.ok(!card.skills.some((s) => s.id === 'video-edit'));
});

test('agent card advertises video skill only when enabled', () => {
  const card = agentCard({ baseUrl: 'http://village.test', videoEnabled: true });
  assert.ok(card.skills.some((s) => s.id === 'video-edit'));
});

test('AG-UI maps phases to steps and messages to text events', () => {
  const started = runStarted('r1', 't1');
  assert.equal(started.type, 'RUN_STARTED');
  const phase = toAgUiEvents({ type: 'phase', phase: 'execute', agentId: 'builder' });
  assert.equal(phase[0].type, 'STEP_STARTED');
  assert.match(phase[0].stepName, /execute:builder/);

  const msg = toAgUiEvents({ type: 'message_end', content: 'hello', seq: 4 });
  assert.deepEqual(msg.map((e) => e.type), ['TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END']);
  assert.equal(msg[1].delta, 'hello');

  const tool = toAgUiEvents({ type: 'tool_result', tool: 'calculator', result: '4', seq: 3 });
  assert.deepEqual(tool.map((e) => e.type), ['TOOL_CALL_START', 'TOOL_CALL_RESULT', 'TOOL_CALL_END']);
  assert.equal(tool[0].toolCallName, 'calculator');

  const metrics = toAgUiEvents({ type: 'orchestration_metrics', metrics: { planDepth: 2 } });
  assert.equal(metrics[0].type, 'STATE_DELTA');

  const video = toAgUiEvents({ type: 'video_done', id: 'v1' });
  assert.equal(video[0].type, 'CUSTOM');
  assert.equal(video[0].name, 'video_done');

  const err = toAgUiEvents({ type: 'error', message: 'boom' });
  assert.equal(err[0].type, 'RUN_ERROR');
  assert.equal(runError('x').type, 'RUN_ERROR');
  assert.equal(runFinished('r1', 't1').type, 'RUN_FINISHED');
  assert.match(sseFrame({ type: 'PING' }), /^event: PING\ndata: /);
});
