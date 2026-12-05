import test from 'node:test';
import assert from 'node:assert/strict';
import { runTool } from '../lib/tools.mjs';

test('dept integration: pipeline execution must succeed cleanly', async () => {
  const result = await runTool('calculator', { expression: '2+2' });
  assert.equal(result, 4, 'pipeline execution must succeed cleanly');
});

test('dept integration: head department must match arith-head', async () => {
  const result = await runTool('calculator', { expression: '(2+3)*4' });
  assert.equal(result, 20, 'head department must match arith-head');
});
