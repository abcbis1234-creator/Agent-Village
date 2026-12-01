import test from 'node:test';
import assert from 'node:assert/strict';
import { modelCatalog, publicModelCatalog, selectModels, councilPlan } from '../lib/model-spine.mjs';

test('catalog exposes only configured providers and no credentials', () => {
  const catalog = publicModelCatalog({ env: {}, providers: { mock: { configured: true, model: 'mock' }, openai: { configured: false } } });
  assert.ok(catalog.some((model) => model.provider === 'mock'));
  assert.ok(catalog.every((model) => !Object.keys(model).some((key) => /key|secret|token|credential/i.test(key))));
  assert.ok(!catalog.some((model) => model.provider === 'openai'));
});

test('configured catalog entries route by role and capability', () => {
  const catalog = modelCatalog({
    env: { VILLAGE_MODEL_CATALOG: JSON.stringify([
      { id: 'local-critic', provider: 'mock', model: 'critic-v1', roles: ['critic'], modalities: ['text'], costTier: 'budget', latencyTier: 'fast', quality: 4 },
      { id: 'local-vision', provider: 'mock', model: 'vision-v1', roles: ['planner'], modalities: ['image'], costTier: 'standard', latencyTier: 'balanced', quality: 5 },
    ]) },
    providers: { mock: { configured: true, model: 'mock' } },
  });
  assert.equal(selectModels({ role: 'critic', catalog })[0].id, 'local-critic');
  assert.equal(selectModels({ role: 'planner', modality: 'image', catalog })[0].id, 'local-vision');
});

test('catalog rejects unsafe or unbounded configuration', () => {
  assert.throws(() => modelCatalog({ env: { VILLAGE_MODEL_CATALOG: '{bad' }, providers: {} }), /valid JSON/);
  assert.throws(() => modelCatalog({ env: { VILLAGE_MODEL_CATALOG: JSON.stringify([{ id: 'x', provider: 'mock', roles: ['unknown'] }]) }, providers: { mock: { configured: true } } }), /unsupported role/);
  assert.throws(() => selectModels({ limit: 21, catalog: [] }), /between 1 and 20/);
});

test('council plan supplies bounded candidates for every city role', () => {
  const plan = councilPlan({ catalog: publicModelCatalog({ env: {}, providers: { mock: { configured: true, model: 'mock' } } }) });
  for (const role of ['scout', 'planner', 'builder', 'critic', 'verifier', 'synthesizer', 'archivist']) {
    assert.ok(Array.isArray(plan[role]));
    assert.ok(plan[role].length >= 1);
    assert.ok(plan[role].length <= 3);
  }
});
