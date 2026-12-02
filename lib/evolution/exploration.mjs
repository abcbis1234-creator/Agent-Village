import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';

export const EXPLORATION_VERSION = 1;
export const CHANGE_STATUSES = ['accepted', 'rejected', 'superseded', 'pending_review', 'rolled_back'];

export function explorationFile() {
  if (process.env.VILLAGE_EXPLORATION_FILE) return resolve(process.env.VILLAGE_EXPLORATION_FILE);
  return resolve(new URL('../../data/exploration-graph.json', import.meta.url).pathname);
}

export function emptyExploration() {
  return { version: EXPLORATION_VERSION, records: [] };
}

export async function loadExploration(file = explorationFile()) {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (!parsed || !Array.isArray(parsed.records)) return emptyExploration();
    return { version: parsed.version ?? EXPLORATION_VERSION, records: parsed.records };
  } catch { return emptyExploration(); }
}

export async function saveExploration(state, file = explorationFile()) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify({ version: EXPLORATION_VERSION, records: state.records }, null, 2));
  await rename(tmp, file);
  return state;
}

function num(v, fallback = null) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeAblation(ablation = {}) {
  const baseline = num(ablation.baseline);
  const matched = num(ablation.matched);
  const lengthControl = num(ablation.length_control ?? ablation.lengthControl);
  const leaveOneOut = num(ablation.leave_one_out ?? ablation.leaveOneOut);
  const noiseBand = num(ablation.noise_band ?? ablation.noiseBand, 0);
  const delta = (matched != null && baseline != null) ? matched - baseline : num(ablation.delta, 0);
  const deltaOverControl = (matched != null && lengthControl != null) ? matched - lengthControl : num(ablation.delta_over_control ?? ablation.deltaOverControl);
  const deltaOverNoise = (noiseBand > 0 && delta != null) ? delta / noiseBand : num(ablation.delta_over_noise ?? ablation.deltaOverNoise);
  const unrelatedCategoriesDelta = num(ablation.unrelated_categories_delta ?? ablation.unrelatedCategoriesDelta, null);
  return {
    baseline, matched, length_control: lengthControl, leave_one_out: leaveOneOut,
    noise_band: noiseBand, delta, delta_over_control: deltaOverControl, delta_over_noise: deltaOverNoise,
    unrelated_categories_delta: unrelatedCategoriesDelta,
  };
}

export function ablationVerdict(ablation = {}) {
  const a = normalizeAblation(ablation);
  const reasons = [];
  if (a.matched == null || a.baseline == null) reasons.push('missing_baseline_or_matched');
  if (a.length_control == null) reasons.push('missing_length_control');
  // leave_one_out is optional: only meaningful when active patches exist to leave out.
  if (a.leave_one_out != null && a.delta != null && a.leave_one_out >= a.matched) reasons.push('leave_one_out_not_worse');
  if (a.delta != null && a.delta <= 0) reasons.push('no_positive_delta');
  if (a.delta_over_control != null && a.delta_over_control <= 0) reasons.push('fails_length_control');
  if (a.noise_band > 0 && a.delta != null && a.delta <= a.noise_band) reasons.push('within_noise_band');
  if (a.noise_band > 0 && a.delta_over_noise != null && a.delta_over_noise < 2) reasons.push('delta_below_2x_noise');
  // Regression report: any negative delta in unrelated categories is a hard fail.
  // A generation that gains in one area but loses in unrelated categories is a
  // trade you did not choose — and you cannot choose it if you do not see it.
  if (a.unrelated_categories_delta != null && a.unrelated_categories_delta < 0) reasons.push('regression_in_unrelated_categories');
  return { pass: reasons.length === 0, reasons, ablation: a };
}

export function buildHarnessEvolutionRecord({
  changeId = randomUUID(),
  type = 'prompt_append',
  targetRole,
  hypothesis = '',
  ablation = null,
  attribution = {},
  regressionCheck = { passed: null, unrelated_categories_delta: null },
  reviewedBy = null,
  generation = null,
  status = 'pending_review',
  evidence = {},
  source = 'gepa',
} = {}) {
  const normalizedAblation = ablation ? normalizeAblation(ablation) : null;
  const verdict = normalizedAblation ? ablationVerdict(normalizedAblation) : null;
  return {
    change_id: changeId,
    type,
    target_role: targetRole,
    hypothesis: String(hypothesis).slice(0, 500),
    ablation: normalizedAblation,
    ablation_verdict: verdict,
    attribution: {
      provider: attribution.provider ?? null,
      model: attribution.model ?? null,
      fixture_class: attribution.fixture_class ?? attribution.fixtureClass ?? null,
      n_fixtures: attribution.n_fixtures ?? attribution.nFixtures ?? null,
      ...attribution,
    },
    regression_check: {
      passed: regressionCheck.passed ?? null,
      unrelated_categories_delta: regressionCheck.unrelated_categories_delta ?? regressionCheck.unrelatedCategoriesDelta ?? null,
    },
    reviewed_by: reviewedBy,
    generation,
    status,
    source,
    evidence,
    created_at: new Date().toISOString(),
  };
}

export async function appendExplorationRecord(record, file = explorationFile()) {
  const state = await loadExploration(file);
  state.records.push(record);
  await saveExploration(state, file);
  return record;
}

export async function updateExplorationRecord(changeId, patch = {}, file = explorationFile()) {
  const state = await loadExploration(file);
  const rec = state.records.find((r) => r.change_id === changeId);
  if (!rec) throw new Error(`unknown exploration record: ${changeId}`);
  Object.assign(rec, patch, { updated_at: new Date().toISOString() });
  await saveExploration(state, file);
  return rec;
}

export function explorationSummary(state) {
  const byStatus = {};
  for (const r of state.records) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  return {
    total: state.records.length,
    byStatus,
    records: state.records.map((r) => ({
      change_id: r.change_id, type: r.type, target_role: r.target_role, status: r.status,
      hypothesis: r.hypothesis, ablation: r.ablation, ablation_verdict: r.ablation_verdict,
      attribution: r.attribution, regression_check: r.regression_check,
      reviewed_by: r.reviewed_by, generation: r.generation, created_at: r.created_at,
    })),
  };
}
