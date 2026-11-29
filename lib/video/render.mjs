import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTimeline, timelineDuration } from './timeline.mjs';
import { buildEffectChain } from './effects.mjs';
import { buildKeyframeFilter } from './keyframes.mjs';

// Prefer an explicit override, then the repo-local binary installed by the
// operator, then whatever is on PATH. Keeping the lookup here means every
// caller (API, tools, pipeline) sees the same binary.
const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '../..');
const LOCAL_FFMPEG = resolvePath(REPO_ROOT, 'bin/ffmpeg');
export const FFMPEG_BIN = process.env.FFMPEG_PATH || (existsSync(LOCAL_FFMPEG) ? LOCAL_FFMPEG : 'ffmpeg');

let _available = null;

export async function ffmpegAvailable() {
  if (_available !== null) return _available;
  _available = await new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let child;
    try {
      child = spawn(FFMPEG_BIN, ['-version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return finish(false);
    }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(false); }, 5000);
    child.on('error', () => { clearTimeout(timer); finish(false); });
    child.on('close', (code) => { clearTimeout(timer); finish(code === 0); });
    child.stdout?.resume();
    child.stderr?.resume();
  });
  return _available;
}

function assetInputs(timeline, clips) {
  const order = [];
  const index = new Map();
  for (const c of clips) {
    if (!c.assetId || index.has(c.assetId)) continue;
    const asset = timeline.assets[c.assetId];
    if (!asset) continue;
    index.set(c.assetId, order.length);
    order.push(asset);
  }
  return { order, index };
}

function escapeDrawtext(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/:/g, '\\:')
    .replace(/%/g, '\\%')
    .replace(/\n/g, ' ');
}

// Pure, testable ffmpeg argument builder. Assembles the primary video track
// (all video tracks concatenated in start order), the audio track, per-asset
// watermark filters, and optional drawtext captions when a font is configured.
export function buildFfmpegArgs(timeline, outputPath, { fontFile = process.env.VILLAGE_VIDEO_FONT } = {}) {
  validateTimeline(timeline);
  const { width: W, height: H, fps: FPS } = timeline;
  const crf = timeline.crf ?? 18;
  const preset = timeline.encoderPreset ?? 'slow';

  const videoClips = [];
  const audioClips = [];
  for (const track of timeline.tracks) {
    if (track.kind === 'video') videoClips.push(...track.clips);
    if (track.kind === 'audio') audioClips.push(...track.clips);
  }
  videoClips.sort((a, b) => a.start - b.start);
  audioClips.sort((a, b) => a.start - b.start);

  if (videoClips.length === 0) {
    throw new Error('timeline has no video clips to render');
  }

  const vIn = assetInputs(timeline, videoClips);
  const aIn = assetInputs(timeline, audioClips);
  const inputs = [...vIn.order];
  for (const asset of aIn.order) {
    if (!vIn.index.has(asset.id)) inputs.push(asset);
  }
  const inputIndex = new Map();
  inputs.forEach((asset, i) => inputIndex.set(asset.id, i));

  const args = ['-y'];
  for (const asset of inputs) args.push('-i', asset.src);

  const filters = [];
  const vLabels = [];
  videoClips.forEach((clip, n) => {
    const idx = inputIndex.get(clip.assetId);
    const asset = timeline.assets[clip.assetId];
    const parts = [
      `trim=start=${(clip.in / 1000).toFixed(3)}:end=${(clip.out / 1000).toFixed(3)}`,
      'setpts=PTS-STARTPTS',
    ];
    if (asset?.watermarkFilter) parts.push(asset.watermarkFilter);
    if (Number.isFinite(clip.speed) && clip.speed > 0 && clip.speed !== 1) {
      parts.push(`setpts=PTS/${clip.speed}`);
    }
    const effectChain = buildEffectChain(Array.isArray(clip.effects) ? clip.effects : []);
    if (effectChain) parts.push(effectChain);
    const kfFilter = buildKeyframeFilter(Array.isArray(clip.keyframes) ? clip.keyframes : [], { width: W, height: H, fps: FPS, durationMs: clip.duration });
    if (kfFilter) parts.push(kfFilter);
    parts.push(`scale=${W}:${H}:force_original_aspect_ratio=decrease`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2`, 'setsar=1', `fps=${FPS}`);
    if (fontFile) {
      const caption = clip.text ?? asset?.caption ?? '';
      if (caption) {
        const y = Math.round(H * 0.85);
        parts.push(`drawtext=fontfile='${escapeDrawtext(fontFile)}':text='${escapeDrawtext(caption)}':fontcolor=white:fontsize=${Math.round(H / 18)}:box=1:boxcolor=black@0.45:boxborderw=${Math.round(H / 90)}:x=(w-text_w)/2:y=${y}`);
      }
    }
    filters.push(`[${idx}:v]${parts.join(',')}[v${n}]`);
    vLabels.push(`[v${n}]`);
  });
  if (vLabels.length === 1) filters.push(`${vLabels[0]}null[vout]`);
  else filters.push(`${vLabels.join('')}concat=n=${vLabels.length}:v=1:a=0[vout]`);

  let aOut = null;
  if (audioClips.length > 0) {
    const aLabels = [];
    audioClips.forEach((clip, n) => {
      const idx = inputIndex.get(clip.assetId);
      filters.push(`[${idx}:a]atrim=start=${(clip.in / 1000).toFixed(3)}:end=${(clip.out / 1000).toFixed(3)},asetpts=PTS-STARTPTS[a${n}]`);
      aLabels.push(`[a${n}]`);
    });
    if (aLabels.length === 1) filters.push(`${aLabels[0]}anull[aout]`);
    else filters.push(`${aLabels.join('')}concat=n=${aLabels.length}:v=0:a=1[aout]`);
    aOut = '[aout]';
  }

  args.push('-filter_complex', filters.join(';'), '-map', '[vout]');
  if (aOut) args.push('-map', aOut);
  else args.push('-an');

  args.push(
    '-c:v', 'libx264',
    '-preset', preset,
    '-crf', String(crf),
    '-pix_fmt', 'yuv420p',
    '-r', String(FPS),
    '-movflags', '+faststart',
  );
  if (aOut) args.push('-c:a', 'aac', '-b:a', '192k');
  args.push(outputPath);
  return args;
}

function parseProgress(line) {
  const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
  if (!m) return null;
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000;
}

export async function renderTimeline(timeline, { outputPath, onProgress, signal } = {}) {
  validateTimeline(timeline);
  if (!(await ffmpegAvailable())) {
    return { render: 'unsupported', reason: 'ffmpeg binary not found', timeline };
  }
  if (typeof outputPath !== 'string' || !outputPath.trim()) throw new Error('outputPath required');
  const out = resolvePath(outputPath);
  await mkdir(dirname(out), { recursive: true });

  const durationMs = timelineDuration(timeline);
  const args = buildFfmpegArgs(timeline, out);

  return await new Promise((resolvePromise, reject) => {
    let settled = false;
    let stderr = '';
    const child = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), 30 * 60 * 1000);

    const onAbort = () => { try { child.kill('SIGKILL'); } catch {} };
    signal?.addEventListener?.('abort', onAbort, { once: true });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr = (stderr + text).slice(-4000);
      const ms = parseProgress(text);
      if (ms != null && durationMs > 0) {
        onProgress?.({ percent: Math.min(99, Math.round((ms / durationMs) * 100)), timeMs: ms });
      }
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      reject(new Error(`ffmpeg spawn failed: ${err.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      if (code === 0) resolvePromise({ render: 'ok', outputPath: out, durationMs });
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-1500)}`));
    });
  });
}

export function renderCapabilities() {
  return {
    engine: 'ffmpeg',
    binary: FFMPEG_BIN,
    minResolution: '1920x1080',
    presets: ['1080p60', '1080p120', '1440p60', '4k60', '4k120'],
  };
}
