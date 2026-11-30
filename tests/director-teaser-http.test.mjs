import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { Store } from '../lib/store.mjs';
import { planProject } from '../lib/director.mjs';
import { ffmpegAvailable } from '../lib/video/render.mjs';

const canRender = await ffmpegAvailable();

async function start() {
  const dir = await mkdtemp(join(tmpdir(), 'av-teaser-http-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = createApp({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

function post(base, body) {
  return fetch(`${base}/api/director/teaser`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('teaser rejects a missing or empty plan', async () => {
  const { server, base } = await start();
  try {
    for (const body of [{}, { plan: null }, { plan: {} }, { plan: { scenes: [] } }]) {
      const res = await post(base, body);
      assert.equal(res.status, 422);
      assert.match(res.headers.get('content-type') ?? '', /application\/problem\+json/);
      const problem = await res.json();
      assert.equal(problem.status, 422);
    }
  } finally { server.close(); }
});

test('teaser rejects unsafe and unknown filenames', async () => {
  const { server, base } = await start();
  try {
    for (const name of ['nope.mp4', '..%2fserver.mjs', 'nested%2fname.mp4', 'x.txt']) {
      const res = await fetch(`${base}/api/director/teaser/${name}`);
      assert.equal(res.status, 404);
    }
  } finally { server.close(); }
});

test('teaser renders, serves, and supports byte ranges', { skip: !canRender }, async () => {
  const { server, base } = await start();
  try {
    const plan = planProject({
      brief: 'A 6 second promo for my coffee shop',
      durationSeconds: 6,
      scenes: 3,
      platform: 'square',
      seed: 'teaser-http',
    });
    const res = await post(base, { plan });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.width, plan.width);
    assert.equal(body.height, plan.height);
    assert.equal(body.fps, plan.fps);
    assert.equal(body.durationMs, plan.durationMs);
    assert.equal(body.scenes, 3);
    assert.ok(body.bytes > 1_000);
    assert.match(body.url, /^\/api\/director\/teaser\/[a-z0-9_-]+\.mp4$/);

    const media = await fetch(`${base}${body.url}`);
    assert.equal(media.status, 200);
    assert.equal(media.headers.get('content-type'), 'video/mp4');
    assert.equal(media.headers.get('accept-ranges'), 'bytes');
    const bytes = Buffer.from(await media.arrayBuffer());
    assert.equal(bytes.length, body.bytes);
    assert.equal(bytes.subarray(4, 8).toString('ascii'), 'ftyp');

    const range = await fetch(`${base}${body.url}`, { headers: { Range: 'bytes=0-99' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), `bytes 0-99/${body.bytes}`);
    assert.equal((await range.arrayBuffer()).byteLength, 100);

    const invalid = await fetch(`${base}${body.url}`, { headers: { Range: `bytes=${body.bytes}-` } });
    assert.equal(invalid.status, 416);

    const head = await fetch(`${base}${body.url}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get('content-length')), body.bytes);
  } finally { server.close(); }
});
