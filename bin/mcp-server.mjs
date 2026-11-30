#!/usr/bin/env node
// Minimal MCP server over stdio (JSON-RPC 2.0, newline-delimited).
// Exposes the village tool registry to MCP hosts (Claude Code, Codex, Cursor…)
// without any npm dependency. Inspired by ffmpeg-skill's MCP surface: a small
// core tool list, every tool callable by name.
//
// Usage: node bin/mcp-server.mjs            (VILLAGE_VIDEO=1 to include video tools)
import { createInterface } from 'node:readline';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../lib/store.mjs';
import { runTool, listTools } from '../lib/tools.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const SERVER_INFO = { name: 'agent-village', version: '3.1.0' };

const store = new Store(join(HERE, 'data', 'state.json'));
await store.load();

const ctx = { store, user: 'mcp', memory: null };

function schemaFor(tool) {
  return { type: 'object', properties: {}, additionalProperties: true, description: `${tool.risk} tool: ${tool.description}` };
}

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: SERVER_INFO } };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') {
    const tools = listTools().map((t) => ({ name: t.name, description: t.description, inputSchema: schemaFor(t) }));
    return { jsonrpc: '2.0', id, result: { tools } };
  }
  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments ?? {};
    try {
      const out = await runTool(name, args, ctx);
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(out) }] } };
    } catch (e) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: e.message }], isError: true } };
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const text = line.trim();
  if (!text) return;
  let msg;
  try { msg = JSON.parse(text); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); return; }
  try {
    const res = await handle(msg);
    if (res) process.stdout.write(JSON.stringify(res) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32603, message: e.message } }) + '\n');
  }
});
