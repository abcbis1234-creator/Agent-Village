import { readFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { createApp } from '../server.mjs';
import { Store } from '../lib/store.mjs';
import { classifyFailure } from '../lib/evolution/gepa.mjs';

async function start() {
  const dir = await mkdtemp(join(tmpdir(), 'av-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const { server } = createApp({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { server, port, base: `http://127.0.0.1:${port}` };
}

async function postJson(port, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path, headers: { 'Content-Type': 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

async function sseText(port, path, body) {
    const res = await postJson(port, path, body);
    if (res.status !== 200 && res.status !== 201) throw new Error(`HTTP ${res.status}: ${res.body}`);
    return res.body;
}

let pass = 0;
let fail = 0;
let totalCost = 0;

const golden = JSON.parse(await readFile(new URL('./golden.json', import.meta.url), 'utf8'));

// MAST failure classification (Law 5)
const MAST_CATEGORIES = {
  system_design: ['plan_incomplete', 'plan_overbroad', 'tool_misuse', 'tool_output_poisoned'],
  inter_agent_misalignment: ['intent_drift', 'privilege_overgrant', 'delegation_loop', 'orchestration_deadlock'],
  task_verification: ['memory_stale', 'memory_poisoned', 'retrieval_miss', 'verification_gap', 'synthesis_hallucination', 'budget_exhaustion'],
};

function mastCategory(fault) {
  for (const [cat, faults] of Object.entries(MAST_CATEGORIES)) {
    if (faults.includes(fault)) return cat;
  }
  return 'unknown';
}

// Extract cumulative cost from the last `budget` event in an SSE stream.
function extractCost(text) {
  const lines = text.split('\n');
  let event = null;
  let data = [];
  let cost = 0;
  for (const line of lines) {
    if (line.startsWith('event: ')) { event = line.slice(7); data = []; }
    else if (line.startsWith('data: ')) { data.push(line.slice(6)); }
    else if (line === '') {
      if (event === 'budget' && data.length) {
        try {
          const d = JSON.parse(data.join('\n'));
          if (d.snapshot?.used?.cost != null) cost = d.snapshot.used.cost;
        } catch {}
      }
      event = null; data = [];
    }
  }
  return cost;
}

for (const { mission, expect } of golden) {
  const { server, port, base } = await start();
  try {
    const { id } = JSON.parse((await postJson(port, '/api/conversations', { agentId: 'planner' })).body);
    const text = await sseText(port, `/api/conversations/${id}/chat`, { message: mission, provider: 'mock' });
    const cost = extractCost(text);
    totalCost += cost;
    const hasDone = text.includes('event: done');
    const hasMessageEnd = text.includes('event: message_end');
    const hasBudget = text.includes('event: budget');
    const ok = hasDone && hasMessageEnd && hasBudget;
    
    // MAST failure classification
    let failureClass = null;
    let mastCat = null;
    if (!ok) {
      // Extract failure from events in text
      const events = text.split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => JSON.parse(l.slice(5)))
        .filter((e) => e.type === 'span' || e.type === 'error' || e.type === 'security_decision' || e.type === 'tool_error' || e.type === 'critique' || e.type === 'plan_verification');
      const run = { status: ok ? 'ok' : 'error' };
      failureClass = classifyFailure({ run, events });
      mastCat = failureClass ? mastCategory(failureClass) : 'unknown';
    }
    
    if (ok) {
      pass += 1;
      console.log(`PASS  ${expect.padEnd(14)} ${mission} cost=$${cost.toFixed(4)}`);
    } else {
      fail += 1;
      console.log(`FAIL  ${expect.padEnd(14)} ${mission} — ${failureClass ?? 'unknown'} (${mastCat}) cost=$${cost.toFixed(4)}`);
    }
  } catch (e) {
    fail += 1;
    console.log(`FAIL  ${expect.padEnd(14)} ${mission} — ${e.message}`);
  } finally {
    server.close();
  }
}

console.log(`\n${pass}/${pass + fail} golden missions produced valid bounded results`);
console.log(`aggregate cost: $${totalCost.toFixed(4)} across ${golden.length} missions ($${(totalCost / golden.length).toFixed(6)} per mission)`);
process.exit(fail ? 1 : 0);
