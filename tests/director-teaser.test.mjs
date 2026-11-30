import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planProject } from '../lib/director.mjs';
import {
  TEASER_SCHEMA,
  buildTeaserArgs,
  buildTeaserCards,
  buildTeaserFilters,
  describeTeaser,
  isTeaserFilename,
  readableInk,
  renderTeaser,
  teaserFilename,
  teaserLayout,
  wrapTeaserText,
} from '../lib/director-teaser.mjs';

const OPTIONS = {
  brief: 'A 12 second premium promo for my coffee shop',
  durationSeconds: 12,
  scenes: 4,
  platform: 'square',
  tone: 'premium',
  seed: 'teaser-test',
};

function contrast(hex) {
  const channel = (value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = (value) => {
    const text = value.replace('#', '');
    return 0.2126 * channel(parseInt(text.slice(0, 2), 16))
      + 0.7152 * channel(parseInt(text.slice(2, 4), 16))
      + 0.0722 * channel(parseInt(text.slice(4, 6), 16));
  };
  const a = lum(hex);
  const b = lum(readableInk(hex));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('teaser cards follow the plan and keep text readable', () => {
  const plan = planProject(OPTIONS);
  const cards = buildTeaserCards(plan);
  assert.equal(cards.length, plan.scenes.length);

  cards.forEach((card, index) => {
    const scene = plan.scenes[index];
    assert.equal(card.sceneId, scene.id);
    assert.equal(card.startMs, scene.startMs);
    assert.equal(card.endMs, scene.endMs);
    assert.match(card.background, /^#[0-9a-f]{6}$/i);
    assert.match(card.ink, /^#[0-9a-f]{6}$/i);
    assert.match(card.accent, /^#[0-9a-f]{6}$/i);
    assert.ok(card.headline.length > 0);
    assert.ok(card.headlineLines.length > 0);
    assert.ok(card.headlineLines.every((line) => line.length <= teaserLayout(plan).headlineMaxChars));
    assert.ok(contrast(card.background) >= 3.5);
    for (const caption of card.captions) {
      assert.ok(caption.startMs >= card.startMs);
      assert.ok(caption.endMs <= card.endMs);
      assert.ok(caption.lines.length >= 1 && caption.lines.length <= 2);
    }
  });
});

test('wrapTeaserText wraps, bounds, and ellipsizes overflow', () => {
  assert.deepEqual(wrapTeaserText('', 10, 2), ['']);
  const wrapped = wrapTeaserText('one two three four five six seven', 10, 2);
  assert.ok(wrapped.length <= 2);
  assert.ok(wrapped.every((line) => line.length <= 10));
  assert.ok(wrapped.at(-1).endsWith('…'));
  assert.equal(wrapTeaserText('short', 10, 2).join(' '), 'short');
  const longWord = wrapTeaserText('abcdefghijklmnop', 8, 1);
  assert.equal(longWord.length, 1);
  assert.ok(longWord[0].length <= 8);
  assert.ok(longWord[0].endsWith('…'));
});

test('teaser layout scales with the canvas and respects the aspect', () => {
  const square = teaserLayout(planProject(OPTIONS));
  const vertical = teaserLayout(planProject({ ...OPTIONS, platform: 'reels', aspect: '9:16' }));
  assert.equal(square.headlineSize, vertical.headlineSize);
  assert.ok(square.headlineMaxChars > 0);
  assert.ok(vertical.maxHeadlineLines >= square.maxHeadlineLines);
  assert.ok(square.captionY > 0 && square.captionY < 1080);
});

test('teaser filters draw palette cards, captions, and fades', () => {
  const plan = planProject(OPTIONS);
  const cards = buildTeaserCards(plan);
  const font = '/tmp/font.ttf';
  const filters = buildTeaserFilters(plan, { cards, fontFile: font });
  assert.equal((filters.match(/drawbox=/g) ?? []).length, cards.length * 3);
  assert.ok((filters.match(/drawtext=/g) ?? []).length >= cards.length * 4);
  assert.match(filters, /enable='between\(t,0\.000,/);
  assert.match(filters, /fade=t=in:st=0/);
  assert.match(filters, /fade=t=out:st=/);
  assert.match(filters, /AGENT VILLAGE · DIRECTOR/);
  assert.throws(() => buildTeaserFilters(plan, { cards, fontFile: null }), (error) => error.status === 503);
});

test('teaser ffmpeg args are a deterministic, silent 1080p encode', () => {
  const plan = planProject(OPTIONS);
  const args = buildTeaserArgs(plan, '/tmp/out.mp4', { fontFile: '/tmp/font.ttf' });
  assert.equal(args[0], '-y');
  assert.ok(args.includes('-f'));
  assert.ok(args.includes('lavfi'));
  const input = args[args.indexOf('-i') + 1];
  assert.match(input, /^color=c=0x[0-9a-f]{6}:s=1080x1080:r=30:d=12\.000$/);
  assert.ok(args.includes('-an'));
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('yuv420p'));
  assert.ok(args.includes('+faststart'));
  assert.equal(args.at(-1), '/tmp/out.mp4');
  assert.throws(() => buildTeaserArgs(plan, '', { fontFile: '/tmp/font.ttf' }), /outputPath required/);
});

test('teaser filenames are stable, safe, and change with the plan', () => {
  const plan = planProject(OPTIONS);
  const first = teaserFilename(plan);
  assert.equal(teaserFilename(plan), first);
  assert.match(first, /^[a-z0-9][a-z0-9_-]*\.mp4$/);
  assert.equal(isTeaserFilename(first), true);
  assert.equal(isTeaserFilename('../secret.mp4'), false);
  assert.equal(isTeaserFilename('nested/name.mp4'), false);

  const edited = structuredClone(plan);
  edited.scenes[0].onScreenText = 'A DIFFERENT HOOK';
  assert.notEqual(teaserFilename(edited), first);
});

test('describeTeaser reports the card and caption contract', () => {
  const plan = planProject(OPTIONS);
  const info = describeTeaser(plan);
  assert.equal(info.schema, TEASER_SCHEMA);
  assert.equal(info.scenes, plan.scenes.length);
  assert.equal(info.captions, plan.captions.length);
  assert.equal(info.cards.length, plan.scenes.length);
  assert.equal(info.width, plan.width);
  assert.equal(info.height, plan.height);
  assert.equal(info.fps, plan.fps);
});

test('renderTeaser renders once, caches, and cleans temporary files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-teaser-'));
  const outputDir = join(dir, 'out');
  const font = join(dir, 'font.ttf');
  await writeFile(font, 'fake-font');
  const plan = planProject(OPTIONS);
  let calls = 0;
  const run = async (args) => {
    calls += 1;
    await writeFile(args.at(-1), 'fake-mp4-bytes');
  };
  try {
    const first = await renderTeaser(plan, { outputDir, fontFile: font, run });
    assert.equal(first.cached, false);
    assert.equal(first.bytes, 'fake-mp4-bytes'.length);
    assert.equal(first.scenes, plan.scenes.length);
    assert.match(first.url, /^\/api\/director\/teaser\/[a-z0-9_-]+\.mp4$/);
    assert.deepEqual(await readdir(outputDir), [first.filename]);

    const second = await renderTeaser(plan, { outputDir, fontFile: font, run });
    assert.equal(second.cached, true);
    assert.equal(calls, 1);

    const edited = structuredClone(plan);
    edited.scenes[0].onScreenText = 'A DIFFERENT HOOK';
    const third = await renderTeaser(edited, { outputDir, fontFile: font, run });
    assert.equal(third.cached, false);
    assert.notEqual(third.filename, first.filename);
    assert.equal(calls, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('renderTeaser removes the temp file when ffmpeg fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-teaser-fail-'));
  const outputDir = join(dir, 'out');
  const font = join(dir, 'font.ttf');
  await writeFile(font, 'fake-font');
  try {
    await assert.rejects(
      renderTeaser(planProject(OPTIONS), {
        outputDir,
        fontFile: font,
        run: async () => { throw new Error('boom'); },
      }),
      /boom/,
    );
    const entries = await readdir(outputDir).catch(() => []);
    assert.deepEqual(entries, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('renderTeaser refuses to run without a font', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-teaser-font-'));
  try {
    await assert.rejects(
      renderTeaser(planProject(OPTIONS), { outputDir: dir, fontFile: null, run: async () => {} }),
      (error) => error.status === 503 && /font file/.test(error.message),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('renderTeaser rejects an invalid plan', async () => {
  await assert.rejects(
    renderTeaser({ scenes: [] }, { fontFile: '/tmp/font.ttf', run: async () => {} }),
    (error) => error.status === 422,
  );
});
