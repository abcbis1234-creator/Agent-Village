import { randomUUID } from 'node:crypto';

export const SPAN_KINDS = Object.freeze([
  'AGENT',
  'LLM_CALL',
  'TOOL_CALL',
  'PLANNING',
  'REASONING',
  'RETRIEVAL',
  'GUARD_RAIL',
  'DELEGATION',
  'MEMORY',
]);

const SPAN_STATUSES = new Set(['ok', 'error', 'blocked', 'cancelled', 'degraded', 'cached']);
const SENSITIVE_ATTRIBUTE = /^(prompt|message|content|args|arguments|secret|password|authorization|apiKey)$/i;

function safeAttributes(attributes = {}) {
  const clean = {};
  if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) return clean;
  for (const [key, value] of Object.entries(attributes).slice(0, 32)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(key) || SENSITIVE_ATTRIBUTE.test(key)) continue;
    if (typeof value === 'string') clean[key] = value.slice(0, 256);
    else if (typeof value === 'number' && Number.isFinite(value)) clean[key] = value;
    else if (typeof value === 'boolean') clean[key] = value;
  }
  return clean;
}

export function startSpan({ traceId, name, kind, parentSpanId = null, attributes = {}, now = Date.now } = {}) {
  if (typeof traceId !== 'string' || !traceId) throw new TypeError('span traceId is required');
  if (typeof name !== 'string' || !name) throw new TypeError('span name is required');
  if (!SPAN_KINDS.includes(kind)) throw new TypeError(`unsupported span kind: ${kind}`);
  return {
    traceId,
    spanId: randomUUID(),
    parentSpanId,
    name,
    kind,
    startTimeUnixMs: now(),
    attributes: safeAttributes(attributes),
  };
}

export function finishSpan(span, { status = 'ok', attributes = {}, now = Date.now } = {}) {
  if (!span || typeof span !== 'object') throw new TypeError('span is required');
  if (!SPAN_STATUSES.has(status)) throw new TypeError(`unsupported span status: ${status}`);
  const endTimeUnixMs = now();
  const startTimeUnixMs = Number(span.startTimeUnixMs);
  if (!Number.isFinite(startTimeUnixMs) || endTimeUnixMs < startTimeUnixMs) {
    throw new TypeError('span timestamps are invalid');
  }
  return {
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: span.parentSpanId ?? null,
    name: span.name,
    kind: span.kind,
    startTimeUnixMs,
    endTimeUnixMs,
    durationMs: endTimeUnixMs - startTimeUnixMs,
    status,
    attributes: safeAttributes({ ...span.attributes, ...attributes }),
  };
}
