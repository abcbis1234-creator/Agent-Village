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

test('full dispatch through mock provider succeeds through the expected head', async () => {
  const { metropolis } = await setup();
  const result = await metropolis.dispatch(
    { fixtureClass: 'arithmetic', message: 'what is 2+2?' },
    { signal: new AbortController().signal }
  );
  assert.equal(result.ok, true, 'the integration pipeline must complete successfully');
  assert.equal(result.head, 'arith-head');
  assert.equal(result.routedVia, 'deterministic');
  assert.deepEqual(result.spend, { tracked: true, costUsd: 0, action: { state: 'ok', action: 'none' } });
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

test('dispatch records actual cost and blocks the next run at the King limit', async () => {
  const { org } = await setup();
  const king = new King({ budgetMaxUsd: 1 });
  const runPipeline = async () => ({
    output: { claims: [], artifacts: [], decisions: [], openQuestions: [], derivedFrom: [] },
    toolResults: [], tokens: 10, costUsd: 1, toolCalls: 0,
    provenance: { runId: 'metered-run', spanId: 'metered-span', model: 'test', provider: 'test' },
  });
  const metropolis = new Metropolis({ org, king, runPipeline });
  const result = await metropolis.dispatch(
    { fixtureClass: 'arithmetic', message: 'calculate a test value' },
    { signal: new AbortController().signal }
  );

  assert.equal(result.ok, true);
  assert.equal(result.spend.tracked, true);
  assert.equal(result.spend.costUsd, 1);
  assert.equal(king.spent, 1);
  assert.equal(king.tripped, true);
  await assert.rejects(
    () => metropolis.dispatch({ fixtureClass: 'arithmetic', message: 'another task' }, { signal: new AbortController().signal }),
    /budget tripped/
  );
});

test('LLM route fallback can select only a registered head and worker type', async () => {
  const { org } = await setup();
  let receivedRoster;
  const runPipeline = async () => ({
    output: { claims: [], artifacts: [], decisions: [], openQuestions: [], derivedFrom: [] },
    toolResults: [], tokens: 0, costUsd: 0, toolCalls: 0,
    provenance: { runId: 'fallback-run', spanId: 'fallback-span', model: 'test', provider: 'test' },
  });
  const metropolis = new Metropolis({
    org, king: new King({ budgetMaxUsd: 10 }), runPipeline,
    routeWithFallback: async ({ roster }) => {
      receivedRoster = roster;
      return { headId: 'arith-head', workerType: 'arithmetic', confidence: 0.8 };
    },
  });
  const result = await metropolis.dispatch(
    { fixtureClass: 'unclassified', message: 'please solve 2+2' },
    { signal: new AbortController().signal }
  );
  assert.equal(result.ok, true);
  assert.equal(result.routedVia, 'fallback');
  assert.equal(result.head, 'arith-head');
  assert.ok(receivedRoster[0].heads.some((head) => head.headId === 'arith-head'));
  assert.equal('toolSet' in receivedRoster[0].heads[0], false);

  const rejected = new Metropolis({
    org, king: new King({ budgetMaxUsd: 10 }), runPipeline,
    routeWithFallback: async () => ({ headId: 'unregistered-head', workerType: 'arithmetic', confidence: 1 }),
  });
  const denied = await rejected.dispatch(
    { fixtureClass: 'unclassified', message: 'please solve 2+2' },
    { signal: new AbortController().signal }
  );
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'no_valid_route');
});
