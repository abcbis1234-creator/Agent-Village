// Effect presets for the render engine. Inspired by CapCut/DaVinci effect
// libraries. Each effect maps to an ffmpeg filter string (or filter chain).
// Effects are applied per-clip or per-timeline.

export const EFFECTS = {
  vignette: { filter: 'vignette=PI/4', description: 'Darken edges' },
  'film-grain': { filter: 'noise=alls=20:allf=t+u', description: 'Add film grain' },
  glow: { filter: 'gblur=sigma=4,eq=brightness=0.05', description: 'Soft glow' },
  blur: { filter: 'boxblur=4:1', description: 'Gaussian blur' },
  sharpen: { filter: 'unsharp=5:5:1.0:5:5:0.0', description: 'Sharpen details' },
  'color-grade-warm': { filter: 'colorbalance=rs=0.1:gs=0.05:bs=-0.1,eq=saturation=1.15', description: 'Warm grade' },
  'color-grade-cool': { filter: 'colorbalance=rs=-0.1:gs=0.0:bs=0.15,eq=saturation=1.1', description: 'Cool grade' },
  'color-grade-cinematic': { filter: 'eq=contrast=1.15:saturation=0.85:brightness=-0.03,colorbalance=rs=0.05:bs=0.05', description: 'Cinematic teal-orange' },
  'color-grade-vintage': { filter: 'eq=saturation=0.7:contrast=1.1,curves=vintage', description: 'Vintage film look' },
  'color-grade-bw': { filter: 'hue=s=0,eq=contrast=1.1', description: 'Black and white' },
  'lens-distortion': { filter: 'lenscorrection=k1=-0.2:k2=-0.1', description: 'Barrel distortion' },
  'chromatic-aberration': { filter: 'rgbashift=rh=2:bh=-2', description: 'RGB split' },
  'speed-ramp': { filter: null, description: 'Variable speed (handled by setpts)' },
  'ken-burns': { filter: null, description: 'Slow zoom/pan on still (handled by zoompan)' },
};

export function effectFilter(name) {
  const e = EFFECTS[name];
  return e ? e.filter : null;
}

export function buildEffectChain(names = []) {
  const filters = [];
  for (const n of names) {
    const f = effectFilter(n);
    if (f) filters.push(f);
  }
  return filters.join(',');
}

export function listEffects() {
  return Object.entries(EFFECTS).map(([id, e]) => ({ id, ...e }));
}
