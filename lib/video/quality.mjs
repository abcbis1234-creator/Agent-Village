// Export quality policy. The village never renders below 1080p: every preset
// is at least 1920x1080, and the default is 1080p60 for social-friendly motion.

export const MIN_WIDTH = 1920;
export const MIN_HEIGHT = 1080;
export const MIN_FPS = 24;
export const MAX_FPS = 240;

export const QUALITY_PRESETS = {
  '1080p60': { width: 1920, height: 1080, fps: 60, crf: 18, preset: 'slow', videoBitrate: '12M', audioBitrate: '192k' },
  '1080p120': { width: 1920, height: 1080, fps: 120, crf: 17, preset: 'slow', videoBitrate: '20M', audioBitrate: '256k' },
  '1440p60': { width: 2560, height: 1440, fps: 60, crf: 17, preset: 'slow', videoBitrate: '24M', audioBitrate: '256k' },
  '4k60': { width: 3840, height: 2160, fps: 60, crf: 16, preset: 'slow', videoBitrate: '45M', audioBitrate: '320k' },
  '4k120': { width: 3840, height: 2160, fps: 120, crf: 15, preset: 'slow', videoBitrate: '80M', audioBitrate: '320k' },
};

export const DEFAULT_QUALITY = '1080p60';

export function resolveQuality(name = DEFAULT_QUALITY) {
  const q = QUALITY_PRESETS[name];
  if (!q) throw new Error(`unknown quality preset: ${name}`);
  return { name, ...q };
}

// Enforced on every timeline before render. "1080p or higher" is a hard floor.
export function assertQualityFloor({ width, height, fps }) {
  if (!Number.isFinite(width) || !Number.isFinite(height)) throw new Error('width and height must be numbers');
  if (width < MIN_WIDTH || height < MIN_HEIGHT) {
    throw new Error(`resolution ${width}x${height} is below the 1080p floor (${MIN_WIDTH}x${MIN_HEIGHT})`);
  }
  if (!Number.isFinite(fps) || fps < MIN_FPS || fps > MAX_FPS) {
    throw new Error(`fps ${fps} is outside ${MIN_FPS}-${MAX_FPS}`);
  }
  return true;
}

export function listQualityPresets() {
  return Object.entries(QUALITY_PRESETS).map(([name, q]) => ({ name, ...q }));
}
