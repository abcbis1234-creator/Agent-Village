import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';
import { resolveQuality } from './quality.mjs';
import { validateTimeline, timelineDuration } from './timeline.mjs';
import { assertLicensedUrl, assertWatermarkConsent, recordWatermarkConsent, watermarkFilter, assertEditPackUrl } from './sources.mjs';
import { renderTimeline, ffmpegAvailable } from './render.mjs';
import { verifyRender } from './verify.mjs';
import { buildStoryboard, buildStoryboardPrompt, normalizeStoryboard, ARCS } from './storyboard.mjs';
import { buildCaptionSpec, CAPTION_PRESETS } from './captions.mjs';
import { buildMetadata } from './metadata.mjs';
import { buildBrandKit } from './brand.mjs';
import { listCameraMoves, cameraMove } from './camera.mjs';
import { listEffects, buildEffectChain } from './effects.mjs';
import { buildAudioMix, audioMixFilter } from './audio.mjs';
import { listExportPresets, resolveExport } from './export.mjs';
import { interpolateKeyframes, EASINGS } from './keyframes.mjs';
import { runDirector } from './director.mjs';
import { fallbackPlan, buildVideoPlanPrompt, renderChecklist, detectVideoIntent } from './pipeline.mjs';
import { createProject, getProject, addAssetToProject, addClipToProject, saveProject, createJob, updateJob, getJob } from './projects.mjs';
import { projectSummary } from './projects.mjs';

const RENDER_ROOT = fileURLToPath(new URL('../../media/renders/', import.meta.url));

function requireProject(store, projectId, user) {
  const project = getProject(store, projectId, user);
  if (!project) throw new Error(`unknown project: ${projectId}`);
  return project;
}

function renderPath(projectId, outputPath) {
  const target = outputPath ? resolve(RENDER_ROOT, outputPath) : resolve(RENDER_ROOT, `${projectId}.mp4`);
  if (!target.startsWith(RENDER_ROOT.endsWith(sep) ? RENDER_ROOT : RENDER_ROOT + sep)) {
    throw new Error('outputPath must stay inside media/renders');
  }
  return target;
}

export const VIDEO_TOOLS = {
  video_timeline_create: {
    name: 'video_timeline_create', risk: 'safe',
    description: 'Create a video project/timeline (1080p floor, default 1080p60).',
    run: async ({ title = 'Untitled edit', quality = '1080p60' }, { store, user }) => {
      resolveQuality(quality);
      const project = await createProject(store, { user, title, quality });
      return JSON.stringify({ projectId: project.id, ...projectSummary(project) });
    },
  },

  video_timeline_add_asset: {
    name: 'video_timeline_add_asset', risk: 'safe',
    description: 'Add a licensed/public-domain clip or image to a project.',
    run: async ({ projectId, src, kind = 'video', license = 'unknown', attribution = '', durationMs }, { store, user }) => {
      assertLicensedUrl(src);
      const project = requireProject(store, projectId, user);
      const asset = await addAssetToProject(store, project, { kind, src, license, attribution, durationMs });
      return JSON.stringify({ assetId: asset.id, kind: asset.kind });
    },
  },

  video_timeline_add_clip: {
    name: 'video_timeline_add_clip', risk: 'safe',
    description: 'Place an asset clip on a timeline track.',
    run: async ({ projectId, assetId, trackId = 'video-1', in: inMs = 0, out, start = 0, duration, text }, { store, user }) => {
      const project = requireProject(store, projectId, user);
      const clip = await addClipToProject(store, project, { assetId, trackId, in: inMs, out, start, duration, text });
      return JSON.stringify({ clipId: clip.id, start: clip.start, duration: clip.duration });
    },
  },

  video_timeline_get: {
    name: 'video_timeline_get', risk: 'safe',
    description: 'Read a project timeline and summary.',
    run: async ({ projectId }, { store, user }) => {
      const project = requireProject(store, projectId, user);
      return JSON.stringify({ ...projectSummary(project), timeline: project.timeline });
    },
  },

  video_render_start: {
    name: 'video_render_start', risk: 'guarded',
    description: 'Render a project timeline to MP4 at 1080p or higher.',
    run: async ({ projectId, outputPath }, { store, user, signal }) => {
      const project = requireProject(store, projectId, user);
      validateTimeline(project.timeline);
      const job = await createJob(store, { projectId, user, kind: 'render' });
      await updateJob(store, job.id, { status: 'running' });
      try {
        const result = await renderTimeline(project.timeline, { outputPath: renderPath(projectId, outputPath), signal });
        if (result.render === 'unsupported') {
          await updateJob(store, job.id, { status: 'unsupported', percent: 0, result: { timeline: project.timeline } });
          return JSON.stringify({ jobId: job.id, render: 'unsupported', reason: result.reason, timeline: project.timeline });
        }
        await updateJob(store, job.id, { status: 'done', percent: 100, result: { outputPath: result.outputPath, durationMs: result.durationMs } });
        return JSON.stringify({ jobId: job.id, render: 'ok', outputPath: result.outputPath, durationMs: result.durationMs });
      } catch (e) {
        await updateJob(store, job.id, { status: 'error', error: e.message });
        throw e;
      }
    },
  },

  video_render_status: {
    name: 'video_render_status', risk: 'safe',
    description: 'Check a render job.',
    run: async ({ jobId }, { store, user }) => {
      const job = getJob(store, jobId);
      if (!job || (user && job.user !== user)) throw new Error(`unknown job: ${jobId}`);
      return JSON.stringify(job);
    },
  },

  video_capabilities: {
    name: 'video_capabilities', risk: 'safe',
    description: 'Report render engine and quality presets.',
    run: async () => JSON.stringify({
      ffmpeg: await ffmpegAvailable(),
      minResolution: '1920x1080',
      defaultPreset: '1080p60',
      presets: ['1080p60', '1080p120', '1440p60', '4k60', '4k120'],
      maxDurationMs: timelineDuration({ tracks: [] }) === 0 ? 600000 : 600000,
    }),
  },

  video_watermark_strip: {
    name: 'video_watermark_strip', risk: 'dangerous',
    description: 'Add a social-source clip with a watermark-removal filter. Requires opt-in flag and explicit consent.',
    run: async ({ projectId, sourceUrl, consent, consentId, mode = 'delogo', boxX, boxY, boxW, boxH }, { store, user }) => {
      assertWatermarkConsent({ consent, consentId, sourceUrl });
      const filter = watermarkFilter({ mode, box: { x: boxX, y: boxY, w: boxW, h: boxH } });
      const project = requireProject(store, projectId, user);
      const asset = await addAssetToProject(store, project, {
        kind: 'video', src: sourceUrl, license: 'social-unverified', attribution: 'watermark-stripped source', durationMs: undefined,
      });
      asset.watermarkFilter = filter;
      asset.watermarkMode = mode;
      await recordWatermarkConsent(store, { user, sourceUrl, consentId });
      return JSON.stringify({
        assetId: asset.id,
        filter,
        disclaimer: 'Watermark removal may violate copyright or platform terms. You are responsible for the clip you use.',
      });
    },
  },

  video_plan_create: {
    name: 'video_plan_create', risk: 'safe',
    description: 'Build a director-style edit plan (hook, scenes, 5-aspect framing, transitions) for a brief. Accepts an optional styleBrief and trendReferences.',
    run: async ({ message, durationMs = 15000, styleBrief, trendReferences = [] }) => {
      const plan = fallbackPlan({ message, durationMs, styleBrief });
      const prompt = buildVideoPlanPrompt({ message, durationMs, platform: plan.platform, styleBrief, trendReferences });
      return JSON.stringify({ plan, plannerPrompt: prompt, checklist: renderChecklist(), intent: detectVideoIntent(message) });
    },
  },

  video_timeline_add_edit_pack: {
    name: 'video_timeline_add_edit_pack', risk: 'safe',
    description: 'Add an edit-pack/licensed clip (green-screen, VFX, transition template) with required attribution.',
    run: async ({ projectId, src, kind = 'video', attribution, durationMs }, { store, user }) => {
      if (typeof attribution !== 'string' || !attribution.trim()) throw new Error('attribution required for edit packs');
      const info = assertEditPackUrl(src);
      if (info.attribution === 'required' && attribution.trim().length < 4) throw new Error('attribution must be substantive for this source');
      const project = requireProject(store, projectId, user);
      const asset = await addAssetToProject(store, project, { kind, src, license: `edit-pack (${info.source})`, attribution: attribution.trim(), durationMs });
      asset.editPackSource = info.source;
      asset.attributionRequirement = info.attribution;
      await saveProject(store, project);
      return JSON.stringify({ assetId: asset.id, kind: asset.kind, source: info.source, attribution: info.attribution });
    },
  },

  video_style_brief: {
    name: 'video_style_brief', risk: 'safe',
    description: 'Build a structured style brief from a query and optional trend references (deterministic, no network).',
    run: async ({ query = '', references = [] } = {}) => {
      const text = `${String(query)} ${Array.isArray(references) ? references.map((r) => `${r?.title ?? ''} ${r?.note ?? ''}`).join(' ') : ''}`.toLowerCase();
      const transitions = ['hard-cut', 'fade', 'dissolve', 'push-in'].filter((t) => text.includes(t.replace('-', ' ')) || text.includes(t));
      const musicMood = /chill|lo-?fi|calm|ambient|slow/.test(text) ? 'chill, lo-fi, relaxed'
        : /epic|cinematic|dramatic|trailer/.test(text) ? 'epic, cinematic, orchestral'
        : /sad|emotional|melancholy/.test(text) ? 'emotional, piano, slow build'
        : /hype|aggressive|hard|phonk/.test(text) ? 'phonk, aggressive, high energy'
        : 'driving, modern, high energy';
      const pacing = /fast|quick|rapid|snappy/.test(text) ? 'fast' : /slow|calm|gentle/.test(text) ? 'slow' : 'moderate';
      const hook = String(query ?? '').slice(0, 100) || 'Open on the strongest frame';
      const brief = [
        `Style: ${String(query).slice(0, 200)}`,
        `Pacing: ${pacing}`,
        `Music mood: ${musicMood}`,
        `Transitions: ${transitions.length ? transitions.join(', ') : 'hard-cut, fade, push-in'}`,
        references.length ? `References: ${references.length}` : '',
      ].filter(Boolean).join(' | ');
      return JSON.stringify({
        styleBrief: brief,
        musicMood,
        pacing,
        transitions: transitions.length ? transitions : ['hard-cut', 'fade', 'push-in'],
        hook,
        trendReferences: Array.isArray(references) ? references.slice(0, 10) : [],
        note: 'Trend research is performed by the calling agent via web search on allowlisted sources; this tool structures the result into a director brief.',
      });
    },
  },

  video_camera_moves: {
    name: 'video_camera_moves', risk: 'safe',
    description: 'List the cinematic camera-move grammar (named moves with prompt recipes).',
    run: async ({ feeling } = {}) => {
      const { movesByFeeling } = await import('./camera.mjs');
      const moves = feeling ? movesByFeeling(feeling) : listCameraMoves();
      return JSON.stringify({ count: moves.length, moves });
    },
  },

  video_storyboard_create: {
    name: 'video_storyboard_create', risk: 'safe',
    description: 'Build a multi-shot cinematic storyboard from a brief, with controlled camera grammar and an arc.',
    run: async ({ brief, arc, durationMs = 15000, platform = 'tiktok', trendReferences = [] }) => {
      const sb = buildStoryboard({ brief, arc, durationMs, platform });
      const prompt = buildStoryboardPrompt({ brief, arc: sb.arc, durationMs, platform, trendReferences });
      return JSON.stringify({ storyboard: sb, plannerPrompt: prompt, arcs: Object.keys(ARCS) });
    },
  },

  video_caption_spec: {
    name: 'video_caption_spec', risk: 'safe',
    description: 'Build a karaoke caption spec (word-level timing + styling preset + safe zone).',
    run: async ({ words = [], preset = 'tiktok', platform = 'tiktok', maxWordsPerCue = 3 } = {}) => {
      const spec = buildCaptionSpec({ words, preset, platform, maxWordsPerCue });
      return JSON.stringify({ spec, presets: Object.keys(CAPTION_PRESETS) });
    },
  },

  video_metadata_build: {
    name: 'video_metadata_build', risk: 'safe',
    description: 'Build per-platform metadata (title, description, hashtags, thumbnail spec).',
    run: async ({ title, topic, platform = 'tiktok', tags = [] } = {}) => {
      return JSON.stringify(buildMetadata({ title, topic, platform, tags }));
    },
  },

  video_brand_kit: {
    name: 'video_brand_kit', risk: 'safe',
    description: 'Build a brand kit spec (logo, handle, end card, watermark).',
    run: async ({ logoUrl, handle, endCardText, outroDurationMs, position } = {}) => {
      return JSON.stringify(buildBrandKit({ logoUrl, handle, endCardText, outroDurationMs, position }));
    },
  },

  video_director_run: {
    name: 'video_director_run', risk: 'safe',
    description: 'Run the autonomous director: brief -> storyboard -> consistency -> music -> critic -> re-plan -> final package.',
    run: async ({ brief, durationMs = 15000, platform = 'tiktok', arc, referenceSheet, captions, musicMood, brand } = {}) => {
      if (typeof brief !== 'string' || !brief.trim()) throw new Error('brief required');
      const pkg = runDirector({ brief, durationMs, platform, arc, referenceSheet, captions, musicMood, brand });
      return JSON.stringify(pkg);
    },
  },

  video_effects_list: {
    name: 'video_effects_list', risk: 'safe',
    description: 'List available video effects (CapCut/DaVinci-style).',
    run: async () => JSON.stringify({ effects: listEffects() }),
  },

  video_export_presets: {
    name: 'video_export_presets', risk: 'safe',
    description: 'List platform export presets (encoding params).',
    run: async () => JSON.stringify({ presets: listExportPresets() }),
  },

  video_audio_mix: {
    name: 'video_audio_mix', risk: 'safe',
    description: 'Build an audio mix spec (multi-track, ducking, fades, EQ).',
    run: async ({ tracks = [], ducking = null, masterVolume = 1.0 } = {}) => {
      return JSON.stringify(buildAudioMix({ tracks, ducking, masterVolume }));
    },
  },

  video_keyframe_eval: {
    name: 'video_keyframe_eval', risk: 'safe',
    description: 'Evaluate a keyframed property at a given time.',
    run: async ({ keyframes = [], property = 'scale', timeMs = 0 } = {}) => {
      return JSON.stringify({ value: interpolateKeyframes(keyframes, property, timeMs), easings: Object.keys(EASINGS) });
    },
  },

  video_render_verify: {
    name: 'video_render_verify', risk: 'safe',
    description: 'Verify a rendered MP4 against the planned resolution, fps, and duration.',
    run: async ({ jobId }, { store, user }) => {
      const job = getJob(store, jobId);
      if (!job || (user && job.user !== user)) throw new Error(`unknown job: ${jobId}`);
      if (!job.result?.outputPath) throw new Error('job has no output yet');
      const project = requireProject(store, job.projectId, user);
      const result = await verifyRender(job.result.outputPath, project.timeline);
      return JSON.stringify(result);
    },
  },
};

export const VIDEO_TOOL_NAMES = Object.keys(VIDEO_TOOLS);
