import test from 'node:test';
import assert from 'node:assert/strict';
import { runTool, toolsForRole, listToolsForRole } from '../lib/tools.mjs';

test('calculator basic', async () => {
  assert.equal(await runTool('calculator', { expression: '2+2' }), 4);
  assert.equal(await runTool('calculator', { expression: '(2+3)*4' }), 20);
  assert.equal(await runTool('calculator', { expression: '-5 + 3' }), -2);
});
test('calculator rejects malformed', async () => {
  await assert.rejects(() => runTool('calculator', { expression: '2+' }), /unexpected|end/);
});
test('unknown tool throws', async () => {
  await assert.rejects(() => runTool('nope', {}), /unknown tool/);
});

test('tool-ownership: builder cannot execute dispatch', async () => {
  await assert.rejects(() => runTool('dispatch', {}, {}, { role: 'builder' }), /tool_not_in_registry: dispatch/);
  await assert.rejects(() => runTool('dispatch', {}, {}, { role: 'worker' }), /tool_not_in_registry: dispatch/);
});

test('tool-ownership: planner registry includes dispatch, builder registry does not', () => {
  const builder = toolsForRole('builder');
  const planner = toolsForRole('planner');
  assert.equal(builder.dispatch, undefined);
  assert.ok(planner.dispatch);
  assert.ok(builder.calculator);
  const builderNames = listToolsForRole('builder').map((t) => t.name);
  const plannerNames = listToolsForRole('planner').map((t) => t.name);
  assert.ok(!builderNames.includes('dispatch'));
  assert.ok(plannerNames.includes('dispatch'));
});