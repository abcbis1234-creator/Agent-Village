import { distill, serializeHandoff } from './distill.mjs';

/** Department head: Maker-Checker gate + fault-aware router. The checker is
 *  deterministic and sits outside the model at the execution boundary. */
export class DepartmentHead {
  constructor({ id, toolSet, workerTypes, maxConcurrentWorkers = 10, heartbeatWindow = 20 }) {
    this.id = id;
    this.toolSet = new Set(toolSet);
    this.workerTypes = [...workerTypes];
    this.maxConcurrent = maxConcurrentWorkers;
    this.active = 0;
    this.heartbeats = new Map();
    this.window = heartbeatWindow;
  }

  /* Fault-aware routing from execution heartbeats, never from labels. */
  healthScore(workerType) {
    const hb = (this.heartbeats.get(workerType) ?? []).slice(-this.window);
    if (hb.length === 0) return 0.5;
    const ok = hb.filter((h) => h.ok).length;
    const invalid = hb.filter((h) => h.kind === 'invalid').length;
    return (ok - 0.5 * invalid) / hb.length;
  }

  candidates() {
    return this.workerTypes
      .map((t) => ({ workerType: t, health: this.healthScore(t) }))
      .sort((a, b) => b.health - a.health);
  }

  /** Maker-Checker: deterministic structural validation of a handoff state. */
  check(state, { contract }) {
    const errors = [];
    if (state.schema !== 'handoff/v1') errors.push('schema: expected handoff/v1');

    const allowed = new Set(['schema','roleId','claims','artifacts','decisions','openQuestions','toolSummary','budget','provenance','derivedFrom','_truncated']);
    for (const k of Object.keys(state)) if (!allowed.has(k)) errors.push(`schema: unknown field ${k}`);
    for (const k of ['roleId','claims','budget','provenance']) if (!(k in state)) errors.push(`schema: missing field ${k}`);

    const floor = contract.minConfidenceWithoutEvidence ?? 0.6;
    (state.claims ?? []).forEach((cl, i) => {
      if (!cl.text) errors.push(`claims[${i}]: empty text`);
      if (cl.confidence >= floor && cl.evidence.length === 0) {
        errors.push(`claims[${i}]: confidence ${cl.confidence} >= ${floor} with no evidence`);
      }
    });

    if (!state.budget || state.budget.toolCalls > (contract.maxToolCalls ?? 50)) {
      errors.push('budget: tool call cap exceeded');
    } else if (state.budget.costUsd != null &&
      (!Number.isFinite(state.budget.costUsd) || state.budget.costUsd < 0)) {
      errors.push('budget: costUsd must be a finite non-negative amount or null');
    }
    if (!state.provenance?.runId || !state.provenance?.spanId) {
      errors.push('provenance: runId and spanId required');
    }
    return { pass: errors.length === 0, errors };
  }

  async spawnAndRun({ workerType, task, contract, tools, runPipeline, signal }) {
    if (this.active >= this.maxConcurrent) {
      throw new Error(`head ${this.id}: at concurrency limit (${this.maxConcurrent})`);
    }
    if (!this.workerTypes.includes(workerType)) {
      throw new Error(`head ${this.id}: unknown worker type ${workerType}`);
    }
    const illegal = tools.filter((t) => !this.toolSet.has(t));
    if (illegal.length) {
      throw new Error(`head ${this.id}: worker requested tools outside head authority: ${illegal.join(', ')}`);
    }

    this.active++;
    const t0 = Date.now();
    try {
      const raw = await runPipeline({ workerType, task, tools, signal });
      const state = distill({
        roleId: `${this.id}:${workerType}`,
        rawOutput: raw.output,
        toolResults: raw.toolResults ?? [],
        budget: {
          tokens: raw.tokens ?? 0,
          toolCalls: raw.toolCalls ?? 0,
          wallMs: Date.now() - t0,
          costUsd: raw.costUsd == null ? null : Number(raw.costUsd),
        },
        provenance: raw.provenance,
      });

      const verdict = this.check(state, { contract });
      this.recordHeartbeat(workerType, { ok: verdict.pass, kind: verdict.pass ? 'ok' : 'invalid' });

      if (!verdict.pass) {
        return { ok: false, reason: 'maker-checker rejected', errors: verdict.errors, state };
      }
      return {
        ok: true,
        state,
        handoff: serializeHandoff(state, { budgetTokens: contract.handoffBudgetTokens ?? 1200 }),
      };
    } catch (e) {
      this.recordHeartbeat(workerType, { ok: false, kind: e.name === 'AbortError' ? 'timeout' : 'error' });
      return {
        ok: false, reason: e.message, kind: e.name,
        costUsd: e.costUsd == null ? null : Number(e.costUsd),
        costTrackingError: e.costTrackingError ?? null,
      };
    } finally {
      this.active--;
    }
  }

  recordHeartbeat(workerType, { ok, kind }) {
    const hb = this.heartbeats.get(workerType) ?? [];
    hb.push({ ok, kind, ts: Date.now() });
    if (hb.length > this.window * 2) hb.splice(0, hb.length - this.window);
    this.heartbeats.set(workerType, hb);
  }
}
