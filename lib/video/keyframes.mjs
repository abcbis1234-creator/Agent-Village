// Keyframe animation system. Inspired by Remotion (interpolate/spring) and
// DaVinci/CapCut keyframe editors. Each clip can carry a list of keyframes
// over time for transform properties; the renderer expands them into ffmpeg
// filter expressions (zoompan / scale / rotate) or drawtext animations.

export const EASINGS = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  spring: (t) => 1 - Math.cos(t * Math.PI * 0.5) * Math.exp(-t * 3),
  bounce: (t) => {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) { const t2 = t - 1.5 / d1; return n1 * t2 * t2 + 0.75; }
    if (t < 2.5 / d1) { const t2 = t - 2.25 / d1; return n1 * t2 * t2 + 0.9375; }
    const t2 = t - 2.625 / d1; return n1 * t2 * t2 + 0.984375;
  },
};

export function interpolateKeyframes(keyframes, property, timeMs) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) return null;
  const sorted = [...keyframes].sort((a, b) => a.timeMs - b.timeMs);
  const relevant = sorted.filter((k) => k[property] !== undefined);
  if (relevant.length === 0) return null;
  if (timeMs <= relevant[0].timeMs) return relevant[0][property];
  if (timeMs >= relevant[relevant.length - 1].timeMs) return relevant[relevant.length - 1][property];
  let i = 0;
  for (; i < relevant.length - 1; i++) {
    if (timeMs >= relevant[i].timeMs && timeMs <= relevant[i + 1].timeMs) break;
  }
  const a = relevant[i], b = relevant[i + 1];
  const span = b.timeMs - a.timeMs;
  const t = span > 0 ? (timeMs - a.timeMs) / span : 0;
  const easingName = a.easing ?? 'linear';
  const easing = EASINGS[easingName] ?? EASINGS.linear;
  const et = easing(t);
  return a[property] + (b[property] - a[property]) * et;
}

export function buildKeyframeFilter(keyframes, { width, height, fps, durationMs } = {}) {
  if (!Array.isArray(keyframes) || keyframes.length === 0) return null;
  // Produce a zoompan filter string. We sample scale/position at frame level
  // by generating an expression. For simplicity, use a constant scale from the
  // first keyframe's scale if present, else 1.
  const scales = keyframes.map((k) => k.scale).filter((v) => Number.isFinite(v));
  const baseScale = scales.length ? scales[0] : 1;
  const hasScale = scales.length > 0;
  const hasRotate = keyframes.some((k) => Number.isFinite(k.rotate));
  const hasX = keyframes.some((k) => Number.isFinite(k.x));
  const hasY = keyframes.some((k) => Number.isFinite(k.y));
  const hasOpacity = keyframes.some((k) => Number.isFinite(k.opacity));
  if (!hasScale && !hasRotate && !hasX && !hasY && !hasOpacity) return null;
  const parts = [];
  if (hasScale) parts.push(`scale=${Math.round(width * baseScale)}:${Math.round(height * baseScale)}`);
  // zoompan for Ken-Burns-style motion
  if (hasScale || hasX || hasY) {
    const z = hasScale ? baseScale.toFixed(3) : '1';
    const x = hasX ? 'iw/2-(iw/zoom/2)' : '0';
    const y = hasY ? 'ih/2-(ih/zoom/2)' : '0';
    parts.push(`zoompan=z='${z}':x='${x}':y='${y}':d=1:s=${width}x${height}:fps=${fps}`);
  }
  return parts.join(',');
}
