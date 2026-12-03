import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { Store } from '../lib/store.mjs';

async function start() {
  const dir = await mkdtemp(join(tmpdir(), 'genesis-citizens-http-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = createApp({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, store, base: `http://127.0.0.1:${server.address().port}` };
}

test('Citizen API creates, lists and retrieves owner-scoped persistent citizens', async () => {
  const { server, base } = await start();
  try {
    const createdResponse = await fetch(`${base}/api/citizens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'citizen-ada', name: 'Ada', role: 'builder' }),
    });
    assert.equal(createdResponse.status, 201);
    const citizen = await createdResponse.json();
    assert.equal(citizen.id, 'citizen-ada');
    assert.equal(citizen.role, 'builder');
    assert.equal(citizen.status, 'active');
    assert.deepEqual(citizen.skills, {});

    const list = await (await fetch(`${base}/api/citizens`)).json();
    assert.equal(list.citizens.length, 1);
    const detail = await fetch(`${base}/api/citizens/citizen-ada`);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).name, 'Ada');
  } finally { server.close(); }
});

test('Citizen API rejects invalid roles and duplicate identities', async () => {
  const { server, base } = await start();
  try {
    const post = (body) => fetch(`${base}/api/citizens`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal((await post({ name: 'Ada', role: 'superuser' })).status, 422);
    const valid = { id: 'citizen-ada', name: 'Ada', role: 'builder' };
    assert.equal((await post(valid)).status, 201);
    assert.equal((await post(valid)).status, 409);
  } finally { server.close(); }
});

test('Citizen API assigns approved capabilities but never marks them learned', async () => {
  const { server, store, base } = await start();
  try {
    await store.registerCitizen({
      id: 'citizen-ada', name: 'Ada', role: 'builder', owner: 'anon',
      status: 'active', skills: {}, createdAt: Date.now(), updatedAt: Date.now(),
    });
    await store.registerCapability({
      id: 'python-basics@1.0.0', skillId: 'python-basics', version: '1.0.0',
      status: 'candidate', manifestHash: 'a'.repeat(64), instructions: 'untrusted skill guidance',
    });

    const endpoint = `${base}/api/citizens/citizen-ada/skills`;
    const body = { capabilityId: 'python-basics@1.0.0' };
    const candidate = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(candidate.status, 409);

    await store.updateCapability('python-basics@1.0.0', {
      ...store.listCapabilities()[0], status: 'approved',
    });
    const assigned = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(assigned.status, 201);
    const result = await assigned.json();
    assert.equal(result.assignment.status, 'assigned');
    assert.equal('learned' in result.assignment, false);
    assert.equal('competency' in result.assignment, false);

    const skills = await (await fetch(endpoint)).json();
    assert.equal(skills.skills.length, 1);
    assert.equal(skills.skills[0].status, 'assigned');
  } finally { server.close(); }
});
