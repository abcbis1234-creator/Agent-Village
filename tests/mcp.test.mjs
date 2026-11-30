import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function startServer() {
  const child = spawn(process.execPath, ['bin/mcp-server.mjs'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = createInterface({ input: child.stdout });
  const pending = new Map();
  rl.on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      const resolver = pending.get(msg.id);
      if (resolver) { pending.delete(msg.id); resolver(msg); }
    } catch { /* ignore non-JSON */ }
  });
  let nextId = 1;
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 5000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  return { child, request };
}

test('MCP server initializes and lists village tools', async () => {
  const { child, request } = startServer();
  try {
    const init = await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.serverInfo.name, 'agent-village');
    assert.ok(init.result.capabilities.tools);

    const list = await request('tools/list', {});
    const names = list.result.tools.map((t) => t.name);
    assert.ok(names.includes('calculator'));
    assert.ok(names.includes('recall'));

    const call = await request('tools/call', { name: 'calculator', arguments: { expression: '6*7' } });
    assert.equal(call.result.content[0].text, '42');
    assert.ok(!call.result.isError);

    const bad = await request('tools/call', { name: 'nope', arguments: {} });
    assert.equal(bad.result.isError, true);
  } finally {
    child.kill('SIGKILL');
  }
});
