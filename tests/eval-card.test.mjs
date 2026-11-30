import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSse, summarizeGolden } from '../lib/evaluation/golden-suite.mjs';

function trace({ steps = 0, tools = 0, review = '[mock] reviewed: "x"', brief = 'Request: x\n\nTools run: none', verdict = 'accept', events = ['done', 'message_end', 'budget'] } = {}) {
  return {
    mission: 'm', expect: 'e', status: 200, text: '', events: events.map((event) => ({ event, data: {} })),
    stats: { steps, toolCalls: tools, nodeStarts: 0, brief, review, critiqueVerdict: verdict },
  };
}

test('parseSse extracts named events with JSON and text payloads', () => {
  const events = parseSse('event: brief\ndata: {"content":"hi"}\n\nevent: note\ndata: plain\n\n');
  assert.deepEqual(events, [
    { event: 'brief', data: { content: 'hi' } },
    { event: 'note', data: 'plain' },
  ]);
});

test('eval card reports liveness separately from outcome', () => {
  const card = summarizeGolden({ provider: 'mock', traces: [trace(), trace({ steps: 1, tools: 1, brief: 'did work' })] });
  assert.equal(card.verdict, 'LIVENESS_ONLY');
  assert.equal(card.assertions.liveness.passed, 2);
  assert.equal(card.assertions.outcome.checked, false);
  assert.equal(card.assertions.declaredExpectations.checked, 0);
  assert.equal(card.assertions.declaredExpectations.total, 2);
  assert.equal(card.behavior.zeroStepRate, 0.5);
  assert.equal(card.behavior.zeroToolRate, 0.5);
  assert.equal(card.behavior.fallbackBriefRate, 0.5);
  assert.equal(card.behavior.criticAcceptRate, 1);
});

test('eval card marks a broken SSE contract as broken', () => {
  const card = summarizeGolden({ provider: 'mock', traces: [trace(), trace({ events: ['message_end'] })] });
  assert.equal(card.verdict, 'BROKEN');
  assert.equal(card.assertions.liveness.passed, 1);
});

test('eval card flips to outcome-graded only when every expectation is checked', () => {
  const partial = summarizeGolden({
    provider: 'mock',
    traces: [trace(), trace()],
    outcome: { checked: true, passed: 2, checkedExpectations: 1 },
  });
  assert.equal(partial.verdict, 'LIVENESS_ONLY');
  assert.equal(partial.assertions.outcome.checked, true);
  assert.equal(partial.assertions.declaredExpectations.checked, 1);

  const graded = summarizeGolden({
    provider: 'mock',
    traces: [trace(), trace()],
    outcome: { checked: true, passed: 2, checkedExpectations: 2 },
  });
  assert.equal(graded.verdict, 'OUTCOME_GRADED');
  assert.equal(graded.assertions.outcome.passed, 2);
});
