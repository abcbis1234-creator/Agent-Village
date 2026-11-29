import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { resolveQuality, assertQualityFloor, listQualityPresets } from '../lib/video/quality.mjs';
import { createTimeline, addAsset, addClip, validateTimeline, timelineDuration, defaultTracks } from '../lib/video/timeline.mjs';
import { assertLicensedUrl, assertWatermarkConsent, watermarkFilter, isWatermarkStripEnabled, sourcingPolicy, assertEditPackUrl, EDIT_PACK_HOSTS } from '../lib/video/sources.mjs';
import { buildFfmpegArgs } from '../lib/video/render.mjs';
import { fallbackPlan, normalizePlan, planToTimelineOps, detectVideoIntent, renderChecklist, buildVideoPlanPrompt } from '../lib/video/pipeline.mjs';
import { buildStoryboard, buildStoryboardPrompt, normalizeStoryboard, ARCS } from '../lib/video/storyboard.mjs';
import { buildCaptionSpec, CAPTION_PRESETS } from '../lib/video/captions.mjs';
import { buildMetadata } from '../lib/video/metadata.mjs';
import { buildBrandKit } from '../lib/video/brand.mjs';
import { createReferenceSheet, bindConsistency, consistencyPrompt } from '../lib/video/consistency.mjs';
import { critiqueStoryboard, critiqueCaptions, suggestFixes } from '../lib/video/critic.mjs';
import { buildMusicBed } from '../lib/video/music.mjs';
import { runDirector } from '../lib/video/director.mjs';
import { interpolateKeyframes, buildKeyframeFilter, EASINGS } from '../lib/video/keyframes.mjs';
import { listEffects, buildEffectChain, effectFilter } from '../lib/video/effects.mjs';
import { buildAudioMix, audioMixFilter } from '../lib/video/audio.mjs';
import { resolveExport, listExportPresets } from '../lib/video/export.mjs';
import { listCameraMoves, cameraMove, movesByFeeling } from '../lib/video/camera.mjs';
import { createProject, getProject, addAssetToProject, addClipToProject, listProjects, projectSummary } from '../lib/video/projects.mjs';
import { Store } from '../lib/store.mjs';

test('quality presets are all >= 1080p and floor is enforced', () => {
  for (const p of listQualityPresets()) {
    assert.ok(p.width >= 1920 && p.height >= 1080, `${p.name} below 1080p`);
  }
  assert.equal(resolveQuality('1080p60').fps, 60);
  assert.throws(() => assertQualityFloor({ width: 1280, height: 720, fps: 60 }), /below the 1080p floor/);
  assert.throws(() => resolveQuality('720p'), /unknown quality preset/);
});

test('timeline model adds assets and clips and validates', () => {
  const tl = createTimeline({ title: 'Demo', quality: '1080p60' });
  assert.equal(tl.width, 1920);
  assert.equal(tl.height, 1080);
  const asset = addAsset(tl, { kind: 'video', src: 'https://videos.pexels.com/a.mp4', durationMs: 5000 });
  const clip = addClip(tl, { assetId: asset.id, trackId: 'video-1', in: 0, out: 3000, start: 0 });
  assert.equal(clip.duration, 3000);
  assert.equal(timelineDuration(tl), 3000);
  assert.equal(validateTimeline(tl), true);
});

test('timeline rejects unknown asset and bad track', () => {
  const tl = createTimeline({});
  assert.throws(() => addClip(tl, { assetId: 'nope', trackId: 'video-1' }), /unknown asset/);
  assert.throws(() => addClip(tl, { assetId: null, trackId: 'nope', duration: 1000 }), /unknown track/);
  const text = defaultTracks().find((t) => t.kind === 'text');
  assert.throws(() => addClip(tl, { assetId: null, trackId: text.id, duration: 1000 }), /text required/);
});

test('licensed sources are allowlisted, others rejected', () => {
  assert.equal(assertLicensedUrl('https://videos.pexels.com/video.mp4'), 'videos.pexels.com');
  assert.equal(assertLicensedUrl('https://upload.wikimedia.org/x.webm'), 'upload.wikimedia.org');
  assert.throws(() => assertLicensedUrl('https://evil.example/clip.mp4'), /not a licensed/);
  assert.throws(() => assertLicensedUrl('file:///etc/passwd'), /http\(s\)/);
});

test('watermark stripping is off by default and requires consent', () => {
  delete process.env.VILLAGE_VIDEO_WATERMARK_STRIP;
  assert.equal(isWatermarkStripEnabled(), false);
  assert.throws(() => assertWatermarkConsent({ consent: true, consentId: 'consent-1234', sourceUrl: 'https://www.tiktok.com/@a/video/1' }), /disabled/);
  process.env.VILLAGE_VIDEO_WATERMARK_STRIP = '1';
  try {
    assert.equal(isWatermarkStripEnabled(), true);
    assert.throws(() => assertWatermarkConsent({ consent: false, consentId: 'consent-1234', sourceUrl: 'https://www.tiktok.com/@a/video/1' }), /explicit consent/);
    assert.throws(() => assertWatermarkConsent({ consent: true, consentId: 'short', sourceUrl: 'https://www.tiktok.com/@a/video/1' }), /consentId/);
    assert.throws(() => assertWatermarkConsent({ consent: true, consentId: 'consent-1234', sourceUrl: 'https://example.com/x' }), /unsupported watermark source/);
    assert.equal(assertWatermarkConsent({ consent: true, consentId: 'consent-1234', sourceUrl: 'https://www.tiktok.com/@a/video/1' }), 'www.tiktok.com');
  } finally { delete process.env.VILLAGE_VIDEO_WATERMARK_STRIP; }
});

test('watermark filter is numeric-only and mode-aware', () => {
  assert.equal(watermarkFilter({ box: { x: 10, y: 20, w: 100, h: 50 } }), 'delogo=x=10:y=20:w=100:h=50');
  assert.equal(watermarkFilter({ mode: 'crop', box: { x: 0, y: 0, w: 1080, h: 1000 } }), 'crop=1080:1000:0:0');
  assert.throws(() => watermarkFilter({ box: { x: '0); rm -rf /', y: 0, w: 10, h: 10 } }), /non-negative integer/);
  assert.throws(() => watermarkFilter({ mode: 'explode', box: { x: 0, y: 0, w: 10, h: 10 } }), /unknown watermark mode/);
});

test('ffmpeg args encode 1080p60 and include trim/scale/concat', () => {
  const tl = createTimeline({ quality: '1080p60' });
  const a = addAsset(tl, { kind: 'video', src: 'https://videos.pexels.com/a.mp4', durationMs: 4000 });
  const b = addAsset(tl, { kind: 'video', src: 'https://videos.pexels.com/b.mp4', durationMs: 4000 });
  addClip(tl, { assetId: a.id, trackId: 'video-1', in: 0, out: 2000, start: 0 });
  addClip(tl, { assetId: b.id, trackId: 'video-1', in: 0, out: 2000, start: 2000 });
  const args = buildFfmpegArgs(tl, '/tmp/out.mp4');
  const s = args.join(' ');
  assert.match(s, /-filter_complex/);
  assert.match(s, /trim=start=0\.000:end=2\.000/);
  assert.match(s, /scale=1920:1080/);
  assert.match(s, /concat=n=2:v=1:a=0/);
  assert.match(s, /-crf 18/);
  assert.match(s, /-r 60/);
  assert.match(s, /-c:v libx264/);
  assert.equal(args.at(-1), '/tmp/out.mp4');
});

test('render rejects a timeline without video clips', () => {
  const tl = createTimeline({});
  assert.throws(() => buildFfmpegArgs(tl, '/tmp/out.mp4'), /no video clips/);
});

test('pipeline fallback is deterministic and maps to timeline ops', () => {
  const plan = fallbackPlan({ message: 'A fast highlight reel. Show the city at night. End on the logo.', durationMs: 12000 });
  assert.ok(plan.scenes.length >= 3);
  assert.equal(plan.platform, 'tiktok');
  assert.equal(plan.aspect, '9:16');
  assert.equal(plan.generated, false);
  const normalized = normalizePlan(null, plan);
  assert.equal(normalized.scenes.length, plan.scenes.length);
  const ops = planToTimelineOps(plan, [{ assetId: 'a1', durationMs: 3000 }]);
  assert.equal(ops.length, plan.scenes.length);
  assert.equal(ops[0].trackId, 'video-1');
  assert.ok(renderChecklist().some((c) => /resolution/.test(c)));
  assert.equal(detectVideoIntent('make a tiktok edit'), true);
  assert.equal(detectVideoIntent('what is 2+2'), false);
});

test('projects persist through the store and are user-scoped', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-video-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const project = await createProject(store, { user: 'alice', title: 'Launch', quality: '1080p60' });
  assert.equal(project.timeline.width, 1920);
  assert.equal(getProject(store, project.id, 'alice').id, project.id);
  assert.equal(getProject(store, project.id, 'bob'), null);
  const asset = await addAssetToProject(store, project, { kind: 'video', src: 'https://videos.pexels.com/x.mp4', durationMs: 2000 });
  await addClipToProject(store, project, { assetId: asset.id, trackId: 'video-1', in: 0, out: 1500, start: 0 });
  const list = listProjects(store, 'alice');
  assert.equal(list.length, 1);
  assert.equal(list[0].durationMs, 1500);
  assert.equal(projectSummary(project).assets, 1);
  assert.equal(store.version, 2);
});

test('sourcing policy exposes both paths', () => {
  const p = sourcingPolicy();
  assert.equal(p.licensed.enabled, true);
  assert.ok(p.licensed.hosts.includes('videos.pexels.com'));
  assert.equal(p.watermarkStrip.requiresConsent, true);
  assert.equal(p.watermarkStrip.risk, 'high');
});


test('edit-pack sources are allowlisted with attribution requirements', () => {
  const info = assertEditPackUrl('https://www.mixkit.co/videos/1.mp4');
  assert.equal(info.source, 'edit-pack');
  assert.equal(info.attribution, 'appreciated');
  const info2 = assertEditPackUrl('https://www.videvo.net/video/x/123/');
  assert.equal(info2.attribution, 'required');
  const info3 = assertEditPackUrl('https://videos.pexels.com/v.mp4');
  assert.equal(info3.source, 'licensed');
  assert.throws(() => assertEditPackUrl('https://evil.example/x.mp4'), /not an edit-pack/);
  assert.throws(() => assertEditPackUrl('file:///etc/passwd'), /http\(s\)/);
  assert.ok(EDIT_PACK_HOSTS.length > 0);
  const p = sourcingPolicy();
  assert.equal(p.editPacks.requiresAttribution, true);
  assert.ok(p.editPacks.hosts.includes('www.mixkit.co'));
});

test('fallbackPlan and buildVideoPlanPrompt honor styleBrief', () => {
  const plan = fallbackPlan({ message: 'neon city night', durationMs: 9000, styleBrief: 'phonk aggressive fast cuts' });
  assert.equal(plan.musicMood, 'phonk, aggressive, high energy');
  const prompt = buildVideoPlanPrompt({ message: 'neon city night', durationMs: 9000, styleBrief: 'phonk aggressive', trendReferences: [{ title: 'r', url: 'https://x', note: 'fast' }] });
  assert.match(prompt.system, /STYLE BRIEF/);
  assert.match(prompt.user, /TREND REFERENCES/);
  // no styleBrief -> default mood
  const plan2 = fallbackPlan({ message: 'calm morning', durationMs: 6000 });
  assert.equal(plan2.musicMood, 'driving, modern, high energy');
});


test('cinematic camera grammar exposes named moves', () => {
  const moves = listCameraMoves();
  assert.ok(moves.length >= 25);
  const m = cameraMove('push-in');
  assert.equal(m.id, 'push-in');
  assert.ok(m.prompt.length > 0);
  const byFeeling = movesByFeeling('tension');
  assert.ok(byFeeling.some((x) => x.id === 'push-in'));
  assert.equal(cameraMove('nope'), null);
});

test('storyboard builds arc-based multi-shot plans', () => {
  const sb = buildStoryboard({ brief: 'fast tiktok viral neon city', durationMs: 12000, platform: 'tiktok' });
  assert.ok(sb.shots.length >= 5);
  assert.equal(sb.arc, 'hype');
  assert.equal(sb.aspect, '9:16');
  const total = sb.shots.reduce((n, sh) => n + sh.durationMs, 0);
  assert.equal(total, 12000);
  assert.ok(sb.shots[0].cameraPrompt.length > 0);
  const prompt = buildStoryboardPrompt({ brief: 'neon city', durationMs: 9000 });
  assert.match(prompt.system, /Cinematic Director/);
  assert.ok(Object.keys(ARCS).length >= 5);
  const norm = normalizeStoryboard(null, sb);
  assert.equal(norm.shots.length, sb.shots.length);
});

test('caption spec groups words into cues with safe zones', () => {
  const words = [
    { word: 'hello', startMs: 0, endMs: 300 },
    { word: 'world', startMs: 300, endMs: 600 },
    { word: 'test', startMs: 600, endMs: 900 },
  ];
  const spec = buildCaptionSpec({ words, preset: 'tiktok', platform: 'tiktok', maxWordsPerCue: 2 });
  assert.equal(spec.cues.length, 2);
  assert.equal(spec.cues[0].text, 'hello world');
  assert.equal(spec.style.animation, 'word-burst');
  assert.ok(spec.safeZone.bottom > 0);
  assert.ok(Object.keys(CAPTION_PRESETS).length >= 4);
});

test('metadata and brand kit build per-platform specs', () => {
  const m = buildMetadata({ title: 'Neon Night', topic: 'city lights', platform: 'tiktok', tags: ['neon', 'city'] });
  assert.equal(m.platform, 'tiktok');
  assert.ok(m.hashtags.includes('#neon'));
  assert.ok(m.title.length <= 150);
  const b = buildBrandKit({ logoUrl: 'https://x/logo.png', handle: 'creator', endCardText: 'Follow for more' });
  assert.ok(b.logo);
  assert.equal(b.handle.text, '@creator');
  assert.ok(b.endCard);
});


test('consistency reference sheets bind to storyboards', () => {
  const sheet = createReferenceSheet({ characters: [{ name: 'Hero', description: 'tall' }], locations: [{ name: 'City', description: 'neon' }], style: 'cinematic' });
  assert.equal(sheet.characters.length, 1);
  const sb = buildStoryboard({ brief: 'neon city', durationMs: 9000 });
  bindConsistency(sb, sheet);
  assert.ok(sb.shots[0].consistency.characters.includes('char-1'));
  assert.match(consistencyPrompt(sheet), /CHARACTER char-1/);
});

test('critic scores storyboards and suggests fixes', () => {
  const sb = buildStoryboard({ brief: 'fast tiktok viral neon', durationMs: 9000 });
  const c = critiqueStoryboard(sb);
  assert.ok(c.score >= 0 && c.score <= 100);
  assert.ok(Array.isArray(c.issues));
  const fixes = suggestFixes(c);
  assert.ok(Array.isArray(fixes));
  const cc = critiqueCaptions({ cues: [{ index: 0, words: [{ word: 'a' }], startMs: 0, endMs: 500 }] });
  assert.ok(cc.score >= 70);
});

test('music bed builds ducking spec', () => {
  const m = buildMusicBed({ mood: 'phonk, aggressive, high energy', durationMs: 10000, voiceMs: 6000 });
  assert.equal(m.bpm, 140);
  assert.equal(m.ducking.enabled, true);
  assert.ok(m.filter.length > 0);
});

test('autonomous director runs closed loop', () => {
  const pkg = runDirector({ brief: 'fast tiktok neon city chase', durationMs: 9000, platform: 'tiktok', captions: { words: [{ word: 'go', startMs: 0, endMs: 300 }], preset: 'tiktok', platform: 'tiktok' }, brand: { handle: 'me' } });
  assert.ok(pkg.directorReport.score >= 0);
  assert.ok(pkg.storyboard.shots.length >= 5);
  assert.ok(pkg.music);
  assert.ok(pkg.metadata);
  assert.ok(pkg.brandKit.handle.text === '@me');
  assert.ok(pkg.captions);
  assert.ok(pkg.history.length >= 1);
  assert.ok(pkg.referenceSheet.characters.length === 0 || Array.isArray(pkg.referenceSheet.characters));
});


test('keyframes interpolate with easing', () => {
  const kfs = [{ timeMs: 0, scale: 1, easing: 'linear' }, { timeMs: 1000, scale: 2, easing: 'linear' }];
  assert.equal(interpolateKeyframes(kfs, 'scale', 0), 1);
  assert.equal(interpolateKeyframes(kfs, 'scale', 1000), 2);
  assert.equal(interpolateKeyframes(kfs, 'scale', 500), 1.5);
  assert.ok(Object.keys(EASINGS).length >= 6);
  const f = buildKeyframeFilter(kfs, { width: 1920, height: 1080, fps: 60, durationMs: 1000 });
  assert.ok(f && f.includes('zoompan'));
});

test('effects and export presets', () => {
  assert.ok(listEffects().length >= 10);
  assert.ok(buildEffectChain(['vignette', 'film-grain']).includes('vignette'));
  assert.equal(effectFilter('nope'), null);
  const p = resolveExport('tiktok');
  assert.equal(p.width, 1080);
  assert.equal(p.height, 1920);
  assert.ok(listExportPresets().length >= 5);
});

test('audio mix applies volume and mute', () => {
  const mix = buildAudioMix({ tracks: [{ id: 'a', volume: 0.5 }, { id: 'b', mute: true }], masterVolume: 1.0 });
  assert.equal(mix.tracks[1].volume, 0);
  assert.ok(audioMixFilter(mix).includes('volume='));
});
