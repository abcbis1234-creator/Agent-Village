#!/usr/bin/env node
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { createHash } from 'node:crypto';
import {
  loadGenerations, loadGeneration, saveGenerations, acceptGeneration,
  decideGeneration, verifyProvenanceChain, generationSummary,
} from '../lib/evolution/generation.mjs';
import { Store } from '../lib/store.mjs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.AGENT_VILLAGE_URL ?? 'http://127.0.0.1:3000';
const TOKEN = process.env.VILLAGE_API_TOKEN;
const USER = process.env.VILLAGE_USER ?? 'anon';
const auth = (extra = {}) => { const h = { 'X-Village-User': USER, ...extra }; if (TOKEN) h.Authorization = `Bearer ${TOKEN}`; return h; };

// ---------- Generation (civilization compiler) commands ----------

async function cmdGenerationList() {
  const index = await loadGenerations();
  const summary = generationSummary(index);
  console.log(`Generations: ${summary.total}`);
  for (const g of summary.generations) {
    console.log(`  ${g.id.slice(4)}  ${g.status.padEnd(10)}  ${new Date(g.createdAt).toISOString().slice(0, 16)}  parent=${g.parentGeneration ? g.parentGeneration.slice(4) : '-'}`);
  }
  console.log(`by status: ${JSON.stringify(summary.byStatus)}`);
}

async function cmdGenerationShow(id) {
  const gen = await loadGeneration(id);
  if (!gen) { console.error(`generation not found: ${id}`); process.exit(1); }
  console.log(`=== Generation ${gen.id} ===`);
  console.log(`status:   ${gen.status}`);
  console.log(`created:  ${gen.createdAt}`);
  console.log(`parent:   ${gen.parentGeneration ?? 'none (genesis)'}`);
  console.log(`hypothesis: ${gen.hypothesis}`);
  console.log(`repro hash: ${gen.reproducibilityHash}`);
  console.log(`provenance: seq=${gen.provenanceAnchor?.seq} hash=${gen.provenanceAnchor?.hash?.slice(0, 12)}... prev=${gen.provenanceAnchor?.prevHash?.slice(0, 12)}...`);
  console.log(`\n--- Lockfile ---`);
  console.log(JSON.stringify(gen.lockfile, null, 2));
  console.log(`\n--- Regression Report ---`);
  console.log(JSON.stringify(gen.regressionReport, null, 2));
  console.log(`\n--- Ablation Evidence ---`);
  console.log(JSON.stringify(gen.ablationEvidence, null, 2));
}

async function cmdGenerationVerify() {
  const dir = await mkdtemp(join(tmpdir(), 'av-verify-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  const result = await verifyProvenanceChain(store);
  console.log(`provenance chain: ${result.ok ? 'OK' : 'BROKEN'} (count=${result.count})`);
  if (!result.ok) {
    console.error(`broken at: ${result.brokenAt} — ${result.reason}`);
    process.exit(1);
  }
}

async function cmdGenerationRegress(id) {
  const gen = await loadGeneration(id);
  if (!gen) { console.error(`generation not found: ${id}`); process.exit(1); }
  console.log(`=== Regression Report: ${gen.id} ===`);
  console.log(`net delta:      ${gen.regressionReport?.netDelta ?? 'n/a'}`);
  console.log(`regression detected: ${gen.regressionReport?.regressionDetected ?? 'n/a'}`);
  console.log(`gained:         ${JSON.stringify(gen.regressionReport?.gained ?? [])}`);
  console.log(`lost:           ${JSON.stringify(gen.regressionReport?.lost ?? [])}`);
}

async function cmdGenerationAccept(id, { reviewer = 'anon', note = '' } = {}) {
  const ref = await acceptGeneration(id, { reviewer, note });
  console.log(`generation ${id} accepted (reviewer=${reviewer}, note="${note}")`);
}

async function cmdGenerationDecide(id, decision, { reviewer = 'anon', note = '' } = {}) {
  const ref = await decideGeneration(id, { decision, reviewer, note });
  console.log(`generation ${id} ${decision} (reviewer=${reviewer}, note="${note}")`);
}

const create = await fetch(`${BASE}/api/conversations`, { method: 'POST', headers: auth({ 'Content-Type': 'application/json' }), body: JSON.stringify({ agentId: 'planner' }) });
if (!create.ok) { console.error(`Could not create conversation (${create.status}). Is the server running?`); process.exit(1); }
const convo = await create.json();
console.log(`Conversation ${convo.id.slice(0, 8)}. Type "exit" to quit.\n`);

const rl = readline.createInterface({ input, output });
while (true) {
  const message = await rl.question('you> ');
  if (message.trim() === 'exit') break;
  if (!message.trim()) continue;
  const res = await fetch(`${BASE}/api/conversations/${convo.id}/chat`, { method: 'POST', headers: auth({ 'Content-Type': 'application/json' }), body: JSON.stringify({ message }) });
  if (!res.ok) { console.error(`HTTP ${res.status}`); continue; }
  for await (const { event, data } of sseLines(res)) {
    if (event === 'phase') process.stdout.write(`\x1b[2m[${data.phase}]\x1b[0m\n`);
    else if (event === 'memory_packet' && data.packet.length) process.stdout.write(`\x1b[2m  recalled ${data.packet.length}\x1b[0m\n`);
    else if (event === 'scout_report') process.stdout.write(`\x1b[2m  scout: ${data.intent} (${data.domain})\x1b[0m\n`);
    else if (event === 'planner_raw') process.stdout.write(`\x1b[2m  plan: ${data.steps.map((s) => s.tool).join(', ') || 'none'}\x1b[0m\n`);
    else if (event === 'security_decision') { const v = data.decision.verdict; const c = v === 'deny' ? 31 : v === 'require_approval' ? 33 : 32; process.stdout.write(`  \x1b[${c}m🔒 ${data.decision.tool}: ${v}\x1b[0m\n`); }
    else if (event === 'tool_result') process.stdout.write(`  \x1b[32m→ ${data.tool}: ${String(data.result).slice(0, 120)}\x1b[0m\n`);
    else if (event === 'tool_error') process.stdout.write(`  \x1b[31m✗ ${data.tool}: ${data.error}\x1b[0m\n`);
    else if (event === 'verification' && data.findings.length) process.stdout.write(`  \x1b[33m🛡️ ${data.severity}: ${data.findings.map((f) => f.kind).join(',')}\x1b[0m\n`);
    else if (event === 'message_start') process.stdout.write(`\x1b[35m${data.agentId}>\x1b[0m `);
    else if (event === 'chunk') process.stdout.write(data.content);
    else if (event === 'message_end') process.stdout.write('\n');
    else if (event === 'critique') process.stdout.write(`\x1b[2m  critic: ${data.verdict.overall} (${data.verdict.calibrated})\x1b[0m\n`);
    else if (event === 'budget') process.stdout.write(`\x1b[2m  budget: ${data.snapshot.used.tokens} tok, ${data.snapshot.elapsedMs}ms\x1b[0m\n`);
    else if (event === 'error') process.stderr.write(`\n[error ${data.where ?? ''}] ${data.message}\n`);
  }
  console.log();
}
rl.close();

// ---------- Argument routing: generation commands vs chat mode ----------

const [, , cmd, ...rest] = process.argv;

async function main() {
  switch (cmd) {
    case 'generation': {
      const sub = rest[0];
      switch (sub) {
        case 'list':
          await cmdGenerationList(); break;
        case 'show': await cmdGenerationShow(rest[1]); break;
        case 'verify': await cmdGenerationVerify(); break;
        case 'regress': await cmdGenerationRegress(rest[1]); break;
        case 'accept': await cmdGenerationAccept(rest[1], { reviewer: 'cli', note: 'accepted via CLI' }); break;
        case 'reject': await cmdGenerationDecide(rest[1], 'reject', { reviewer: 'cli', note: 'rejected via CLI' }); break;
        case 'rollback': await cmdGenerationDecide(rest[1], 'rollback', { reviewer: 'cli', note: 'rolled back via CLI' }); break;
        default:
          console.error('usage: av generation list|show <id>|verify|regress <id>|accept <id>|reject <id>|rollback <id>');
          process.exit(1);
      }
      break;
    }
    default:
      // Chat mode (existing behavior).
      const create = await fetch(`${BASE}/api/conversations`, { method: 'POST', headers: auth({ 'Content-Type': 'application/json' }), body: JSON.stringify({ agentId: 'planner' }) });
      if (!create.ok) { console.error(`Could not create conversation (${create.status}). Is the server running?`); process.exit(1); }
      const convo = await create.json();
      console.log(`Conversation ${convo.id.slice(0, 8)}. Type "exit" to quit.\n`);

      const rl = readline.createInterface({ input, output });
      while (true) {
        const message = await rl.question('you> ');
        if (message.trim() === 'exit') break;
        if (!message.trim()) continue;
        const res = await fetch(`${BASE}/api/conversations/${convo.id}/chat`, { method: 'POST', headers: auth({ 'Content-Type': 'application/json' }), body: JSON.stringify({ message }) });
        if (!res.ok) { console.error(`HTTP ${res.status}`); continue; }
        for await (const { event, data } of sseLines(res)) {
          if (event === 'phase') process.stdout.write(`\x1b[2m[${data.phase}]\x1b[0m\n`);
          else if (event === 'memory_packet' && data.packet.length) process.stdout.write(`\x1b[2m  recalled ${data.packet.length}\x1b[0m\n`);
          else if (event === 'scout_report') process.stdout.write(`\x1b[2m  scout: ${data.intent} (${data.domain})\x1b[0m\n`);
          else if (event === 'planner_raw') process.stdout.write(`\x1b[2m  plan: ${data.steps.map((s) => s.tool).join(', ') || 'none'}\x1b[0m\n`);
          else if (event === 'security_decision') { const v = data.decision.verdict; const c = v === 'deny' ? 31 : v === 'require_approval' ? 33 : 32; process.stdout.write(`  \x1b[${c}m🔒 ${data.decision.tool}: ${v}\x1b[0m\n`); }
          else if (event === 'tool_result') process.stdout.write(`  \x1b[32m→ ${data.tool}: ${String(data.result).slice(0, 120)}\x1b[0m\n`);
          else if (event === 'tool_error') process.stdout.write(`  \x1b[31m✗ ${data.tool}: ${data.error}\x1b[0m\n`);
          else if (event === 'verification' && data.findings.length) process.stdout.write(`  \x1b[33m🛡️ ${data.severity}: ${data.findings.map((f) => f.kind).join(',')}\x1b[0m\n`);
          else if (event === 'message_start') process.stdout.write(`\x1b[35m${data.agentId}>\x1b[0m `);
          else if (event === 'chunk') process.stdout.write(data.content);
          else if (event === 'message_end') process.stdout.write('\n');
          else if (event === 'critique') process.stdout.write(`\x1b[2m  critic: ${data.verdict.overall} (${data.verdict.calibrated})\x1b[0m\n`);
          else if (event === 'budget') process.stdout.write(`\x1b[2m  budget: ${data.snapshot.used.tokens} tok, ${data.snapshot.elapsedMs}ms\x1b[0m\n`);
          else if (event === 'error') process.stderr.write(`\n[error ${data.where ?? ''}] ${data.message}\n`);
        }
        console.log();
      }
      rl.close();
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });