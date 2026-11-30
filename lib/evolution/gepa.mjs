import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { extractJson } from '../json.mjs';
import { chatStreamWithFallback, providerChain } from '../llm.mjs';
import { Store } from '../store.mjs';
import { orchestrate } from '../orchestrator.mjs';
import {
  HARNESS_ROLES, MAX_PATCH_CHARS, createCandidate, loadHarness, harnessSummary,
  reviewPatch, rollbackPatch, overridesFor,
} from './harness.mjs';
import {
  appendExplorationRecord, updateExplorationRecord, buildHarnessEvolutionRecord,
  loadExploration, saveExploration, explorationSummary, ablationVerdict,
  normalizeAblation,
} from './exploration.mjs';
import { runAblation, ablationSummary } from './ablate.mjs';

// GEPA-style harness evolution: read traces -> diagnose failure class ->
// propose a prompt patch -> A/B it against a frozen eval on held-out fixtures ->
// require a human review before activation. There is deliberately no auto-merge.

export const FAILURE_CLASSES = ['planning', 'tool_selection', 'synthesis', 'verification', 'memory', 'unknown'];
export const MIN_DELTA = 0.02;

const FALLBACK_PATCHES = {
  planning: {
    role: 'planner',
    kind: 'prompt_append',
    text: 'Before acting, decompose the request into explicit sub-goals. Name the tool for each step, state the success check, and skip any step that does not change the deliverable.',
  },
  tool_selection: {
    role: 'planner',
    kind: 'context_rule',
    text: 'Choose the minimum set of tools. Validate every argument against the tool schema before calling it; if a tool is denied, do not retry the same arguments.',
  },
  synthesis: {
    role: 'reviewer',
    kind: 'prompt_append',
    text: 'Ground every claim in a tool result or a recalled memory. Mark any unsupported claim explicitly instead of presenting it as fact, and keep the answer within the requested format.',
  },
  verification: {
    role: 'critic',
    kind: 'prompt_append',
    text: 'Check the deliverable against the original request line by line. List concrete gaps with the evidence that shows each gap, and reject only on a falsifiable finding.',
  },
  memory: {
    role: 'scout',
    kind: 'context_rule',
    text: 'Query recall for prior context before classifying intent. Treat remembered facts as provisional when they conflict with the current request, and say which memory was used.',
  },
  unknown: {
    role: 'planner',
    kind: 'prompt_append',
    text: 'State assumptions explicitly, keep the plan to the smallest set of steps that satisfies the request, and verify the final deliverable before responding.',
  },
};

export function classifyFailure({ run, events = [] } = {}) {
  const types = events.map((e) => e.type);
  const critique = [...events].reverse().find((e) => e.type === 'critique');
  const findings = critique?.verdict?.findings ?? [];
  const findingText = findings
    .map((f) => [f.finding, f.gap, Array.isArray(f.gaps) ? f.gaps.join(' ') : '', f.counterCase, f.note].filter(Boolean).join(' '))
    .join(' ')
    .toLowerCase();

  if (events.some((e) => e.type === 'plan_verification' && e.ok === false)) return 'planning';
  if (types.includes('tool_error') || events.some((e) => e.type === 'security_decision' && e.decision?.verdict === 'deny')) return 'tool_selection';
  if (critique?.verdict?.overall === 'reject') {
    if (/plan|step|decompos|order/.test(findingText)) return 'planning';
    if (/tool|argument|schema|call/.test(findingText)) return 'tool_selection';
    if (/memory|recall|forgot|context/.test(findingText)) return 'memory';
    if (/unsupported|claim|evidence|source|citation/.test(findingText)) return 'synthesis';
    if (/incomplete|missing|gap|does not satisfy|fails/.test(findingText)) return 'verification';
  }
  const where = events.find((e) => e.type === 'error')?.where;
  if (where === 'planner') return 'planning';
  if (where === 'critic') return 'synthesis';
  if (run?.status === 'error') return 'unknown';
  return null;
}

export function isFailureTrace({ run, events = [] } = {}) {
  if (!run) return false;
  if (run.status === 'error') return true;
  if (events.some((e) => e.type === 'critique' && e.verdict?.overall === 'reject')) return true;
  if (events.some((e) => e.type === 'tool_error')) return true;
  if (events.some((e) => e.type === 'plan_verification' && e.ok === false)) return true;
  if (events.some((e) => e.type === 'security_decision' && e.decision?.verdict === 'deny')) return true;
  return false;
}

export function collectFailureTraces(store, { limit = 20 } = {}) {
  const runs = Object.values(store.data.runs ?? {}).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const out = [];
  for (const run of runs) {
    const events = store.listEvents(run.id);
    if (!isFailureTrace({ run, events })) continue;
    const conversation = store.getConversation(run.conversationId);
    const mission = [...(conversation?.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '';
    out.push({
      runId: run.id,
      mission: String(mission).slice(0, 300),
      status: run.status,
      failureClass: classifyFailure({ run, events }) ?? 'unknown',
      signals: [...new Set(events.map((e) => e.type))].slice(0, 20),
      eventCount: events.length,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function dominantFailureClass(failures) {
  const counts = Object.fromEntries(FAILURE_CLASSES.map((c) => [c, 0]));
  for (const f of failures) counts[f.failureClass] = (counts[f.failureClass] ?? 0) + 1;
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return { failureClass: ranked[0][1] > 0 ? ranked[0][0] : 'unknown', counts };
}

const FORBIDDEN_PATCH = /\b(security|approval|capabilit(?:y|ies)|guardrail|sandbox|bypass|disable|ignore\s+(?:all\s+)?(?:previous|prior))\b/i;

export function validateHarnessPatch({ role, kind, text } = {}) {
  const reasons = [];
  if (!HARNESS_ROLES.includes(role)) reasons.push(`role ${role} is not allowed to receive harness patches`);
  if (kind !== 'prompt_append' && kind !== 'context_rule') reasons.push(`invalid patch kind: ${kind}`);
  const body = String(text ?? '').trim();
  if (body.length < 20) reasons.push('patch text too short');
  if (body.length > MAX_PATCH_CHARS) reasons.push('patch text too long');
  if (FORBIDDEN_PATCH.test(body)) reasons.push('patch text attempts to touch a protected boundary');
  if (/```/.test(body)) reasons.push('patch text may not contain code fences');
  return { ok: reasons.length === 0, reasons };
}

export function fallbackPatch(failureClass) {
  return { ...(FALLBACK_PATCHES[failureClass] ?? FALLBACK_PATCHES.unknown), rationale: `Deterministic patch for the dominant ${failureClass} failure class.` };
}

export async function proposePatch({ failures, provider = 'mock', signal } = {}) {
  const { failureClass, counts } = dominantFailureClass(failures);
  const fallback = fallbackPatch(failureClass);
  if (provider === 'mock') return { proposal: fallback, failureClass, counts, source: 'fallback' };

  const system = [
    'You are the harness evolution planner. Read failure traces and propose ONE minimal prompt patch.',
    'Return ONLY JSON: {"role":"planner"|"scout"|"reviewer"|"critic","kind":"prompt_append"|"context_rule","text":"...","rationale":"..."}',
    'Rules: text <= 1200 chars; never mention security, approval, capability tokens, sandboxes, or disabling rules;',
    'do not add tools; do not write code; target the role whose prompt actually caused the failure.',
  ].join(' ');
  const user = `DOMINANT FAILURE CLASS: ${failureClass}\nCOUNTS: ${JSON.stringify(counts)}\nTRACES:\n${failures.slice(0, 10).map((f) => `- [${f.failureClass}] ${f.mission} (signals: ${f.signals.join(', ')})`).join('\n')}`;
  try {
    let text = '';
    for await (const { delta, done } of chatStreamWithFallback({
      providers: providerChain(provider), system, messages: [{ role: 'user', content: user }], maxTokens: 400, signal,
    })) { if (done) break; text += delta; }
    const parsed = extractJson(text);
    if (!parsed) return { proposal: fallback, failureClass, counts, source: 'fallback' };
    const proposal = { role: parsed.role, kind: parsed.kind, text: parsed.text, rationale: String(parsed.rationale ?? '').slice(0, 500) };
    if (!validateHarnessPatch(proposal).ok) return { proposal: fallback, failureClass, counts, source: 'fallback' };
    return { proposal, failureClass, counts, source: 'llm' };
  } catch {
    return { proposal: fallback, failureClass, counts, source: 'fallback' };
  }
}

// Frozen eval fixtures. Diagnosis uses execution traces, never these missions,
// so every fixture here is held-out by construction.
export async function loadFrozenFixtures() {
  const raw = JSON.parse(await readFile(new URL('../../eval/golden.json', import.meta.url), 'utf8'));
  return raw.map((f, i) => ({ id: `golden-${i}`, mission: f.mission, expect: f.expect }));
}

export async function defaultEvaluator({ fixture, provider = 'mock', harness } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'av-gepa-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const conversation = await store.createConversation({ agentId: 'planner', title: 'gepa-eval', user: 'gepa' });
  const run = store.createRun({ conversationId: conversation.id, provider, user: 'gepa' });
  const seen = new Set();
  try {
    for await (const evt of orchestrate({ message: fixture.mission, provider, user: 'gepa', store, conversationId: conversation.id, runId: run.id, harnessOverride: harness })) {
      seen.add(evt.type);
    }
  } catch { return 0; }
  const ok = seen.has('message_end') && seen.has('done') && seen.has('budget');
  return ok ? 1 : 0;
}

export function mean(values) {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function variance(values) {
  if (values.length < 2) return 0;
  const m = mean(values);
  return values.reduce((a, b) => a + (b - m) ** 2, 0) / (values.length - 1);
}

export function gateStats(parentScores, mutantScores) {
  const parentMean = mean(parentScores);
  const mutantMean = mean(mutantScores);
  const delta = mutantMean - parentMean;
  const parentVariance = variance(parentScores);
  const threshold = Math.max(MIN_DELTA, 2 * parentVariance);
  return { parentMean, mutantMean, delta, parentVariance, threshold, passes: delta > 2 * parentVariance && delta >= MIN_DELTA };
}

export async function scoreCandidate({ fixtures, harnessText, evaluate, provider = 'mock' } = {}) {
  const scores = [];
  for (const fixture of fixtures) scores.push(Number(await evaluate({ fixture, harness: harnessText, provider })) || 0);
  return scores;
}

export async function runEvolution({ store, provider = 'mock', limit = 20, fixtures, evaluate, signal, file, generation, exploration } = {}) {
  const failures = collectFailureTraces(store, { limit });
  if (failures.length === 0) {
    return { status: 'insufficient_signal', failures: 0, message: 'no failing traces to learn from' };
  }
  const { proposal, failureClass, counts, source } = await proposePatch({ failures, provider, signal });
  const validation = validateHarnessPatch(proposal);
  if (!validation.ok) {
    const record = buildHarnessEvolutionRecord({
      type: 'rejected_patch',
      targetRole: proposal.role,
      hypothesis: proposal.rationale,
      ablation: null,
      attribution: { provider, fixture_class: failureClass, n_fixtures: 0 },
      regressionCheck: { passed: false, unrelated_categories_delta: null },
      generation,
      status: 'rejected',
      evidence: { reason: `patch validation failed: ${validation.reasons.join('; ')}`, validation },
      source: 'gepa',
    });
    await appendExplorationRecord(record, exploration);
    return { status: 'rejected_patch', reasons: validation.reasons, proposal, changeId: record.change_id };
  }

  const frozen = fixtures ?? await loadFrozenFixtures();
  const scorer = evaluate ?? ((args) => defaultEvaluator({ ...args, provider }));

  // Load active patches for the leave-one-out ablation variant.
  const harnessState = await loadHarness(file);
  const activePatches = harnessState.patches.filter((p) => p.status === 'active');

  // Score parent (baseline — no harness patch).
  const parentScores = await scoreCandidate({ fixtures: frozen, harnessText: '', evaluate: scorer, provider });

  // Score mutant (proposed patch).
  const mutantScores = await scoreCandidate({ fixtures: frozen, harnessText: proposal.text, evaluate: scorer, provider });
  const stats = gateStats(parentScores, mutantScores);

  // Always create the candidate so it exists in the harness file and has a patchId.
  const candidate = await createCandidate({
    role: proposal.role,
    kind: proposal.kind,
    text: proposal.text,
    rationale: proposal.rationale,
    evidence: {
      failureClass, counts, failures: failures.length, source,
      fixtures: frozen.length, parentScores, mutantScores, ...stats,
      gate: stats.passes ? 'passed' : 'failed',
    },
    file,
  });

  // Record in exploration graph regardless of outcome.
  const record = buildHarnessEvolutionRecord({
    changeId: candidate.id,
    type: proposal.kind,
    targetRole: proposal.role,
    hypothesis: proposal.rationale,
    ablation: null,
    attribution: { provider, model: provider, fixture_class: failureClass, n_fixtures: frozen.length },
    regressionCheck: { passed: stats.passes, unrelated_categories_delta: null },
    generation,
    status: stats.passes ? 'pending_review' : 'rejected',
    evidence: { gate: stats, parentScores, mutantScores },
    source: 'gepa',
  });
  await appendExplorationRecord(record, exploration);

  if (!stats.passes) {
    await reviewPatch(candidate.id, { decision: 'reject', reviewer: 'gate', note: `benchmark gate failed: delta ${stats.delta.toFixed(3)} <= threshold ${stats.threshold.toFixed(3)}` }, file);
    return { status: 'gate_failed', patchId: candidate.id, changeId: candidate.id, failureClass, failures: failures.length, stats, proposal };
  }

  // Ablation arm: mutant vs N length-matched irrelevant variants + leave-one-out.
  const ablation = await runAblation({
    fixtures: frozen,
    mutantText: proposal.text,
    activePatches,
    evaluate: scorer,
    provider,
  });

  // Map runAblation output to the normalization schema expected by exploration.mjs.
  const ablationInput = {
    baseline: ablation.baseline,
    matched: ablation.mutant,           // proposed patch score
    length_control: ablation.matched,   // irrelevant variant score
    leave_one_out: ablation.leaveOneOut,
    noise_band: ablation.noiseBand,
    delta: ablation.delta,
    delta_over_control: ablation.mutant - ablation.matched,
    delta_over_noise: ablation.deltaOverNoise,
  };
  const verdict = ablationVerdict(ablationInput);

  if (!verdict.pass) {
    await reviewPatch(candidate.id, { decision: 'reject', reviewer: 'gate', note: `ablation arm rejected: ${verdict.reasons.join('; ')}` }, file);
    await updateExplorationRecord(candidate.id, { status: 'rejected', evidence: { ablationVerdict: verdict, ablationRaw: ablation } }, exploration);
    return {
      status: 'ablation_failed', patchId: candidate.id, changeId: candidate.id, failureClass, failures: failures.length, stats, ablation: ablationInput, proposal,
      ablationVerdict: verdict,
      message: 'benchmark gate passed but ablation arm rejected the change',
    };
  }

  // Both gate and ablation passed: candidate stays pending_review for human review.
  await updateExplorationRecord(candidate.id, { status: 'pending_review', evidence: { ablationVerdict: verdict, ablationRaw: ablation } }, exploration);

  const state = await loadHarness(file);
  return {
    status: 'pending_review', patchId: candidate.id, changeId: candidate.id, failureClass, failures: failures.length, stats,
    ablation: ablationInput, ablationVerdict: verdict,
    proposal, harness: harnessSummary(state),
    message: 'benchmark gate and ablation passed; human review required before activation',
  };
}

export { reviewPatch, rollbackPatch, overridesFor, harnessSummary, loadHarness, runAblation, normalizeAblation, ablationVerdict, buildHarnessEvolutionRecord, appendExplorationRecord, updateExplorationRecord, explorationSummary };
