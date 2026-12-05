import { SPAN_KINDS } from './telemetry/spans.mjs';

export function createMetrics() {
  const counters = { requests: 0, chats: 0, toolCalls: 0, errors: 0, approvals: 0, cancels: 0, securityDenials: 0, criticRejects: 0, agentSpans: 0, reasoningLoops: 0, toolLoopBlocks: 0 };
  const latencies = [];
  const spanGroups = new Map();
  let totalSpans = 0;
  const startedAt = Date.now();
  return {
    inc(k, n = 1) { counters[k] = (counters[k] ?? 0) + n; },
    observeLatency(ms) {
      if (!Number.isFinite(ms) || ms < 0) return;
      latencies.push(ms);
      if (latencies.length > 500) latencies.shift();
    },
    observeSpan(span) {
      if (!span || !SPAN_KINDS.includes(span.kind) || typeof span.status !== 'string' ||
          !Number.isFinite(span.durationMs) || span.durationMs < 0) return false;
      const group = spanGroups.get(span.kind) ?? { count: 0, failures: 0, byStatus: {}, durations: [] };
      group.count += 1;
      group.byStatus[span.status] = (group.byStatus[span.status] ?? 0) + 1;
      if (['error', 'blocked', 'cancelled'].includes(span.status)) group.failures += 1;
      group.durations.push(span.durationMs);
      if (group.durations.length > 1000) group.durations.shift();
      spanGroups.set(span.kind, group);
      totalSpans += 1;
      counters.agentSpans += 1;
      return true;
    },
    snapshot() {
      const sorted = [...latencies].sort((a, b) => a - b);
      const p = (q) => sorted.length ? sorted[Math.floor(q * (sorted.length - 1))] : 0;
      const byKind = Object.fromEntries([...spanGroups.entries()].map(([kind, group]) => {
        const durations = [...group.durations].sort((a, b) => a - b);
        const percentile = (q) => durations.length ? durations[Math.floor(q * (durations.length - 1))] : 0;
        return [kind, {
          count: group.count,
          failures: group.failures,
          byStatus: { ...group.byStatus },
          duration: { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: durations.at(-1) ?? 0, samples: durations.length },
        }];
      }));
      return {
        ...counters, uptimeMs: Date.now() - startedAt, startedAt,
        latency: { p50: p(0.5), p95: p(0.95), p99: p(0.99), samples: sorted.length },
        spans: { total: totalSpans, byKind },
      };
    },
  };
}