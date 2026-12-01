import { orchestrate } from '../orchestrator.mjs';

/** Wraps the existing 8-role pipeline as a runPipeline function that
 *  DepartmentHead.spawnAndRun calls. Respects the head's allowed-tools set. */
export function makePipelineAdapter({ provider, store, user = 'dept' }) {
  return async function runPipeline({ workerType, task, tools, signal }) {
    const toolResults = [];
    let finalText = '';
    let tokens = 0;
    let toolCalls = 0;

    const conversation = await store.createConversation({
      agentId: 'planner', user, provider, title: `worker:${workerType}`,
    });
    const run = store.createRun({ conversationId: conversation.id, provider, user });

    try {
      for await (const evt of orchestrate({
        message: task.message,
        provider,
        user,
        store,
        conversationId: conversation.id,
        runId: run.id,
        signal,
        allowedTools: tools,
      })) {
        if (evt.type === 'tool_result') {
          toolResults.push({ tool: evt.tool, ok: true, result: evt.result });
          toolCalls++;
        } else if (evt.type === 'tool_error') {
          toolResults.push({ tool: evt.tool, ok: false, error: evt.error });
          toolCalls++;
        } else if (evt.type === 'chunk') {
          tokens += 1;
        } else if (evt.type === 'message_end' && evt.agentId === 'reviewer') {
          finalText = evt.content;
        }
      }
      await store.finishRun(run.id, { status: 'ok' });
    } catch (e) {
      await store.finishRun(run.id, { status: 'error', error: e.message });
      throw e;
    }

    return {
      output: {
        claims: extractClaims(finalText, toolResults, task.message),
        artifacts: [],
        decisions: [],
        openQuestions: [],
        derivedFrom: [],
      },
      toolResults,
      tokens,
      toolCalls,
      provenance: {
        runId: run.id,
        spanId: crypto.randomUUID(),
        model: provider,
        provider,
      },
    };
  };
}

/**
 * Interim heuristic claim extraction. Splits reviewer text into sentences and
 * attaches any tool result whose leading text appears in the sentence as
 * evidence. The Maker-Checker rejects high-confidence claims without
 * evidence, so extraction failure is caught, not hidden. The real fix is
 * structured output from the reviewer phase (a claims: array), not lowering
 * the evidence floor.
 */
function extractClaims(text, toolResults, question) {
  if (!text) return [];
  const sentences = String(text).split(/[.!?]+/).map((s) => s.trim()).filter((s) => s.length > 10);
  return sentences.map((s) => {
    const lc = s.toLowerCase();
    const toolMatch = toolResults.find((tr) => {
      const needle = String(tr.ok ? tr.result : tr.error ?? '').toLowerCase().slice(0, 20);
      return needle.length >= 5 && lc.includes(needle);
    });
    const questionMatch = question && lc.includes(String(question).toLowerCase().slice(0, 20));
    return {
      text: s,
      evidence: toolMatch
        ? [String(toolMatch.ok ? toolMatch.result : toolMatch.error).slice(0, 200)]
        : (questionMatch ? [String(question).slice(0, 200)] : []),
      confidence: toolMatch ? 0.8 : (questionMatch ? 0.6 : 0.4),
    };
  });
}
