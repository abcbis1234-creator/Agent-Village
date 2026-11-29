// Cinematic camera grammar. Inspired by cinematic-skills (22 named moves with
// prompt recipes + look-alike pairs), fxi-camera-moves (43 recipes with
// movement/framing/end), and DirectorAgent's controlled camera grammar.
// Each move is a self-contained recipe an LLM or renderer can consume directly.

export const CAMERA_MOVES = [
  { id: 'static', name: 'Static / locked off', feeling: ['calm', 'observational', 'documentary'], duration: [3, 8], movement: 'no camera movement; fixed frame', framing: 'hold composition steady', end: 'clean static frame', prompt: 'locked-off static shot, tripod, no movement, hold composition' },
  { id: 'push-in', name: 'Slow push-in', feeling: ['tension', 'intimacy', 'reveal'], duration: [4, 8], movement: 'camera physically moves toward subject', framing: 'tighten from medium to close', end: 'close on subject', prompt: 'slow push-in toward subject, dolly in, tightening framing' },
  { id: 'pull-out', name: 'Pull-out / reveal', feeling: ['reveal', 'context', 'awe'], duration: [4, 8], movement: 'camera retreats to reveal environment', framing: 'widen from close to wide', end: 'wide establishing frame', prompt: 'pull back to reveal the full scene, widening shot' },
  { id: 'pan-left', name: 'Pan left', feeling: ['scan', 'search'], duration: [2, 5], movement: 'horizontal rotation left', framing: 'sweep across scene', end: 'new subject in frame', prompt: 'smooth pan left across the scene' },
  { id: 'pan-right', name: 'Pan right', feeling: ['scan', 'search'], duration: [2, 5], movement: 'horizontal rotation right', framing: 'sweep across scene', end: 'new subject in frame', prompt: 'smooth pan right across the scene' },
  { id: 'tilt-up', name: 'Tilt up', feeling: ['awe', 'reveal', 'power'], duration: [2, 5], movement: 'vertical rotation up', framing: 'reveal height/scale', end: 'subject towering in frame', prompt: 'tilt up to reveal height and scale' },
  { id: 'tilt-down', name: 'Tilt down', feeling: ['descent', 'focus'], duration: [2, 5], movement: 'vertical rotation down', framing: 'descend to detail', end: 'detail in frame', prompt: 'tilt down to a detail or subject' },
  { id: 'dolly-left', name: 'Dolly left (truck)', feeling: ['scan', 'parallax'], duration: [3, 6], movement: 'whole camera slides left on horizontal path', framing: 'scene slides across frame, parallax', end: 'clean lateral composition', prompt: 'dolly left, camera slides left on horizontal path, parallax' },
  { id: 'dolly-right', name: 'Dolly right (truck)', feeling: ['scan', 'parallax'], duration: [3, 6], movement: 'whole camera slides right on horizontal path', framing: 'scene slides across frame, parallax', end: 'clean lateral composition', prompt: 'dolly right, camera slides right on horizontal path, parallax' },
  { id: 'crane-up', name: 'Crane up', feeling: ['awe', 'scale', 'reveal'], duration: [4, 8], movement: 'camera rises vertically', framing: 'reveal scale from above', end: 'high wide angle', prompt: 'crane up, camera rises to reveal scale' },
  { id: 'crane-down', name: 'Crane down', feeling: ['focus', 'intimacy'], duration: [4, 8], movement: 'camera descends', framing: 'descend to subject', end: 'close on subject', prompt: 'crane down to the subject' },
  { id: 'orbit', name: 'Orbit / arc', feeling: ['drama', 'showcase'], duration: [4, 8], movement: 'camera circles subject', framing: 'subject stays centered, background rotates', end: 'return to start angle', prompt: 'orbit around subject, circular camera move' },
  { id: 'handheld', name: 'Handheld sway', feeling: ['energy', 'documentary', 'urgency'], duration: [3, 8], movement: 'operator-height frame with natural sway', framing: 'subject readable with subtle sway', end: 'natural handheld composition', prompt: 'handheld shot, natural organic sway, documentary feel' },
  { id: 'chase', name: 'Chase / pursuit', feeling: ['energy', 'urgency', 'action'], duration: [3, 6], movement: 'fast reactive follow of moving subject', framing: 'subject visible, energetic reframing', end: 'connected to subject in motion', prompt: 'chase shot, fast pursuit of moving subject' },
  { id: 'dolly-zoom', name: 'Dolly zoom (vertigo)', feeling: ['dread', 'revelation', 'surreal'], duration: [3, 6], movement: 'dolly in while zooming out (or reverse)', framing: 'subject size holds, background distorts', end: 'vertigo composition', prompt: 'dolly zoom vertigo effect, subject holds size, background warps' },
  { id: 'whip-pan', name: 'Whip pan', feeling: ['energy', 'transition', 'surprise'], duration: [1, 2], movement: 'fast horizontal whip', framing: 'motion blur transition', end: 'new scene', prompt: 'whip pan, fast horizontal motion blur transition' },
  { id: 'rack-focus', name: 'Rack focus', feeling: ['focus', 'reveal'], duration: [2, 4], movement: 'focus shifts between planes', framing: 'foreground/background swap attention', end: 'new focal plane sharp', prompt: 'rack focus from foreground to background' },
  { id: 'fpv', name: 'FPV drone', feeling: ['energy', 'action', 'immersion'], duration: [3, 7], movement: 'first-person drone flight', framing: 'immersive POV, dynamic', end: 'landing or reveal', prompt: 'FPV drone shot, first-person, dynamic motion' },
  { id: 'aerial', name: 'Aerial / drone high', feeling: ['awe', 'scale', 'establishing'], duration: [4, 8], movement: 'high overhead, slow drift', framing: 'wide landscape, tiny subjects', end: 'establishing wide', prompt: 'aerial drone shot, high overhead, slow drift' },
  { id: 'macro', name: 'Macro / extreme close-up', feeling: ['intimacy', 'detail', 'tension'], duration: [2, 5], movement: 'locked or micro-drift', framing: 'extreme close on detail', end: 'detail fills frame', prompt: 'extreme close-up macro, shallow depth of field' },
  { id: 'low-angle', name: 'Low angle / hero', feeling: ['power', 'heroism'], duration: [3, 6], movement: 'camera below subject, slight push', framing: 'subject towers', end: 'heroic composition', prompt: 'low angle shot, camera below subject, heroic' },
  { id: 'high-angle', name: 'High angle / overhead', feeling: ['vulnerability', 'context'], duration: [3, 6], movement: 'camera above, looking down', framing: 'subject small in environment', end: 'contextual wide', prompt: 'high angle looking down, subject small in frame' },
  { id: 'dutch', name: 'Dutch tilt', feeling: ['unease', 'tension', 'style'], duration: [2, 5], movement: 'tilted horizon', framing: 'off-kilter, stylized', end: 'stylized frame', prompt: 'dutch angle, tilted horizon, stylized' },
  { id: 'slow-motion', name: 'Slow motion', feeling: ['drama', 'impact', 'beauty'], duration: [3, 6], movement: 'time slowed, camera steady', framing: 'subject in slow motion', end: 'frozen moment', prompt: 'slow motion, 120fps, time slowed' },
  { id: 'time-lapse', name: 'Time-lapse', feeling: ['passage', 'scale'], duration: [5, 10], movement: 'fixed camera, time compressed', framing: 'same composition, motion blurs', end: 'passage of time', prompt: 'time-lapse, fixed camera, time compressed' },
  { id: 'ken-burns', name: 'Ken Burns', feeling: ['nostalgia', 'documentary'], duration: [4, 8], movement: 'slow pan/zoom on still image', framing: 'image drifts and scales', end: 'new composition', prompt: 'Ken Burns slow pan and zoom on still image' },
  { id: 'parallax', name: 'Depth parallax', feeling: ['depth', 'immersion'], duration: [3, 6], movement: 'layers shift at different speeds', framing: 'foreground/background separation', end: 'depth revealed', prompt: 'parallax depth, layers move at different speeds' },
  { id: 'follow', name: 'Follow / tracking', feeling: ['journey', 'action'], duration: [4, 8], movement: 'camera follows subject', framing: 'subject centered, environment flows', end: 'subject arrives', prompt: 'tracking shot following subject' },
  { id: 'reveal-pan', name: 'Reveal pan (hide then show)', feeling: ['surprise', 'reveal'], duration: [3, 5], movement: 'pan reveals hidden subject', framing: 'empty to subject', end: 'subject revealed', prompt: 'pan to reveal hidden subject' },
  { id: 'crash-zoom', name: 'Crash zoom', feeling: ['impact', 'comedy', 'surprise'], duration: [1, 2], movement: 'rapid zoom in', framing: 'subject snaps to close', end: 'close-up impact', prompt: 'crash zoom in, rapid' },
];

const MOVE_BY_ID = new Map(CAMERA_MOVES.map((m) => [m.id, m]));

export function cameraMove(id) {
  return MOVE_BY_ID.get(id) ?? null;
}

export function listCameraMoves() {
  return CAMERA_MOVES.map(({ id, name, feeling, duration, prompt }) => ({ id, name, feeling, duration, prompt }));
}

export function movesByFeeling(feeling) {
  const f = String(feeling ?? '').toLowerCase();
  return CAMERA_MOVES.filter((m) => m.feeling.some((x) => x.includes(f) || f.includes(x)));
}

export function cameraPrompt(id) {
  const m = cameraMove(id);
  return m ? m.prompt : '';
}

// Look-alike pairs: moves that are easily confused; helpful for prompting.
export const LOOKALIKE_PAIRS = [
  ['push-in', 'dolly-zoom'],
  ['orbit', 'pan-right'],
  ['crane-up', 'tilt-up'],
  ['handheld', 'fpv'],
  ['ken-burns', 'parallax'],
];

export function lookalikes(id) {
  const pair = LOOKALIKE_PAIRS.find((p) => p.includes(id));
  return pair ? pair.filter((x) => x !== id) : [];
}
