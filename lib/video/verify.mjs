import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), '../..');
const LOCAL_FFPROBE = resolvePath(REPO_ROOT, 'bin/ffprobe');
export const FFPROBE_BIN = process.env.FFPROBE_PATH || (existsSync(LOCAL_FFPROBE) ? LOCAL_FFPROBE : 'ffprobe');

export async function ffprobeAvailable() {
  return await new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let child;
    try { child = spawn(FFPROBE_BIN, ['-version'], { stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return finish(false); }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(false); }, 5000);
    child.on('error', () => { clearTimeout(timer); finish(false); });
    child.on('close', (code) => { clearTimeout(timer); finish(code === 0); });
    child.stdout?.resume();
    child.stderr?.resume();
  });
}

export async function probeMedia(path) {
  const args = ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path];
  const out = await new Promise((resolvePromise, reject) => {
    let buf = '';
    let err = '';
    const child = spawn(FFPROBE_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => { buf += c.toString(); });
    child.stderr.on('data', (c) => { err += c.toString(); });
    child.on('error', (e) => reject(new Error(`ffprobe spawn failed: ${e.message}`)));
    child.on('close', (code) => code === 0 ? resolvePromise(buf) : reject(new Error(`ffprobe exited ${code}: ${err.slice(-800)}`)));
  });
  const data = JSON.parse(out);
  const video = (data.streams ?? []).find((s) => s.codec_type === 'video');
  const audio = (data.streams ?? []).find((s) => s.codec_type === 'audio');
  const [num, den] = String(video?.avg_frame_rate ?? '0/1').split('/').map(Number);
  return {
    durationMs: Math.round(Number(data.format?.duration ?? 0) * 1000),
    width: video?.width ?? null,
    height: video?.height ?? null,
    fps: den ? Number((num / den).toFixed(3)) : null,
    hasAudio: Boolean(audio),
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    bitrate: Number(data.format?.bit_rate ?? 0) || null,
  };
}

// Post-render gate, in the spirit of ffmpeg-skill / check-video-render: never
// hand back an MP4 that does not match the planned resolution, fps, and length.
export async function verifyRender(path, timeline, { durationToleranceMs = 750 } = {}) {
  if (!(await ffprobeAvailable())) return { ok: false, skipped: true, reasons: ['ffprobe not available'] };
  let probe;
  try { probe = await probeMedia(path); } catch (e) { return { ok: false, reasons: [e.message] }; }
  const reasons = [];
  if (probe.width !== timeline.width || probe.height !== timeline.height) {
    reasons.push(`resolution ${probe.width}x${probe.height} != planned ${timeline.width}x${timeline.height}`);
  }
  if (probe.fps && Math.abs(probe.fps - timeline.fps) > 0.6) reasons.push(`fps ${probe.fps} != planned ${timeline.fps}`);
  const expected = Math.round(timelineDurationMs(timeline));
  if (expected > 0 && Math.abs(probe.durationMs - expected) > durationToleranceMs) {
    reasons.push(`duration ${probe.durationMs}ms != planned ${expected}ms`);
  }
  return { ok: reasons.length === 0, reasons, probe };
}

function timelineDurationMs(timeline) {
  let end = 0;
  for (const t of timeline.tracks ?? []) for (const c of t.clips ?? []) end = Math.max(end, c.start + c.duration);
  return end;
}
