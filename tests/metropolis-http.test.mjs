import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { Store } from '../lib/store.mjs';

async function start() {
  const dir = await mkdtemp(join(tmpdir(), 'metropolis-http-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = createApp({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, store, base: `http://127.0.0.1:${server.address().port}` };
}

test('Metropolis control centre assets are served with hardened headers', async () => {
  const { server, base } = await start();
  try {
    const page = await fetch(`${base}/metropolis.html`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.match(await page.text(), /AI Agent Metropolis/);
    const script = await fetch(`${base}/metropolis.js`);
    assert.equal(script.status, 200);
    assert.match(await script.text(), /launchMission/);
    const style = await fetch(`${base}/metropolis.css`);
    assert.equal(style.status, 200);
  } finally { server.close(); }
});

test('runs API returns only the current owner\u2019s bounded run summaries', async () => {
  const { server, store, base } = await start();
  try {
    store.createRun({ conversationId: 'conversation-a', provider: 'mock', user: 'alice', mission: 'Alice task' });
    store.createRun({ conversationId: 'conversation-b', provider: 'mock', user: 'bob', mission: 'Bob task' });
    await store.save();

    const response = await fetch(`${base}/api/runs?limit=1`, { headers: { 'x-village-user': 'alice' } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.runs.length, 1);
    assert.equal(body.runs[0].mission, 'Alice task');
    assert.equal(body.runs[0].status, 'running');
    assert.equal('user' in body.runs[0], false);
    assert.equal('events' in body.runs[0], false);

    const anonymous = await (await fetch(`${base}/api/runs`)).json();
    assert.equal(anonymous.runs.length, 0);
  } finally { server.close(); }
});

test('runs API clamps oversized limits and safely handles invalid limits', async () => {
  const { server, store, base } = await start();
  try {
    for (let i = 0; i < 105; i++) store.createRun({ conversationId: `c-${i}`, user: 'anon', mission: `Task ${i}` });
    await store.save();
    const oversized = await (await fetch(`${base}/api/runs?limit=9999`)).json();
    assert.equal(oversized.runs.length, 100);
    const invalid = await (await fetch(`${base}/api/runs?limit=not-a-number`)).json();
    assert.equal(invalid.runs.length, 50);
  } finally { server.close(); }
});