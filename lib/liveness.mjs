// Liveness proxy + pre-run cost estimate (Law C2, C3).
// C2: /api/health must distinguish "process up" from "city producing correct work"
// C3: Pre-run cost estimate before run starts

import { createApp } from '../server.mjs';
import { Store } from './store.mjs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANARY_FIXTURE = { mission: 'What is 15% of 240?', expect: 'calculator' };

export async function runCanary({ provider = 'mock', timeout = 30000 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'av-canary-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server, port } = await createApp({ store });
  try {
    const { id } = JSON.parse((await postJson(port, '/api/conversations', { agentId: 'planner' })).body);
    const text = await postJson(port, `/api/conversations/${id}/chat`, { message: CANARY_FIXTURE.mission, provider });
    const hasDone = text.includes('event: done');
    const hasMessageEnd = text.includes('event: message_end');
    const hasBudget = text.includes('event: budget');
    return { ok: hasDone && hasMessageEnd && hasBudget, port, base: `http://127.0.0.1:${port}` };
  } finally {
    server.close();
  }
}

function postJson(port, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path, headers: { 'Content-Type': 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

import http from 'node:http';

// Pre-run cost estimate (Law C3)
export function estimateRunCost({ model, estimatedInputTokens = 2000, estimatedOutputTokens = 800, estimatedToolCalls = 3 } = {}) {
  // Rough per-model rates (USD per 1M tokens) - conservative estimates
  const rates = {
    local: 0,
    ollama: 0,
    'gpt-4o-mini': { input: 0.15, output: 0.60 },
    'gpt-4o': { input: 2.50, output: 10.00 },
    'claude-3-5-haiku-latest': { input: 0.25, output: 1.25 },
    'claude-3-5-sonnet-latest': { input: 3.00, output: 15.00 },
    'gemini-2.5-flash': { input: 0.075, output: 0.30 },
    'deepseek-chat': { input: 0.14, output: 0.28 },
  };
  const modelKey = (model ?? '').toLowerCase().replace(/.*[/]/, '');
  const rate = rates[modelKey] ?? rates['gpt-4o-mini'];
  const inputCost = (estimatedInputTokens / 1_000_000) * rate.input;
  const outputCost = (estimatedOutputTokens / 1_000_000) * rate.output;
  const toolCost = estimatedToolCalls * 0.001; // negligible but non-zero
  return {
    estimatedUSD: Number((inputCost + outputCost + toolCost).toFixed(6)),
    breakdown: { inputCost, outputCost, toolCost, inputTokens: estimatedInputTokens, outputTokens: estimatedOutputTokens, model: modelKey },
  };
}

export function checkCeiling(estimatedUSD, ceilingUSD = 1.00) {
  return { ok: estimatedUSD <= ceilingUSD, estimatedUSD, ceilingUSD, remaining: Number((ceilingUSD - estimatedUSD).toFixed(6)) };
}
