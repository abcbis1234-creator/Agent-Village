// lib/telemetry.mjs
//
// AgentTelemetry-style observability (Law 5). Vanilla OTel captures LLM and
// tool calls but misses the orchestration phases where agents actually fail:
// planning, reasoning, safety, delegation, memory. This module defines the
// nine agent-specific span kinds and the fourteen fault types they map to, so
// removing any one span makes at least one fault type undetectable.
//
// Spans are emitted as ordinary run events (type: 'span') so they flow through
// the existing SSE/store pipeline without a separate tracing backend.

export const SPAN_KINDS = [
  'planning',    // plan authored / revised
  'reasoning',   // model inference (scout, planner, reviewer, critic)
  'safety',      // security gate decision
  'delegation',  // work handed to a sub-agent / tool
  'memory',      // recall / record / reflect
  'tool',        // tool execution
  'retrieval',   // knowledge / graph lookup
  'verification',// deterministic verifier
  'synthesis',   // brief assembly
];

// Fourteen fault types, each detectable only if its mapped spans are present.
export const FAULT_TYPES = [
  'plan_incomplete',        // planning
  'plan_overbroad',         // planning, delegation
  'tool_misuse',            // tool, safety
  'tool_output_poisoned',   // tool, safety
  'intent_drift',           // safety, reasoning
  'privilege_overgrant',    // delegation, safety
  'delegation_loop',        // delegation
  'memory_stale',           // memory, retrieval
  'memory_poisoned',        // memory, safety
  'retrieval_miss',         // retrieval
  'verification_gap',       // verification
  'synthesis_hallucination',// synthesis, reasoning
  'budget_exhaustion',      // reasoning, tool
  'orchestration_deadlock', // planning, delegation
];

// Which spans must be present for each fault type to be detectable.
export const FAULT_SPAN_MAP = {
  plan_incomplete: ['planning'],
  plan_overbroad: ['planning', 'delegation'],
  tool_misuse: ['tool', 'safety'],
  tool_output_poisoned: ['tool', 'safety'],
  intent_drift: ['safety', 'reasoning'],
  privilege_overgrant: ['delegation', 'safety'],
  delegation_loop: ['delegation'],
  memory_stale: ['memory', 'retrieval'],
  memory_poisoned: ['memory', 'safety'],
  retrieval_miss: ['retrieval'],
  verification_gap: ['verification'],
  synthesis_hallucination: ['synthesis', 'reasoning'],
  budget_exhaustion: ['reasoning', 'tool'],
  orchestration_deadlock: ['planning', 'delegation'],
};

export class Telemetry {
  constructor(runId) {
    this.runId = runId;
    this.spans = [];
    this._seq = 0;
  }

  // Record a span. `data` is arbitrary structured payload.
  span(kind, data = {}) {
    if (!SPAN_KINDS.includes(kind)) return null;
    const record = {
      span_id: `${this.runId}:${++this._seq}`,
      kind,
      ts: Date.now(),
      ...data,
    };
    this.spans.push(record);
    return record;
  }

  // Emit a span as a run event via the store's appendEvent.
  emit(store, kind, data = {}) {
    const record = this.span(kind, data);
    if (record && store?.appendEvent) {
      try { store.appendEvent(this.runId, { type: 'span', span: record }); } catch { /* best-effort */ }
    }
    return record;
  }

  // Mark a span as a cache hit. Sets `cacheHit: true` on the most recent
  // span of the given kind, for reporting in telemetry summary.
  cacheHit(kind) {
    const record = this.spans.findLast((s) => s.kind === kind);
    if (record) record.cacheHit = true;
  }

  kindsPresent() {
    return [...new Set(this.spans.map((s) => s.kind))];
  }

  // Which fault types are detectable given the spans actually emitted.
  detectableFaults() {
    const present = new Set(this.kindsPresent());
    return FAULT_TYPES.filter((f) => FAULT_SPAN_MAP[f].every((k) => present.has(k)));
  }

  // Faults that CANNOT be detected because a required span is missing.
  blindSpots() {
    const present = new Set(this.kindsPresent());
    return FAULT_TYPES
      .filter((f) => !FAULT_SPAN_MAP[f].every((k) => present.has(k)))
      .map((f) => ({ fault: f, missing: FAULT_SPAN_MAP[f].filter((k) => !present.has(k)) }));
  }

  summary() {
    const counts = {};
    for (const s of this.spans) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    return {
      runId: this.runId,
      totalSpans: this.spans.length,
      byKind: counts,
      kindsPresent: this.kindsPresent(),
      detectableFaults: this.detectableFaults(),
      blindSpots: this.blindSpots(),
    };
  }
}