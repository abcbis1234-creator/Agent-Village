import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { Archivist } from '../lib/archivist.mjs';
import { GraphMemory } from '../lib/graph-memory.mjs';
import { MemoryRouter, classifyQuery } from '../lib/memory-router.mjs';

async function makeStore() {
  const dir = await mkdtemp(join(tmpdir(), 'av-mem-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  return store;
}

test('GraphMemory upsertNode and getNode', async () => {
  const store = await makeStore();
  const g = new GraphMemory(store);
  const n = g.upsertNode({ id: 'alice', label: 'Alice', type: 'person', properties: { age: 30 }, user: 'u1' });
  assert.equal(n.id, 'alice');
  assert.equal(n.label, 'Alice');
  const got = g.getNode('alice', 'u1');
  assert.equal(got.label, 'Alice');
  const missing = g.getNode('nope', 'u1');
  assert.equal(missing, undefined);
});

test('GraphMemory addEdge and edgesAt point-in-time', async () => {
  const store = await makeStore();
  const g = new GraphMemory(store);
  const now = Date.now();
  g.addEdge({ source: 'alice', predicate: 'knows', target: 'bob', user: 'u1', validAt: now - 1000, invalidAt: now + 1000 });
  g.addEdge({ source: 'bob', predicate: 'knows', target: 'carol', user: 'u1', validAt: now - 1000, invalidAt: now + 1000 });

  // Edge is visible at 'now'
  const edges = g.edgesAt({ user: 'u1', at: now });
  assert.equal(edges.length, 2);

  // Expire one edge at 'now'
  g.expireEdgesAt({ user: 'u1', at: now });
  const stats = g.stats();
  assert.equal(stats.activeEdges, 0);
  assert.equal(stats.edges, 2);
});

test('GraphMemory neighborhood', async () => {
  const store = await makeStore();
  const g = new GraphMemory(store);
  const now = Date.now();
  g.addEdge({ source: 'alice', predicate: 'knows', target: 'bob', user: 'u1', validAt: now });
  g.addEdge({ source: 'alice', predicate: 'works_with', target: 'carol', user: 'u1', validAt: now });
  const nb = g.neighborhood({ node: 'alice', user: 'u1', at: now, depth: 1 });
  assert.equal(nb.nodes.length, 3); // alice + bob + carol
  assert.equal(nb.edges.length, 2);
});

test('classifyQuery routes factual / associative / complex', () => {
  const f = classifyQuery('what is the capital of france');
  assert.equal(f.route, 'factual');
  assert.ok(f.confidence >= 0.5 && f.confidence <= 1);

  const a = classifyQuery('how is alice related to bob and carol');
  assert.equal(a.route, 'associative');

  const c = classifyQuery('why did the system fail after the change was made');
  assert.equal(c.route, 'complex');
});

test('MemoryRouter classify and stats', async () => {
  const store = await makeStore();
  const arch = new Archivist(store);
  const router = new MemoryRouter({ archivist: arch, graph: arch.graph, user: 'u1' });
  await arch.record({ type: 'episodic', text: 'alice knows bob', user: 'u1', importance: 3 });
  const result = await router.retrieve('alice knows bob', { user: 'u1', k: 5 });
  assert.ok(['factual', 'associative', 'complex'].includes(result.classification.route));
  assert.ok(result.items.length >= 0);
  const stats = router.statsSnapshot();
  assert.ok(stats.total >= 1);
});

test('Archivist.retrieveWithRouter returns routed results', async () => {
  const store = await makeStore();
  const arch = new Archivist(store);
  await arch.record({ type: 'episodic', text: 'the project deadline is next friday', user: 'u1', importance: 4 });
  const result = await arch.retrieveWithRouter('project deadline', { user: 'u1', k: 5 });
  assert.ok(result.classification);
  assert.ok(['factual', 'associative', 'complex'].includes(result.classification.route));
  assert.ok(result.sources.includes('vector') || result.sources.includes('graph'));
});

test('Archivist.record stores validAt and invalidAt', async () => {
  const store = await makeStore();
  const arch = new Archivist(store);
  const now = Date.now();
  const entry = await arch.record({ type: 'semantic', text: 'capital of france is paris', user: 'u1', importance: 4, validAt: now - 1000 });
  assert.equal(entry.validAt, now - 1000);
  assert.equal(entry.invalidAt, null);
});

test('Archivist.retrieve still works (vector fallback)', async () => {
  const store = await makeStore();
  const arch = new Archivist(store);
  await arch.record({ type: 'episodic', text: 'python is a programming language', user: 'u1', importance: 3 });
  const hits = arch.retrieve('python programming', { user: 'u1', k: 5 });
  assert.ok(hits.length >= 1);
  assert.ok(hits[0].memory.text.includes('python'));
});
