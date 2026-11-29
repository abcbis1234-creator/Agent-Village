// Autonomous Director: closed loop. Inspired by DirectorAgent's deterministic
// five-phase DAG (Vision -> Planner -> Executor+Drift -> Assembler) and
// consistent-genmedia's self-correcting critique loop. Takes a brief and
// produces a finished, scored, self-corrected director's package without
// external services. Optional assets/render are layered on by the caller.

import { buildStoryboard, normalizeStoryboard } from './storyboard.mjs';
import { createReferenceSheet, bindConsistency, consistencyPrompt } from './consistency.mjs';
import { critiqueStoryboard, suggestFixes } from './critic.mjs';
import { buildMusicBed } from './music.mjs';
import { buildMetadata } from './metadata.mjs';
import { deriveMusicMood } from './pipeline.mjs';
import { buildBrandKit } from './brand.mjs';
import { buildCaptionSpec } from './captions.mjs';

export const MAX_REPLAN = 2;
export const PASS_THRESHOLD = 75;

export function runDirector({ brief, durationMs = 15000, platform = 'tiktok', arc, referenceSheet, captions, musicMood, brand, maxReplan = MAX_REPLAN } = {}) {
  const sheet = referenceSheet ?? createReferenceSheet({ style: musicMood ?? brief });
  let storyboard = buildStoryboard({ brief, arc, durationMs, platform });
  bindConsistency(storyboard, sheet);

  const history = [];
  let critique = critiqueStoryboard(storyboard);
  history.push({ pass: critique.passed, score: critique.score, issues: critique.issues.length });

  let replans = 0;
  while (!critique.passed && replans < maxReplan) {
    // apply suggested fixes by rebuilding with a more constrained arc choice
    const fixes = suggestFixes(critique);
    const nextArc = pickBetterArc(storyboard.arc, fixes);
    storyboard = buildStoryboard({ brief, arc: nextArc, durationMs, platform });
    bindConsistency(storyboard, sheet);
    critique = critiqueStoryboard(storyboard);
    replans++;
    history.push({ pass: critique.passed, score: critique.score, issues: critique.issues.length, fixes });
  }

  const resolvedMood = musicMood ?? storyboard.musicMood ?? deriveMusicMood(brief);
  const music = buildMusicBed({ mood: resolvedMood, durationMs });
  const metadata = buildMetadata({ title: String(brief).slice(0, 60), topic: brief, platform });
  const brandKit = buildBrandKit(brand ?? {});
  const captionSpec = captions ? buildCaptionSpec(captions) : null;

  return {
    version: 1,
    brief: String(brief).slice(0, 300),
    platform,
    aspect: platform === 'youtube' ? '16:9' : '9:16',
    durationMs,
    arc: storyboard.arc,
    storyboard,
    referenceSheet: sheet,
    consistencyPrompt: consistencyPrompt(sheet),
    music,
    captions: captionSpec,
    metadata,
    brandKit,
    critique: { score: critique.score, passed: critique.passed, issues: critique.issues },
    history,
    replans,
    directorReport: {
      score: critique.score,
      passed: critique.passed,
      shots: storyboard.shots.length,
      replans,
      summary: critique.passed ? 'ready to render' : `needs attention: ${critique.issues.length} issue(s)`,
    },
  };
}

function pickBetterArc(current, fixes) {
  // If pacing/hook issues, switch to hype (shorter, punchier). If variety issues, dramatic.
  if (fixes.some((f) => /shorten|tighten/i.test(f))) return 'hype';
  if (fixes.some((f) => /vary camera/i.test(f))) return 'dramatic';
  const order = ['hype', 'dramatic', 'reveal', 'observational', 'mood-piece'];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length];
}
