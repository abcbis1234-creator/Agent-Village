// Consistency / reference-sheet engine. Inspired by consistent-genmedia (reference
// sheets -> per-shot keyframes -> self-correcting critique) and ViMax (character
// tracking across shots). Keeps characters, locations and objects stable across a
// storyboard so the director doesn't drift.

export function createReferenceSheet({ characters = [], locations = [], objects = [], style = '' } = {}) {
  return {
    version: 1,
    style: String(style).slice(0, 300),
    characters: characters.map((c, i) => ({
      id: c.id ?? `char-${i + 1}`,
      name: String(c.name ?? `Character ${i + 1}`).slice(0, 60),
      description: String(c.description ?? '').slice(0, 400),
      wardrobe: String(c.wardrobe ?? '').slice(0, 200),
      voice: String(c.voice ?? '').slice(0, 120),
    })),
    locations: locations.map((l, i) => ({
      id: l.id ?? `loc-${i + 1}`,
      name: String(l.name ?? `Location ${i + 1}`).slice(0, 60),
      description: String(l.description ?? '').slice(0, 400),
      lighting: String(l.lighting ?? '').slice(0, 200),
      timeOfDay: String(l.timeOfDay ?? '').slice(0, 40),
    })),
    objects: objects.map((o, i) => ({
      id: o.id ?? `obj-${i + 1}`,
      name: String(o.name ?? `Object ${i + 1}`).slice(0, 60),
      description: String(o.description ?? '').slice(0, 200),
    })),
  };
}

// Bind a reference sheet to a storyboard: annotate each shot with the relevant
// character/location/object ids so downstream generation stays consistent.
export function bindConsistency(storyboard, sheet) {
  if (!storyboard || !Array.isArray(storyboard.shots)) return storyboard;
  const chars = (sheet?.characters ?? []).map((c) => c.id);
  const locs = (sheet?.locations ?? []).map((l) => l.id);
  const objs = (sheet?.objects ?? []).map((o) => o.id);
  for (const shot of storyboard.shots) {
    shot.consistency = {
      characters: chars.slice(0, 2),
      locations: locs.slice(0, 1),
      objects: objs.slice(0, 2),
      style: sheet?.style ?? '',
    };
  }
  storyboard.referenceSheet = sheet;
  return storyboard;
}

export function consistencyPrompt(sheet) {
  if (!sheet) return '';
  const parts = [];
  if (sheet.style) parts.push(`STYLE: ${sheet.style}`);
  for (const c of sheet.characters ?? []) parts.push(`CHARACTER ${c.id} (${c.name}): ${c.description}${c.wardrobe ? ` | wardrobe: ${c.wardrobe}` : ''}`);
  for (const l of sheet.locations ?? []) parts.push(`LOCATION ${l.id} (${l.name}): ${l.description}${l.lighting ? ` | lighting: ${l.lighting}` : ''}`);
  for (const o of sheet.objects ?? []) parts.push(`OBJECT ${o.id} (${o.name}): ${o.description}`);
  return parts.join('\n');
}
