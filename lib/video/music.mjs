// Music bed specification with ducking. Inspired by ai-shorts-generator (music bed
// with automatic ducking under voice) and reels-af (sample-accurate TTS, single-pass
// ffmpeg stitch with libass + AAC). Pure spec; renderer consumes parameters.

export const MUSIC_MOODS = {
  'driving, modern, high energy': { bpm: 128, key: 'C minor', instruments: ['synth', 'drums', 'bass'], energy: 0.9 },
  'phonk, aggressive, high energy': { bpm: 140, key: 'F minor', instruments: ['cowbell', 'bass', '808'], energy: 0.95 },
  'chill, lo-fi, relaxed': { bpm: 85, key: 'D major', instruments: ['piano', 'vinyl', 'soft drums'], energy: 0.4 },
  'epic, cinematic, orchestral': { bpm: 100, key: 'D minor', instruments: ['strings', 'brass', 'timpani'], energy: 0.85 },
  'emotional, piano, slow build': { bpm: 70, key: 'A minor', instruments: ['piano', 'strings'], energy: 0.5 },
};

export function buildMusicBed({ mood = 'driving, modern, high energy', durationMs = 15000, voiceMs = 0, duckDb = -12, fadeInMs = 300, fadeOutMs = 500 } = {}) {
  const m = MUSIC_MOODS[mood] ?? MUSIC_MOODS['driving, modern, high energy'];
  return {
    version: 1,
    mood,
    bpm: m.bpm,
    key: m.key,
    instruments: m.instruments,
    energy: m.energy,
    durationMs,
    voiceMs,
    ducking: { enabled: voiceMs > 0, duckDb, attackMs: 120, releaseMs: 300 },
    fades: { inMs: fadeInMs, outMs: fadeOutMs },
    // ffmpeg filter hint for the renderer
    filter: `volume=${m.energy.toFixed(2)},afade=t=in:st=0:d=${(fadeInMs / 1000).toFixed(2)},afade=t=out:st=${((durationMs - fadeOutMs) / 1000).toFixed(2)}:d=${(fadeOutMs / 1000).toFixed(2)}`,
  };
}
