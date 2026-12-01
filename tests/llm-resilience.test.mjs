import test from 'node:test';
import assert from 'node:assert/strict';
import { CircuitBreaker, chatStreamWithFallback, resetBreakers, listProviders, probeProvider } from '../lib/llm.mjs';

test('circuit breaker opens, half-opens, and closes', () => {
  let t = 0;
  const b = new CircuitBreaker({
    now: () => t,
    failureThreshold: 0.5,
    minimumRequests: 4,
    windowMs: 1000,
    cooldownMs: 500,
    halfOpenSuccesses: 2,
  });

  for (let i = 0; i < 4; i++) {
    assert.ok(b.canRequest());
    b.onFailure();
  }
  assert.equal(b.current(), 'open');
  assert.equal(b.canRequest(), false);

  t = 600;
  assert.equal(b.current(), 'half_open');
  assert.equal(b.canRequest(), true);
  assert.equal(b.canRequest(), false, 'only one probe at a time');

  b.onSuccess();
  b.onSuccess();
  assert.equal(b.current(), 'closed');
});

test('fallback uses the next provider when one is unknown', async () => {
  resetBreakers();
  const chunks = [];
  for await (const chunk of chatStreamWithFallback({
    providers: ['does-not-exist', 'mock'],
    system: 'hello',
    messages: [{ role: 'user', content: 'hi' }],
  })) {
    if (chunk.delta) chunks.push(chunk.delta);
  }
  assert.ok(chunks.join('').length > 0);
});

test('fallback rejects when every provider fails', async () => {
  resetBreakers();
  await assert.rejects(async () => {
    for await (const _ of chatStreamWithFallback({
      providers: ['nope', 'also-nope'],
      system: 'x',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      /* consume nothing */
    }
  }, /all providers failed/);
});

test('registers bounded OpenAI-compatible providers without exposing secrets', () => {
  const env = {
    VILLAGE_OPENAI_COMPAT_PROVIDERS: JSON.stringify([{ id: 'mistral', base: 'https://api.mistral.ai/v1', model: 'mistral-large-latest', apiKeyEnv: 'MISTRAL_API_KEY' }]),
    MISTRAL_API_KEY: 'server-only-secret',
  };
  const providers = listProviders({ env });
  assert.equal(providers.mistral.configured, true);
  assert.equal(providers.mistral.model, 'mistral-large-latest');
  assert.equal(Object.hasOwn(providers.mistral, 'key'), false);
  assert.equal(Object.hasOwn(providers.mistral, 'apiKeyEnv'), false);
});

test('skips compatible provider URLs containing credentials without crashing', () => {
  const providers = listProviders({ env: {
    VILLAGE_OPENAI_COMPAT_PROVIDERS: JSON.stringify([{ id: 'unsafe', base: 'https://user:pass@example.test/v1', model: 'x', apiKeyEnv: 'X_API_KEY' }]),
  } });
  assert.equal(providers.unsafe, undefined);
});

test('skips private and malformed provider endpoints', () => {
  const providers = listProviders({ env: {
    VILLAGE_OPENAI_COMPAT_PROVIDERS: JSON.stringify([
      { id: 'loopback', base: 'http://127.0.0.1:8080/v1', model: 'x', apiKeyEnv: 'X_API_KEY' },
      { id: 'metadata', base: 'http://169.254.169.254/latest', model: 'x', apiKeyEnv: 'X_API_KEY' },
      { id: 'bad', base: 'not-a-url', model: 'x', apiKeyEnv: 'X_API_KEY' },
    ]),
  } });
  assert.equal(providers.loopback, undefined);
  assert.equal(providers.metadata, undefined);
  assert.equal(providers.bad, undefined);
});

test('malformed provider JSON fails soft', () => {
  assert.ok(listProviders({ env: { VILLAGE_OPENAI_COMPAT_PROVIDERS: '{bad' } }).mock);
});

test('provider health probes are cached until reset', async () => {
  resetBreakers();
  const first = await probeProvider('mock');
  const second = await probeProvider('mock');
  assert.equal(first.ok, true);
  assert.equal(second.cached, true);
});
