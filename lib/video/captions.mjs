// Karaoke caption specification. Inspired by shorts-generator (Whisper word-level
// alignment, Remotion captions), reels-af (word-burst karaoke, 170px bottom-center
// libass), and aigent-talking-head (kinetic typography presets).
// Pure spec — no rendering; the renderer consumes this.

export const CAPTION_PRESETS = {
  neon: { font: 'Inter', weight: 800, size: 64, color: '#00FFFF', outline: '#000000', outlineWidth: 4, shadow: true, position: 'bottom-center', safeZone: 'platform', animation: 'pop' },
  minimal: { font: 'Inter', weight: 500, size: 48, color: '#FFFFFF', outline: '#000000', outlineWidth: 2, shadow: false, position: 'bottom-center', safeZone: 'platform', animation: 'fade' },
  bold: { font: 'Montserrat', weight: 900, size: 72, color: '#FFFFFF', outline: '#000000', outlineWidth: 6, shadow: true, position: 'center', safeZone: 'platform', animation: 'slam' },
  tiktok: { font: 'Proxima Nova', weight: 700, size: 56, color: '#FFFFFF', outline: '#000000', outlineWidth: 3, shadow: true, position: 'bottom-center', safeZone: 'platform', animation: 'word-burst' },
  kinetic: { font: 'Inter', weight: 800, size: 60, color: '#FFD700', outline: '#000000', outlineWidth: 4, shadow: true, position: 'center', safeZone: 'platform', animation: 'kinetic' },
};

export const CAPTION_SAFE_ZONES = {
  tiktok: { bottom: 220, top: 120, left: 40, right: 40 },
  reels: { bottom: 200, top: 100, left: 40, right: 40 },
  shorts: { bottom: 180, top: 100, left: 40, right: 40 },
  youtube: { bottom: 80, top: 60, left: 40, right: 40 },
};

export function buildCaptionSpec({ words = [], preset = 'tiktok', platform = 'tiktok', maxWordsPerCue = 3 } = {}) {
  const p = CAPTION_PRESETS[preset] ?? CAPTION_PRESETS.tiktok;
  const zone = CAPTION_SAFE_ZONES[platform] ?? CAPTION_SAFE_ZONES.tiktok;
  // group words into cues
  const cues = [];
  let buf = [];
  for (const w of words) {
    buf.push(w);
    if (buf.length >= maxWordsPerCue) { cues.push(buf); buf = []; }
  }
  if (buf.length) cues.push(buf);
  const cueSpecs = cues.map((cue, i) => ({
    index: i,
    text: cue.map((w) => w.word ?? w.text ?? '').join(' '),
    startMs: cue[0]?.startMs ?? 0,
    endMs: cue[cue.length - 1]?.endMs ?? 0,
    words: cue.map((w) => ({ word: w.word ?? w.text ?? '', startMs: w.startMs ?? 0, endMs: w.endMs ?? 0 })),
  }));
  return {
    version: 1,
    preset,
    style: p,
    platform,
    safeZone: zone,
    cues: cueSpecs,
    totalMs: cueSpecs.length ? cueSpecs[cueSpecs.length - 1].endMs : 0,
  };
}

export function captionPresetNames() {
  return Object.keys(CAPTION_PRESETS);
}
