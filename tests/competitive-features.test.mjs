import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chatStream, resetBreakers } from '../lib/llm.mjs';
import { loadSkills, selectSkills } from '../lib/skills.mjs';
import { Archivist } from '../lib/archivist.mjs';
import { Store } from '../lib/store.mjs';

async function collect(gen) {
  const out = [];
  for await (const chunk of gen) out.push(chunk);
  return out;
}

async function withHttp(handler, fn) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('gemini provider streams text from native SSE', async () => {
  resetBreakers();
  const saved = { base: process.env.GEMINI_BASE, key: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL };
  let requestBody = null;
  await withHttp((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      requestBody = JSON.parse(raw);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hello ' }, { text: 'gemini' }] } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '!' }] }, finishReason: 'STOP' }] })}\n\n`);
      res.end();
    });
  }, async (base) => {
    process.env.GEMINI_BASE = base;
    process.env.GEMINI_API_KEY = 'test-key';
    process.env.GEMINI_MODEL = 'gemini-test';
    const chunks = await collect(chatStream({
      provider: 'gemini', system: 's', messages: [{ role: 'user', content: 'hi' }], temperature: 0,
      jsonSchema: { type: 'object', properties: { answer: { type: 'string' } } },
    }));
    assert.equal(chunks.map((c) => c.delta).join(''), 'hello gemini!');
    assert.equal(chunks[chunks.length - 1].done, true);
    assert.equal(requestBody.generationConfig.responseMimeType, 'application/json');
    assert.equal(requestBody.generationConfig.responseSchema.type, 'object');
    assert.equal(requestBody.generationConfig.temperature, 0);
  });
  if (saved.base === undefined) delete process.env.GEMINI_BASE; else process.env.GEMINI_BASE = saved.base;
  if (saved.key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = saved.key;
  if (saved.model === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = saved.model;
  resetBreakers();
});

test('deepseek provider streams reasoning and answer content', async () => {
  resetBreakers();
  const saved = { base: process.env.DEEPSEEK_BASE, key: process.env.DEEPSEEK_API_KEY, model: process.env.DEEPSEEK_MODEL };
  let requestBody = null;
  await withHttp((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      requestBody = JSON.parse(raw);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'thinking' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'answer' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  }, async (base) => {
    process.env.DEEPSEEK_BASE = base;
    process.env.DEEPSEEK_API_KEY = 'test-key';
    process.env.DEEPSEEK_MODEL = 'deepseek-test';
    const chunks = await collect(chatStream({ provider: 'deepseek', system: 's', messages: [{ role: 'user', content: 'hi' }], reasoningEffort: 'high' }));
    assert.equal(chunks.filter((c) => c.reasoning).map((c) => c.reasoning).join(''), 'thinking');
    assert.equal(chunks.map((c) => c.delta).join(''), 'answer');
    assert.equal(requestBody.reasoning_effort, 'high');
  });
  if (saved.base === undefined) delete process.env.DEEPSEEK_BASE; else process.env.DEEPSEEK_BASE = saved.base;
  if (saved.key === undefined) delete process.env.DEEPSEEK_API_KEY; else process.env.DEEPSEEK_API_KEY = saved.key;
  if (saved.model === undefined) delete process.env.DEEPSEEK_MODEL; else process.env.DEEPSEEK_MODEL = saved.model;
  resetBreakers();
});

test('filesystem skills load and rank against a task', async () => {
  const skills = await loadSkills();
  assert.ok(skills.length >= 4);
  assert.ok(skills.some((skill) => skill.id === 'security-review'));
  const selected = selectSkills('review this pull request for security injection', skills, 2);
  assert.ok(selected.length >= 1);
  assert.ok(selected.some((skill) => skill.id === 'security-review' || skill.id === 'code-review'));
});

test('memory management supports list, update, export, and forget', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-memory-'));
  try {
    const store = new Store(join(dir, 'state.json'));
    await store.load();
    const archivist = new Archivist(store);
    const memory = await archivist.record({ text: 'the vault is under the oak tree', user: 'alice', importance: 2 });
    const updated = await archivist.update(memory.id, { text: 'the vault moved to the library', importance: 5 }, { user: 'alice' });
    assert.equal(updated.text, 'the vault moved to the library');
    assert.equal(updated.importance, 5);
    assert.equal(archivist.list({ user: 'alice' })[0].text, 'the vault moved to the library');
    assert.equal(archivist.exportMemory({ user: 'alice' }).memories.length, 1);
    assert.equal(await archivist.forget(memory.id, { user: 'alice' }), true);
    assert.equal(archivist.list({ user: 'alice' }).length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('conversation fork clones messages and enforces ownership', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-fork-'));
  try {
    const store = new Store(join(dir, 'state.json'));
    await store.load();
    const conversation = await store.createConversation({ agentId: 'planner', title: 'Base', user: 'alice' });
    await store.appendMessage(conversation.id, { role: 'user', content: 'hello' });
    const fork = await store.forkConversation(conversation.id, { user: 'alice' });
    assert.notEqual(fork.id, conversation.id);
    assert.equal(fork.parentId, conversation.id);
    assert.equal(fork.messages.length, 1);
    await assert.rejects(() => store.forkConversation(conversation.id, { user: 'bob' }), /forbidden/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
