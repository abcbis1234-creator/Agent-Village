import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOrg } from '../lib/dept/org.mjs';
import { DepartmentHead } from '../lib/dept/head.mjs';
import { runWorker } from '../lib/dept/worker.mjs';
import { King } from '../lib/dept/king.mjs';
import { distill, serializeHandoff } from '../lib/dept/distill.mjs';

const contract = { tools: ['calculator'], maxToolCalls: 50, minConfidenceWithoutEvidence: 0.6, risk: 'safe' };
const prov = { runId: 'r', spanId: 's', model: 'm', provider: 'p' };

test('branching factor enforced at 10', () => {
  const depts = Array.from({ length: 11 }, (_, i) => ({ id: `d${i}`, toolSet: [], heads: [] }));
  assert.throws(() => buildOrg({ departments: depts }), /exceeds branching factor 10/);
});

test('empty org rejected', () => {
  assert.throws(() => buildOrg({ departments: [] }), /at least one department/);
});

test('authority only narrows', () => {
  const org = { departments: [{ id: 'd', toolSet: ['calculator'],
    heads: [{ id: 'h', toolSet: ['calculator', 'sd_generate'], workerTypes: ['x'] }] }] };
  assert.throws(() => buildOrg(org), /declares tools not held by department/);
});

test('head cannot have more than 10 worker types', () => {
  const org = { departments: [{ id: 'd', toolSet: ['calculator'],
    heads: [{ id: 'h', toolSet: ['calculator'], workerTypes: Array.from({ length: 11 }, (_, i) => `t${i}`) }] }] };
  assert.throws(() => buildOrg(org), /worker types; max 10/);
});

test('worker cannot hold dispatch', async () => {
  await assert.rejects(
    () => runWorker({ tuple: { model: 'm', task: { maxContextTokens: 100 }, tools: ['dispatch'], context: { tokenEstimate: 10 } }, pipeline: async () => ({}) }),
    /structural capability/
  );
});

test('worker cannot hold spawn_worker', async () => {
  await assert.rejects(
    () => runWorker({ tuple: { model: 'm', task: { maxContextTokens: 100 }, tools: ['spawn_worker'], context: { tokenEstimate: 10 } }, pipeline: async () => ({}) }),
    /structural capability/
  );
});

test('worker context cap enforced', async () => {
  await assert.rejects(
    () => runWorker({ tuple: { model: 'm', task: { maxContextTokens: 100 }, tools: ['calculator'], context: { tokenEstimate: 500 } }, pipeline: async () => ({}) }),
    /exceeds cap/
  );
});

test('maker-checker rejects ungrounded high-confidence claim', () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['calc'] });
  const state = distill({
    roleId: 'h:calc',
    rawOutput: { claims: [{ text: 'the answer is 42', confidence: 0.9, evidence: [] }] },
    toolResults: [], budget: { tokens: 10, toolCalls: 1, wallMs: 5 }, provenance: prov,
  });
  const v = h.check(state, { contract });
  assert.equal(v.pass, false);
  assert.match(v.errors.join(' '), /no evidence/);
});

test('maker-checker accepts grounded claim', () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['calc'] });
  const state = distill({
    roleId: 'h:calc',
    rawOutput: { claims: [{ text: 'the answer is 42', confidence: 0.9, evidence: ['calculator returned 42'] }] },
    toolResults: [], budget: { tokens: 10, toolCalls: 1, wallMs: 5 }, provenance: prov,
  });
  assert.equal(h.check(state, { contract }).pass, true);
});

test('maker-checker rejects unknown fields and missing fields', () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['calc'] });
  const state = distill({
    roleId: 'h:calc',
    rawOutput: { claims: [] },
    toolResults: [], budget: { tokens: 10, toolCalls: 1, wallMs: 5 }, provenance: prov,
  });
  state.bogus = 1;
  const v = h.check(state, { contract });
  assert.equal(v.pass, false);
  assert.ok(v.errors.some((e) => e.includes('unknown field bogus')));
});

test('fault-aware router demotes a failing worker type', () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['a', 'b'] });
  for (let i = 0; i < 20; i++) h.recordHeartbeat('a', { ok: false, kind: 'invalid' });
  for (let i = 0; i < 20; i++) h.recordHeartbeat('b', { ok: true, kind: 'ok' });
  const ranked = h.candidates();
  assert.equal(ranked[0].workerType, 'b');
  assert.ok(ranked[0].health > ranked[1].health);
});

test('new worker type starts neutral (0.5)', () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['a', 'b'] });
  assert.equal(h.healthScore('a'), 0.5);
  assert.equal(h.healthScore('b'), 0.5);
});

test('invalid poisons harder than timeout', () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['a', 'b'] });
  h.recordHeartbeat('a', { ok: false, kind: 'timeout' });
  h.recordHeartbeat('b', { ok: false, kind: 'invalid' });
  assert.ok(h.healthScore('b') < h.healthScore('a'));
});

test('handoff is bounded and never a transcript', () => {
  const big = 'x'.repeat(50_000);
  const state = distill({
    roleId: 'r',
    rawOutput: { claims: Array.from({ length: 100 }, () => ({ text: big, confidence: 0.5, evidence: [] })) },
    toolResults: [], budget: { tokens: 1, toolCalls: 1, wallMs: 1 }, provenance: prov,
  });
  const h = serializeHandoff(state, { budgetTokens: 1200 });
  assert.ok(JSON.stringify(h).length / 4 <= 1400);
  assert.ok(h.claims.length < 100);
  assert.ok(!h._truncated || h.claims.length === 1);
});

test('king throttles at 85%, trips at 100%', () => {
  const k = new King({ budgetMaxUsd: 10 });
  assert.equal(k.recordSpend(8.5).action, 'throttle_background');
  assert.equal(k.recordSpend(1.5).action, 'halt');
  assert.equal(k.tripped, true);
});

test('king approval requires meaning and approver (21 CFR §11.50)', () => {
  const k = new King({ budgetMaxUsd: 10 });
  assert.throws(() => k.approve({ requestId: 'r', artifactHash: 'h', approver: 'alice' }), /meaning/);
  assert.throws(() => k.approve({ requestId: 'r', artifactHash: 'h', meaning: 'release' }), /approver/);
  const rec = k.approve({ requestId: 'r', artifactHash: 'h', meaning: 'release artifact', approver: 'alice' });
  assert.equal(rec.approver, 'alice');
  assert.equal(rec.meaning, 'release artifact');
  assert.ok(rec.decidedAt);
});

test('king escalates non-singleton conformal set', () => {
  const k = new King({ budgetMaxUsd: 10 });
  assert.equal(k.shouldEscalate({ conformalSetSize: 2 }).escalate, true);
  assert.equal(k.shouldEscalate({ conformalSetSize: 1 }).escalate, false);
});

test('king escalates artifact release', () => {
  const k = new King({ budgetMaxUsd: 10 });
  assert.equal(k.shouldEscalate({ releasesArtifact: true }).escalate, true);
  assert.equal(k.shouldEscalate({ releasesArtifact: false }).escalate, false);
});

test('worker is garbage-collected: active returns to 0', async () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['calc'] });
  await h.spawnAndRun({
    workerType: 'calc', task: {}, contract, tools: ['calculator'],
    runPipeline: async () => ({ output: { claims: [] }, toolResults: [], provenance: prov }),
    signal: new AbortController().signal,
  });
  assert.equal(h.active, 0);
});

test('concurrency limit enforced', async () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['calc'], maxConcurrentWorkers: 1 });
  let release;
  const gate = new Promise((r) => { release = r; });
  const p = h.spawnAndRun({
    workerType: 'calc', task: {}, contract, tools: ['calculator'],
    runPipeline: async () => { await gate; return { output: { claims: [] }, toolResults: [], provenance: prov }; },
    signal: new AbortController().signal,
  });
  await assert.rejects(
    () => h.spawnAndRun({
      workerType: 'calc', task: {}, contract, tools: ['calculator'],
      runPipeline: async () => ({ output: { claims: [] }, toolResults: [], provenance: prov }),
      signal: new AbortController().signal,
    }),
    /concurrency limit/
  );
  release();
  await p;
  assert.equal(h.active, 0);
});

test('worker requested tool outside head authority rejected', async () => {
  const h = new DepartmentHead({ id: 'h', toolSet: ['calculator'], workerTypes: ['calc'] });
  await assert.rejects(
    () => h.spawnAndRun({
      workerType: 'calc', task: {}, contract, tools: ['calculator', 'sd_generate'],
      runPipeline: async () => ({ output: { claims: [] }, toolResults: [], provenance: prov }),
      signal: new AbortController().signal,
    }),
    /outside head authority/
  );
});
