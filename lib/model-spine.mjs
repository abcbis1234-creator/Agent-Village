import { listProviders } from './llm.mjs';

const ROLES = Object.freeze(['scout', 'planner', 'builder', 'critic', 'verifier', 'synthesizer', 'archivist', 'general']);
const TIERS = Object.freeze({ budget: 1, standard: 2, premium: 3 });
const LATENCIES = Object.freeze({ fast: 1, balanced: 2, deliberate: 3 });

const BUILT_INS = Object.freeze([
  { id: 'mock-default', provider: 'mock', model: 'mock', roles: ROLES, modalities: ['text'], costTier: 'budget', latencyTier: 'fast', contextWindow: 16_000, quality: 1 },
  { id: 'openai-default', provider: 'openai', model: null, roles: ['planner', 'builder', 'critic', 'verifier', 'synthesizer', 'general'], modalities: ['text', 'image'], costTier: 'premium', latencyTier: 'balanced', contextWindow: 128_000, quality: 3 },
  { id: 'anthropic-default', provider: 'anthropic', model: null, roles: ['planner', 'builder', 'critic', 'verifier', 'synthesizer', 'archivist', 'general'], modalities: ['text', 'image', 'document'], costTier: 'premium', latencyTier: 'balanced', contextWindow: 200_000, quality: 3 },
  { id: 'ollama-default', provider: 'ollama', model: null, roles: ROLES, modalities: ['text', 'image'], costTier: 'budget', latencyTier: 'deliberate', contextWindow: 128_000, quality: 2 },
]);

function boundedString(value, field, max = 160) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${field} must be a non-empty string of at most ${max} characters`);
  return value.trim();
}

function normalizeModel(raw, index = 0) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`model catalog entry ${index} must be an object`);
  const roles = Array.isArray(raw.roles) && raw.roles.length ? raw.roles : ['general'];
  const modalities = Array.isArray(raw.modalities) && raw.modalities.length ? raw.modalities : ['text'];
  const costTier = raw.costTier ?? 'standard';
  const latencyTier = raw.latencyTier ?? 'balanced';
  if (!ROLES.every((role) => typeof role === 'string')) throw new Error('invalid role registry');
  if (!roles.every((role) => ROLES.includes(role))) throw new Error(`model ${raw.id ?? index} has an unsupported role`);
  if (!modalities.every((modality) => typeof modality === 'string' && modality.length <= 32)) throw new Error(`model ${raw.id ?? index} has invalid modalities`);
  if (!Object.hasOwn(TIERS, costTier) || !Object.hasOwn(LATENCIES, latencyTier)) throw new Error(`model ${raw.id ?? index} has invalid routing tier`);
  const contextWindow = Number(raw.contextWindow ?? 32_000);
  const quality = Number(raw.quality ?? 2);
  if (!Number.isSafeInteger(contextWindow) || contextWindow < 256 || contextWindow > 20_000_000) throw new Error(`model ${raw.id ?? index} has invalid contextWindow`);
  if (!Number.isFinite(quality) || quality < 0 || quality > 5) throw new Error(`model ${raw.id ?? index} has invalid quality`);
  return Object.freeze({
    id: boundedString(raw.id, 'model id'),
    provider: boundedString(raw.provider, 'model provider', 80),
    model: raw.model == null ? null : boundedString(raw.model, 'model name', 240),
    roles: Object.freeze([...new Set(roles)]),
    modalities: Object.freeze([...new Set(modalities)]),
    costTier,
    latencyTier,
    contextWindow,
    quality,
    enabled: raw.enabled !== false,
  });
}

function parseConfiguredCatalog(env = process.env) {
  const value = env.VILLAGE_MODEL_CATALOG;
  if (!value) return [];
  if (value.length > 512_000) throw new Error('VILLAGE_MODEL_CATALOG is too large');
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new Error('VILLAGE_MODEL_CATALOG must be valid JSON'); }
  if (!Array.isArray(parsed) || parsed.length > 2_000) throw new Error('VILLAGE_MODEL_CATALOG must be an array of at most 2000 models');
  return parsed.map(normalizeModel);
}

export function modelCatalog({ env = process.env, providers = listProviders() } = {}) {
  const configured = parseConfiguredCatalog(env);
  const byId = new Map();
  for (const raw of [...BUILT_INS, ...configured]) {
    const model = normalizeModel(raw);
    if (byId.has(model.id)) throw new Error(`duplicate model id: ${model.id}`);
    byId.set(model.id, model);
  }
  return [...byId.values()]
    .filter((model) => model.enabled && providers[model.provider]?.configured)
    .map((model) => ({ ...model, model: model.model ?? providers[model.provider]?.model ?? null }));
}

export function publicModelCatalog(options = {}) {
  return modelCatalog(options).map(({ id, provider, model, roles, modalities, costTier, latencyTier, contextWindow, quality }) => ({ id, provider, model, roles, modalities, costTier, latencyTier, contextWindow, quality }));
}

export function selectModels({ role = 'general', modality = 'text', maxCostTier = 'premium', maxLatencyTier = 'deliberate', limit = 3, catalog } = {}) {
  if (!ROLES.includes(role)) throw new Error(`unsupported model role: ${role}`);
  if (!Object.hasOwn(TIERS, maxCostTier) || !Object.hasOwn(LATENCIES, maxLatencyTier)) throw new Error('invalid model selection budget');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw new Error('model selection limit must be between 1 and 20');
  const models = catalog ?? modelCatalog();
  return models
    .filter((m) => m.roles.includes(role) && m.modalities.includes(modality) && TIERS[m.costTier] <= TIERS[maxCostTier] && LATENCIES[m.latencyTier] <= LATENCIES[maxLatencyTier])
    .sort((a, b) => (b.quality - a.quality) || (TIERS[a.costTier] - TIERS[b.costTier]) || (LATENCIES[a.latencyTier] - LATENCIES[b.latencyTier]) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export function councilPlan({ catalog, modality = 'text', maxCostTier = 'premium' } = {}) {
  const roles = ['scout', 'planner', 'builder', 'critic', 'verifier', 'synthesizer', 'archivist'];
  const plan = {};
  for (const role of roles) plan[role] = selectModels({ role, modality, maxCostTier, catalog, limit: 3 });
  return plan;
}

export { ROLES, TIERS, LATENCIES };
