// Export presets for target platforms. Inspired by CapCut's export panel and
// openshorts/ai-shorts-generator per-platform encoding. Maps platform -> ffmpeg
// encoding parameters optimized for that platform's requirements.

export const EXPORT_PRESETS = {
  tiktok: { width: 1080, height: 1920, fps: 30, crf: 20, preset: 'medium', videoBitrate: '6M', audioBitrate: '128k', maxDurationMs: 180000, container: 'mp4' },
  reels: { width: 1080, height: 1920, fps: 30, crf: 20, preset: 'medium', videoBitrate: '6M', audioBitrate: '128k', maxDurationMs: 90000, container: 'mp4' },
  shorts: { width: 1080, height: 1920, fps: 30, crf: 19, preset: 'medium', videoBitrate: '8M', audioBitrate: '128k', maxDurationMs: 60000, container: 'mp4' },
  youtube: { width: 1920, height: 1080, fps: 30, crf: 18, preset: 'slow', videoBitrate: '12M', audioBitrate: '192k', maxDurationMs: 0, container: 'mp4' },
  'youtube-4k': { width: 3840, height: 2160, fps: 30, crf: 16, preset: 'slow', videoBitrate: '45M', audioBitrate: '320k', maxDurationMs: 0, container: 'mp4' },
  instagram: { width: 1080, height: 1080, fps: 30, crf: 20, preset: 'medium', videoBitrate: '5M', audioBitrate: '128k', maxDurationMs: 60000, container: 'mp4' },
  twitter: { width: 1280, height: 720, fps: 30, crf: 22, preset: 'medium', videoBitrate: '5M', audioBitrate: '128k', maxDurationMs: 140000, container: 'mp4' },
};

export function resolveExport(name) {
  const p = EXPORT_PRESETS[name];
  if (!p) throw new Error(`unknown export preset: ${name}`);
  return { name, ...p };
}

export function listExportPresets() {
  return Object.entries(EXPORT_PRESETS).map(([name, p]) => ({ name, ...p }));
}
