import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import {
  appendExplorationRecord, buildHarnessEvolutionRecord,
} from './exploration.mjs';

// Harness patches are the only artifact GEPA may change. They are plain prompt
// text for non-security roles, versioned, reviewable, and revertible. A patch
// can never target the security reviewer, the builder, or tool registration.
export const HARNESS_ROLES = ['planner', 'scout', 'reviewer', 'critic'];
export const BLOCKED_ROLES = ['security_reviewer', 'security', 'builder', 'archivist', 'verifier', 'synthesizer'];
// NON_EVOLVABLE_ROLES are architecturally frozen: the constitution and the
// evolution loop cannot govern authentication, tool permissions, or the
// security invariant. A city that can vote away its own safety is an incident,
// not a civilization. (PEA model: structural enforcement converts safety from
// probability to guarantee.)
export const NON_EVOLVABLE_ROLES = [...BLOCKED_ROLES];
export const PATCH_KINDS = ['prompt_append', 'context_rule'];
export const HARNESS_VERSION = 1;
export const MAX_PATCH_CHARS = 1200;

export function harnessFile() {
  if (process.env.VILLAGE_HARNESS_FILE) return resolve(process.env.VILLAGE_HARNESS_FILE);
  return resolve(new URL('../../data/harness-patches.json', import.meta.url).pathname);
}

export function emptyHarness() {
  return { version: HARNESS_VERSION, patches: [] };
}

export async function loadHarness(file = harnessFile()) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (!parsed || !Array.isArray(parsed.patches)) return emptyHarness();
    return { version: parsed.version ?? HARNESS_VERSION, patches: parsed.patches };
  } catch { return emptyHarness(); }
}

export function loadHarnessSync(file = harnessFile()) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || !Array.isArray(parsed.patches)) return emptyHarness();
    return { version: parsed.version ?? HARNESS_VERSION, patches: parsed.patches };
  } catch { return emptyHarness(); }
}

export async function saveHarness(state, file = harnessFile()) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify({ version: HARNESS_VERSION, patches: state.patches }, null, 2));
  await rename(tmp, file);
  return state;
}

export function assertHarnessRole(role) {
  if (HARNESS_ROLES.includes(role)) return role;
  if (BLOCKED_ROLES.includes(role)) throw new Error(`role ${role} may not receive harness patches`);
  throw new Error(`unknown harness role: ${role}`);
}

// Assert that a role is not being targeted for evolution. Non-evolvable roles
// are architecturally frozen; any attempt to patch them is a boundary violation.
export function assertNonEvolvable(role) {
  if (NON_EVOLVABLE_ROLES.includes(role)) return role;
  throw new Error(`role ${role} is not a non-evolvable invariant`);
}

// Active overrides for one role. Security roles always return '' even if a
// malformed patch file claims otherwise — the boundary is enforced on read too.
export function overridesFor(role, file = harnessFile()) {
  if (!HARNESS_ROLES.includes(role)) return '';
  const state = loadHarnessSync(file);
  return state.patches
    .filter((p) => p.role === role && p.status === 'active')
    .map((p) => `\n\nHarness patch ${p.id.slice(0, 8)} (${p.kind}): ${p.text}`)
    .join('');
}

export async function createCandidate({ role, kind, text, rationale = '', evidence = {}, file = harnessFile() } = {}) {
  assertHarnessRole(role);
  if (!PATCH_KINDS.includes(kind)) throw new Error(`invalid patch kind: ${kind}`);
  const patch = {
    id: randomUUID(),
    role,
    kind,
    text: String(text).slice(0, MAX_PATCH_CHARS),
    rationale: String(rationale).slice(0, 500),
    evidence,
    status: 'pending_review',
    createdAt: new Date().toISOString(),
    reviewedBy: null,
    reviewNote: null,
  };
  const state = await loadHarness(file);
  state.patches.push(patch);
  await saveHarness(state, file);
  return patch;
}

// Human review gate. Approval activates the patch and supersedes any older
// active patch for the same role, so the harness has one live instruction set.
export async function reviewPatch(id, { decision, reviewer = 'anon', note = '' } = {}, file = harnessFile()) {
  if (decision !== 'approve' && decision !== 'reject') throw new Error('decision must be approve or reject');
  const state = await loadHarness(file);
  const patch = state.patches.find((p) => p.id === id);
  if (!patch) throw new Error(`unknown patch: ${id}`);
  if (patch.status !== 'pending_review') throw new Error(`patch is ${patch.status}, not pending_review`);
  if (decision === 'reject') {
    patch.status = 'rejected';
    const record = buildHarnessEvolutionRecord({
      changeId: patch.id,
      type: patch.kind,
      targetRole: patch.role,
      hypothesis: patch.rationale,
      ablation: null,
      attribution: {},
      regressionCheck: { passed: false, unrelated_categories_delta: null },
      generation: null,
      status: 'rejected',
      evidence: { reason: `human review rejected: ${note || 'no note provided'}` },
      source: 'human_review',
    });
    await appendExplorationRecord(record, file);
  } else {
    for (const other of state.patches) {
      if (other.id !== patch.id && other.role === patch.role && other.status === 'active') other.status = 'superseded';
    }
    patch.status = 'active';
    const record = buildHarnessEvolutionRecord({
      changeId: patch.id,
      type: patch.kind,
      targetRole: patch.role,
      hypothesis: patch.rationale,
      ablation: null,
      attribution: { reviewed_by: reviewer },
      regressionCheck: { passed: null, unrelated_categories_delta: null },
      generation: null,
      status: 'active',
      evidence: { reviewedBy: reviewer, reviewNote: note },
      source: 'human_review',
    });
    await appendExplorationRecord(record, file);
  }
  patch.reviewedBy = String(reviewer).slice(0, 80);
  patch.reviewNote = String(note).slice(0, 500);
  patch.reviewedAt = new Date().toISOString();
  await saveHarness(state, file);
  return patch;
}

export async function rollbackPatch(id, { reviewer = 'anon', note = '' } = {}, file = harnessFile()) {
  const state = await loadHarness(file);
  const patch = state.patches.find((p) => p.id === id);
  if (!patch) throw new Error(`unknown patch: ${id}`);
  if (patch.status !== 'active') throw new Error(`patch is ${patch.status}, not active`);
  patch.status = 'rolled_back';
  patch.reviewedBy = String(reviewer).slice(0, 80);
  patch.reviewNote = String(note).slice(0, 500);
  patch.reviewedAt = new Date().toISOString();
  const record = buildHarnessEvolutionRecord({
    changeId: patch.id,
    type: patch.kind,
    targetRole: patch.role,
    hypothesis: patch.rationale,
    ablation: null,
    attribution: { reviewed_by: reviewer },
    regressionCheck: { passed: null, unrelated_categories_delta: null },
    generation: null,
    status: 'rolled_back',
    evidence: { reviewedBy: reviewer, reviewNote: note },
    source: 'human_review',
  });
  await appendExplorationRecord(record, file);
  await saveHarness(state, file);
  return patch;
}

export function harnessSummary(state) {
  return {
    total: state.patches.length,
    active: state.patches.filter((p) => p.status === 'active').length,
    pending: state.patches.filter((p) => p.status === 'pending_review').length,
    patches: state.patches.map((p) => ({
      id: p.id, role: p.role, kind: p.kind, status: p.status,
      text: p.text, rationale: p.rationale, evidence: p.evidence,
      reviewedBy: p.reviewedBy, createdAt: p.createdAt,
    })),
  };
}
