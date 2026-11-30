// AG-UI event translation (spec 1.0 families, minimal subset):
// run lifecycle, text messages, tool calls, state snapshots, custom events.
// The village already emits a typed SSE stream; this maps it onto AG-UI so any
// AG-UI client can render Agent Village runs without custom wiring.

export function textOfParts(parts = []) {
  return parts.filter((p) => p && typeof p.text === 'string').map((p) => p.text).join('\n').trim();
}

export function runStarted(runId, threadId) {
  return { type: 'RUN_STARTED', runId, threadId, timestamp: Date.now() };
}

export function runFinished(runId, threadId) {
  return { type: 'RUN_FINISHED', runId, threadId, timestamp: Date.now() };
}

export function runError(message) {
  return { type: 'RUN_ERROR', message, timestamp: Date.now() };
}

// Translate one internal orchestration event into zero or more AG-UI events.
export function toAgUiEvents(evt, { messageId } = {}) {
  if (!evt || typeof evt.type !== 'string') return [];
  const ts = Date.now();
  switch (evt.type) {
    case 'phase':
      return [{ type: 'STEP_STARTED', stepName: `${evt.phase}:${evt.agentId ?? 'agent'}`, timestamp: ts }];
    case 'message_end': {
      const id = messageId ?? `msg-${evt.seq ?? ts}`;
      return [
        { type: 'TEXT_MESSAGE_START', messageId: id, role: 'assistant', timestamp: ts },
        { type: 'TEXT_MESSAGE_CONTENT', messageId: id, delta: String(evt.content ?? ''), timestamp: ts },
        { type: 'TEXT_MESSAGE_END', messageId: id, timestamp: ts },
      ];
    }
    case 'tool_result':
      return [
        { type: 'TOOL_CALL_START', toolCallId: `tool-${evt.seq ?? ts}`, toolCallName: evt.tool, timestamp: ts },
        { type: 'TOOL_CALL_RESULT', toolCallId: `tool-${evt.seq ?? ts}`, content: String(evt.result ?? ''), timestamp: ts },
        { type: 'TOOL_CALL_END', toolCallId: `tool-${evt.seq ?? ts}`, timestamp: ts },
      ];
    case 'tool_error':
      return [{ type: 'TOOL_CALL_END', toolCallId: `tool-${evt.seq ?? ts}`, error: String(evt.error ?? ''), timestamp: ts }];
    case 'plan_verification':
      return [{ type: 'STATE_SNAPSHOT', snapshot: { planVerification: evt }, timestamp: ts }];
    case 'orchestration_metrics':
      return [{ type: 'STATE_DELTA', delta: [{ op: 'add', path: '/metrics', value: evt.metrics }], timestamp: ts }];
    case 'video_plan':
    case 'video_timeline':
    case 'video_render_progress':
    case 'video_done':
      return [{ type: 'CUSTOM', name: evt.type, value: evt, timestamp: ts }];
    case 'error':
      return [runError(String(evt.message ?? 'run failed'))];
    default:
      return [{ type: 'CUSTOM', name: evt.type, value: evt, timestamp: ts }];
  }
}

export function sseFrame(event) {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
