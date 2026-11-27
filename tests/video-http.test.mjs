import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.mjs';

process.env.VILLAGE_VIDEO = '1';
process.env.VILLAGE_OFFLINE = '1';
const { createApp } = await import('../server.mjs');

async function start() {
  const dir = await mkdtemp(join(tmpdir(), 'av-video-http-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = createApp({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('video capabilities are exposed when the flag is on', async () => {
  const { server, base } = await start();
  try {
    const res = await fetch(`${base}/api/video/capabilities`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.minResolution, '1920x1080');
    assert.ok(body.presets.includes('1080p60'));
    assert.equal(body.sourcing.watermarkStrip.enabled, false);
  } finally { server.close(); }
});

test('video tools are registered in the tool catalog', async () => {
  const { server, base } = await start();
  try {
    const res = await fetch(`${base}/api/tools`);
    const body = await res.json();
    assert.equal(body.video, true);
    const names = body.tools.map((t) => t.name);
    assert.ok(names.includes('video_timeline_create'));
    assert.ok(names.includes('video_render_start'));
    assert.ok(names.includes('video_capabilities'));
  } finally { server.close(); }
});

test('projects can be created and read over HTTP', async () => {
  const { server, base } = await start();
  try {
    const created = await fetch(`${base}/api/video/projects`, json('POST', { title: 'Night city', quality: '1080p60' }));
    assert.equal(created.status, 201);
    const project = await created.json();
    assert.equal(project.width, 1920);
    assert.equal(project.fps, 60);

    const got = await fetch(`${base}/api/video/projects/${project.id}`);
    assert.equal(got.status, 200);
    assert.equal((await got.json()).title, 'Night city');

    const list = await fetch(`${base}/api/video/projects`);
    assert.equal((await list.json()).projects.length, 1);
  } finally { server.close(); }
});

test('unlicensed clip sources are rejected; watermark route needs flag', async () => {
  const { server, base } = await start();
  try {
    const p = await (await fetch(`${base}/api/video/projects`, json('POST', { title: 'x' }))).json();
    const bad = await fetch(`${base}/api/video/projects/${p.id}/assets`, json('POST', { src: 'https://evil.example/clip.mp4' }));
    assert.equal(bad.status, 422);

    const wm = await fetch(`${base}/api/video/projects/${p.id}/watermark`, json('POST', { sourceUrl: 'https://www.tiktok.com/@a/video/1', consent: true, consentId: 'consent-abcdef', box: { x: 0, y: 0, w: 10, h: 10 } }));
    assert.equal(wm.status, 422);
  } finally { server.close(); }
});

test('plan endpoint returns a director plan and checklist', async () => {
  const { server, base } = await start();
  try {
    const res = await fetch(`${base}/api/video/plan`, json('POST', { message: 'Make a 15s TikTok edit about the city at night', durationMs: 15000 }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.plan.platform, 'tiktok');
    assert.ok(body.plan.scenes.length >= 3);
    assert.ok(body.checklist.length > 0);
  } finally { server.close(); }
});

test('agent card advertises the video skill', async () => {
  const { server, base } = await start();
  try {
    const res = await fetch(`${base}/.well-known/agent-card.json`);
    assert.equal(res.status, 200);
    const card = await res.json();
    assert.ok(card.skills.some((s) => s.id === 'video-edit'));
  } finally { server.close(); }
});

test('AG-UI endpoint streams typed events', async () => {
  const { server, base } = await start();
  try {
    const res = await fetch(`${base}/ag-ui/run`, json('POST', { message: 'what is 2+2?', threadId: 't-1' }));
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /event: RUN_STARTED/);
    assert.match(text, /event: RUN_FINISHED/);
    assert.match(text, /TEXT_MESSAGE_CONTENT/);
  } finally { server.close(); }
});

test('A2A message/send returns a completed task with an artifact', async () => {
  const { server, base } = await start();
  try {
    const res = await fetch(`${base}/a2a`, json('POST', {
      jsonrpc: '2.0', id: 7, method: 'message/send',
      params: { message: { role: 'user', parts: [{ kind: 'text', text: 'what is 2+2?' }] } },
    }));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.id, 7);
    assert.equal(body.result.kind, 'task');
    assert.equal(body.result.status.state, 'completed');
    assert.ok(body.result.artifacts[0].parts[0].text.length > 0);
  } finally { server.close(); }
});
