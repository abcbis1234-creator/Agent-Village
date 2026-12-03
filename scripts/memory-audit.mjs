#!/usr/bin/env node
// Deterministic belief-revision audit. No network, no LLM. Runs the temporal
// memory scenarios that deployed frameworks reportedly fail on cascading
// staleness, then prints a table. Exits non-zero if any scenario fails.
//
// Research basis: a temporal-belief-reconstruction benchmark found every base
// system scoring 0/29 on cascading staleness; a query-time walk over declared
// derived_from links restores temporal epistemic status. This script verifies
// this repo's equivalent (`derivedFrom` + buildDependencyIndex) without an LLM.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';
import { Archivist, buildDependencyIndex } from '../lib/archivist.mjs';

const results = [];
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

async function scenario(name, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'av-memory-audit-'));
  try {
    const ok = await fn(dir);
    results.push({ name, ok: Boolean(ok) });
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function freshArchivist(dir) {
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  return { store, archivist: new Archivist(store) };
}

const mem = (id, createdAt, extra = {}) => ({ id, type: 'semantic', text: id, createdAt, contentUpdatedAt: createdAt, provenance: [], derivedFrom: [], confidence: 1, supersededBy: null, user: 'anon', ...extra });

await scenario('correction supersedes premise; descendant flagged; correction not stale', async (dir) => {
  const { store, archivist } = await freshArchivist(dir);
  const a = await archivist.record({ text: 'Project Apollo launches on Tuesday' });
  await archivist.record({ type: 'semantic', text: 'Apollo is on track', derivedFrom: [a.id] });
  const correction = await archivist.correct(a.id, { correction: 'Project Apollo launches on Friday' });
  const hits = archivist.retrieve('Apollo', { k: 10 });
  const descendant = hits.find((r) => r.memory.text === 'Apollo is on track');
  const correctionHit = hits.find((r) => r.memory.id === correction.id);
  return store.data.memories.find((m) => m.id === a.id).supersededBy === correction.id
    && descendant.stale === true
    && descendant.staleReasons.some((x) => x.id === a.id && x.reason === 'superseded')
    && correctionHit.stale === false;
});

await scenario('transitive revision down a derivedFrom chain', () => {
  const base = buildDependencyIndex([
    mem('a', 1),
    mem('b', 2, { derivedFrom: ['a'] }),
    mem('c', 3, { derivedFrom: ['b'] }),
  ]);
  const revised = buildDependencyIndex([
    mem('a', 1, { contentUpdatedAt: 10 }),
    mem('b', 2, { derivedFrom: ['a'] }),
    mem('c', 3, { derivedFrom: ['b'] }),
  ]);
  return base.stateFor('c').stale === false
    && revised.stateFor('c').stale === true
    && revised.stateFor('c').reasons.some((x) => x.id === 'a' && x.reason === 'revised_after_derivation')
    && revised.stateFor('a').stale === false;
});

await scenario('explicit missing ancestor is a staleness signal', () => {
  const index = buildDependencyIndex([mem('b', 1, { derivedFrom: ['mem_missing'] })]);
  return index.stateFor('b').stale === true
    && index.stateFor('b').reasons.some((x) => x.id === 'mem_missing' && x.reason === 'missing_ancestor');
});

await scenario('dependency cycle stales every member', () => {
  const index = buildDependencyIndex([
    mem('a', 1, { derivedFrom: ['b'] }),
    mem('b', 2, { derivedFrom: ['a'] }),
  ]);
  return index.stateFor('a').stale === true && index.stateFor('b').stale === true
    && (index.stateFor('a').reasons.some((x) => x.reason === 'dependency_cycle')
      || index.stateFor('b').reasons.some((x) => x.reason === 'dependency_cycle'));
});

await scenario('legacy run id in provenance is not a dependency', () => {
  const index = buildDependencyIndex([mem('note', 1, { provenance: ['run_123'] })]);
  return index.stateFor('note').stale === false;
});

await scenario('metadata edit is not content revision; text edit is', async (dir) => {
  const { archivist } = await freshArchivist(dir);
  const a = await archivist.record({ text: 'Project Apollo launches on Tuesday' });
  await archivist.record({ type: 'semantic', text: 'Apollo is on track', derivedFrom: [a.id] });
  await tick();
  await archivist.update(a.id, { importance: 5, tags: ['x'] }, { user: 'anon' });
  const afterMetadata = archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.text === 'Apollo is on track').stale;
  await tick();
  await archivist.update(a.id, { text: 'Project Apollo launches on Friday' }, { user: 'anon' });
  const afterContent = archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.text === 'Apollo is on track').stale;
  return afterMetadata === false && afterContent === true;
});

await scenario('forgetting an ancestor invalidates explicitly-derived beliefs', async (dir) => {
  const { archivist } = await freshArchivist(dir);
  const a = await archivist.record({ text: 'Project Apollo launches on Tuesday' });
  await archivist.record({ type: 'semantic', text: 'Apollo is on track', derivedFrom: [a.id] });
  await archivist.forget(a.id, { user: 'anon' });
  const hit = archivist.retrieve('Apollo', { k: 10 }).find((r) => r.memory.text === 'Apollo is on track');
  return hit.stale === true && hit.staleReasons.some((x) => x.id === a.id && x.reason === 'missing_ancestor');
});

await scenario('recording the same belief twice merges dependency edges', async (dir) => {
  const { archivist } = await freshArchivist(dir);
  const a = await archivist.record({ text: 'Base alpha' });
  const c = await archivist.record({ text: 'Base gamma' });
  const b1 = await archivist.record({ type: 'semantic', text: 'Synthesis rests on bases', derivedFrom: [a.id] });
  const b2 = await archivist.record({ type: 'semantic', text: 'Synthesis rests on bases', derivedFrom: [c.id] });
  return b1.id === b2.id && new Set(b2.derivedFrom).size === 2 && b2.derivedFrom.includes(a.id) && b2.derivedFrom.includes(c.id);
});

await scenario('stats counts stale beliefs', async (dir) => {
  const { archivist } = await freshArchivist(dir);
  const a = await archivist.record({ text: 'Project Apollo launches on Tuesday' });
  await archivist.record({ type: 'semantic', text: 'Apollo is on track', derivedFrom: [a.id] });
  await archivist.correct(a.id, { correction: 'Project Apollo launches on Friday' });
  return archivist.stats().staleBeliefs === 1;
});

const pad = (s, n) => String(s).padEnd(n);
console.log(`\n${pad('scenario', 58)} result`);
for (const r of results) console.log(`${pad(r.name, 58)} ${r.ok ? 'PASS' : 'FAIL'}${r.error ? `  (${r.error})` : ''}`);
const passed = results.filter((r) => r.ok).length;
console.log(`\nMEMORY-AUDIT ${passed}/${results.length} PASS`);
process.exit(passed === results.length ? 0 : 1);
