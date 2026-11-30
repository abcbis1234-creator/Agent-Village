import { randomUUID } from 'node:crypto';
import { createTimeline, addAsset, addClip, validateTimeline, timelineDuration } from './timeline.mjs';

// Video projects and render jobs live inside the main store (state.json) under
// `video`. This keeps one durable file and reuses the existing atomic writes,
// audit chain, and schema migrations.

export function videoState(store) {
  if (!store.data.video || typeof store.data.video !== 'object') store.data.video = { projects: {}, jobs: {} };
  if (!store.data.video.projects) store.data.video.projects = {};
  if (!store.data.video.jobs) store.data.video.jobs = {};
  return store.data.video;
}

export async function createProject(store, { user = 'anon', title, quality } = {}) {
  const timeline = createTimeline({ title, quality });
  const project = { id: timeline.id, user, createdAt: timeline.createdAt, updatedAt: timeline.createdAt, timeline };
  videoState(store).projects[timeline.id] = project;
  await store.save();
  return project;
}

export function getProject(store, id, user) {
  const project = videoState(store).projects[id];
  if (!project) return null;
  if (user && project.user !== user) return null;
  return project;
}

export function listProjects(store, user = 'anon') {
  return Object.values(videoState(store).projects)
    .filter((p) => !user || p.user === user)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((p) => ({ id: p.id, title: p.timeline.title, quality: p.timeline.quality, durationMs: timelineDuration(p.timeline), updatedAt: p.updatedAt }));
}

export async function saveProject(store, project) {
  validateTimeline(project.timeline);
  project.updatedAt = new Date().toISOString();
  videoState(store).projects[project.id] = project;
  await store.save();
  return project;
}

export async function addAssetToProject(store, project, assetArgs) {
  const asset = addAsset(project.timeline, assetArgs);
  await saveProject(store, project);
  return asset;
}

export async function addClipToProject(store, project, clipArgs) {
  const clip = addClip(project.timeline, clipArgs);
  await saveProject(store, project);
  return clip;
}

export async function createJob(store, { projectId, user = 'anon', kind = 'render' } = {}) {
  const job = { id: randomUUID(), projectId, user, kind, status: 'queued', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), percent: 0, result: null, error: null };
  videoState(store).jobs[job.id] = job;
  await store.save();
  return job;
}

export function getJob(store, id) {
  return videoState(store).jobs[id] ?? null;
}

export async function updateJob(store, id, patch) {
  const job = videoState(store).jobs[id];
  if (!job) return null;
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
  await store.save();
  return job;
}

export function projectSummary(project) {
  const t = project.timeline;
  return {
    id: project.id,
    title: t.title,
    quality: t.quality,
    width: t.width,
    height: t.height,
    fps: t.fps,
    durationMs: timelineDuration(t),
    assets: Object.keys(t.assets).length,
    tracks: t.tracks.map((tr) => ({ id: tr.id, kind: tr.kind, clips: tr.clips.length })),
    updatedAt: project.updatedAt,
  };
}
