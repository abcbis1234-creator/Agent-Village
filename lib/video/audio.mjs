// Audio mixing specification. Inspired by DaVinci Resolve Fairlight and
// CapCut's audio panel. Multi-track with per-track volume, pan, mute, solo,
// fades, EQ, and ducking against a reference track.

export const EQ_PRESETS = {
  voice: { low: -2, mid: 3, high: 2 },
  music: { low: 1, mid: 0, high: -1 },
  bass: { low: 6, mid: -2, high: -3 },
};

export function buildAudioMix({ tracks = [], ducking = null, masterVolume = 1.0 } = {}) {
  const mix = tracks.map((t, i) => ({
    index: i,
    id: t.id ?? `audio-${i + 1}`,
    src: t.src,
    volume: Number.isFinite(t.volume) ? t.volume : 1.0,
    pan: Number.isFinite(t.pan) ? t.pan : 0,
    mute: !!t.mute,
    solo: !!t.solo,
    fadeInMs: t.fadeInMs ?? 0,
    fadeOutMs: t.fadeOutMs ?? 0,
    eq: t.eq ?? null,
    duck: t.duck ?? false,
  }));
  const hasSolo = mix.some((t) => t.solo);
  for (const t of mix) {
    if (hasSolo && !t.solo) t.mute = true;
    if (t.mute) t.volume = 0;
  }
  return {
    version: 1,
    tracks: mix,
    ducking,
    masterVolume,
    trackCount: mix.length,
  };
}

export function audioMixFilter(mix) {
  if (!mix || !mix.tracks || mix.tracks.length === 0) return null;
  const parts = [];
  mix.tracks.forEach((t, i) => {
    const v = t.volume * (mix.masterVolume ?? 1);
    const fades = [];
    if (t.fadeInMs > 0) fades.push(`afade=t=in:st=0:d=${(t.fadeInMs / 1000).toFixed(2)}`);
    if (t.fadeOutMs > 0) fades.push(`afade=t=out:st=0:d=${(t.fadeOutMs / 1000).toFixed(2)}`);
    const chain = [`volume=${v.toFixed(2)}`, ...fades].join(',');
    parts.push(`[a${i}]${chain}[am${i}]`);
  });
  return parts.join(';');
}
