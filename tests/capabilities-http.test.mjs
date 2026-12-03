import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { Store } from '../lib/store.mjs';

async function start() {
  const dir = await mkdtemp(join(tmpdir(), 'genesis-http-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = createApp({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}
const manifest = {
  skillId: 'python-basics', version: '1.0.0', name: 'Python Basics',
  description: 'Solve beginner Python exercises with tested examples.',
  instructions: 'Explain the approach, write a small solution, and check it against the stated requirements.',
  tools: ['python-runner'], inputs: ['problem statement'], outputs: ['solution', 'explanation'],
  sourceTaskIds: ['task-001'],
};

test('Genesis API creates, lists, filters, and retrieves candidate capabilities', async () => {
  const { server, base } = await start();
  try {
    const createdResponse = await fetch(`${base}/api/capabilities`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(manifest),
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.id, 'python-basics@1.0.0');
    assert.equal(created.status, 'candidate');
    const list = await (await fetch(`${base}/api/capabilities`)).json();
    assert.equal(list.capabilities.length, 1);
    const filtered = await (await fetch(`${base}/api/capabilities?status=approved`)).json();
    assert.equal(filtered.capabilities.length, 0);
    const detail = await fetch(`${base}/api/capabilities/${encodeURIComponent(created.id)}`);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).manifestHash, created.manifestHash);
  } finally { server.close(); }
});

test('Genesis API rejects malformed and duplicate capability proposals', async () => {
  const { server, base } = await start();
  try {
    const invalid = await fetch(`${base}/api/capabilities`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...manifest, skillId: 'Not Valid' }),
    });
    assert.equal(invalid.status, 422);
    const create = () => fetch(`${base}/api/capabilities`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(manifest),
    });
    assert.equal((await create()).status, 201);
    assert.equal((await create()).status, 409);
  } finally { server.close(); }
});
