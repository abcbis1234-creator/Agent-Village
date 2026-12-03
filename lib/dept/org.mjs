export const TIERS = Object.freeze({ KING: 0, DEPARTMENT: 1, HEAD: 2, WORKER: 3 });

export const STRUCTURAL_CAPS = Object.freeze({
  [TIERS.KING]:       ['approve', 'halt', 'dispatch'],
  [TIERS.DEPARTMENT]: ['dispatch'],
  [TIERS.HEAD]:       ['spawn_worker', 'check'],
  [TIERS.WORKER]:     [],
});

/** Build and validate the org chart. Authority only narrows: a parent cannot
 *  grant tools it doesn't hold. Throws on any violation so a misbuilt org
 *  never reaches the runtime. */
export function buildOrg({ departments }) {
  if (!Array.isArray(departments) || departments.length === 0) {
    throw new Error('org: at least one department required');
  }
  if (departments.length > 10) {
    throw new Error(`org: ${departments.length} departments exceeds branching factor 10`);
  }
  for (const d of departments) {
    if (!d.id || !Array.isArray(d.toolSet) || !Array.isArray(d.heads)) {
      throw new Error(`org: department ${d.id ?? '(missing id)'} must have id, toolSet[], heads[]`);
    }
    if (d.heads.length > 10) {
      throw new Error(`org: department ${d.id} has ${d.heads.length} heads; max 10`);
    }
    for (const h of d.heads) {
      if (!h.id || !Array.isArray(h.toolSet) || !Array.isArray(h.workerTypes)) {
        throw new Error(`org: head ${h.id ?? '(missing id)'} must have id, toolSet[], workerTypes[]`);
      }
      if (h.workerTypes.length > 10) {
        throw new Error(`org: head ${h.id} has ${h.workerTypes.length} worker types; max 10`);
      }
      const illegal = h.toolSet.filter((t) => !d.toolSet.includes(t));
      if (illegal.length) {
        throw new Error(`org: head ${h.id} declares tools not held by department ${d.id}: ${illegal.join(', ')}`);
      }
    }
  }
  return {
    king: { id: 'king', tier: TIERS.KING, caps: STRUCTURAL_CAPS[TIERS.KING] },
    departments: departments.map((d) => ({
      id: d.id, tier: TIERS.DEPARTMENT, toolSet: [...d.toolSet],
      caps: STRUCTURAL_CAPS[TIERS.DEPARTMENT],
      heads: d.heads.map((h) => ({
        id: h.id, tier: TIERS.HEAD, toolSet: [...h.toolSet],
        caps: STRUCTURAL_CAPS[TIERS.HEAD],
        workerTypes: [...h.workerTypes],
        maxConcurrentWorkers: h.maxConcurrentWorkers ?? 10,
      })),
    })),
  };
}
