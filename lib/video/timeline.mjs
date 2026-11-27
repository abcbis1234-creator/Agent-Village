import { randomUUID } from 'node:crypto';
import { assertQualityFloor, resolveQuality, DEFAULT_QUALITY } from './quality.mjs';

export const TIMELINE_VERSION = 1;
export const TRACK_KINDS = new Set(['video', 'audio', 'text', 'caption']);
export const ASSET_KINDS = new Set(['video', 'audio', 'image']);
const MAX_CLIPS = 500;
const MAX_ASSETS = 200;

export function createTimeline({ id = randomUUID(), title = 'Untitled edit', quality = DEFAULT_QUALITY, tracks = defaultTracks() } = {}) {
  const q = resolveQuality(quality);
  assertQualityFloor(q);
  return {
    version: TIMELINE_VERSION,
    id,
    title: String(title).slice(0, 200),
    createdAt: new Date().toISOString(),
    width: q.width,
    height: q.height,
    fps: q.fps,
    quality: q.name,
    crf: q.crf,
    encoderPreset: q.preset,
    tracks,
    assets: {},
  };
}

export function defaultTracks() {
  return [
    { id: 'video-1', kind: 'video', clips: [] },
    { id: 'audio-1', kind: 'audio', clips: [] },
    { id: 'text-1', kind: 'text', clips: [] },
  ];
}

export function addAsset(timeline, { id = randomUUID(), kind = 'video', src, license = 'unknown', attribution = '', durationMs } = {}) {
  if (!ASSET_KINDS.has(kind)) throw new Error(`invalid asset kind: ${kind}`);
  if (typeof src !== 'string' || !src) throw new Error('asset src required');
  if (Object.keys(timeline.assets).length >= MAX_ASSETS) throw new Error('asset limit reached');
  const asset = { id, kind, src, license, attribution, durationMs: numberOrUndefined(durationMs) };
  timeline.assets[id] = asset;
  return asset;
}

export function addClip(timeline, { assetId, trackId, in: inMs = 0, out, start = 0, duration, transition = null, text = undefined } = {}) {
  const track = timeline.tracks.find((t) => t.id === trackId);
  if (!track) throw new Error(`unknown track: ${trackId}`);
  const total = track.clips.reduce((n) => n + 1, 0);
  if (total >= MAX_CLIPS) throw new Error('clip limit reached on track');

  const clip = { id: randomUUID(), assetId: assetId ?? null, in: inMs, start };
  if (assetId) {
    const asset = timeline.assets[assetId];
    if (!asset) throw new Error(`unknown asset: ${assetId}`);
    clip.out = out ?? asset.durationMs ?? inMs + (duration ?? 0);
    clip.duration = duration ?? Math.max(0, clip.out - clip.in);
  } else {
    if (!Number.isFinite(duration)) throw new Error('duration required without an asset');
    clip.out = inMs + duration;
    clip.duration = duration;
  }
  if (track.kind === 'text' || track.kind === 'caption') {
    if (typeof text !== 'string' || !text.trim()) throw new Error('text required for text/caption clips');
    clip.text = text.slice(0, 500);
  }
  if (transition) clip.transition = transition;
  track.clips.push(clip);
  return clip;
}

export function timelineDuration(timeline) {
  let end = 0;
  for (const t of timeline.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.duration);
  return end;
}

export function validateTimeline(timeline) {
  if (!timeline || typeof timeline !== 'object') throw new Error('timeline required');
  assertQualityFloor(timeline);
  if (!Array.isArray(timeline.tracks)) throw new Error('tracks must be an array');
  if (!timeline.assets || typeof timeline.assets !== 'object') throw new Error('assets must be an object');
  for (const t of timeline.tracks) {
    if (!TRACK_KINDS.has(t.kind)) throw new Error(`invalid track kind: ${t.kind}`);
    if (!Array.isArray(t.clips)) throw new Error(`track ${t.id} clips must be an array`);
    for (const c of t.clips) {
      if (!Number.isFinite(c.start) || c.start < 0) throw new Error('clip start must be >= 0');
      if (!Number.isFinite(c.in) || c.in < 0) throw new Error('clip in must be >= 0');
      if (!Number.isFinite(c.out) || c.out < c.in) throw new Error('clip out must be >= in');
      if (!Number.isFinite(c.duration) || c.duration < 0) throw new Error('clip duration must be >= 0');
      if (c.assetId && !timeline.assets[c.assetId]) throw new Error(`clip references unknown asset: ${c.assetId}`);
    }
  }
  return true;
}

export function serializeTimeline(timeline) {
  validateTimeline(timeline);
  return JSON.parse(JSON.stringify(timeline));
}

function numberOrUndefined(v) {
  return Number.isFinite(v) ? v : undefined;
}
