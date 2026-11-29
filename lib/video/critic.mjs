// Deterministic quality critic. Inspired by consistent-genmedia's self-correcting
// critique loop and DirectorAgent's drift thresholds. Scores a finished storyboard
// / render against a rubric and returns actionable fixes. No LLM required.

export const CRITIC_CHECKS = [
  'duration_accuracy',
  'shot_variety',
  'transition_variety',
  'overlay_discipline',
  'pacing',
  'safe_zone',
  'hook_strength',
  'cta_presence',
];

export function critiqueStoryboard(storyboard, { minShots = 5, maxShots = 8 } = {}) {
  const issues = [];
  const shots = storyboard?.shots ?? [];
  const n = shots.length;
  if (n < minShots) issues.push({ check: 'shot_count', severity: 'high', message: `only ${n} shots; need at least ${minShots}` });
  if (n > maxShots) issues.push({ check: 'shot_count', severity: 'medium', message: `${n} shots exceeds ${maxShots}; trim` });

  // duration accuracy
  const total = shots.reduce((s, sh) => s + (sh.durationMs || 0), 0);
  const target = storyboard?.totalMs || total;
  const drift = Math.abs(total - target);
  if (drift > Math.max(500, target * 0.05)) issues.push({ check: 'duration_accuracy', severity: 'medium', message: `duration drift ${drift}ms vs target ${target}ms` });

  // shot variety (camera moves)
  const moves = new Set(shots.map((s) => s.cameraMove));
  if (moves.size < Math.min(3, n)) issues.push({ check: 'shot_variety', severity: 'medium', message: `only ${moves.size} distinct camera moves across ${n} shots` });

  // transition variety
  const trans = new Set(shots.map((s) => s.transition));
  if (trans.size === 1 && n > 3) issues.push({ check: 'transition_variety', severity: 'low', message: 'single transition type; add variety' });

  // overlay discipline: overlays only on hook/title/cta beats
  for (const sh of shots) {
    if (sh.overlay && !/hook|title|cta/i.test(sh.overlay)) {
      issues.push({ check: 'overlay_discipline', severity: 'low', message: `overlay "${sh.overlay}" on non-hook/title/cta shot` });
    }
  }

  // pacing: no shot longer than 40% of total
  for (const sh of shots) {
    if (sh.durationMs > target * 0.4) issues.push({ check: 'pacing', severity: 'medium', message: `shot ${sh.index} is ${sh.durationMs}ms (>40% of total)` });
  }

  // hook strength: first shot should be short and punchy
  if (shots.length && shots[0].durationMs > 2500) issues.push({ check: 'hook_strength', severity: 'medium', message: `opening shot ${shots[0].durationMs}ms; tighten to <2.5s` });

  // cta presence: last shot overlay should include cta
  const last = shots[shots.length - 1];
  if (last && !/cta/i.test(last.overlay ?? '')) issues.push({ check: 'cta_presence', severity: 'low', message: 'final shot has no CTA overlay' });

  // safe zone: captions must be within platform safe zone (checked if captions provided)
  // (handled separately via critiqueCaptions)

  const score = Math.max(0, 100 - issues.reduce((s, i) => s + (i.severity === 'high' ? 25 : i.severity === 'medium' ? 12 : 5), 0));
  return {
    score,
    passed: score >= 70,
    issues,
    summary: issues.length === 0 ? 'clean' : `${issues.length} issue(s)`,
  };
}

export function critiqueCaptions(spec, { maxWordsPerCue = 3 } = {}) {
  const issues = [];
  const cues = spec?.cues ?? [];
  for (const c of cues) {
    if ((c.words?.length ?? 0) > maxWordsPerCue) issues.push({ check: 'cue_length', severity: 'medium', message: `cue ${c.index} has ${c.words.length} words` });
    if (c.endMs - c.startMs < 200) issues.push({ check: 'cue_duration', severity: 'low', message: `cue ${c.index} very short (${c.endMs - c.startMs}ms)` });
  }
  if (cues.length === 0) issues.push({ check: 'no_captions', severity: 'medium', message: 'no caption cues' });
  const score = Math.max(0, 100 - issues.reduce((s, i) => s + (i.severity === 'medium' ? 12 : 5), 0));
  return { score, passed: score >= 70, issues };
}

// Suggest re-plan fixes based on critic output.
export function suggestFixes(critique) {
  const fixes = [];
  for (const issue of critique.issues ?? []) {
    if (issue.check === 'shot_count') fixes.push('adjust shot count to 5-8');
    if (issue.check === 'duration_accuracy') fixes.push('rebalance shot durations to match target');
    if (issue.check === 'shot_variety') fixes.push('vary camera moves across shots');
    if (issue.check === 'transition_variety') fixes.push('mix at least 2 transition types');
    if (issue.check === 'pacing') fixes.push('shorten the longest shot');
    if (issue.check === 'hook_strength') fixes.push('tighten opening shot to under 2.5s');
    if (issue.check === 'cta_presence') fixes.push('add CTA overlay to final shot');
  }
  return Array.from(new Set(fixes));
}
