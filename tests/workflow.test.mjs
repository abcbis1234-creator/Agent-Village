import test from 'node:test';
import assert from 'node:assert/strict';
import { Workflow, normalizeNodeResult, summarizeOutput } from '../lib/workflow.mjs';

test('normalizeNodeResult wraps raw output with summary', () => {
  const r = normalizeNodeResult({ foo: 'bar' });
  assert.deepEqual(r.output, { foo: 'bar' });
  assert.equal(r.output_summary, JSON.stringify({ foo: 'bar' }));
});

test('normalizeNodeResult preserves existing output_summary shape', () => {
  const r = normalizeNodeResult({ output: 'full', output_summary: 'short', extra: 1 });
  assert.equal(r.output, 'full');
  assert.equal(r.output_summary, 'short');
  assert.equal(r.extra, 1);
});

test('summarizeOutput caps long output', () => {
  const long = 'x'.repeat(3000);
  const s = summarizeOutput(long, 100);
  assert.ok(s.length < 140);
  assert.match(s, /truncated/);
});

test('workflow passes summary view to downstream nodes', async () => {
  const seen = [];
  const wf = new Workflow({
    name: 't',
    nodes: [
      { id: 'a', run: async () => ({ output: 'A'.repeat(5000), output_summary: 'A-short' }) },
      { id: 'b', run: async ({ results }) => { seen.push(results.get('a')); return 'b-out'; } },
    ],
    edges: [{ from: 'a', to: 'b' }],
  });
  const out = await wf.run();
  assert.deepEqual(seen, ['A-short']);
  assert.equal(out.a.output_summary, 'A-short');
  assert.equal(out.b.output, 'b-out');
  assert.equal(out.b.output_summary, 'b-out');
});

test('workflow normalizes legacy raw node return', async () => {
  const wf = new Workflow({
    name: 't',
    nodes: [{ id: 'a', run: async () => 42 }],
  });
  const out = await wf.run();
  assert.deepEqual(out.a, { output: 42, output_summary: '42' });
});
