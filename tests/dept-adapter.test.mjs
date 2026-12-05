import test from 'node:test';
import assert from 'node:assert/strict';
import { makePipelineAdapter, extractClaims, calculateCost } from '../lib/dept/adapter.mjs';

function testStore() {
  const finished = [];
  return {
    finished,
    async createConversation() { return { id: 'conversation-test' }; },
    createRun() { return { id: 'run-test' }; },
    async finishRun(id, result) { finished.push({ id, ...result }); },
  };
}

test('adapter passes deterministic temperature and records provider-reported tokens, not stream chunks', async () => {
  const store = testStore();
  let receivedTemperature;
  const adapter = makePipelineAdapter({
    provider: 'mock',
    store,
    temperature: 0,
    orchestrateFn: async function* (options) {
      receivedTemperature = options.temperature;
      options.onUsage({
        provider: 'mock', model: 'mock', usageAvailable: true,
        inputTokens: 7, outputTokens: 5, totalTokens: 12,
      });
      // These text chunks must not be mistaken for token counts.
      yield { type: 'chunk', agentId: 'reviewer', content: 'a' };
      yield { type: 'chunk', agentId: 'reviewer', content: 'b' };
      yield { type: 'tool_result', tool: 'calculator', result: 'ANSWER: 42' };
      yield { type: 'message_end', agentId: 'reviewer', content: 'The result is ANSWER: 42.' };
    },
  });

  const result = await adapter({
    workerType: 'arithmetic', task: { message: 'what is 42?' },
    tools: ['calculator'], signal: new AbortController().signal,
  });
  assert.equal(receivedTemperature, 0);
  assert.equal(result.tokens, 12);
  assert.equal(result.costUsd, 0);
  assert.equal(result.toolCalls, 1);
  assert.equal(result.output.claims[0].confidence, 0.8);
  assert.deepEqual(result.output.claims[0].evidence, ['ANSWER: 42']);
  assert.deepEqual(store.finished, [{ id: 'run-test', status: 'ok' }]);
});

test('failed tool results are never attached as positive claim evidence', () => {
  const claims = extractClaims('The result is ANSWER: 42.', [
    { tool: 'calculator', ok: false, error: 'ANSWER: 42' },
  ]);
  assert.equal(claims.length, 1);
  assert.deepEqual(claims[0].evidence, []);
  assert.equal(claims[0].confidence, 0.2);
});

test('successful tool results can support a matching claim', () => {
  const claims = extractClaims('The result is ANSWER: 42.', [
    { tool: 'calculator', ok: true, result: 'ANSWER: 42' },
  ]);
  assert.equal(claims[0].confidence, 0.8);
  assert.deepEqual(claims[0].evidence, ['ANSWER: 42']);
});

test('unmatched claims remain explicitly low confidence', () => {
  const claims = extractClaims('The city has completed a major expansion.', []);
  assert.equal(claims[0].confidence, 0.2);
  assert.deepEqual(claims[0].evidence, []);
});

test('cost calculation uses separate input and output provider rates', () => {
  const cost = calculateCost([{
    provider: 'openai', model: 'gpt-test', usageAvailable: true,
    inputTokens: 2_000_000, outputTokens: 1_000_000, totalTokens: 3_000_000,
  }], {
    'openai/gpt-test': { inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.2 },
  });
  assert.equal(cost, 0.4);
});

test('billable usage without a provider usage report fails closed', () => {
  assert.throws(() => calculateCost([{
    provider: 'openai', model: 'gpt-test', usageAvailable: false,
  }], {
    'openai/gpt-test': { inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.2 },
  }), /usage was unavailable/);
});

test('billable adapter requires pricing before it creates a run', async () => {
  const store = testStore();
  let conversations = 0;
  store.createConversation = async () => { conversations++; return { id: 'conversation-test' }; };
  const adapter = makePipelineAdapter({ provider: 'openai', store, orchestrateFn: async function* () {} });
  await assert.rejects(() => adapter({
    workerType: 'arithmetic', task: { message: 'x' }, tools: [],
    signal: new AbortController().signal,
  }), /requires VILLAGE_MODEL_PRICING_JSON/);
  assert.equal(conversations, 0);
});
