const ROLES = new Set(['scout', 'planner', 'builder', 'critic', 'verifier', 'synthesizer', 'archivist', 'general']);
const MODALITIES = new Set(['text', 'image', 'audio', 'video', 'data']);
const ID_RE = /^[a-z][a-z0-9-]{1,47}$/;

const BUILTIN_SKILLS = [
  { id: 'calculation', name: 'Calculation', description: 'Answer bounded numerical questions using deterministic calculation before language synthesis.', roles: ['scout', 'verifier', 'synthesizer'], inputs: ['expression', 'question'], outputs: ['answer', 'workings'], modalities: ['data', 'text'], risk: 'low' },
  { id: 'research-brief', name: 'Research Brief', description: 'Collect, structure, and qualify evidence before synthesis.', roles: ['scout', 'synthesizer'], inputs: ['question'], outputs: ['evidence-brief'], modalities: ['text', 'data'], risk: 'medium' },
  { id: 'decision-review', name: 'Decision Review', description: 'Generate alternatives, expose assumptions, and verify a proposed decision.', roles: ['planner', 'critic', 'verifier'], inputs: ['request', 'proposal'], outputs: ['review'], modalities: ['text'], risk: 'high' },
  { id: 'content-studio', name: 'Content Studio', description: 'Turn a brief into bounded, reviewable content variants with quality checks.', roles: ['planner', 'builder', 'critic'], inputs: ['brief', 'audience'], outputs: ['drafts', 'edit-list'], modalities: ['text', 'image', 'audio', 'video'], risk: 'medium' },
  { id: 'data-insight', name: 'Data Insight', description: 'Analyze user-provided structured data and report relative changes, outliers, and caveats.', roles: ['scout', 'builder', 'verifier'], inputs: ['dataset', 'question'], outputs: ['findings', 'chart-spec'], modalities: ['data', 'text'], risk: 'medium' },
  { id: 'memory-curator', name: 'Memory Curator', description: 'Extract durable beliefs with provenance, confidence, and invalidation links.', roles: ['archivist', 'verifier'], inputs: ['run-events'], outputs: ['memories'], modalities: ['text', 'data'], risk: 'high' },
];

function validateSkill(skill, index = 0) {
  if (!skill || typeof skill !== 'object' || Array.isArray(skill)) throw new Error(`skill ${index} must be an object`);
  if (!ID_RE.test(String(skill.id ?? ''))) throw new Error(`skill ${index} has an invalid id`);
  for (const key of ['roles', 'inputs', 'outputs', 'modalities']) {
    if (!Array.isArray(skill[key]) || skill[key].length === 0 || skill[key].length > 16 || skill[key].some((v) => typeof v !== 'string' || v.length > 80)) throw new Error(`skill ${skill.id} has invalid ${key}`);
  }
  if (skill.roles.some((role) => !ROLES.has(role))) throw new Error(`skill ${skill.id} has an unsupported role`);
  if (skill.modalities.some((modality) => !MODALITIES.has(modality))) throw new Error(`skill ${skill.id} has an unsupported modality`);
  if (typeof skill.name !== 'string' || skill.name.length < 2 || skill.name.length > 100) throw new Error(`skill ${skill.id} has an invalid name`);
  if (typeof skill.description !== 'string' || skill.description.length > 500) throw new Error(`skill ${skill.id} has an invalid description`);
  if (!['low', 'medium', 'high'].includes(skill.risk)) throw new Error(`skill ${skill.id} has an invalid risk`);
  return Object.freeze({ id: skill.id, name: skill.name, description: skill.description, roles: [...skill.roles], inputs: [...skill.inputs], outputs: [...skill.outputs], modalities: [...skill.modalities], risk: skill.risk });
}

export function skillCatalog({ env = process.env } = {}) {
  const catalog = [...BUILTIN_SKILLS];
  const raw = env.VILLAGE_SKILLS;
  if (raw) {
    if (raw.length > 128_000) { console.warn('[skills] ignoring oversized VILLAGE_SKILLS'); return catalog.map(validateSkill); }
    let extra;
    try { extra = JSON.parse(raw); } catch { console.warn('[skills] ignoring malformed VILLAGE_SKILLS'); return catalog.map(validateSkill); }
    if (!Array.isArray(extra) || extra.length > 100) { console.warn('[skills] ignoring invalid VILLAGE_SKILLS collection'); return catalog.map(validateSkill); }
    for (const [index, skill] of extra.entries()) {
      try { catalog.push(validateSkill(skill, index)); } catch { console.warn(`[skills] skipping invalid skill ${index}`); }
    }
  }
  const seen = new Set();
  return catalog.map(validateSkill).filter((skill) => {
    if (seen.has(skill.id)) { console.warn(`[skills] skipping duplicate skill ${skill.id}`); return false; }
    seen.add(skill.id);
    return true;
  });
}

export function publicSkills(options = {}) {
  return skillCatalog(options).map((skill) => ({ ...skill }));
}

export function skillFor(id, options = {}) {
  return skillCatalog(options).find((skill) => skill.id === id) ?? null;
}

const KEYWORDS = Object.freeze([
  ['calculation', /\b(calculate|compute|how much is|what is|percentage|percent|sum|subtract|multiply|divide|average|equation|formula)\b|\d\s*[+\-*/%]\s*\d/i],
  ['data-insight', /\b(csv|dataset|data|metric|metrics|retention|outlier|analytics|dashboard)\b/i],
  ['content-studio', /\b(script|content|video|thumbnail|title|copy|creative|post|article)\b/i],
  ['decision-review', /\b(decide|decision|review|risk|compare|choose|recommend|should we)\b/i],
  ['memory-curator', /\b(memory|remember|lesson|belief|archive|knowledge)\b/i],
  ['research-brief', /\b(research|investigate|sources|evidence|benchmark|competitor|analy[sz]e)\b/i],
]);

export function classifySkill(message, options = {}) {
  const text = String(message ?? '').slice(0, 20_000);
  const catalog = skillCatalog(options);
  for (const [id, pattern] of KEYWORDS) if (pattern.test(text) && catalog.some((skill) => skill.id === id)) return catalog.find((skill) => skill.id === id);
  return catalog.find((skill) => skill.id === 'research-brief') ?? catalog[0];
}

export function skillPlan(skill, { highRisk = false } = {}) {
  if (!skill) throw new Error('skill is required');
  return Object.freeze({
    skillId: skill.id,
    requiredRoles: [...skill.roles],
    deterministicGates: ['input-schema', ...(highRisk || skill.risk === 'high' ? ['security-review', 'independent-verification'] : ['bounded-output'])],
    approvalRequired: skill.risk === 'high',
  });
}
