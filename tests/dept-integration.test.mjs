import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { buildOrg } from '../lib/dept/org.mjs';
import { King } from '../lib/dept/king.mjs';
import { Metropolis } from '../lib/dept/orchestrator.mjs';
import { makePipelineAdapter } from '../lib/dept/adapter.mjs';

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'av-dept-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();

  const org = buildOrg({
    departments: [{
      id: 'math', toolSet: ['calculator'],
      heads: [{ id: 'arith-head', toolSet: ['calculator'], workerTypes: ['arithmetic'], maxConcurrentWorkers: 10 }],
    }],
  });

  const king = new King({ budgetMaxUsd: 10 });
  const pipeline = makePipelineAdapter({ provider: 'mock', store, user: 'dept-test' });
  const metropolis = new Metropolis({ org, king, runPipeline: pipeline });

  return { store, org, king, metropolis };
}

test('deterministic route hits the correct head', async () => {
  const { metropolis } = await setup();
  const route = metropolis.route({ fixtureClass: 'arithmetic', message: 'what is 2+2?' });
  assert.equal(route.head.id, 'arith-head');
  assert.equal(route.source, 'deterministic');
  assert.equal(route.confidence, 1.0);
});

test('unknown fixture class returns no deterministic route', async () => {
  const { metropolis } = await setup();
  assert.equal(metropolis.route({ fixtureClass: 'unknown', message: 'x' }), null);
});

test('full dispatch through mock provider reaches head or fails cleanly', async () => {
  const { metropolis } = await setup();
  const result = await metropolis.dispatch(
    { fixtureClass: 'arithmetic', message: 'what is 2+2?' },
    { signal: new AbortController().signal }
  );
  // Either it ran through the head, or the maker-checker rejected. Both are
  // valid outcomes; neither throws.
  assert.ok('routedVia' in result);
  assert.ok(result.head === 'arith-head' || result.ok === false);
});

test('king trips blocks dispatch', async () => {
  const { metropolis, king } = await setup();
  king.halt();
  await assert.rejects(
    () => metropolis.dispatch({ fixtureClass: 'arithmetic', message: 'x' }, { signal: new AbortController().signal }),
    /budget tripped/
  );
});

test('stats report head health', async () => {
  const { metropolis } = await setup();
  const stats = metropolis.stats();
  assert.ok('arith-head' in stats.heads);
  assert.ok(stats.heads['arith-head'].health.arithmetic >= 0);
  assert.equal(stats.tripped, false);
});
