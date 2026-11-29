// Arc-based cinematic storyboard planner. Inspired by DirectorAgent's four
// named six-beat arcs (dramatic/observational/reveal/mood-piece) and its
// deterministic five-phase DAG (Vision -> Planner -> Executor+Drift -> Assembler).
// Output is a pure data structure the existing pipeline can consume.

import { cameraMove, movesByFeeling } from './camera.mjs';

export const ARCS = {
  dramatic: {
    name: 'Dramatic', description: 'Build tension to a payoff.',
    beats: [
      { beat: 'establish', renderClass: 'wide_environment', camera: 'aerial', durationRatio: 0.18, overlay: 'title' },
      { beat: 'introduce', renderClass: 'face', camera: 'push-in', durationRatio: 0.14 },
      { beat: 'complicate', renderClass: 'complex_motion', camera: 'handheld', durationRatio: 0.18 },
      { beat: 'escalate', renderClass: 'complex_motion', camera: 'crash-zoom', durationRatio: 0.12, overlay: 'hook' },
      { beat: 'climax', renderClass: 'face', camera: 'low-angle', durationRatio: 0.20 },
      { beat: 'resolve', renderClass: 'wide_environment', camera: 'pull-out', durationRatio: 0.18, overlay: 'cta' },
    ],
  },
  observational: {
    name: 'Observational', description: 'Calm, documentary flow.',
    beats: [
      { beat: 'establish', renderClass: 'wide_environment', camera: 'static', durationRatio: 0.22 },
      { beat: 'detail', renderClass: 'abstract_fluid', camera: 'macro', durationRatio: 0.16 },
      { beat: 'subject', renderClass: 'face', camera: 'follow', durationRatio: 0.20 },
      { beat: 'context', renderClass: 'wide_environment', camera: 'pan-right', durationRatio: 0.16 },
      { beat: 'moment', renderClass: 'complex_motion', camera: 'slow-motion', durationRatio: 0.14 },
      { beat: 'exit', renderClass: 'wide_environment', camera: 'pull-out', durationRatio: 0.12 },
    ],
  },
  reveal: {
    name: 'Reveal', description: 'Hide then show the key subject.',
    beats: [
      { beat: 'tease', renderClass: 'abstract_fluid', camera: 'macro', durationRatio: 0.16, overlay: 'hook' },
      { beat: 'misdirect', renderClass: 'wide_environment', camera: 'pan-left', durationRatio: 0.18 },
      { beat: 'hint', renderClass: 'face', camera: 'rack-focus', durationRatio: 0.14 },
      { beat: 'reveal', renderClass: 'face', camera: 'push-in', durationRatio: 0.22, overlay: 'title' },
      { beat: 'react', renderClass: 'complex_motion', camera: 'crash-zoom', durationRatio: 0.14 },
      { beat: 'land', renderClass: 'wide_environment', camera: 'static', durationRatio: 0.16, overlay: 'cta' },
    ],
  },
  'mood-piece': {
    name: 'Mood piece', description: 'Atmosphere over plot.',
    beats: [
      { beat: 'atmosphere', renderClass: 'wide_environment', camera: 'aerial', durationRatio: 0.24 },
      { beat: 'texture', renderClass: 'abstract_fluid', camera: 'macro', durationRatio: 0.18 },
      { beat: 'subject', renderClass: 'face', camera: 'static', durationRatio: 0.20 },
      { beat: 'drift', renderClass: 'wide_environment', camera: 'ken-burns', durationRatio: 0.20 },
      { beat: 'close', renderClass: 'face', camera: 'push-in', durationRatio: 0.18 },
    ],
  },
  hype: {
    name: 'Hype / TikTok', description: 'Fast, punchy, trend-driven.',
    beats: [
      { beat: 'hook', renderClass: 'face', camera: 'crash-zoom', durationRatio: 0.10, overlay: 'hook' },
      { beat: 'flash', renderClass: 'complex_motion', camera: 'whip-pan', durationRatio: 0.12 },
      { beat: 'subject', renderClass: 'face', camera: 'push-in', durationRatio: 0.16 },
      { beat: 'flex', renderClass: 'complex_motion', camera: 'orbit', durationRatio: 0.18 },
      { beat: 'payoff', renderClass: 'face', camera: 'low-angle', durationRatio: 0.16, overlay: 'title' },
      { beat: 'cta', renderClass: 'wide_environment', camera: 'pull-out', durationRatio: 0.14, overlay: 'cta' },
      { beat: 'loop', renderClass: 'complex_motion', camera: 'whip-pan', durationRatio: 0.14 },
    ],
  },
};

export const ARC_NAMES = Object.keys(ARCS);

export function buildStoryboard({ brief = '', arc, durationMs = 15000, platform = 'tiktok' } = {}) {
  const chosenArc = arc && ARCS[arc] ? arc : pickArc(brief);
  const a = ARCS[chosenArc];
  const total = Math.max(3000, Number(durationMs) || 15000);
  let cursor = 0;
  const shots = a.beats.map((b, i) => {
    const dur = Math.max(800, Math.round(total * b.durationRatio));
    const start = cursor;
    cursor += dur;
    const move = cameraMove(b.camera);
    return {
      index: i,
      beat: b.beat,
      renderClass: b.renderClass,
      cameraMove: b.camera,
      cameraPrompt: move ? move.prompt : '',
      durationMs: dur,
      startMs: start,
      transition: i === 0 ? 'hard-cut' : (i % 2 === 0 ? 'fade' : 'hard-cut'),
      overlay: b.overlay,
      subject: String(brief).slice(0, 140),
    };
  });
  // adjust last shot to fill exact duration
  const used = shots.reduce((n, s) => n + s.durationMs, 0);
  if (shots.length && used !== total) shots[shots.length - 1].durationMs += total - used;
  return {
    version: 1,
    arc: chosenArc,
    arcName: a.name,
    arcDescription: a.description,
    platform,
    aspect: platform === 'youtube' ? '16:9' : '9:16',
    totalMs: total,
    brief: String(brief).slice(0, 300),
    shots,
    heroFrames: [0, Math.floor(shots.length / 2), shots.length - 1].filter((v, i, arr) => arr.indexOf(v) === i),
  };
}

function pickArc(brief) {
  const t = String(brief ?? '').toLowerCase();
  if (/hype|tiktok|viral|fast|trend/.test(t)) return 'hype';
  if (/reveal|secret|mystery|twist/.test(t)) return 'reveal';
  if (/calm|documentary|observ|slow/.test(t)) return 'observational';
  if (/mood|atmosphere|aesthetic|vibe/.test(t)) return 'mood-piece';
  return 'dramatic';
}

export function buildStoryboardPrompt({ brief, arc, durationMs, platform, trendReferences = [] } = {}) {
  const chosen = arc && ARCS[arc] ? arc : pickArc(brief);
  const a = ARCS[chosen];
  const system = [
    'You are the Cinematic Director of Agent Village. Turn the brief into a multi-shot storyboard with controlled camera grammar.',
    'Return ONLY JSON matching:',
    '{"arc":"dramatic"|"observational"|"reveal"|"mood-piece"|"hype","shots":[{"beat":string,"renderClass":"face"|"wide_environment"|"complex_motion"|"abstract_fluid","cameraMove":string,"durationMs":number,"transition":"hard-cut"|"fade"|"dissolve"|"push-in","overlay":string?,"subject":string,"subjectMotion":string,"scene":string,"spatial":string,"camera":string}]}',
    'Rules: use 5-8 shots; every shot specifies all five aspects (subject/subjectMotion/scene/spatial/camera); cameraMove must be one of the named moves; overlays only for hook/title/cta.',
    `Arc guidance: ${a.name} — ${a.description}.`,
  ].join(' ');
  const user = [
    `BRIEF: ${String(brief).slice(0, 2000)}`,
    `PLATFORM: ${platform}`,
    `DURATION: ${durationMs}ms`,
    trendReferences.length ? `TREND REFERENCES: ${trendReferences.map((r) => r.title ?? 'ref').join(', ')}` : '',
  ].filter(Boolean).join('\n');
  return { system, user, arc: chosen };
}

export function normalizeStoryboard(raw, fallback) {
  if (!raw || !Array.isArray(raw.shots) || raw.shots.length === 0) return fallback;
  const shots = raw.shots.slice(0, 8).map((s, i) => ({
    index: i,
    beat: String(s.beat ?? `shot-${i + 1}`).slice(0, 40),
    renderClass: ['face', 'wide_environment', 'complex_motion', 'abstract_fluid'].includes(s.renderClass) ? s.renderClass : 'wide_environment',
    cameraMove: s.cameraMove ?? 'static',
    cameraPrompt: '',
    durationMs: Number.isFinite(s.durationMs) && s.durationMs > 0 ? s.durationMs : 2000,
    startMs: 0,
    transition: ['hard-cut', 'fade', 'dissolve', 'push-in'].includes(s.transition) ? s.transition : 'hard-cut',
    overlay: s.overlay ? String(s.overlay).slice(0, 80) : undefined,
    subject: String(s.subject ?? '').slice(0, 200),
    subjectMotion: String(s.subjectMotion ?? '').slice(0, 200),
    scene: String(s.scene ?? '').slice(0, 300),
    spatial: String(s.spatial ?? '').slice(0, 200),
    camera: String(s.camera ?? '').slice(0, 200),
  }));
  let cursor = 0;
  for (const sh of shots) { sh.startMs = cursor; cursor += sh.durationMs; }
  const totalMs = cursor;
  const arc = ARCS[raw.arc] ? raw.arc : fallback.arc;
  return {
    version: 1,
    arc,
    arcName: ARCS[arc].name,
    arcDescription: ARCS[arc].description,
    platform: fallback.platform,
    aspect: fallback.aspect,
    totalMs,
    brief: fallback.brief,
    shots,
    heroFrames: fallback.heroFrames,
    generated: true,
  };
}
