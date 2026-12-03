import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, SCHEMA_VERSION } from '../lib/store.mjs';

async function tmpPath() {
  const dir = await mkdtemp(join(tmpdir(), 'av-store-'));
  return join(dir, 'state.json');
}

test('fresh store has schema version and defaults', async () => {
  const s = new Store(await tmpPath());
  await s.load();
  assert.equal(s.version, SCHEMA_VERSION);
  assert.deepEqual(s.data.wants, []);
  assert.deepEqual(s.data.audit, []);
});

test('round-trip preserves data and stamps version', async () => {
  const path = await tmpPath();
  const s = new Store(path);
  await s.load();
  await s.createConversation({ agentId: 'planner', title: 't', user: 'anon' });
  await s.addMemoryRecord({ id: 'm1', text: 'hello', user: 'anon' });
  await s.save();

  const s2 = new Store(path);
  await s2.load();
  assert.equal(s2.version, SCHEMA_VERSION);
  assert.equal(s2.listMemories('anon').length, 1);
  assert.equal(s2.listConversations('anon').length, 1);

  const onDisk = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(onDisk.version, SCHEMA_VERSION);
});

test('legacy v0 store is migrated to current schema and backed up', async () => {
  const path = await tmpPath();
  // Write a legacy store with no version field and a missing collection.
  await writeFile(path, JSON.stringify({
    conversations: {},
    memories: [{ id: 'old', text: 'legacy', user: 'anon' }],
    // runs/events/checkpoints/wants/world/audit intentionally missing
  }));

  const s = new Store(path);
  await s.load();
  assert.equal(s.version, SCHEMA_VERSION);
  assert.equal(s.data.memories.length, 1);
  assert.deepEqual(s.data.wants, []);
  assert.deepEqual(s.data.audit, []);
  assert.deepEqual(s.data.checkpoints, {});

  // A backup of the pre-migration file should exist.
  const bak = await readFile(`${path}.bak`, 'utf8');
  assert.equal(JSON.parse(bak).version, undefined);
});

test('newer-than-supported store is refused', async () => {
  const path = await tmpPath();
  await writeFile(path, JSON.stringify({ version: SCHEMA_VERSION + 1, conversations: {} }));
  const s = new Store(path);
  await assert.rejects(() => s.load(), /newer than supported/);
});

test('corrupt store is preserved and load rejects', async () => {
  const path = await tmpPath();
  await writeFile(path, '{ this is not valid json ');
  const s = new Store(path);
  await assert.rejects(() => s.load(), /corrupt/);
});

test('concurrent saves serialize without losing the final state', async () => {
  const path = await tmpPath();
  const s = new Store(path);
  await s.load();
  // Fire many saves concurrently; each queues through the save chain.
  const writes = [];
  for (let i = 0; i < 25; i++) {
    s.data.wants.push({ id: `w${i}`, text: `want ${i}`, user: 'anon', status: 'open' });
    writes.push(s.save());
  }
  await Promise.all(writes);
  const s2 = new Store(path);
  await s2.load();
  assert.equal(s2.data.wants.length, 25, 'all queued writes persisted');
});

test('tmp files are cleaned up after saves', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-store-'));
  const path = join(dir, 'state.json');
  const s = new Store(path);
  await s.load();
  await s.createConversation({ agentId: 'planner', title: 't', user: 'anon' });
  const { readdir } = await import('node:fs/promises');
  const files = await readdir(dir);
  assert.deepEqual(files, ['state.json'], 'no leftover .tmp files');
  await rm(dir, { recursive: true, force: true });
});

test('audit hash chain verifies and detects tampering', async () => {
  const s = new Store(await tmpPath());
  await s.load();
  assert.deepEqual(s.verifyAuditChain(), { ok: true, count: 0 });

  const a = await s.writeAudit({ verdict: 'allow', tool: 'clock', user: 'anon' });
  const b = await s.writeAudit({ verdict: 'deny', tool: 'sd_generate', user: 'anon' });
  const c = await s.writeAudit({ verdict: 'require_approval', tool: 'external_http', user: 'anon' });

  // Genesis record links to the zero prevHash.
  assert.equal(a.prevHash, '0'.repeat(64));
  assert.equal(a.seq, 1);
  // Each record links to the previous hash.
  assert.equal(b.prevHash, a.hash);
  assert.equal(c.prevHash, b.hash);

  const ok = s.verifyAuditChain();
  assert.deepEqual(ok, { ok: true, count: 3 });

  // Tamper with the middle record and confirm detection.
  s.data.audit[1].tool = 'rm -rf';
  const bad = s.verifyAuditChain();
  assert.equal(bad.ok, false);
  assert.equal(bad.brokenAt, 1);
  assert.match(bad.reason, /hash mismatch/);
});

test('audit chain survives save/load round-trip', async () => {
  const path = await tmpPath();
  const s = new Store(path);
  await s.load();
  await s.writeAudit({ verdict: 'allow', tool: 'clock', user: 'anon' });
  await s.writeAudit({ verdict: 'deny', tool: 'sd_generate', user: 'anon' });

  const s2 = new Store(path);
  await s2.load();
  const v = s2.verifyAuditChain();
  assert.equal(v.ok, true);
  assert.equal(v.count, 2);
});

test('corrupt store errors are marked recoverable and preserve a backup', async () => {
  const path = await tmpPath();
  await writeFile(path, '{ still not json');
  const s = new Store(path);
  await assert.rejects(() => s.load(), (err) => err.code === 'STORE_CORRUPT');
  const files = await import('node:fs/promises').then((fs) => fs.readdir(path.replace(/state\.json$/, '')));
  assert.ok(files.some((f) => f.startsWith('state.json.corrupt.')), `backup missing: ${files.join(',')}`);
});

test('reflection requests coalesce per user and complete once', async () => {
  const s = new Store(await tmpPath());
  await s.load();
  const a = await s.queueReflection('alice');
  const again = await s.queueReflection('alice');
  const b = await s.queueReflection('bob');
  assert.equal(a.id, again.id);
  assert.notEqual(a.id, b.id);
  assert.equal(s.listReflections({ user: 'alice', status: 'pending' }).length, 1);
  assert.equal(await s.completeReflection('alice'), 1);
  assert.equal(s.listReflections({ user: 'alice', status: 'pending' }).length, 0);
  assert.equal(await s.completeReflection('alice'), 0);
});

test('legacy records without a user remain visible to anon', async () => {
  const path = await tmpPath();
  await writeFile(path, JSON.stringify({
    version: 1,
    conversations: { c1: { id: 'c1', title: 'legacy', createdAt: 1, messages: [] } },
    memories: [{ id: 'm1', text: 'legacy memory' }],
    runs: {}, events: {}, checkpoints: {}, capabilities: [], wants: [], world: [], audit: [],
  }));
  const s = new Store(path);
  await s.load();
  assert.equal(s.listConversations('anon').length, 1);
  assert.equal(s.listMemories('anon').length, 1);
  assert.equal(s.listConversations('someone-else').length, 0);
});

test('finishRun clears a stale error when a run succeeds or resumes', async () => {
  const s = new Store(await tmpPath());
  await s.load();
  const run = s.createRun({ conversationId: 'c1', provider: 'mock', mission: 'do work' });
  await s.finishRun(run.id, { status: 'error', error: 'boom' });
  assert.equal(s.getRun(run.id).error, 'boom');
  run.status = 'running';
  await s.finishRun(run.id, { status: 'ok' });
  assert.equal(s.getRun(run.id).error, undefined);
  assert.equal(s.getRun(run.id).mission, 'do work');
});

test('listRuns is scoped and newest-first', async () => {
  const s = new Store(await tmpPath());
  await s.load();
  const a = s.createRun({ conversationId: 'c1', provider: 'mock', user: 'alice' });
  const b = s.createRun({ conversationId: 'c2', provider: 'mock', user: 'bob' });
  a.createdAt = 1000; b.createdAt = 2000;
  assert.deepEqual(s.listRuns({ user: 'alice' }).map((r) => r.id), [a.id]);
  assert.deepEqual(s.listRuns().map((r) => r.id), [b.id, a.id]);
  assert.deepEqual(s.listRuns({ sinceMs: 1500 }).map((r) => r.id), [b.id]);
});

test('schema v2 migrates persistent citizens without changing existing data', async () => {
  const path = await tmpPath();
  await writeFile(path, JSON.stringify({
    version: 2,
    conversations: {},
    memories: [{ id: 'legacy-memory', text: 'keep me', user: 'anon' }],
    runs: {},
    events: {},
    checkpoints: {},
    capabilities: [],
    wants: [],
    world: [],
    audit: [],
    reflections: [],
    video: { projects: {}, jobs: {} },
  }));

  const store = new Store(path);
  await store.load();
  assert.equal(store.version, SCHEMA_VERSION);
  assert.deepEqual(store.data.citizens, {});
  assert.equal(store.data.memories[0].id, 'legacy-memory');
  const backup = JSON.parse(await readFile(`${path}.bak`, 'utf8'));
  assert.equal(backup.version, 2);
});

test('citizen records survive store reload and remain owner-scoped', async () => {
  const path = await tmpPath();
  const first = new Store(path);
  await first.load();
  await first.registerCitizen({
    id: 'citizen-ada', name: 'Ada', role: 'builder', owner: 'user-a',
    status: 'active', skills: {}, createdAt: 1, updatedAt: 1,
  });

  const second = new Store(path);
  await second.load();
  assert.equal(second.getCitizen('citizen-ada').name, 'Ada');
  assert.equal(second.listCitizens({ owner: 'user-a' }).length, 1);
  assert.equal(second.listCitizens({ owner: 'user-b' }).length, 0);
});
