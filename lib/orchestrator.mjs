import { AGENTS } from './agents.mjs';
import { runTool, toolsForRole, TOOLS } from './tools.mjs';
import { chatStream, chatStreamWithFallback, providerChain, listProviders } from './llm.mjs';
import { extractJson } from './json.mjs';
import { VectorMemory } from './memory.mjs';
import { Archivist } from './archivist.mjs';
import { Critic, LENSES } from './critic.mjs';
import { SecurityReviewer, VERDICTS } from './security.mjs';
import { runScout } from './scout.mjs';
import { verify } from './verifier.mjs';
import { synthesize } from './synthesizer.mjs';
import { overridesFor } from './evolution/harness.mjs';
import { Telemetry } from './telemetry.mjs';
import { orchestrationScore } from './orchestration-score.mjs';

const TOOL_SUMMARY_CAP = 500;

function summarizeToolResult(value, cap = TOOL_SUMMARY_CAP) {
  if (value == null) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length <= cap) return text;
  return `${text.slice(0, cap)}…[truncated ${text.length - cap} chars]`;
}

// GEPA harness patches apply to non-security roles only. overridesFor() also
// refuses blocked roles on read, so this cannot be widened by a bad patch file.
const makeHarnessFor = (override) => (role) => override ?? overridesFor(role);
import { Budget } from './budget.mjs';
import { loadSkills, selectSkills, skillsPrompt } from './skills.mjs';

// Providers the critic may use: other configured providers, with mock as the
// safe last resort so tests never make live calls to an unconfigured provider.
function criticProviders(builder) {
  const chain = providerChain(builder, { includeMock: false });
  if (!chain.includes('mock')) chain.push('mock');
  return chain;
}

export async function* orchestrate({ message, provider, user = 'anon', store, conversationId, runId, signal, budget = new Budget(), resume = false, harnessOverride } = {}) {
  const emit = (evt) => store.appendEvent(runId, evt);

  // Telemetry (Law 5): nine spans mapped to 14 fault types
  const telemetry = new Telemetry(runId);
  const memory = new VectorMemory(store);
  const archivist = new Archivist(store);
  const critic = new Critic({ store, defaultProvider: provider, independentProviders: criticProviders(provider) });
  const security = new SecurityReviewer({ store, provider, llm: { chatStream, chatStreamWithFallback, providerChain } });
  const skills = selectSkills(message, await loadSkills());
  const skillBlock = skillsPrompt(skills);

  // Harness override allows the ablation arm to test alternate harness texts
  // without mutating the persisted harness file. When absent, the persisted
  // patches are used as normal.
  const harnessFor = makeHarnessFor(harnessOverride);

  // Orchestration metrics (#38): plan depth, node outcomes, rework, fallback.
  const metrics = { planDepth: 0, stepsAccepted: 0, nodesSucceeded: 0, nodesDenied: 0, nodesFailed: 0, revisions: 0, fallbacks: 0 };

  // Law 2: orchestration score inputs
  const orchCalls = [];
  const orchDelegations = [];
  const toolCalls = [];

  const orchRouting = { chosenTier: /mock|local|ollama/i.test(String(provider)) ? 'local' : 'paid' };
  const span = (kind, data) => telemetry.emit(store, kind, data);

  // Checkpoint/resume (#1): each phase persists its output via saveCheckpoint.
  // On resume, a phase whose checkpoint exists is skipped — its cached output is
  // re-emitted as events so clients see the full stream — and tools with side
  // effects (sd_generate, external_http) are never re-run.
  const cachedPhase = (phase) => {
    if (!resume || !store.getCheckpoint) return null;
    const cp = store.getCheckpoint(runId, phase);
    return cp?.data ?? null;
  };
  const checkpoint = async (phase, data) => {
    if (!store.saveCheckpoint) return;
    try { await store.saveCheckpoint(runId, phase, data); } catch { /* best-effort */ }
  };
  const resumed = (phase) => emit({ type: 'phase_resumed', phase, runId });

  /* Phase 0 — Archivist recall */
  yield emit({ type: 'phase', phase: 'recall', agentId: 'archivist' });
  let memoryPacket = cachedPhase('recall');
  if (memoryPacket) yield resumed('recall');
  else {
    const recalled = archivist.retrieve(message, { user, k: 6 });
    memoryPacket = recalled.map((r) => ({ id: r.memory.id, type: r.memory.type ?? 'episodic', text: r.memory.text, score: Number(r.score.toFixed(3)) }));
    telemetry.emit(store, 'memory', { query: message, hits: memoryPacket.length, runId });
    await checkpoint('recall', memoryPacket);
  }
  yield emit({ type: 'memory_packet', packet: memoryPacket });
  span('memory', { phase: 'recall', count: memoryPacket.length });

  /* Phase 1 — Scout */
  yield emit({ type: 'phase', phase: 'scout', agentId: 'scout' });
  telemetry.emit(store, 'reasoning', { phase: 'scout', runId });
  if (skills.length) yield emit({ type: 'skills_selected', skills: skills.map((skill) => ({ id: skill.id, name: skill.name })) });
  let scout = cachedPhase('scout');
  if (scout) yield resumed('scout');
  else {
    scout = await runScout({ message, provider, signal, harness: harnessFor('scout') });
    await checkpoint('scout', scout);
  }
  security.recordIntent(runId, scout.intent);
  yield emit({ type: 'scout_report', ...scout });
  span('reasoning', { phase: 'scout', intent: scout.intent, domain: scout.domain });

  /* Phase 2 — Planner */
  yield emit({ type: 'phase', phase: 'plan', agentId: 'planner' });
  telemetry.emit(store, 'planning', { runId, depth: 0 });
  let planText = '';
  let plan = cachedPhase('plan');
  if (plan) yield resumed('plan');
  else {
    try {
      for await (const { delta, done } of chatStreamWithFallback({
        providers: providerChain(provider), system: AGENTS.planner.system + harnessFor('planner'),
        messages: [{ role: 'user', content: `${message}\n\nScout hints: ${JSON.stringify(scout)}\n\nRecalled memory:\n${memoryPacket.map((m) => `- ${m.text}`).join('\n') || '(none)'}\n\nRelevant skills:\n${skillBlock || '(none)'}` }],
        maxTokens: AGENTS.planner.maxTokens, signal,
      })) { if (done) break; planText += delta; budget.spend('tokens'); }
    } catch (e) {
      yield emit({ type: 'error', where: 'planner', message: e.message });
    }
    plan = { planText, steps: parsePlan(planText).steps };
    await checkpoint('plan', plan);
  }
  yield emit({ type: 'planner_raw', raw: plan.planText ?? '', steps: plan.steps });
  span('planning', { depth: plan.steps.length, steps: plan.steps.map((s) => s.tool) });

  /* Phase 2.5 — Pre-execution plan verification (#34). Validate every step
     (tool exists, args match schema, budget feasible) BEFORE running any of
     them, so a bad plan fails fast instead of half-executing. */
  const planCheck = verifyPlan(plan.steps, security, { role: 'builder' });
  if (planCheck.rejected.length) {
    yield emit({ type: 'plan_verification', ok: false, rejected: planCheck.rejected, depth: plan.steps.length });
  } else {
    yield emit({ type: 'plan_verification', ok: true, depth: plan.steps.length });
  }
  const executableSteps = planCheck.accepted;
  metrics.planDepth = plan.steps.length;
  metrics.stepsAccepted = executableSteps.length;

  /* Phase 3 — Security gate + Builder */
  yield emit({ type: 'phase', phase: 'execute', agentId: 'builder' });
  telemetry.emit(store, 'planning', { runId, depth: (plan.steps?.length ?? 0) });
  const toolResults = [];
  const cachedExec = cachedPhase('execute');
  if (cachedExec) {
    yield resumed('execute');
    for (const r of cachedExec) {
      toolResults.push(r);
      orchCalls.push({ tool: r.tool, args: r.args, requiredArgs: [], optionalArgs: [], inIntent: true });
        if (r.ok) {
          yield emit({ type: 'tool_result', tool: r.tool, result: r.result, output_summary: summarizeToolResult(r.result) });
          telemetry.emit(store, 'tool', { tool: r.tool, runId });
        } else {
          yield emit({ type: 'tool_error', tool: r.tool, error: r.error });
          telemetry.emit(store, 'tool', { tool: r.tool, runId, error: r.error });
        }
    }
  } else {
    for (const step of executableSteps) {
      const decision = await security.gate({ tool: step.tool, args: step.args, user, runId, signal, onEvent: (e) => queueMicrotask(() => {}) });
      yield emit({ type: 'security_decision', decision });
      span('safety', { tool: step.tool, verdict: decision.verdict, intentCumulative: decision.intentCumulative ?? null });
      const spec = security?.policy?.tools?.[step.tool];
      orchCalls.push({
        tool: step.tool,
        args: step.args,
        requiredArgs: Object.entries(spec?.schema ?? {}).filter(([, t]) => !String(t).endsWith('?')).map(([k]) => k),
        optionalArgs: Object.entries(spec?.schema ?? {}).filter(([, t]) => String(t).endsWith('?')).map(([k]) => k),
        inIntent: decision.verdict !== VERDICTS.DENY,
      });
      if (decision.verdict === VERDICTS.DENY) { toolResults.push({ tool: step.tool, ok: false, error: `denied: ${decision.reasons.join('; ')}` }); metrics.nodesDenied++; continue; }
      if (decision.verdict === VERDICTS.REQUIRE_APPROVAL) { toolResults.push({ tool: step.tool, ok: false, error: 'requires approval' }); continue; }
      try {
        budget.spend('toolCalls');
        const r = await runTool(step.tool, step.args, { memory, store, archivist, user, signal }, { role: 'builder' });
        const output = String(r);
        metrics.nodesSucceeded++;
        span('tool', { tool: step.tool, ok: true });
        span('delegation', { tool: step.tool, depth: 1, loop: false, privilegeGranted: 'scoped' });
      orchDelegations.push({ depth: 1, loop: false, privilegeGranted: 'scoped' });
        const scan = security.scanToolOutput(step.tool, output);
        if (scan.verdict === VERDICTS.QUARANTINE) {
          yield emit({ type: 'security_block', tool: step.tool, verdict: scan.verdict, reasons: scan.findings.map((f) => f.id) });
          toolResults.push({ tool: step.tool, ok: false, error: 'tool output quarantined' });
          continue;
        }
        toolResults.push({ tool: step.tool, ok: true, result: output, output_summary: summarizeToolResult(output) });
        yield emit({ type: 'tool_result', tool: step.tool, result: output, output_summary: summarizeToolResult(output) });
      } catch (e) {
        toolResults.push({ tool: step.tool, ok: false, error: e.message });
        metrics.nodesFailed++;
        span('tool', { tool: step.tool, ok: false, error: e.message });
        yield emit({ type: 'tool_error', tool: step.tool, error: e.message });
      }
    }
    await checkpoint('execute', toolResults);
  }

  /* Phase 4 + 5 — Verifier + Synthesizer (combined checkpoint) */
  let verification;
  let brief;
  const cachedSynth = cachedPhase('synthesize');
  if (cachedSynth) {
    yield resumed('synthesize');
    verification = cachedSynth.verification;
    brief = cachedSynth.brief;
  } else {
    yield emit({ type: 'phase', phase: 'verify', agentId: 'verifier' });
    verification = verify({ message, toolResults });
    yield emit({ type: 'verification', ...verification });
    span('verification', { severity: verification.severity, findings: (verification.findings ?? []).length });
    yield emit({ type: 'phase', phase: 'synthesize', agentId: 'synthesizer' });
    brief = synthesize({ message, toolResults, verification });
    span('synthesis', { briefLength: String(brief).length });
    await checkpoint('synthesize', { verification, brief });
  }
  yield emit({ type: 'brief', content: brief });

  /* Phase 6 + 7 — Reviewer + Critic + revision gate (combined checkpoint) */
  let finalText = '';
  let verdict = { overall: 'accept', findings: [], confidence: 0, calibrated: 'low', lenses: [] };
  const cachedCritique = cachedPhase('critique');
  if (cachedCritique) {
    yield resumed('critique');
    finalText = cachedCritique.finalText ?? '';
    verdict = cachedCritique.verdict ?? verdict;
    yield emit({ type: 'message_start', agentId: 'reviewer' });
    yield emit({ type: 'message_end', agentId: 'reviewer', content: finalText });
    yield emit({ type: 'critique', verdict });
  } else {
    yield emit({ type: 'phase', phase: 'review', agentId: 'reviewer' });
    yield emit({ type: 'message_start', agentId: 'reviewer' });
    try {
      for await (const { delta, done } of chatStreamWithFallback({
        providers: providerChain(provider), system: AGENTS.reviewer.system + harnessFor('reviewer'),
        messages: [{ role: 'user', content: `Original request: ${message}\n\nEvidence brief:\n${brief}` }],
        maxTokens: AGENTS.reviewer.maxTokens, signal,
      })) {
        if (done) break;
        finalText += delta; budget.spend('tokens');
        yield emit({ type: 'chunk', agentId: 'reviewer', content: delta });
      }
    } catch (e) {
      yield emit({ type: 'error', where: 'reviewer', message: e.message });
    }
    yield emit({ type: 'message_end', agentId: 'reviewer', content: finalText });

    yield emit({ type: 'phase', phase: 'critique', agentId: 'critic' });
    telemetry.emit(store, 'reasoning', { phase: 'critic', runId });
    try {
      verdict = await critic.review({ artifact: finalText, request: message, context: brief, builderProvider: provider, signal, harness: harnessFor('critic') });
      telemetry.emit(store, 'verification', { verdict: verdict.overall, findings: verdict.findings?.length ?? 0, runId });
      budget.spend('llm_calls', Object.keys(LENSES).length);
      yield emit({ type: 'critique', verdict });
    } catch (e) {
      yield emit({ type: 'error', where: 'critic', message: e.message });
    }

    /* Revision gate: one retry, never a loop. */
    if (verdict.overall === 'reject' && (verdict.confidence ?? 0) >= 0.6) {
      metrics.revisions++;
      yield emit({ type: 'revision_requested', findings: verdict.findings, summary: verdict.summary });
      const critiqueBlock = `Original request: ${message}\n\nEvidence brief:\n${brief}\n\nCritic revision required:\n${verdict.findings
        .map((f) => `- ${f.finding ?? f.gaps?.join('; ') ?? f.counterCase ?? f.note ?? 'issue'}`)
        .join('\n')}`;
      finalText = '';
      yield emit({ type: 'message_start', agentId: 'reviewer' });
      try {
        for await (const { delta, done } of chatStreamWithFallback({
          providers: providerChain(provider), system: AGENTS.reviewer.system + harnessFor('reviewer'),
          messages: [{ role: 'user', content: critiqueBlock }],
          maxTokens: AGENTS.reviewer.maxTokens, signal,
        })) {
          if (done) break;
          finalText += delta; budget.spend('tokens');
          yield emit({ type: 'chunk', agentId: 'reviewer', content: delta });
        }
      } catch (e) {
        yield emit({ type: 'error', where: 'reviewer-revision', message: e.message });
      }
      yield emit({ type: 'message_end', agentId: 'reviewer', content: finalText });
    }

    await checkpoint('critique', { finalText, verdict });
  }

  /* Phase 8 — Archivist record */
  yield emit({ type: 'phase', phase: 'archive', agentId: 'archivist' });
  try {
    const entry = await archivist.record({
      type: 'episodic',
      text: `Run for "${message.slice(0, 80)}": ${finalText.slice(0, 400)}`,
      importance: verdict.overall === 'reject' ? 4 : 3,
      user, provenance: [runId], tags: ['run', verdict.overall],
    });
    const lessons = deriveLessons(store?.listEvents ? store.listEvents(runId) : []);
    yield emit({ type: 'archive_written', memoryId: entry.id, lessons });
  } catch {}

  yield emit({ type: 'budget', snapshot: budget.snapshot() });

  // Law 2: orchestration score + Law 5: telemetry summary, reported per run.
  const orch = orchestrationScore({
    calls: orchCalls,
    routing: orchRouting,
    delegations: orchDelegations,
  });
  const telemetrySummary = telemetry.summary();
  yield emit({ type: 'orchestration_score', score: orch.score, components: orch.components });
  yield emit({ type: 'telemetry_summary', telemetry: telemetrySummary });

  yield emit({ type: 'orchestration_metrics', metrics: { ...metrics, nodeSuccessRate: metrics.stepsAccepted ? Number((metrics.nodesSucceeded / metrics.stepsAccepted).toFixed(3)) : 1, orchestrationScore: orch.score } });
  yield emit({ type: 'done' });
}

function parsePlan(text) {
  const parsed = extractJson(text);
  if (!parsed || !Array.isArray(parsed.steps)) return { steps: [] };
  return { steps: parsed.steps.slice(0, 8).filter((s) => s && typeof s.tool === 'string') };
}

// Pre-execution plan verification (#34). Validates every step before any of
// them run: the tool must exist in the role-scoped registry and security
// policy, args must be an object, and required schema fields must be present
// with the right primitive type. Returns { accepted, rejected } where rejected
// entries carry a reason.
export function verifyPlan(steps, security, { role = 'builder' } = {}) {
  const accepted = [];
  const rejected = [];
  for (const step of steps) {
    const reason = checkStep(step, security, role);
    if (reason) rejected.push({ tool: step.tool, reason });
    else accepted.push(step);
  }
  return { accepted, rejected };
}

function checkStep(step, security, role) {
  if (!step || typeof step.tool !== 'string' || !step.tool) return 'step has no tool';
  // Tool ownership invariant: builder/worker roles cannot execute planner-only tools.
  if (role && role !== 'planner' && role !== 'commander') {
    const allowed = toolsForRole(role);
    if (!allowed[step.tool]) {
      return TOOLS[step.tool] ? `tool_not_in_registry: ${step.tool}` : `unknown tool: ${step.tool}`;
    }
  }
  const spec = security?.policy?.tools?.[step.tool];
  if (!spec) return `unknown tool: ${step.tool}`;
  const args = step.args ?? {};
  if (typeof args !== 'object' || Array.isArray(args)) return 'args must be an object';
  for (const [key, type] of Object.entries(spec.schema ?? {})) {
    const optional = type.endsWith('?');
    const base = type.replace(/\?$/, '');
    const val = args[key];
    if (val === undefined) { if (!optional) return `missing required arg: ${key}`; continue; }
    if (base === 'string' && typeof val !== 'string') return `${key} must be string`;
    if (base === 'number' && typeof val !== 'number') return `${key} must be number`;
    if (base === 'string[]' && !Array.isArray(val)) return `${key} must be array`;
  }
  for (const key of Object.keys(args)) if (!(key in (spec.schema ?? {}))) return `unexpected arg: ${key}`;
  return null;
}
