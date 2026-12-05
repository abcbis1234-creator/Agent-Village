import { orchestrate } from '../orchestrator.mjs';
import { listProviders, providerChain } from '../llm.mjs';

function resolvePricing(pricing) {
  if (pricing && typeof pricing === 'object') return pricing;
  const raw = process.env.VILLAGE_MODEL_PRICING_JSON;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    throw new Error('VILLAGE_MODEL_PRICING_JSON must be valid JSON');
  }
}

export function calculateCost(usageRecords, pricing) {
  const billable = usageRecords.filter((u) => u.provider !== 'mock');
  if (!billable.length) return 0;
  if (!pricing) throw new Error('model pricing is not configured; set VILLAGE_MODEL_PRICING_JSON before billable department dispatch');
  if (billable.some((u) => !u.usageAvailable)) {
    throw new Error('provider token usage was unavailable; refusing to report an unmetered billable run');
  }

  let total = 0;
  for (const usage of billable) {
    const rates = pricing[`${usage.provider}/${usage.model}`] ?? pricing[usage.provider];
    const inputRate = rates?.inputUsdPerMillion;
    const outputRate = rates?.outputUsdPerMillion;
    if (typeof inputRate !== 'number' || !Number.isFinite(inputRate) || inputRate < 0 ||
        typeof outputRate !== 'number' || !Number.isFinite(outputRate) || outputRate < 0) {
      throw new Error(`missing valid input/output USD-per-million-token rates for ${usage.provider}/${usage.model}`);
    }
    const inputTokens = Number(usage.inputTokens ?? 0);
    const outputTokens = Number(usage.outputTokens ?? 0);
    if (!Number.isFinite(inputTokens) || inputTokens < 0 ||
        !Number.isFinite(outputTokens) || outputTokens < 0) {
      throw new Error(`invalid provider token counts for ${usage.provider}/${usage.model}`);
    }
    total += (inputTokens / 1_000_000) * inputRate;
    total += (outputTokens / 1_000_000) * outputRate;
  }
  return total;
}

function validatePricingForChain(pricing, provider) {
  if (provider === 'mock') return;
  if (!pricing) throw new Error('billable provider dispatch requires VILLAGE_MODEL_PRICING_JSON or an explicit pricing map');
  const models = listProviders();
  for (const id of providerChain(provider).filter((name) => name !== 'mock')) {
    const model = models[id]?.model ?? id;
    const rates = pricing[`${id}/${model}`] ?? pricing[id];
    if (typeof rates?.inputUsdPerMillion !== 'number' || !Number.isFinite(rates.inputUsdPerMillion) || rates.inputUsdPerMillion < 0 ||
        typeof rates?.outputUsdPerMillion !== 'number' || !Number.isFinite(rates.outputUsdPerMillion) || rates.outputUsdPerMillion < 0) {
      throw new Error(`configure inputUsdPerMillion and outputUsdPerMillion for ${id}/${model} before dispatch`);
    }
  }
}

/** Wraps the existing 8-role pipeline as a runPipeline function that
 *  DepartmentHead.spawnAndRun calls. Respects the head's allowed-tools set. */
export function makePipelineAdapter({ provider, store, user = 'dept', temperature = 0, pricing = null, orchestrateFn = orchestrate }) {
  return async function runPipeline({ workerType, task, tools, signal }) {
    const pricingConfig = resolvePricing(pricing);
    validatePricingForChain(pricingConfig, provider);
    const toolResults = [];
    const usageRecords = [];
    let finalText = '';
    let toolCalls = 0;

    const conversation = await store.createConversation({
      agentId: 'planner', user, provider, title: `worker:${workerType}`,
    });
    const run = store.createRun({ conversationId: conversation.id, provider, user });

    try {
      for await (const evt of orchestrateFn({
        message: task.message,
        provider,
        user,
        store,
        conversationId: conversation.id,
        runId: run.id,
        signal,
        allowedTools: tools,
        temperature,
        onUsage: (usage) => usageRecords.push(usage),
      })) {
        if (evt.type === 'tool_result') {
          toolResults.push({ tool: evt.tool, ok: true, result: evt.result });
          toolCalls++;
        } else if (evt.type === 'tool_error') {
          toolResults.push({ tool: evt.tool, ok: false, error: evt.error });
          toolCalls++;
        } else if (evt.type === 'message_end' && evt.agentId === 'reviewer') {
          finalText = evt.content;
        }
      }
      const tokens = usageRecords.reduce((sum, usage) => (
        sum + (usage.usageAvailable ? Number(usage.totalTokens ?? 0) : 0)
      ), 0);
      const costUsd = calculateCost(usageRecords, pricingConfig);
      await store.finishRun(run.id, { status: 'ok' });
      return {
        output: {
          claims: extractClaims(finalText, toolResults),
          artifacts: [],
          decisions: [],
          openQuestions: [],
          derivedFrom: [],
        },
        toolResults,
        tokens,
        costUsd,
        toolCalls,
        provenance: {
          runId: run.id,
          spanId: crypto.randomUUID(),
          model: provider,
          provider,
        },
      };
    } catch (e) {
      try {
        e.costUsd = calculateCost(usageRecords, pricingConfig);
      } catch (costError) {
        e.costTrackingError = costError.message;
      }
      await store.finishRun(run.id, { status: 'error', error: e.message });
      throw e;
    }

  };
}

/**
 * Conservative interim claim extraction. Only successful tool results can
 * ground a claim. A lexical miss is retained as low-confidence work for the
 * downstream escalation policy; matching the user's question is not evidence.
 * Structured reviewer claims with provenance remain the preferred replacement.
 */
export function extractClaims(text, toolResults) {
  if (!text) return [];
  const sentences = String(text).split(/[.!?]+/).map((s) => s.trim()).filter((s) => s.length > 10);
  return sentences.map((s) => {
    const lc = s.toLowerCase();
    const toolMatch = toolResults.find((tr) => {
      if (tr?.ok !== true) return false;
      const needle = String(tr.result ?? '').toLowerCase().slice(0, 20);
      return needle.length >= 5 && lc.includes(needle);
    });
    return {
      text: s,
      evidence: toolMatch
        ? [String(toolMatch.ok ? toolMatch.result : toolMatch.error).slice(0, 200)]
        : [],
      confidence: toolMatch ? 0.8 : 0.2,
    };
  });
}
