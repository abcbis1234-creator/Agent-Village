// Golden-suite runner and Eval Card.
//
// The golden suite is a smoke test of the streaming contract. It is useful:
// it catches broken SSE, missing phases, and crashes. It is not an outcome
// eval. This module separates the two claims so the suite cannot imply more
// than it measures.
//
// An Eval Card is a small, machine-readable disclosure attached to an eval:
// what was asserted, what the candidate actually did, and what remains
// unmeasured. The card is derived from the same traces the suite runs, so it
// cannot drift from the eval it describes.

import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { createApp } from '../../server.mjs';
import { Store } from '../store.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const EVAL_CARD_SCHEMA = 'agent-village/eval-card@1';

export function parseSse(text) {
  const events = [];
  for (const match of String(text).matchAll(/event: ([^\n]+)\ndata: ([^\n]*)/g)) {
    let data = null;
    try { data = JSON.parse(match[2]); } catch { data = match[2]; }
    events.push({ event: match[1], data });
  }
  return events;
}

function postJson(port, path, body) {
  return new Promise((resolvePromise, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, method: 'POST', path,
      headers: { 'Content-Type': 'application/json' },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolvePromise({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

async function runMission(mission, provider) {
  const dir = await mkdtemp(join(tmpdir(), 'av-golden-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = createApp({ store });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const { port } = server.address();
  try {
    const created = await postJson(port, '/api/conversations', { agentId: 'planner' });
    const { id } = JSON.parse(created.body);
    const response = await postJson(port, `/api/conversations/${id}/chat`, { message: mission, provider });
    return { text: response.body, status: response.status };
  } finally {
    server.close();
  }
}

export function loadGolden({ root = ROOT } = {}) {
  return readFile(join(root, 'eval/golden.json'), 'utf8').then(JSON.parse);
}

export async function runGoldenSuite({ provider = 'mock', missions, root = ROOT } = {}) {
  const cases = missions ?? await loadGolden({ root });
  const traces = [];
  for (const { mission, expect } of cases) {
    const { text, status } = await runMission(mission, provider);
    const events = parseSse(text);
    const planner = events.find((item) => item.event === 'planner_raw')?.data;
    const budgets = events.filter((item) => item.event === 'budget').map((item) => item.data?.snapshot?.used ?? {});
    const critique = events.find((item) => item.event === 'critique')?.data?.verdict;
    const brief = events.find((item) => item.event === 'brief')?.data?.content ?? '';
    const review = events.find((item) => item.event === 'message_end')?.data?.content ?? '';
    traces.push({
      mission,
      expect,
      status,
      events,
      text,
      stats: {
        steps: Array.isArray(planner?.steps) ? planner.steps.length : 0,
        toolCalls: Math.max(0, ...budgets.map((used) => Number(used.toolCalls) || 0)),
        nodeStarts: Math.max(0, ...budgets.map((used) => Number(used.node_starts) || 0)),
        brief,
        review,
        critiqueVerdict: critique?.overall ?? null,
      },
    });
  }
  return { provider, traces };
}

function rate(count, total) {
  return total ? Number((count / total).toFixed(3)) : 0;
}

export function summarizeGolden({ provider, traces, outcome = null }) {
  const total = traces.length;
  const liveness = traces.filter((trace) => {
    const names = new Set(trace.events.map((item) => item.event));
    return names.has('done') && names.has('message_end') && names.has('budget');
  }).length;
  const zeroStep = traces.filter((trace) => trace.stats.steps === 0).length;
  const zeroTool = traces.filter((trace) => trace.stats.toolCalls === 0).length;
  const genericReview = traces.filter((trace) => String(trace.stats.review).startsWith('[mock] reviewed:')).length;
  const criticAccept = traces.filter((trace) => trace.stats.critiqueVerdict === 'accept').length;
  const fallbackBrief = traces.filter((trace) => String(trace.stats.brief).includes('Tools run: none')).length;
  const outcomeChecked = outcome?.checked === true;
  const expectationsChecked = Math.max(0, Math.min(total, Number(outcome?.checkedExpectations ?? 0)));
  const verdict = liveness < total
    ? 'BROKEN'
    : outcomeChecked && expectationsChecked === total
      ? 'OUTCOME_GRADED'
      : 'LIVENESS_ONLY';

  return {
    schema: EVAL_CARD_SCHEMA,
    suite: 'golden',
    provider,
    fixtureCount: total,
    assertions: {
      liveness: { checked: true, passed: liveness, total },
      outcome: outcomeChecked
        ? { checked: true, passed: Math.max(0, Math.min(total, Number(outcome.passed ?? 0))), total }
        : {
          checked: false,
          reason: 'golden.json "expect" labels are not asserted; no output rubric is applied',
        },
      declaredExpectations: { checked: expectationsChecked, total },
    },
    behavior: {
      zeroStepRate: rate(zeroStep, total),
      zeroToolRate: rate(zeroTool, total),
      genericReviewRate: rate(genericReview, total),
      criticAcceptRate: rate(criticAccept, total),
      fallbackBriefRate: rate(fallbackBrief, total),
    },
    verdict,
    notes: [
      'A green run means the SSE contract completed, not that the mission was solved.',
      'The zero-work rate is the fraction of traces with no planner steps and no tool calls.',
      'Declared expectations are metadata until an outcome rubric grades them.',
    ],
  };
}

export function renderEvalCard(card) {
  const percent = (value) => `${(value * 100).toFixed(1)}%`;
  const { liveness, outcome, declaredExpectations } = card.assertions;
  return [
    `# Eval Card — ${card.suite}`,
    '',
    `- Schema: ${card.schema}`,
    `- Provider: ${card.provider}`,
    `- Cases: ${card.fixtureCount}`,
    `- Verdict: **${card.verdict}**`,
    '',
    '## What was asserted',
    `- Liveness: ${liveness.passed}/${liveness.total}`,
    `- Outcome: ${outcome.checked ? 'graded' : `not graded — ${outcome.reason}`}`,
    `- Declared expectations checked: ${declaredExpectations.checked}/${declaredExpectations.total}`,
    '',
    '## What the candidate actually did',
    `- Zero-step traces: ${percent(card.behavior.zeroStepRate)}`,
    `- Zero-tool traces: ${percent(card.behavior.zeroToolRate)}`,
    `- Generic mock reviews: ${percent(card.behavior.genericReviewRate)}`,
    `- Critic accepts: ${percent(card.behavior.criticAcceptRate)}`,
    `- Fallback briefs ("Tools run: none"): ${percent(card.behavior.fallbackBriefRate)}`,
    '',
    '## Notes',
    ...card.notes.map((note) => `- ${note}`),
    '',
  ].join('\n');
}
