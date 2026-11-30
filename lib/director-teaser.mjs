// lib/director-teaser.mjs — turn a Director plan into a silent MP4 teaser.
//
// The teaser is built from the plan, not from footage: each scene becomes a
// full-frame palette card, with the scene label, on-screen text, a large ghost
// number, and the plan's burned-in captions. One ffmpeg pass renders the whole
// thing from a synthetic color source, so it stays deterministic and needs no
// uploaded media.
//
// Rendering is optional at runtime: the Director page works without ffmpeg and
// the API returns 503 with an actionable hint when the binary is missing.

import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePlan } from './director.mjs';
import { FFMPEG_BIN, ffmpegAvailable } from './video/render.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
export const TEASER_DIR = resolve(join(HERE, '..', 'media', 'teasers'));

export const TEASER_SCHEMA = 'agent-village/director-teaser@1';

const FONT_CANDIDATES = [
  process.env.DIRECTOR_TEASER_FONT,
  process.env.VILLAGE_VIDEO_FONT,
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/Helvetica.ttc',
  '/Library/Fonts/Arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
];

function fail(message, status = 422) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function findTeaserFont() {
  return FONT_CANDIDATES.find((path) => typeof path === 'string' && path.length > 0 && existsSync(path)) ?? null;
}

function luminance(hex) {
  const text = String(hex ?? '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(text)) return 0;
  const channels = [0, 2, 4].map((offset) => {
    const value = parseInt(text.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a, b) {
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return (high + 0.05) / (low + 0.05);
}

export function readableInk(hex) {
  return luminance(hex) > 0.179 ? '#0b0d12' : '#ffffff';
}

function pad(value, width = 2) {
  return String(value).padStart(width, '0');
}

function seconds(ms) {
  return (Math.max(0, ms) / 1000).toFixed(3);
}

function clean(value, max = 600) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Wrap by characters (not glyph metrics) so the same helper works on the page
// and in the renderer. Overflow is truncated with an ellipsis rather than
// silently dropping a line.
export function wrapTeaserText(value, maxChars, maxLines = 2) {
  const words = clean(value, 2_000).split(' ').filter(Boolean);
  const limit = Math.max(4, Math.floor(maxChars));
  const lines = [];
  let line = '';
  let index = 0;
  while (index < words.length && lines.length < maxLines) {
    const word = words[index];
    if (!line) {
      if (word.length > limit) {
        lines.push(`${word.slice(0, limit - 1)}…`);
        index += 1;
        line = '';
        continue;
      }
      line = word;
      index += 1;
      continue;
    }
    if (`${line} ${word}`.length <= limit) {
      line = `${line} ${word}`;
      index += 1;
      continue;
    }
    lines.push(line);
    line = '';
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (index < words.length && lines.length > 0) {
    const last = lines[lines.length - 1];
    if (!last.endsWith('…')) lines[lines.length - 1] = `${last.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
  }
  return lines.length ? lines : [''];
}

export function teaserLayout(plan) {
  const unit = Math.min(plan.width, plan.height);
  const headlineSize = Math.max(28, Math.round(unit * 0.066));
  const captionSize = Math.max(20, Math.round(unit * 0.034));
  return {
    labelSize: Math.max(14, Math.round(unit * 0.02)),
    headlineSize,
    captionSize,
    footerSize: Math.max(12, Math.round(unit * 0.016)),
    numberSize: Math.max(80, Math.round(unit * 0.24)),
    headlineMaxChars: Math.max(12, Math.floor((plan.width * 0.84) / (headlineSize * 0.58))),
    captionMaxChars: Math.max(18, Math.floor((plan.width * 0.82) / (captionSize * 0.52))),
    maxHeadlineLines: plan.aspect === '9:16' ? 3 : 2,
    maxCaptionLines: 2,
    margin: Math.round(plan.width * 0.06),
    captionY: Math.round(plan.height * (plan.aspect === '9:16' ? 0.7 : 0.76)),
  };
}

export function buildTeaserCards(plan) {
  const layout = teaserLayout(plan);
  const paletteAccent = plan.palette?.colors?.find((color) => color.role === 'accent')?.hex
    ?? plan.palette?.sceneColors?.[1]
    ?? '#ffffff';
  const captions = Array.isArray(plan.captions) ? plan.captions : [];

  return plan.scenes.map((scene, index) => {
    const background = /^#[0-9a-f]{6}$/i.test(String(scene.color ?? '')) ? scene.color : '#111111';
    const ink = readableInk(background);
    const accent = contrast(luminance(background), luminance(paletteAccent)) >= 1.6 ? paletteAccent : ink;
    const sceneCaptions = captions
      .filter((cue) => cue.sceneId === scene.id)
      .map((cue) => ({
        id: cue.id,
        startMs: cue.startMs,
        endMs: cue.endMs,
        text: clean(cue.text, 600),
        lines: wrapTeaserText(cue.text, layout.captionMaxChars, layout.maxCaptionLines),
      }));
    return {
      sceneId: scene.id,
      index: index + 1,
      role: scene.role,
      startMs: scene.startMs,
      endMs: scene.endMs,
      durationMs: scene.endMs - scene.startMs,
      background,
      ink,
      accent,
      label: `SC ${pad(index + 1)} · ${String(scene.role).toUpperCase()}`,
      headline: clean(scene.onScreenText, 140),
      headlineLines: wrapTeaserText(scene.onScreenText, layout.headlineMaxChars, layout.maxHeadlineLines),
      captions: sceneCaptions,
    };
  });
}

function escapeDrawtext(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%')
    .replace(/\n/g, ' ');
}

function hexColor(hex, alpha = 1) {
  const safe = /^#[0-9a-f]{6}$/i.test(String(hex)) ? String(hex).slice(1) : '000000';
  return `0x${safe}${alpha < 1 ? `@${alpha}` : ''}`;
}

function drawtext({ text, x, y, size, color, fontFile, alpha = 1, box = null, enable = null }) {
  const parts = [
    `fontfile='${escapeDrawtext(fontFile)}'`,
    `text='${escapeDrawtext(text)}'`,
    `fontcolor=${hexColor(color, alpha)}`,
    `fontsize=${size}`,
    `x=${x}`,
    `y=${y}`,
  ];
  if (box) {
    parts.push('box=1', `boxcolor=${hexColor(box.color, box.alpha ?? 0.88)}`, `boxborderw=${Math.round(size * 0.34)}`);
  }
  if (enable) parts.push(`enable='between(t,${seconds(enable.startMs)},${seconds(enable.endMs)})'`);
  return `drawtext=${parts.join(':')}`;
}

function drawbox({ x, y, width, height, color, enable }) {
  return `drawbox=x=${x}:y=${y}:w=${width}:h=${height}:color=${hexColor(color)}:t=fill:enable='between(t,${seconds(enable.startMs)},${seconds(enable.endMs)})'`;
}

export function buildTeaserFilters(plan, { cards = buildTeaserCards(plan), fontFile } = {}) {
  if (!fontFile) throw fail('teaser rendering needs a font file; set DIRECTOR_TEASER_FONT', 503);
  const layout = teaserLayout(plan);
  const { width, height, durationMs } = plan;
  const barHeight = Math.max(4, Math.round(height * 0.012));
  const lineHeight = Math.round(layout.headlineSize * 1.16);
  const captionLineHeight = Math.round(layout.captionSize * 1.25);
  const filters = [];

  for (const card of cards) {
    const window = { startMs: card.startMs, endMs: card.endMs };
    filters.push(drawbox({ x: 0, y: 0, width: 'iw', height: 'ih', color: card.background, enable: window }));
    filters.push(drawbox({ x: 0, y: 0, width: 'iw', height: barHeight, color: card.accent, enable: window }));
    filters.push(drawbox({ x: 0, y: `ih-${barHeight}`, width: 'iw', height: barHeight, color: card.accent, enable: window }));

    filters.push(drawtext({
      text: card.label,
      x: layout.margin,
      y: Math.round(height * 0.055),
      size: layout.labelSize,
      color: card.ink,
      alpha: 0.72,
      fontFile,
      enable: window,
    }));
    filters.push(drawtext({
      text: 'AGENT VILLAGE · DIRECTOR',
      x: `w-text_w-${layout.margin}`,
      y: Math.round(height * 0.055),
      size: layout.footerSize,
      color: card.ink,
      alpha: 0.58,
      fontFile,
      enable: window,
    }));

    const headlineTop = Math.round(height * 0.4 - ((card.headlineLines.length - 1) * lineHeight) / 2);
    card.headlineLines.forEach((line, index) => {
      if (!line) return;
      filters.push(drawtext({
        text: line,
        x: '(w-text_w)/2',
        y: headlineTop + index * lineHeight,
        size: layout.headlineSize,
        color: card.ink,
        fontFile,
        enable: window,
      }));
    });

    filters.push(drawtext({
      text: pad(card.index),
      x: `w-text_w-${layout.margin}`,
      y: Math.round(height * 0.6),
      size: layout.numberSize,
      color: card.ink,
      alpha: 0.1,
      fontFile,
      enable: window,
    }));

    for (const caption of card.captions) {
      const captionTop = layout.captionY - ((caption.lines.length - 1) * captionLineHeight) / 2;
      caption.lines.forEach((line, index) => {
        if (!line) return;
        filters.push(drawtext({
          text: line,
          x: '(w-text_w)/2',
          y: captionTop + index * captionLineHeight,
          size: layout.captionSize,
          color: card.background,
          fontFile,
          box: { color: card.ink, alpha: 0.88 },
          enable: { startMs: caption.startMs, endMs: caption.endMs },
        }));
      });
    }
  }

  const durationSeconds = durationMs / 1000;
  const fadeOut = Math.min(0.45, Math.max(0.1, durationSeconds / 3));
  filters.push(`fade=t=in:st=0:d=${Math.min(0.35, durationSeconds / 3).toFixed(3)}`);
  filters.push(`fade=t=out:st=${Math.max(0, durationSeconds - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
  return filters.join(',');
}

export function buildTeaserArgs(plan, outputPath, { fontFile, cards = buildTeaserCards(plan) } = {}) {
  if (typeof outputPath !== 'string' || !outputPath.trim()) throw fail('outputPath required');
  if (!plan?.width || !plan?.height || !plan?.fps || !plan?.durationMs) {
    throw fail('plan is missing canvas or timing fields');
  }
  const filters = buildTeaserFilters(plan, { fontFile, cards });
  const background = plan.palette?.colors?.[0]?.hex ?? '#0b0d12';
  return [
    '-y',
    '-f', 'lavfi',
    '-i', `color=c=${hexColor(background)}:s=${plan.width}x${plan.height}:r=${plan.fps}:d=${seconds(plan.durationMs)}`,
    '-vf', filters,
    '-an',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-r', String(plan.fps),
    '-g', String(Math.max(24, plan.fps * 2)),
    '-movflags', '+faststart',
    outputPath,
  ];
}

export function teaserFilename(plan) {
  const hash = createHash('sha256').update(JSON.stringify(plan)).digest('hex').slice(0, 12);
  const slug = String(plan.id ?? 'director')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'director';
  return `${slug}-${hash}.mp4`;
}

export function isTeaserFilename(name) {
  return typeof name === 'string' && /^[a-z0-9][a-z0-9_-]{0,80}\.mp4$/.test(name);
}

export function describeTeaser(plan) {
  const cards = buildTeaserCards(plan);
  return {
    schema: TEASER_SCHEMA,
    id: plan.id,
    title: plan.title,
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    aspect: plan.aspect,
    durationMs: plan.durationMs,
    scenes: cards.length,
    captions: cards.reduce((total, card) => total + card.captions.length, 0),
    cards: cards.map((card) => ({
      sceneId: card.sceneId,
      role: card.role,
      startMs: card.startMs,
      endMs: card.endMs,
      background: card.background,
      ink: card.ink,
      headline: card.headline,
    })),
  };
}

function runFfmpeg(args, { bin = FFMPEG_BIN, timeoutMs = 5 * 60 * 1000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    let stderr = '';
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      reject(new Error(`ffmpeg spawn failed: ${error.message}`));
      return;
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }, timeoutMs);
    child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4_000); });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`ffmpeg spawn failed: ${error.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolvePromise({ ok: true });
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-1_500)}`));
    });
  });
}

const inflight = new Map();

export async function renderTeaser(plan, {
  outputDir = TEASER_DIR,
  fontFile,
  bin = FFMPEG_BIN,
  run = runFfmpeg,
  now = Date.now,
} = {}) {
  const normalized = normalizePlan(plan);
  const cards = buildTeaserCards(normalized);
  if (cards.length === 0) throw fail('plan has no scenes to render');
  const filename = teaserFilename(normalized);
  const outputPath = resolve(outputDir, filename);
  const resolvedFont = fontFile === undefined ? findTeaserFont() : fontFile;
  if (!resolvedFont) throw fail('teaser rendering needs a font file; set DIRECTOR_TEASER_FONT', 503);

  const existing = await stat(outputPath).catch(() => null);
  if (existing?.isFile() && existing.size > 0) {
    return {
      ...describeTeaser(normalized),
      filename,
      url: `/api/director/teaser/${filename}`,
      bytes: existing.size,
      cached: true,
    };
  }

  if (run === runFfmpeg && bin === FFMPEG_BIN && !(await ffmpegAvailable())) {
    throw fail('teaser rendering needs ffmpeg; install it or set FFMPEG_PATH', 503);
  }

  if (inflight.has(outputPath)) return inflight.get(outputPath);
  const job = (async () => {
    await mkdir(dirname(outputPath), { recursive: true });
    const temp = `${outputPath}.${process.pid}.${now()}.tmp.mp4`;
    const started = now();
    try {
      await run(buildTeaserArgs(normalized, temp, { fontFile: resolvedFont, cards }), { bin });
      await rename(temp, outputPath);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      throw error;
    }
    const info = await stat(outputPath);
    return {
      ...describeTeaser(normalized),
      filename,
      url: `/api/director/teaser/${filename}`,
      bytes: info.size,
      renderMs: now() - started,
      cached: false,
    };
  })().finally(() => inflight.delete(outputPath));
  inflight.set(outputPath, job);
  return job;
}
