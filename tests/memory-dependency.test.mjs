import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { Archivist, buildDependencyIndex } from '../lib/archivist.mjs';

async function fresh() {
  const dir = await mkdtemp(join(tmpdir(), 'av-belief-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  return { dir, store, archivist: new Archivist(store) };
}

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const hasReason = (hit, id, reason) => hit.staleReasons.some((x) => x.id === id && x.reason === reason);

test('correction supersedes the premise; descendants are flagged stale, the correction is not', async () => {
  const { dir, store, archivist } = await fresh();
  try {
    const a = await archivist.record({ text: 'Project Apollo launches on Tuesday', importance: 4 });
    const b = await archivist.record({ type: 'semantic', text: 'Apollo is on track', derivedFrom: [a.id] });

    let hit = archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.id === b.id);
    assert.equal(hit.stale, false);

    const correction = await archivist.correct(a.id, { correction: 'Project Apollo launches on Friday' });
    assert.equal(store.data.memories.find((m) => m.id === a.id).supersededBy, correction.id);

    hit = archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.id === b.id);
    assert.equal(hit.stale, true);
    assert.ok(hasReason(hit, a.id, 'superseded'));

    const corr = archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.id === correction.id);
    assert.ok(corr, 'correction should be retrievable');
    assert.equal(corr.stale, false);
    assert.deepEqual(corr.memory.derivedFrom, [a.id]);

    assert.equal(archivist.stats().staleBeliefs, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('staleness propagates transitively through derivedFrom edges', async () => {
  const { dir, store, archivist } = await fresh();
  try {
    const a = await archivist.record({ text: 'Project Apollo launches on Tuesday' });
    const b = await archivist.record({ type: 'semantic', text: 'Apollo schedule is confirmed', derivedFrom: [a.id] });
    const c = await archivist.record({ type: 'semantic', text: 'Apollo downstream plan is ready', derivedFrom: [b.id] });
    assert.equal(archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.id === c.id).stale, false);

    await tick();
    await archivist.update(a.id, { text: 'Project Apollo launches on Friday' }, { user: 'anon' });

    const hitC = archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.id === c.id);
    assert.equal(hitC.stale, true);
    assert.ok(hasReason(hitC, a.id, 'revised_after_derivation'));
    assert.ok(hitC.staleReasons.some((x) => x.via === b.id));
    assert.equal(archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.id === b.id).stale, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('an explicit missing ancestor is a staleness signal', async () => {
  const { dir, archivist } = await fresh();
  try {
    await archivist.record({ text: 'Vault contents are gold', derivedFrom: ['mem_does_not_exist'] });
    const hit = archivist.retrieve('vault', { k: 10 })[0];
    assert.equal(hit.stale, true);
    assert.ok(hasReason(hit, 'mem_does_not_exist', 'missing_ancestor'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a legacy run id in provenance is not a dependency; a legacy memory id is', async () => {
  const { dir, store, archivist } = await fresh();
  try {
    const now = Date.now();
    store.data.memories.push(
      { id: 'legacy-a', type: 'semantic', text: 'Legacy base claim', provenance: [], createdAt: now, confidence: 1, supersededBy: null, user: 'anon', vec: [] },
      { id: 'legacy-b', type: 'semantic', text: 'Legacy derived claim', provenance: ['legacy-a', 'run_123'], createdAt: now + 1, confidence: 1, supersededBy: null, user: 'anon', vec: [] },
      { id: 'plain', type: 'episodic', text: 'Plain run note', provenance: ['run_123'], createdAt: now + 2, confidence: 1, supersededBy: null, user: 'anon', vec: [] },
    );
    await store.save();

    // A run id is not a belief.
    let hit = archivist.retrieve('Plain run note', { k: 10 }).find((r) => r.memory.id === 'plain');
    assert.equal(hit.stale, false);

    // A legacy memory-id edge still tracks supersession, and the run id is not a missing ancestor.
    hit = archivist.retrieve('Legacy derived claim', { k: 10 }).find((r) => r.memory.id === 'legacy-b');
    assert.equal(hit.stale, false);
    store.data.memories.find((m) => m.id === 'legacy-a').supersededBy = 'corrected';
    hit = archivist.retrieve('Legacy derived claim', { k: 10 }).find((r) => r.memory.id === 'legacy-b');
    assert.equal(hit.stale, true);
    assert.ok(hasReason(hit, 'legacy-a', 'superseded'));
    assert.ok(!hit.staleReasons.some((x) => x.id === 'run_123'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a dependency cycle makes every member stale', async () => {
  const { dir, store, archivist } = await fresh();
  try {
    const a = await archivist.record({ type: 'semantic', text: 'Cyclic claim alpha' });
    const b = await archivist.record({ type: 'semantic', text: 'Cyclic claim beta', derivedFrom: [a.id] });
    store.data.memories.find((m) => m.id === a.id).derivedFrom = [b.id];
    const hits = archivist.retrieve('Cyclic claim', { k: 10 });
    const ha = hits.find((r) => r.memory.id === a.id);
    const hb = hits.find((r) => r.memory.id === b.id);
    assert.equal(ha.stale, true);
    assert.equal(hb.stale, true);
    assert.ok(ha.staleReasons.some((x) => x.reason === 'dependency_cycle') || hb.staleReasons.some((x) => x.reason === 'dependency_cycle'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('metadata edits do not invalidate descendants; content edits do', async () => {
  const { dir, archivist } = await fresh();
  try {
    const a = await archivist.record({ text: 'Project Apollo launches on Tuesday' });
    await archivist.record({ type: 'semantic', text: 'Apollo is on track', derivedFrom: [a.id] });
    await tick();

    await archivist.update(a.id, { importance: 5, tags: ['x'] }, { user: 'anon' });
    assert.equal(archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.text === 'Apollo is on track').stale, false);

    await tick();
    await archivist.update(a.id, { text: 'Project Apollo launches on Friday' }, { user: 'anon' });
    assert.equal(archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.text === 'Apollo is on track').stale, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('forgetting an ancestor invalidates explicitly-derived beliefs', async () => {
  const { dir, archivist } = await fresh();
  try {
    const a = await archivist.record({ text: 'Project Apollo launches on Tuesday' });
    await archivist.record({ type: 'semantic', text: 'Apollo is on track', derivedFrom: [a.id] });
    assert.equal(await archivist.forget(a.id, { user: 'anon' }), true);
    const hit = archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.text === 'Apollo is on track');
    assert.equal(hit.stale, true);
    assert.ok(hasReason(hit, a.id, 'missing_ancestor'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('recording the same belief twice merges dependency edges', async () => {
  const { dir, archivist } = await fresh();
  try {
    const a = await archivist.record({ text: 'Base alpha' });
    const c = await archivist.record({ text: 'Base gamma' });
    const b1 = await archivist.record({ type: 'semantic', text: 'Synthesis rests on bases', derivedFrom: [a.id] });
    const b2 = await archivist.record({ type: 'semantic', text: 'Synthesis rests on bases', derivedFrom: [c.id] });
    assert.equal(b1.id, b2.id);
    assert.deepEqual(new Set(b2.derivedFrom), new Set([a.id, c.id]));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('list, get, and export expose stale state; consolidate promotion does not self-stale', async () => {
  const { dir, archivist } = await fresh();
  try {
    const a = await archivist.record({ text: 'Project Apollo launches on Tuesday' });
    await archivist.record({ type: 'semantic', text: 'Apollo is on track', derivedFrom: [a.id] });
    await archivist.correct(a.id, { correction: 'Project Apollo launches on Friday' });

    const list = archivist.list({ user: 'anon' });
    assert.ok(list.find((m) => m.text === 'Apollo is on track').stale);
    assert.ok(list.find((m) => m.text === 'Project Apollo launches on Friday'));
    assert.equal(archivist.get(list.find((m) => m.text === 'Apollo is on track').id, { user: 'anon' }).stale, true);
    assert.ok(archivist.exportMemory({ user: 'anon' }).memories.some((m) => m.stale));
    assert.equal(archivist.stats().staleBeliefs, 1);

    // A promoted belief derives from its source; source is superseded by it, not stale itself.
    const { archivist: a2, dir: d2 } = await fresh();
    try {
      const m = await a2.record({ text: 'recurring fact', importance: 4 });
      m.accessCount = 4;
      const r = await a2.consolidate();
      assert.ok(r.promoted >= 1);
      const promoted = a2.list({ user: 'anon' }).find((x) => x.tags.includes('promoted'));
      assert.ok(promoted);
      assert.equal(promoted.stale, false);
    } finally { await rm(d2, { recursive: true, force: true }); }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('buildDependencyIndex is deterministic and LLM-free', () => {
  const memories = [
    { id: 'a', createdAt: 1, contentUpdatedAt: 1, provenance: [], derivedFrom: [] },
    { id: 'b', createdAt: 2, contentUpdatedAt: 2, provenance: [], derivedFrom: ['a'] },
    { id: 'c', createdAt: 3, contentUpdatedAt: 3, provenance: [], derivedFrom: ['b'] },
  ];
  const index = buildDependencyIndex(memories);
  assert.equal(index.stateFor('c').stale, false);
  const changed = memories.map((m) => (m.id === 'a' ? { ...m, contentUpdatedAt: 10 } : m));
  const index2 = buildDependencyIndex(changed);
  assert.equal(index2.stateFor('c').stale, true);
  assert.equal(index2.stateFor('a').stale, false);
});
