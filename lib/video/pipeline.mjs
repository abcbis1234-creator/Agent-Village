// Agentic video planning. Inspired by OpenMontage's stage-director skills and
// the 5-aspect scene spec (Subject / Subject Motion / Scene / Spatial Framing /
// Camera), plus aimvgg's "find the moment" and ffmpeg-skill's verify-first flow.
// The planner returns a compact, schema-shaped plan that maps onto timeline ops.

export const TRANSITIONS = ['hard-cut', 'fade', 'dissolve', 'push-in'];
export const ASPECTS = { tiktok: '9:16', reels: '9:16', shorts: '9:16', youtube: '16:9' };

export function detectVideoIntent(message) {
  return /\b(video|edit|clip|reel|tiktok|youtube|short|montage|trailer|music video)\b/i.test(String(message ?? ''));
}

export function targetPlatform(message) {
  const m = String(message ?? '').toLowerCase();
  if (/tiktok|reel|short/.test(m)) return 'tiktok';
  if (/youtube/.test(m)) return 'youtube';
  return 'tiktok';
}

export function buildVideoPlanPrompt({ message, clips = [], durationMs = 15000, platform = targetPlatform(message), styleBrief, trendReferences = [] } = {}) {
  const system = [
    'You are the Video Director of Agent Village. Turn the brief into a tight, shareable edit plan.',
    'Return ONLY JSON matching:',
    '{"title":string,"platform":"tiktok"|"youtube","hook":string,"musicMood":string,',
    '"scenes":[{"startMs":number,"durationMs":number,"subject":string,"subjectMotion":string,',
    '"scene":string,"spatial":string,"camera":string,"transition":"hard-cut"|"fade"|"dissolve"|"push-in",',
    '"overlay":string?}]}',
    'Rules: open with a 1-2s hook; use 4-8 scenes; keep one transition vocabulary (max 3 kinds);',
    'every scene must specify all five aspects explicitly (never omit); write overlays separately,',
    'never as part of depth/framing. Source-led scenes stay primary when clips are supplied.',
    styleBrief ? `STYLE BRIEF (match this aesthetic): ${String(styleBrief).slice(0, 600)}` : '',
  ].filter(Boolean).join(' ');
  const user = [
    `BRIEF: ${String(message).slice(0, 2000)}`,
    `TARGET PLATFORM: ${platform} (${ASPECTS[platform] ?? '9:16'})`,
    `TARGET DURATION: ${durationMs}ms`,
    `SUPPLIED CLIPS: ${clips.length ? clips.map((c, i) => `${i}:${c.assetId ?? c.id ?? 'clip'}(${c.kind ?? 'video'})`).join(', ') : 'none (AI-generated or stock assets will be sourced)'}`,
    trendReferences.length ? `TREND REFERENCES: ${trendReferences.map((r, i) => `${i}:${String(r.title ?? 'ref').slice(0, 80)}${r.url ? ` (${r.url})` : ''}${r.note ? ` — ${String(r.note).slice(0, 120)}` : ''}`).join('; ')}` : '',
  ].filter(Boolean).join('\n');
  return { system, user };
}


export function deriveMusicMood(styleBrief) {
  const t = String(styleBrief ?? '').toLowerCase();
  if (/chill|lo-?fi|calm|ambient|slow/.test(t)) return 'chill, lo-fi, relaxed';
  if (/epic|cinematic|dramatic|trailer/.test(t)) return 'epic, cinematic, orchestral';
  if (/sad|emotional|melancholy/.test(t)) return 'emotional, piano, slow build';
  if (/hype|aggressive|hard|phonk/.test(t)) return 'phonk, aggressive, high energy';
  return 'driving, modern, high energy';
}

export function fallbackPlan({ message, clips = [], durationMs = 15000, platform = targetPlatform(message), styleBrief } = {}) {
  const beats = String(message ?? '').split(/[.;!?\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, 6);
  const lines = beats.length ? beats : ['Open on the strongest frame', 'Reveal the subject', 'Land the payoff'];
  const fillers = ['Reveal the subject', 'Land the payoff', 'Close on a call to action'];
  while (lines.length < 3) lines.push(fillers[lines.length % fillers.length]);
  const per = Math.max(1200, Math.round(durationMs / lines.length));
  const transitions = ['hard-cut', 'fade', 'push-in'];
  const scenes = lines.map((line, i) => ({
    startMs: i * per,
    durationMs: per,
    subject: line.slice(0, 140),
    subjectMotion: i === 0 ? 'immediate motion into frame' : 'continuous, deliberate movement',
    scene: clips[i] ? `source clip ${i}; natural setting, match cut continuity` : 'clean studio backdrop, controlled light',
    spatial: i === 0 ? 'medium close-up, centered, shallow depth' : 'varied framing, subject in middle ground',
    camera: i === 0 ? 'handheld energy, slight push-in' : 'locked tripod with slow drift',
    transition: transitions[i % transitions.length],
    overlay: i === 0 ? 'hook title, lower third' : undefined,
  }));
  return {
    version: 1,
    title: String(message ?? 'Agent Village edit').slice(0, 80) || 'Agent Village edit',
    platform,
    aspect: ASPECTS[platform] ?? '9:16',
    hook: lines[0].slice(0, 100),
    musicMood: deriveMusicMood(styleBrief),
    totalMs: per * scenes.length,
    scenes,
    heroFrames: [0, Math.floor(scenes.length / 2), scenes.length - 1].filter((v, i, a) => a.indexOf(v) === i),
    generated: false,
  };
}

export function normalizePlan(raw, fallback) {
  if (!raw || !Array.isArray(raw.scenes) || raw.scenes.length === 0) return fallback;
  const scenes = raw.scenes.slice(0, 8).map((s, i) => ({
    startMs: Number.isFinite(s.startMs) ? Math.max(0, s.startMs) : i * 2000,
    durationMs: Number.isFinite(s.durationMs) && s.durationMs > 0 ? s.durationMs : 2000,
    subject: String(s.subject ?? '').slice(0, 200),
    subjectMotion: String(s.subjectMotion ?? '').slice(0, 200),
    scene: String(s.scene ?? '').slice(0, 300),
    spatial: String(s.spatial ?? '').slice(0, 200),
    camera: String(s.camera ?? '').slice(0, 200),
    transition: TRANSITIONS.includes(s.transition) ? s.transition : 'hard-cut',
    overlay: s.overlay ? String(s.overlay).slice(0, 120) : undefined,
  }));
  const totalMs = scenes.reduce((n, s) => Math.max(n, s.startMs + s.durationMs), 0);
  return {
    version: 1,
    title: String(raw.title ?? fallback.title).slice(0, 80),
    platform: raw.platform === 'youtube' ? 'youtube' : 'tiktok',
    aspect: raw.platform === 'youtube' ? '16:9' : '9:16',
    hook: String(raw.hook ?? fallback.hook).slice(0, 140),
    musicMood: String(raw.musicMood ?? fallback.musicMood).slice(0, 100),
    totalMs,
    scenes,
    heroFrames: fallback.heroFrames,
    generated: true,
  };
}

// Map plan scenes onto timeline operations. `assets` are resolved clip records
// in order; when there are fewer assets than scenes, scenes reuse them.
export function planToTimelineOps(plan, assets = []) {
  const ops = [];
  plan.scenes.forEach((scene, i) => {
    const asset = assets.length ? assets[i % assets.length] : null;
    if (!asset) return;
    ops.push({
      assetId: asset.assetId ?? asset.id,
      trackId: 'video-1',
      in: 0,
      out: Math.min(scene.durationMs, asset.durationMs ?? scene.durationMs),
      start: scene.startMs,
      duration: Math.min(scene.durationMs, asset.durationMs ?? scene.durationMs),
      transition: scene.transition,
    });
  });
  return ops;
}

// Checklist mirrored by verifyRender(); used in the plan response so the agent
// knows what will be checked before anything is posted.
export function renderChecklist() {
  return [
    'resolution matches plan (>=1920x1080)',
    'fps matches plan (default 60)',
    'duration within 750ms of plan',
    'audio stream present when audio clips exist',
    'captions inside platform safe zone',
    'loudness checked before posting',
  ];
}
