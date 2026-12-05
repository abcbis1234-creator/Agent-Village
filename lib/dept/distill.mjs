const DEFAULT_CAPS = { claims: 12, artifacts: 20, decisions: 6, openQuestions: 6, evidencePerClaim: 3 };

/** Deterministic handoff operator. No LLM. Every bound is an invariant, not
 *  a hint: claims/artifacts/decisions/questions are hard-capped, text fields
 *  are truncated, and the serializer degrades under a token budget by
 *  dropping lowest-confidence claims first. */
export function distill({ roleId, rawOutput, toolResults, budget, provenance, caps = {} }) {
  const c = { ...DEFAULT_CAPS, ...caps };
  if (!provenance?.runId || !provenance?.spanId) {
    throw new Error('distill: provenance.runId and provenance.spanId required');
  }
  return {
    schema: 'handoff/v1',
    roleId,
    claims: (rawOutput.claims ?? []).slice(0, c.claims).map((cl) => ({
      text: String(cl.text ?? '').slice(0, 800),
      evidence: (cl.evidence ?? []).slice(0, c.evidencePerClaim).map((e) => String(e).slice(0, 400)),
      confidence: clamp01(cl.confidence ?? 0.5),
    })),
    artifacts: (rawOutput.artifacts ?? []).slice(0, c.artifacts).map((a) => ({
      path: String(a.path ?? ''), hash: String(a.hash ?? ''), kind: String(a.kind ?? 'file'),
    })),
    decisions: (rawOutput.decisions ?? []).slice(0, c.decisions).map((d) => ({
      what: String(d.what ?? '').slice(0, 300),
      why: String(d.why ?? '').slice(0, 600),
      alternatives: (d.alternatives ?? []).slice(0, 3).map((x) => String(x).slice(0, 200)),
    })),
    openQuestions: (rawOutput.openQuestions ?? []).slice(0, c.openQuestions).map((q) => ({
      question: String(q.question ?? '').slice(0, 400), blocking: Boolean(q.blocking),
    })),
    toolSummary: (toolResults ?? []).slice(0, 20).map((t) => ({
      tool: String(t.tool ?? ''), ok: Boolean(t.ok),
      chars: String(t.result ?? t.error ?? '').length,
    })),
    budget: {
      tokens: Number(budget?.tokens ?? 0),
      toolCalls: Number(budget?.toolCalls ?? 0),
      wallMs: Number(budget?.wallMs ?? 0),
      costUsd: budget?.costUsd == null ? null : Number(budget.costUsd),
    },
    provenance: {
      runId: provenance.runId, spanId: provenance.spanId,
      model: String(provenance.model ?? ''), provider: String(provenance.provider ?? ''),
    },
    derivedFrom: (rawOutput.derivedFrom ?? []).slice(0, 10),
  };
}

/** Serialize under a hard token budget (chars / 4). Degrades by dropping
 *  lowest-confidence claims first, never mid-object, never a transcript. */
export function serializeHandoff(state, { budgetTokens = 1200 } = {}) {
  const approx = (s) => Math.ceil(String(s).length / 4);
  const copy = JSON.parse(JSON.stringify(state));
  while (approx(JSON.stringify(copy)) > budgetTokens) {
    if (copy.claims.length > 1) { copy.claims.sort((a, b) => a.confidence - b.confidence); copy.claims.shift(); continue; }
    if (copy.openQuestions.length > 1) { copy.openQuestions.pop(); continue; }
    if (copy.decisions.length > 1) { copy.decisions.pop(); continue; }
    if (copy.artifacts.length > 1) { copy.artifacts.pop(); continue; }
    break;
  }
  copy._truncated = approx(JSON.stringify(copy)) > budgetTokens;
  return copy;
}

function clamp01(n) { return Math.max(0, Math.min(1, Number(n) || 0)); }
