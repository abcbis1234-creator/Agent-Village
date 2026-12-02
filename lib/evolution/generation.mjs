// Generation manifest — the civilization compiler's build artifact.
//
// A generation is not a calendar event. It is a build artifact with:
//   - manifest: every accepted change, hypothesis, ablation evidence, provenance anchor
//   - lockfile: pinned prompt fragments, skill files, tool schemas
//   - reproducibility hash: re-run validation from scratch
//   - regression report: what was lost, not just gained
//
// Each generation anchors to its parent via the store's audit hash chain
// (lib/store.mjs writeAudit/verifyAuditChain), making any rewrite detectable.

import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';

export const GENERATION_VERSION = 1;
export const GENERATION_STATUSES = ['proposed', 'accepted', 'rejected', 'rolled_back'];

function generationDir() {
  return resolve(new URL('../../data/generations', import.meta.url).pathname);
}

function generationFile(id) {
  return resolve(generationDir(), `${id}.json`);
}

function generationsIndexFile() {
  return resolve(generationDir(), 'index.json');
}

export function emptyGenerations() {
  return { version: GENERATION_VERSION, generations: [] };
}

export async function loadGenerations(file = generationsIndexFile()) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (!parsed || !Array.isArray(parsed.generations)) return emptyGenerations();
    return { version: parsed.version ?? GENERATION_VERSION, generations: parsed.generations };
  } catch { return emptyGenerations(); }
}

export async function saveGenerations(state, file = generationsIndexFile()) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify({ version: GENERATION_VERSION, generations: state.generations }, null, 2));
  await rename(tmp, file);
  return state;
}

export async function listGenerations(file = generationsIndexFile()) {
  const state = await loadGenerations(file);
  return state.generations
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

export async function loadGeneration(id, dir = generationDir()) {
  try {
    return JSON.parse(await readFile(generationFile(id), 'utf8'));
  } catch { return null; }
}

function sha256(obj) {
  const canonical = JSON.stringify(obj, Object.keys(obj).sort());
  return createHash('sha256').update(canonical).digest('hex');
}

function contentHash(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex').slice(0, 16);
}

// Build a lockfile pinning the exact prompt fragments, skill files, and tool
// schemas that produced this generation.
async function buildLockfile({ store, harnessPatches = [], skillIds = [], toolIds = [] } = {}) {
  const prompts = harnessPatches.map((p) => ({
    id: p.id,
    role: p.role,
    kind: p.kind,
    text: p.text,
    hash: contentHash(p.text),
  }));

  const skills = [];
  for (const id of skillIds) {
    try {
      const content = await readFile(resolve(new URL('../../skills', import.meta.url).pathname, `${id}/SKILL.md`), 'utf8');
      skills.push({ id, name: id, hash: contentHash(content) });
    } catch { /* skill may not exist on disk */ }
  }

  const tools = [];
  for (const id of toolIds) {
    tools.push({ id, name: id, hash: contentHash(id) }); // tool schema hash placeholder
  }

  return { prompts, skills, tools };
}

// Compare this generation's per-category scores against the parent to produce
// a regression report: what was gained, what was lost.
function buildRegressionReport({ currentAblation, parentAblation, unrelatedCategories = [] } = {}) {
  const gained = [];
  const lost = [];
  let netDelta = 0;

  if (currentAblation && parentAblation) {
    const cur = currentAblation.delta ?? 0;
    const par = parentAblation.delta ?? 0;
    netDelta = Number((cur - par).toFixed(4));

    // Unrelated categories: any category that regressed (negative delta)
    for (const cat of unrelatedCategories) {
      const curCat = currentAblation[cat] ?? 0;
      const parCat = parentAblation[cat] ?? 0;
      const catDelta = Number((curCat - parCat).toFixed(4));
      if (catDelta < 0) lost.push({ category: cat, delta: catDelta });
      else if (catDelta > 0) gained.push({ category: cat, delta: catDelta });
    }
  }

  const regressionDetected = lost.length > 0;
  return { gained, lost, netDelta, regressionDetected };
}

// Create a generation build artifact. Anchors to parent generation via the
// store's audit hash chain so any rewrite is detectable.
export async function createGeneration({
  store,
  patches = [],
  ablation = null,
  parentGeneration = null,
  hypothesis = '',
  attribution = {},
  skillIds = [],
  toolIds = [],
  unrelatedCategories = [],
} = {}) {
  const id = `gen-${randomUUID().slice(0, 12)}`;
  const createdAt = new Date().toISOString();

  const lockfile = await buildLockfile({ store, harnessPatches: patches, skillIds, toolIds });
  const reproducibilityHash = sha256(lockfile);

  // Build the regression report against the parent generation's ablation evidence.
  const parentAblation = parentGeneration ? parentGeneration.ablationEvidence : null;
  const regressionReport = buildRegressionReport({
    currentAblation: ablation,
    parentAblation,
    unrelatedCategories,
  });

  const manifest = {
    id,
    version: GENERATION_VERSION,
    createdAt,
    parentGeneration: parentGeneration ?? null,
    hypothesis: String(hypothesis).slice(0, 500),
    attribution: {
      provider: attribution.provider ?? null,
      model: attribution.model ?? null,
      nFixtures: attribution.nFixtures ?? null,
      failureClass: attribution.failureClass ?? null,
    },
    status: 'proposed',
    lockfile,
    reproducibilityHash,
    ablationEvidence: ablation ?? null,
    regressionReport,
  };

  // Compute the provenance anchor: prevHash is the parent generation's anchor
  // hash (or GENESIS for a genesis generation). This is independent of the
  // store's audit chain auto-chaining, so each generation lineage forms its
  // own tamper-evident hash chain.
  const GENESIS_HASH = '0'.repeat(64);
  let parentAnchorHash = GENESIS_HASH;
  let provenanceSeq = 1;
  if (parentGeneration) {
    const parentGen = await loadGeneration(parentGeneration);
    if (parentGen?.provenanceAnchor) {
      parentAnchorHash = parentGen.provenanceAnchor.hash;
      provenanceSeq = (parentGen.provenanceAnchor.seq ?? 0) + 1;
    }
  }
  const provenanceBody = {
    generationId: id,
    reproducibilityHash,
    regressionDetected: regressionReport.regressionDetected,
    parentGeneration: manifest.parentGeneration,
    patchCount: patches.length,
    seq: provenanceSeq,
  };
  const provenanceHash = createHash('sha256').update(parentAnchorHash + JSON.stringify(provenanceBody)).digest('hex');
  manifest.provenanceAnchor = {
    seq: provenanceSeq,
    hash: provenanceHash,
    prevHash: parentAnchorHash,
  };

  // Also record in the store's global audit hash chain for tamper detection.
  const auditBody = {
    type: 'generation',
    generationId: id,
    reproducibilityHash,
    regressionDetected: regressionReport.regressionDetected,
    parentGeneration: manifest.parentGeneration,
    patchCount: patches.length,
  };
  await store.writeAudit(auditBody);

  // Persist the generation file.
  await mkdir(generationDir(), { recursive: true });
  await writeFile(generationFile(id), JSON.stringify(manifest, null, 2));

  // Append to the generations index.
  const index = await loadGenerations();
  index.generations.push({ id, status: 'proposed', createdAt, parentGeneration: manifest.parentGeneration, reproducibilityHash });
  await saveGenerations(index);

  return { ...manifest };
}

// Accept a generation: flip status to proposed→accepted and supersede any
// previously accepted generation (one live generation at a time).
export async function acceptGeneration(id, { reviewer = 'anon', note = '' } = {}) {
  const index = await loadGenerations();
  const genRef = index.generations.find((g) => g.id === id);
  if (!genRef) throw new Error(`unknown generation: ${id}`);
  if (genRef.status !== 'proposed') throw new Error(`generation is ${genRef.status}, not proposed`);

  // Supersede any previously accepted generation.
  for (const g of index.generations) {
    if (g.id !== id && g.status === 'accepted') g.status = 'superseded';
  }
  genRef.status = 'accepted';
  genRef.reviewedBy = reviewer;
  genRef.reviewNote = String(note).slice(0, 500);
  genRef.reviewedAt = new Date().toISOString();
  await saveGenerations(index);

  // Also mark the generation file.
  const gen = await loadGeneration(id);
  if (gen) {
    gen.status = 'accepted';
    gen.reviewedBy = reviewer;
    gen.reviewNote = genRef.reviewNote;
    gen.reviewedAt = genRef.reviewedAt;
    await writeFile(generationFile(id), JSON.stringify(gen, null, 2));
  }

  return genRef;
}

// Reject or rollback a generation.
export async function decideGeneration(id, decision, { reviewer = 'anon', note = '' } = {}) {
  if (decision !== 'reject' && decision !== 'rollback') throw new Error('decision must be reject or rollback');
  const index = await loadGenerations();
  const genRef = index.generations.find((g) => g.id === id);
  if (!genRef) throw new Error(`unknown generation: ${id}`);
  if (decision === 'reject' && genRef.status !== 'proposed') throw new Error(`cannot reject a ${genRef.status} generation`);
  if (decision === 'rollback' && genRef.status !== 'accepted') throw new Error(`cannot rollback a ${genRef.status} generation`);
  genRef.status = decision === 'reject' ? 'rejected' : 'rolled_back';
  genRef.reviewedBy = reviewer;
  genRef.reviewNote = String(note).slice(0, 500);
  genRef.reviewedAt = new Date().toISOString();
  await saveGenerations(index);
  return genRef;
}

// Verify the provenance chain end-to-end. Each independent chain starts with a
// genesis generation (no parent) and follows parent→child links. Each link's
// prevHash must equal the parent's anchor hash. Also verifies the store's
// global audit hash chain. Returns { ok, count, brokenAt, reason }.
export async function verifyProvenanceChain(store) {
  const index = await loadGenerations();
  const byId = new Map();
  for (const g of index.generations) {
    const gen = await loadGeneration(g.id);
    if (gen) byId.set(g.id, gen);
  }

  const GENESIS_HASH = '0'.repeat(64);
  const visited = new Set();
  let totalCount = 0;

  // Find all genesis generations and walk each chain.
  for (const [id, gen] of byId) {
    if (!gen.parentGeneration) {
      let prevHash = GENESIS_HASH;
      let current = gen;
      while (current) {
        if (visited.has(current.id)) break;
        visited.add(current.id);
        const anchor = current.provenanceAnchor;
        if (!anchor) return { ok: false, brokenAt: totalCount, reason: `missing provenance anchor: ${current.id}` };
        if (anchor.prevHash !== prevHash) return { ok: false, brokenAt: totalCount, reason: `provenance chain broken at ${current.id}: prevHash mismatch` };
        const expectedHash = sha256(current.lockfile);
        if (expectedHash !== current.reproducibilityHash) return { ok: false, brokenAt: totalCount, reason: `reproducibility hash mismatch: ${current.id}` };
        prevHash = anchor.hash;
        totalCount += 1;
        // Find the child of this generation.
        let child = null;
        for (const [cid, cgen] of byId) {
          if (cgen.parentGeneration === current.id) { child = cgen; break; }
        }
        current = child;
      }
    }
  }

  // Every generation should be visited exactly once (part of some chain).
  if (visited.size !== byId.size) {
    const unvisited = [...byId.keys()].filter((k) => !visited.has(k));
    return { ok: false, brokenAt: totalCount, reason: `orphan generations not in any chain: ${unvisited.join(', ')}` };
  }

  // Also verify the store's audit chain.
  const chain = store.verifyAuditChain();
  if (!chain.ok) return { ok: false, brokenAt: chain.brokenAt, reason: `audit chain: ${chain.reason}` };

  return { ok: true, count: totalCount };
}

export function generationSummary(state) {
  const byStatus = {};
  for (const g of state.generations) byStatus[g.status] = (byStatus[g.status] ?? 0) + 1;
  return {
    total: state.generations.length,
    byStatus,
    generations: state.generations.map((g) => ({
      id: g.id, status: g.status, createdAt: g.createdAt,
      parentGeneration: g.parentGeneration, reproducibilityHash: g.reproducibilityHash,
    })),
  };
}

export { generationDir, generationFile, generationsIndexFile, buildRegressionReport, sha256, contentHash };
export { verifyProvenanceChain as verifyGenerationChain };
