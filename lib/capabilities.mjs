import { createHash } from 'node:crypto';

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const HASH_RE = /^[a-f0-9]{64}$/;
const MAX_INSTRUCTIONS = 12_000;
const MIN_HELD_OUT_CASES = 3;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
function digest(value) { return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
function cleanString(value, field, max) {
  if (typeof value !== 'string') throw new TypeError(`${field} must be a string`);
  const result = value.trim();
  if (!result) throw new TypeError(`${field} is required`);
  if (result.length > max) throw new RangeError(`${field} exceeds ${max} characters`);
  return result;
}
function stringList(value, field, maxItems = 20) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) throw new TypeError(`${field} must be an array of at most ${maxItems} strings`);
  const result = value.map((entry) => cleanString(entry, field, 120));
  if (new Set(result).size !== result.length) throw new TypeError(`${field} must not contain duplicates`);
  return result;
}
function validateManifest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('manifest must be an object');
  const allowed = new Set(['skillId', 'version', 'name', 'description', 'instructions', 'tools', 'inputs', 'outputs', 'sourceTaskIds']);
  const unknown = Object.keys(input).filter((key) => !allowed.has(key));
  if (unknown.length) throw new TypeError(`unknown manifest fields: ${unknown.join(', ')}`);
  const skillId = cleanString(input.skillId, 'skillId', 64);
  if (!ID_RE.test(skillId)) throw new TypeError('skillId must be lowercase kebab-case');
  const version = cleanString(input.version, 'version', 40);
  if (!VERSION_RE.test(version)) throw new TypeError('version must be semantic versioning (for example 1.0.0)');
  return {
    skillId, version,
    name: cleanString(input.name, 'name', 100),
    description: cleanString(input.description, 'description', 500),
    instructions: cleanString(input.instructions, 'instructions', MAX_INSTRUCTIONS),
    tools: stringList(input.tools, 'tools'),
    inputs: stringList(input.inputs, 'inputs'),
    outputs: stringList(input.outputs, 'outputs'),
    sourceTaskIds: stringList(input.sourceTaskIds, 'sourceTaskIds', 50),
  };
}
function validateEvidence(evidence) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) throw new TypeError('evaluation evidence is required');
  if (typeof evidence.suiteId !== 'string' || !evidence.suiteId.trim()) throw new TypeError('suiteId is required');
  if (!HASH_RE.test(evidence.suiteHash ?? '')) throw new TypeError('suiteHash must be a SHA-256 hash');
  const heldOut = evidence.heldOut;
  if (!heldOut || !Number.isInteger(heldOut.total) || !Number.isInteger(heldOut.passed)
    || heldOut.total < MIN_HELD_OUT_CASES || heldOut.passed !== heldOut.total) {
    throw new Error(`all held-out cases must pass (minimum ${MIN_HELD_OUT_CASES})`);
  }
  for (const gate of ['security', 'regression', 'transfer']) if (evidence[gate] !== true) throw new Error(`${gate} gate must pass`);
  const { baselineScore, candidateScore } = evidence;
  if (![baselineScore, candidateScore].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) {
    throw new TypeError('baselineScore and candidateScore must be numbers in [0,1]');
  }
  if (candidateScore < baselineScore + 0.05) throw new Error('candidate must improve baseline by at least 0.05');
  return {
    suiteId: evidence.suiteId.trim(), suiteHash: evidence.suiteHash,
    heldOut: { total: heldOut.total, passed: heldOut.passed },
    security: true, regression: true, transfer: true, baselineScore, candidateScore,
    evaluatedAt: Number.isFinite(evidence.evaluatedAt) ? evidence.evaluatedAt : Date.now(),
  };
}

export class CapabilityRegistry {
  constructor(store, { evidenceVerifier } = {}) {
    if (!store || typeof store.listCapabilities !== 'function' || typeof store.registerCapability !== 'function') {
      throw new TypeError('CapabilityRegistry requires a compatible store');
    }
    this.store = store;
    this.evidenceVerifier = evidenceVerifier;
  }
  list({ status } = {}) {
    return this.store.listCapabilities().filter((entry) => !status || entry.status === status)
      .sort((a, b) => a.skillId.localeCompare(b.skillId) || a.version.localeCompare(b.version));
  }
  get(id) { return this.store.listCapabilities().find((entry) => entry.id === id) ?? null; }
  async propose(input, { createdBy = 'system' } = {}) {
    const manifest = validateManifest(input);
    const id = `${manifest.skillId}@${manifest.version}`;
    if (this.get(id)) {
      const error = new Error(`capability version already exists: ${id}`);
      error.code = 'CAPABILITY_EXISTS';
      throw error;
    }
    const capability = {
      id, ...manifest, status: 'candidate', manifestHash: digest(manifest),
      createdBy: cleanString(createdBy, 'createdBy', 128), createdAt: Date.now(), evaluation: null,
    };
    await this.store.registerCapability(capability);
    return capability;
  }
  async approve(id, rawEvidence) {
    const current = this.get(id);
    if (!current) {
      const error = new Error('capability not found');
      error.code = 'CAPABILITY_NOT_FOUND';
      throw error;
    }
    if (current.status !== 'candidate') throw new Error('only candidate capabilities can be approved');
    if (typeof this.evidenceVerifier !== 'function') throw new Error('trusted capability evidence verifier is not configured');
    const verification = await this.evidenceVerifier(rawEvidence, current);
    if (!verification || verification.verified !== true) throw new Error('trusted capability evidence verification failed');
    const evidence = validateEvidence(rawEvidence);
    const updated = { ...current, status: 'approved', approvedAt: Date.now(), evaluation: { ...evidence, evidenceHash: digest(evidence), attestation: verification } };
    if (typeof this.store.updateCapability !== 'function') throw new Error('store does not support capability updates');
    await this.store.updateCapability(id, updated);
    return updated;
  }
}
