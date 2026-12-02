import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';

import { publicAgents } from './lib/agents.mjs';
import { Store } from './lib/store.mjs';
import { orchestrate } from './lib/orchestrator.mjs';
import { createMetrics } from './lib/metrics.mjs';
import { VectorMemory } from './lib/memory.mjs';
import { Archivist } from './lib/archivist.mjs';
import { probeAllProviders, listProviders, defaultProvider, providerHealth, chatStream, chatStreamWithFallback, providerChain } from './lib/llm.mjs';
import { signExport } from './lib/signature.mjs';
import { SecurityReviewer } from './lib/security.mjs';
import { WantBoard } from './lib/wants.mjs';
import { GodMode } from './lib/godmode.mjs';
import { Chronicle } from './lib/chronicle.mjs';
import { Town } from './lib/town.mjs';
import { loadSkills, publicSkill } from './lib/skills.mjs';
import { redact, redactError } from './lib/redact.mjs';
import { route as routeModel, listAvailableModels } from './lib/routing/free-first.mjs';
import { agentCard } from './lib/protocol/agent-card.mjs';
import { toAgUiEvents, runStarted, runFinished, runError, sseFrame } from './lib/protocol/ag-ui.mjs';
import { listTools } from './lib/tools.mjs';
import { runEvolution, loadHarness, harnessSummary, reviewPatch, rollbackPatch } from './lib/evolution/gepa.mjs';
import { chainCircuitBreaker } from './lib/circuit-breaker.mjs';
import { runCanary, estimateRunCost, checkCeiling } from './lib/liveness.mjs';
import { loadExploration, explorationSummary } from './lib/evolution/exploration.mjs';

const VIDEO_ENABLED = process.env.VILLAGE_VIDEO === '1' || process.env.VILLAGE_VIDEO === 'true';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = resolve(join(HERE, 'public'));
const DATA_FILE = resolve(join(HERE, 'data', 'state.json'));
const HOST = process.env.HOST ?? '127.0.0.1';
const PORT = Number(process.env.PORT ?? 3000);
const MAX_BODY = 64 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 120;
const API_TOKEN = process.env.VILLAGE_API_TOKEN;
const REQUIRE_TOKEN = Boolean(API_TOKEN);

const MIME = new Map(Object.entries({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }));

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

function send(res, status, body, extra = {}, head = false) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''));
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Length': buf.length, ...extra });
  head ? res.end() : res.end(buf);
}
function sendJson(res, status, data, head = false) { send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' }, head); }

// SSE schema version (#75). Bump when the event contract changes.
const SSE_SCHEMA_VERSION = 1;

// Backpressure (#7): cap concurrent runs and SSE clients. Excess is shed with
// 503 + Retry-After rather than piling up.
const MAX_ACTIVE_RUNS = 32;

// Stable, machine-readable error codes (#77). Clients branch on `code`, not the
// human `error` string. Unknown statuses fall back to the status-derived code.
const ERROR_CODES = {
  400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED', 408: 'TIMEOUT', 409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE', 422: 'UNPROCESSABLE', 429: 'RATE_LIMITED',
  503: 'UNAVAILABLE', 500: 'INTERNAL',
};
function sendError(res, status, message, hint = undefined, head = false) {
  const body = { error: message, code: ERROR_CODES[status] ?? `HTTP_${status}` };
  if (hint) body.hint = hint;
  sendJson(res, status, body, head);
}

// Idempotency (#8): dedupe side-effecting requests by client-supplied key.
// A repeated Idempotency-Key returns the stored response instead of re-running.
const idempotency = new Map(); // key -> { status, body, ts }
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
function idempotencyGet(key) {
  const e = idempotency.get(key);
  if (!e) return null;
  if (Date.now() - e.ts > IDEMPOTENCY_TTL_MS) { idempotency.delete(key); return null; }
  return e;
}
function idempotencySet(key, status, body) { idempotency.set(key, { status, body, ts: Date.now() }); }
setInterval(() => { const now = Date.now(); for (const [k, e] of idempotency) if (now - e.ts > IDEMPOTENCY_TTL_MS) idempotency.delete(k); }, IDEMPOTENCY_TTL_MS).unref();

const buckets = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || now - b.start > RATE_WINDOW_MS) { buckets.set(ip, { start: now, count: 1 }); return false; }
  b.count += 1;
  return b.count > RATE_MAX;
}
setInterval(() => { const now = Date.now(); for (const [ip, b] of buckets) if (now - b.start > RATE_WINDOW_MS) buckets.delete(ip); }, RATE_WINDOW_MS).unref();

function checkToken(req, url) {
  if (!REQUIRE_TOKEN) return true;
  const hdr = req.headers['authorization'];
  const given = hdr?.startsWith('Bearer ') ? hdr.slice(7) : url.searchParams.get('token');
  if (!given) return false;
  const a = Buffer.from(given), b = Buffer.from(API_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}
const userOf = (req) => String(req.headers['x-village-user'] ?? 'anon');

async function readJson(req, limit = MAX_BODY) {
  const type = (req.headers['content-type'] ?? '').toLowerCase();
  if (!type.startsWith('application/json')) { const e = new Error('Unsupported Media Type'); e.status = 415; throw e; }
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) { const e = new Error('Payload Too Large'); e.status = 413; throw e; }
    chunks.push(c);
  }
  if (size === 0) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { const e = new Error('Invalid JSON'); e.status = 400; throw e; }
}

async function serveStatic(req, res, pathname) {
  const head = req.method === 'HEAD';
  let rel;
  try { rel = decodeURIComponent(pathname); }
  catch { return send(res, 400, 'Bad Request', { 'Content-Type': 'text/plain; charset=utf-8' }, head); }
  if (rel.includes('\0')) return send(res, 400, 'Bad Request', { 'Content-Type': 'text/plain; charset=utf-8' }, head);
  const relPath = rel === '/' ? '/index.html' : rel;
  const safe = normalize(relPath).replace(/^([/\\]|\.\.[/\\])+/, '');
  const filePath = resolve(join(PUBLIC_DIR, safe));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + sep)) return send(res, 404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' }, head);
  let info;
  try { info = await stat(filePath); } catch { info = null; }
  if (!info || !info.isFile()) return send(res, 404, 'Not Found', { 'Content-Type': 'text/plain; charset=utf-8' }, head);
  const data = await readFile(filePath);
  const type = MIME.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream';
  send(res, 200, data, { 'Content-Type': type }, head);
}

export function createApp({ store, metrics } = {}) {
  const _store = store ?? new Store(DATA_FILE);
  const _metrics = metrics ?? createMetrics();
  const _memory = new VectorMemory(_store);
  const _aborts = new Map();
  const _archivist = new Archivist(_store);
  const _security = new SecurityReviewer({ store: _store, provider: defaultProvider(), llm: { chatStream, chatStreamWithFallback, providerChain } });
  const _wants = new WantBoard(_store);
  const _god = new GodMode(_store);
  const _chronicle = new Chronicle(_store);
  const _town = new Town(_store);
  const ctx = { store: _store, metrics: _metrics, memory: _memory, aborts: _aborts, archivist: _archivist, security: _security, wants: _wants, god: _god, chronicle: _chronicle, town: _town, draining: false };

  // Graceful drain (#4): stop accepting new runs, abort in-flight runs (their
  // SSE handlers emit 'cancelled'/'interrupted' and close), then flush the
  // store. Returns a promise that resolves once all active runs have aborted.
  ctx.beginDrain = () => {
    ctx.draining = true;
    for (const ac of _aborts.values()) { try { ac.abort(); } catch { /* already gone */ } }
    return _store.flush?.() ?? Promise.resolve();
  };

  const server = createServer(async (req, res) => {
    const head = req.method === 'HEAD';
    const t0 = Date.now();
    _metrics.inc('requests');
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const ip = req.socket.remoteAddress ?? 'unknown';
      const isRun = req.method === 'POST' && /^\/api\/(conversations\/[^/]+\/chat|godmode|town\/tick)$/.test(url.pathname);
      // While draining, refuse new run-creating requests with 503 + Retry-After.
      if (ctx.draining && isRun) {
        res.setHeader('Retry-After', '5');
        return sendError(res, 503, 'server is draining; retry later', 'retry after the server restarts', head);
      }
      // Backpressure (#7): shed new runs when the concurrency cap is reached.
      if (isRun && ctx.aborts.size >= MAX_ACTIVE_RUNS) {
        res.setHeader('Retry-After', '2');
        return sendError(res, 503, 'too many active runs', 'retry shortly', head);
      }
      if (url.pathname.startsWith('/api/') && rateLimited(ip)) return sendError(res, 429, 'Too Many Requests', 'slow down', head);
      if (url.pathname.startsWith('/api/') && !checkToken(req, url)) return sendError(res, 401, 'Unauthorized', 'provide a valid VILLAGE_API_TOKEN', head);
      const handled = await route(req, res, url, ctx);
      if (handled) { _metrics.observeLatency(Date.now() - t0); return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'Method Not Allowed', undefined, head);
      await serveStatic(req, res, url.pathname);
      _metrics.observeLatency(Date.now() - t0);
    } catch (err) {
      _metrics.inc('errors');
      const status = Number.isInteger(err?.status) ? err.status : 500;
      // Redact secrets from logged and returned errors (#11).
      if (status >= 500) console.error('[server]', redactError(err));
      if (!res.headersSent) sendError(res, status, status === 500 ? 'Internal Server Error' : redact(err.message), undefined, head);
      else res.destroy();
    }
  });

  return { server, store: _store, metrics: _metrics, ctx };
}

async function route(req, res, url, ctx) {
  const method = req.method;
  const parts = url.pathname.split('/').filter(Boolean);
  const user = userOf(req);

  // Protocol endpoints (A2A / AG-UI / agent card) are served outside /api.
  if (url.pathname === '/.well-known/agent-card.json' && method === 'GET') {
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http');
    const host = req.headers.host ?? `127.0.0.1:${PORT}`;
    sendJson(res, 200, agentCard({ baseUrl: `${proto}://${host}`, videoEnabled: VIDEO_ENABLED }));
    return true;
  }
  if (url.pathname === '/a2a' && method === 'POST') {
    if (!checkToken(req, url)) return sendError(res, 401, 'Unauthorized', 'provide a valid VILLAGE_API_TOKEN', false), true;
    await handleA2A(req, res, ctx, user); return true;
  }
  if (url.pathname === '/ag-ui/run' && method === 'POST') {
    if (!checkToken(req, url)) return sendError(res, 401, 'Unauthorized', 'provide a valid VILLAGE_API_TOKEN', false), true;
    await handleAgUi(req, res, ctx, user); return true;
  }

  if (parts[0] !== 'api') return false;

  if (parts.length === 2 && parts[1] === 'health' && method === 'GET') { sendJson(res, 200, { ok: true }); return true; }
  // Liveness (#9): process is up. Always 200 if the event loop is responding.
  if (parts.length === 2 && parts[1] === 'healthz' && method === 'GET') { sendJson(res, 200, { status: 'ok' }); return true; }
  // Readiness (#9): store loaded + write path OK + providers probed.
  if (parts.length === 2 && parts[1] === 'readyz' && method === 'GET') {
    const checks = { store: 'ok', write: 'ok', providers: 'ok' };
    let ok = true;
    try { await ctx.store.flush?.(); } catch { checks.write = 'fail'; ok = false; }
    if (process.env.VILLAGE_OFFLINE === '1' || process.env.VILLAGE_OFFLINE === 'true') {
      checks.providers = 'offline (mock)';
    } else {
      try { const p = await probeAllProviders(); if (p && typeof p === 'object') checks.providers = 'ok'; }
      catch { checks.providers = 'degraded'; }
    }
    if (ctx.draining) { checks.draining = true; ok = false; }
    sendJson(res, ok ? 200 : 503, { status: ok ? 'ready' : 'not_ready', checks });
    return true;
  }
  if (parts.length === 2 && parts[1] === 'metrics' && method === 'GET') { sendJson(res, 200, ctx.metrics.snapshot()); return true; }
  if (parts.length === 2 && parts[1] === 'providers' && method === 'GET') { sendJson(res, 200, { providers: listProviders(), default: defaultProvider() }); return true; }
  if (parts.length === 3 && parts[1] === 'providers' && parts[2] === 'health' && method === 'GET') { sendJson(res, 200, { ...(await probeAllProviders()), breakers: providerHealth() }); return true; }
  if (parts.length === 2 && parts[1] === 'agents' && method === 'GET') { sendJson(res, 200, { agents: publicAgents() }); return true; }
  // Risk-aware model routing (#40): pick a cost/complexity tier for a task.
  if (parts.length === 2 && parts[1] === 'route' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.message !== 'string' || !body.message.trim()) return sendError(res, 422, 'message required');
    sendJson(res, 200, routeModel({ message: body.message, context: body.context ?? {} }));
    return true;
  }
  if (parts.length === 2 && parts[1] === 'route' && method === 'GET') { sendJson(res, 200, { models: listAvailableModels() }); return true; }
  if (parts.length === 2 && parts[1] === 'tools' && method === 'GET') { sendJson(res, 200, { tools: listTools(), video: VIDEO_ENABLED }); return true; }
  if (parts.length === 2 && parts[1] === 'skills' && method === 'GET') {
    const skills = await loadSkills();
    sendJson(res, 200, { skills: skills.map(publicSkill) }); return true;
  }
  if (parts.length === 3 && parts[1] === 'skills' && method === 'GET') {
    const skill = (await loadSkills()).find((s) => s.id === parts[2] || s.name === parts[2]);
    if (!skill) return sendError(res, 404, 'skill not found');
    sendJson(res, 200, { ...publicSkill(skill), body: skill.body }); return true;
  }

  // Creative video extension (#video), mounted only when VILLAGE_VIDEO=1.
  if (parts[1] === 'video') {
    if (!VIDEO_ENABLED) { sendError(res, 404, 'video extension disabled', 'start with VILLAGE_VIDEO=1'); return true; }
    await handleVideo(req, res, url, ctx, user);
    return true;
  }

  if (parts.length === 2 && parts[1] === 'conversations') {
    if (method === 'GET') { sendJson(res, 200, { conversations: ctx.store.listConversations(user) }); return true; }
    if (method === 'POST') {
      const body = await readJson(req);
      const c = await ctx.store.createConversation({ agentId: body.agentId ?? 'planner', title: body.title, user, provider: body.provider });
      sendJson(res, 201, c); return true;
    }
  }
  if (parts.length === 3 && parts[1] === 'conversations' && method === 'GET') {
    const c = ctx.store.getConversation(parts[2]);
    if (!c) return sendJson(res, 404, { error: 'not found' });
    if (c.user !== user) return sendJson(res, 403, { error: 'forbidden' });
    sendJson(res, 200, c); return true;
  }
  if (parts.length === 4 && parts[1] === 'conversations' && parts[3] === 'fork' && method === 'POST') {
    const conversation = ctx.store.getConversation(parts[2]);
    if (!conversation) return sendError(res, 404, 'conversation not found');
    if (conversation.user !== user) return sendError(res, 403, 'forbidden');
    sendJson(res, 201, await ctx.store.forkConversation(parts[2], { user }));
    return true;
  }
  if (parts.length === 4 && parts[1] === 'conversations' && parts[3] === 'chat' && method === 'POST') {
    await handleChat(req, res, parts[2], ctx, user); return true;
  }

  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'cancel' && method === 'POST') {
    const ac = ctx.aborts.get(parts[2]);
    if (!ac) return sendJson(res, 404, { error: 'not tracked' });
    ctx.metrics.inc('cancels');
    ac.abort();
    sendJson(res, 200, { cancelled: true }); return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'events' && method === 'GET') {
    const run = ctx.store.getRun(parts[2]);
    if (!run) return sendJson(res, 404, { error: 'not found' });
    sendJson(res, 200, { run, events: ctx.store.listEvents(parts[2]) }); return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'orchestration' && method === 'GET') {
    const run = ctx.store.getRun(parts[2]);
    if (!run) return sendJson(res, 404, { error: 'not found' });
    if (run.user && run.user !== user) return sendJson(res, 403, { error: 'forbidden' });
    const events = ctx.store.listEvents(parts[2]);
    const score = [...events].reverse().find((e) => e.type === 'orchestration_score');
    const telemetry = [...events].reverse().find((e) => e.type === 'telemetry_summary');
    sendJson(res, 200, {
      runId: parts[2],
      orchestrationScore: score ?? null,
      telemetry: telemetry?.telemetry ?? null,
    });
    return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'resume' && method === 'POST') {
    await handleResume(req, res, parts[2], ctx, user); return true;
  }
  if (parts.length === 4 && parts[1] === 'runs' && parts[3] === 'export' && method === 'GET') {
    const run = ctx.store.getRun(parts[2]);
    if (!run) return sendError(res, 404, 'not found');
    const conv = ctx.store.getConversation(run.conversationId);
    // Redact secrets from the export body before signing (#11/#20). The
    // signature covers the redacted content so it stays verifiable.
    const safe = redact({ run, conversation: conv, events: ctx.store.listEvents(parts[2]) });
    const signed = signExport(safe);
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="run-${parts[2]}.json"` });
    res.end(JSON.stringify(signed, null, 2));
    return true;
  }

  if (parts.length === 2 && parts[1] === 'memory' && method === 'GET') {
    sendJson(res, 200, { memories: ctx.archivist.list({ user }) });
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'export' && method === 'GET') {
    const body = JSON.stringify(ctx.archivist.exportMemory({ user }), null, 2);
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="agent-village-memory.json"' });
    res.end(body);
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && (method === 'PATCH' || method === 'DELETE')) {
    const id = parts[2];
    if (method === 'DELETE') {
      const removed = await ctx.archivist.forget(id, { user });
      if (!removed) return sendError(res, 404, 'memory not found');
      sendJson(res, 200, { deleted: true, id });
      return true;
    }
    const body = await readJson(req);
    try {
      sendJson(res, 200, await ctx.archivist.update(id, body, { user }));
    } catch (e) {
      sendError(res, e.code === 'UNSAFE_MEMORY' ? 422 : 404, e.message);
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'retrieve' && method === 'GET') {
    const archivist = new Archivist(ctx.store);
    const q = url.searchParams.get('q') ?? '';
    const results = archivist.retrieve(q, { user });
    sendJson(res, 200, { results: results.map((r) => ({ id: r.memory.id, type: r.memory.type ?? 'episodic', text: r.memory.text, score: Number(r.score.toFixed(3)), relevance: Number(r.relevance.toFixed(3)), recency: Number(r.recency.toFixed(3)), importance: r.memory.importance, provenance: r.memory.provenance ?? [] })) });
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'consolidate' && method === 'POST') {
    const archivist = new Archivist(ctx.store);
    sendJson(res, 200, await archivist.consolidate({ user }));
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'reflect' && method === 'POST') {
    const provider = defaultProvider();
    try {
      const result = await ctx.archivist.reflect({ user, llm: { chatStream, chatStreamWithFallback, providerChain }, provider });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 200, { skipped: true, reason: err.message });
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'memory' && parts[2] === 'stats' && method === 'GET') {
    sendJson(res, 200, ctx.archivist.stats());
    return true;
  }

  /* --- town: wants board --- */
  if (parts.length === 2 && parts[1] === 'wants' && method === 'GET') {
    const status = url.searchParams.get('status') ?? 'open';
    sendJson(res, 200, { wants: ctx.wants.list({ status }) });
    return true;
  }
  if (parts.length === 2 && parts[1] === 'wants' && method === 'POST') {
    const idemKey = req.headers['idempotency-key'];
    if (idemKey) { const c = idempotencyGet(idemKey); if (c) { sendJson(res, c.status, c.body); return true; } }
    const body = await readJson(req);
    try {
      const want = ctx.wants.post({ ...body, user });
      if (idemKey) idempotencySet(idemKey, 201, want);
      sendJson(res, 201, want);
    } catch (e) {
      sendError(res, 422, e.message);
    }
    return true;
  }
  if (parts.length === 4 && parts[1] === 'wants' && parts[3] === 'claim' && method === 'POST') {
    try {
      sendJson(res, 200, ctx.wants.claim(parts[2], { by: 'citizen' }));
    } catch (e) {
      sendJson(res, 409, { error: e.message });
    }
    return true;
  }
  if (parts.length === 4 && parts[1] === 'wants' && parts[3] === 'fulfill' && method === 'POST') {
    const body = await readJson(req);
    try {
      sendJson(res, 200, ctx.wants.fulfill(parts[2], { by: body.agent ?? 'citizen', result: body.result ?? '' }));
    } catch (e) {
      sendJson(res, 409, { error: e.message });
    }
    return true;
  }
  if (parts.length === 4 && parts[1] === 'wants' && parts[3] === 'cancel' && method === 'POST') {
    try {
      sendJson(res, 200, ctx.wants.cancel(parts[2], { user }));
    } catch (e) {
      sendJson(res, 409, { error: e.message });
    }
    return true;
  }

  /* --- town: god mode + world events --- */
  if (parts.length === 2 && parts[1] === 'godmode' && method === 'POST') {
    const idemKey = req.headers['idempotency-key'];
    if (idemKey) { const c = idempotencyGet(idemKey); if (c) { sendJson(res, c.status, c.body); return true; } }
    const body = await readJson(req);
    try {
      const result = ctx.god.act({ ...body, user });
      if (idemKey) idempotencySet(idemKey, 201, result);
      sendJson(res, 201, result);
    } catch (e) {
      sendError(res, 422, e.message);
    }
    return true;
  }
  if (parts.length === 3 && parts[1] === 'world' && parts[2] === 'events' && method === 'GET') {
    sendJson(res, 200, { events: ctx.god.list({ limit: 100 }) });
    return true;
  }
  if (parts.length === 3 && parts[1] === 'world' && parts[2] === 'stream' && method === 'GET') {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    let last = 0;
    const flush = () => {
      for (const e of ctx.store.data.world ?? []) {
        if (e.ts > last) {
          try { res.write(`event: world_event\ndata: ${JSON.stringify(e)}\n\n`); } catch { return; }
          last = e.ts;
        }
      }
    };
    flush();
    const timer = setInterval(flush, 2000);
    req.on('close', () => clearInterval(timer));
    return true;
  }

  /* --- town: chronicle, stats, tick --- */
  if (parts.length === 2 && parts[1] === 'chronicle' && method === 'GET') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/markdown; charset=utf-8' });
    res.end(ctx.chronicle.build({ user }));
    return true;
  }
  if (parts.length === 3 && parts[1] === 'town' && parts[2] === 'stats' && method === 'GET') {
    sendJson(res, 200, ctx.town.stats());
    return true;
  }
  if (parts.length === 3 && parts[1] === 'town' && parts[2] === 'tick' && method === 'POST') {
    const idemKey = req.headers['idempotency-key'];
    if (idemKey) { const c = idempotencyGet(idemKey); if (c) { sendJson(res, c.status, c.body); return true; } }
    const result = ctx.town.tick({ user });
    if (idemKey) idempotencySet(idemKey, 200, result);
    sendJson(res, 200, result);
    return true;
  }

  /* --- city evolution: GEPA harness patches (review-gated) + exploration graph --- */
  if (parts.length >= 3 && parts[1] === 'city' && parts[2] === 'evolve') {
    if (parts.length === 3 && method === 'GET') {
      sendJson(res, 200, harnessSummary(await loadHarness()));
      return true;
    }
    if (parts.length === 4 && parts[3] === 'exploration' && method === 'GET') {
      sendJson(res, 200, explorationSummary(await loadExploration()));
      return true;
    }
    if (parts.length === 3 && method === 'POST') {
      const body = await readJson(req);
      const result = await runEvolution({ store: ctx.store, provider: body.provider ?? defaultProvider(), limit: body.limit ?? 20 });
      sendJson(res, result.status === 'pending_review' ? 202 : 200, result);
      return true;
    }
    if (parts.length === 5 && parts[4] === 'review' && method === 'POST') {
      const body = await readJson(req);
      try {
        const patch = await reviewPatch(parts[3], { decision: body.decision, reviewer: body.reviewer ?? user, note: body.note ?? '' });
        sendJson(res, 200, patch);
      } catch (e) { sendJson(res, 409, { error: e.message }); }
      return true;
    }
    if (parts.length === 5 && parts[4] === 'rollback' && method === 'POST') {
      const body = await readJson(req);
      try {
        const patch = await rollbackPatch(parts[3], { reviewer: body.reviewer ?? user, note: body.note ?? '' });
        sendJson(res, 200, patch);
      } catch (e) { sendJson(res, 409, { error: e.message }); }
      return true;
    }
  }

  if (parts.length === 2 && parts[1] === 'knowledge') {
    if (method === 'GET') {
      const q = url.searchParams.get('q') ?? '';
      if (!q) return sendJson(res, 200, { all: ctx.store.listMemories(user) });
      sendJson(res, 200, { results: ctx.memory.search(q, { k: 10, user }) }); return true;
    }
    if (method === 'POST') {
      const body = await readJson(req);
      if (typeof body.text !== 'string' || !body.text.trim()) return sendJson(res, 422, { error: 'text required' });
      const m = await ctx.memory.add(body.text.trim(), body.tags ?? [], user);
      sendJson(res, 201, m); return true;
    }
  }

  if (parts.length === 2 && parts[1] === 'feedback' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.text !== 'string' || !body.text.trim()) return sendJson(res, 422, { error: 'text required' });
    const m = await ctx.memory.add(`[feedback] ${body.text.trim()}`, body.tags ?? [], user);
    sendJson(res, 201, m); return true;
  }

  // Liveness proxy + pre-run cost estimate (Law C2, C3)
  if (parts.length === 2 && parts[1] === 'health' && method === 'GET') {
    const canary = await runCanary({ provider: 'mock' });
    sendJson(res, canary.ok ? 200 : 503, { ok: canary.ok, canary });
    return true;
  }
  if (parts.length === 2 && parts[1] === 'estimate' && method === 'POST') {
    const body = await readJson(req);
    const estimate = estimateRunCost({ model: body.model, estimatedInputTokens: body.inputTokens, estimatedOutputTokens: body.outputTokens, estimatedToolCalls: body.toolCalls });
    const ceiling = checkCeiling(estimate.estimatedUSD, body.ceilingUSD ?? 1.00);
    sendJson(res, 200, { estimate, ceiling });
    return true;
  }

  sendError(res, 404, 'not found');
  return true;
}

async function handleChat(req, res, conversationId, ctx, user) {
  const conversation = ctx.store.getConversation(conversationId);
  if (!conversation) return sendError(res, 404, 'conversation not found');
  if (conversation.user !== user) return sendError(res, 403, 'forbidden');

  // Idempotency (#8): a reused Idempotency-Key must not trigger a second run.
  // Chat is a stream, so we refuse the duplicate with 409 + the original run id.
  const idemKey = req.headers['idempotency-key'];
  if (idemKey) {
    const c = idempotencyGet(idemKey);
    if (c) return sendError(res, 409, 'duplicate request (idempotency key already used)', `original run: ${c.body?.runId ?? 'unknown'}`);
  }

  const body = await readJson(req);
  if (typeof body.message !== 'string' || !body.message.trim()) return sendError(res, 422, 'message required');

  ctx.metrics.inc('chats');
  await ctx.store.appendMessage(conversationId, { role: 'user', content: body.message });

  const provider = body.provider ?? conversation.provider ?? defaultProvider();
  const run = ctx.store.createRun({ conversationId, provider, user });
  if (idemKey) idempotencySet(idemKey, 200, { runId: run.id, status: 'streaming' });
  await streamRun(req, res, { ctx, user, conversationId, runId: run.id, message: body.message, provider, resume: false });
}

// Resume (#1): continue an interrupted/failed run from its last completed
// checkpoint. Reuses the run id and conversation; skips phases that already
// checkpointed (so side-effecting tools never re-run) and re-emits their
// cached outputs as events.
async function handleResume(req, res, runId, ctx, user) {
  const run = ctx.store.getRun(runId);
  if (!run) return sendJson(res, 404, { error: 'run not found' });
  const conversation = ctx.store.getConversation(run.conversationId);
  if (!conversation) return sendJson(res, 404, { error: 'conversation not found' });
  if (run.user && run.user !== user) return sendJson(res, 403, { error: 'forbidden' });
  if (run.status === 'running') return sendJson(res, 409, { error: 'run is still in progress' });

  // Recover the original request from the conversation's last user message.
  const lastUser = [...conversation.messages].reverse().find((m) => m.role === 'user');
  if (!lastUser?.content) return sendJson(res, 422, { error: 'no user message to resume' });

  ctx.metrics.inc('chats');
  // Reset the run to running; prior events/checkpoints are preserved.
  run.status = 'running';
  await ctx.store.save();
  await streamRun(req, res, { ctx, user, conversationId: run.conversationId, runId, message: lastUser.content, provider: run.provider ?? defaultProvider(), resume: true });
}

// Shared SSE streaming for a run (new or resumed). Wires the abort controller,
// pumps orchestrate() events to the client, and finalizes run status.
async function streamRun(req, res, { ctx, user, conversationId, runId, message, provider, resume }) {
  const ac = new AbortController();
  ctx.aborts.set(runId, ac);

  res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'X-Run-Id': runId, 'X-SSE-Schema': String(SSE_SCHEMA_VERSION) });

  let closed = false;
  req.on('close', () => { closed = true; });
  // Per-client backpressure budget (~256 KiB). When writableLength exceeds this,
  // we drop non-critical events or error out the run stream.
  let budget = 256 * 1024;
  let budgetTimer = null;
  const BUDGET_TIMEOUT = 3_000; // ms to wait for drain before dropping
  // SSE event IDs (#3): each event carries a monotonic `id:` so a reconnecting
  // client can send Last-Event-ID and receive only the events it missed.
  let seq = 0;
  const emit = async (event, data, { critical = false } = {}) => {
    if (closed) return;
    seq += 1;
    const payload = { ...data, _seq: seq };
    const frame = `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    if (!res.write(frame)) {
      // Backpressure: body buffer full. Await drain with a timeout before
      // dropping non-critical events to avoid OOM.
      if (!budgetTimer) {
        budgetTimer = setTimeout(() => {
          budgetTimer = null;
          budget = 256 * 1024; // reset after timeout
        }, BUDGET_TIMEOUT);
        await once(res, 'drain');
        budgetTimer = null;
        budget = 256 * 1024;
      } else {
        await once(res, 'drain');
        budget = 256 * 1024;
      }
      // After drain, re-attempt. If still fails and not critical, drop silently.
      if (!res.write(frame)) {
        if (!critical) {
          return; // drop non-critical frame silently
        }
        try { res.end(); } catch {}
        closed = true;
        return;
      }
    }
    // Track budget: each ~300-byte event consumes from the per-client budget.
    // In a single-connection deployment we approximate by resetting after drain.
    const estBytes = Buffer.byteLength(frame, 'utf8');
    budget -= estBytes;
    if (budget < 0) budget = 0;
  };
  await emit('run_id', { runId, schemaVersion: SSE_SCHEMA_VERSION });

  // Per-chain circuit breaker + doom-loop detection (Law C1)
  const cbCheck = chainCircuitBreaker.check(conversationId, 0.05); // conservative estimate
  if (!cbCheck.ok) {
    await emit('circuit_breaker', cbCheck);
    await ctx.store.finishRun(runId, { status: 'halted', error: `circuit breaker: ${cbCheck.reason}` });
    try { res.end(); } catch {}
    return;
  }

  // Replay missed events on reconnect (#3). The store already has every event
  // with its seq; a client that reconnects with Last-Event-ID gets the gap.
  const lastEventId = Number(req.headers['last-event-id']);
  if (Number.isInteger(lastEventId) && lastEventId > 0) {
    for (const e of ctx.store.listEvents(runId)) {
      if (e.seq > lastEventId) {
        try { await emit(e.type, e); } catch { closed = true; break; }
      }
    }
  }

  // Heartbeat comment frame to keep idle proxies from reaping the socket.
  const HEARTBEAT_INTERVAL = 15_000; // 15s
  const hbTimer = setInterval(() => {
    if (!closed && !res.writableEnded) {
      try { res.write(':\n\n'); } catch { /* ignore */ }
    }
  }, HEARTBEAT_INTERVAL);
  hbTimer.unref();

  try {
    for await (const evt of orchestrate({ message, provider, user, store: ctx.store, conversationId, runId, signal: ac.signal, resume })) {
      await emit(evt.type, evt);
      if (evt.type === 'security_decision' && (evt.decision.verdict === 'deny')) ctx.metrics.inc('securityDenials');
      if (evt.type === 'critique' && evt.verdict.overall === 'reject') ctx.metrics.inc('criticRejects');
      if (evt.type === 'message_end') await ctx.store.appendMessage(conversationId, { role: 'agent', agentId: evt.agentId, content: evt.content });
    }
    await ctx.store.finishRun(runId, { status: 'ok' });
  } catch (err) {
    if (err.name === 'AbortError') {
      const status = ctx.draining ? 'interrupted' : 'cancelled';
      await ctx.store.finishRun(runId, { status });
      await emit(status === 'interrupted' ? 'interrupted' : 'cancelled', { runId, status });
    }
    else { console.error('[chat]', err); await ctx.store.finishRun(runId, { status: 'error', error: err.message }); await emit('error', { message: err.message }); }
  } finally {
    ctx.aborts.delete(runId);
    clearInterval(hbTimer);
    if (!closed) { try { res.end(); } catch {} }
  }
}

const SSE_HEADERS = { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' };

function partsText(parts) {
  if (!Array.isArray(parts)) return '';
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n').trim();
}

async function newRun(ctx, user, title) {
  const conversation = await ctx.store.createConversation({ agentId: 'village', title, user });
  const run = ctx.store.createRun({ conversationId: conversation.id, provider: defaultProvider(), user });
  return { conversation, run };
}

// A2A: JSON-RPC 2.0 over HTTP. Supports message/send, message/stream (SSE),
// tasks/get, and tasks/cancel. Task artifacts are the pipeline's final answer.
async function handleA2A(req, res, ctx, user) {
  const body = await readJson(req);
  const id = body?.id ?? null;
  const method = body?.method;
  const ok = (result) => sendJson(res, 200, { jsonrpc: '2.0', id, result });
  const fail = (code, message) => sendJson(res, 200, { jsonrpc: '2.0', id, error: { code, message } });

  if (method === 'tasks/get') {
    const run = ctx.store.getRun(body?.params?.id);
    if (!run) return fail(-32001, 'task not found');
    const state = run.status === 'ok' ? 'completed' : run.status === 'error' ? 'failed' : run.status === 'cancelled' ? 'canceled' : 'working';
    return ok({ kind: 'task', id: run.id, contextId: run.conversationId, status: { state } });
  }
  if (method === 'tasks/cancel') {
    const ac = ctx.aborts.get(body?.params?.id);
    if (ac) ac.abort();
    return ok({ kind: 'task', id: body?.params?.id, status: { state: 'canceled' } });
  }
  if (method !== 'message/send' && method !== 'message/stream') return fail(-32601, `method not found: ${method}`);

  const message = partsText(body?.params?.message?.parts);
  if (!message) return fail(-32602, 'message.parts[].text required');

  const { conversation, run } = await newRun(ctx, user, 'a2a');
  const ac = new AbortController();
  ctx.aborts.set(run.id, ac);

  if (method === 'message/send') {
    let final = '';
    try {
      for await (const evt of orchestrate({ message, provider: defaultProvider(), user, store: ctx.store, conversationId: conversation.id, runId: run.id, signal: ac.signal })) {
        if (evt.type === 'message_end') final = evt.content;
      }
      await ctx.store.finishRun(run.id, { status: 'ok' });
      ctx.aborts.delete(run.id);
      return ok({
        kind: 'task', id: run.id, contextId: conversation.id,
        status: { state: 'completed' },
        artifacts: [{ artifactId: `artifact-${run.id}`, parts: [{ kind: 'text', text: final }] }],
      });
    } catch (e) {
      await ctx.store.finishRun(run.id, { status: 'error', error: e.message });
      ctx.aborts.delete(run.id);
      return fail(-32603, e.message);
    }
  }

  res.writeHead(200, SSE_HEADERS);
  const write = (result) => { try { res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`); } catch { /* client gone */ } };
  write({ kind: 'task', id: run.id, contextId: conversation.id, status: { state: 'working' } });
  let final = '';
  try {
    for await (const evt of orchestrate({ message, provider: defaultProvider(), user, store: ctx.store, conversationId: conversation.id, runId: run.id, signal: ac.signal })) {
      if (evt.type === 'phase') write({ kind: 'status-update', taskId: run.id, final: false, status: { state: 'working', message: { role: 'agent', parts: [{ kind: 'text', text: `${evt.phase}:${evt.agentId ?? 'agent'}` }] } } });
      if (evt.type === 'message_end') final = evt.content;
    }
    await ctx.store.finishRun(run.id, { status: 'ok' });
    if (final) write({ kind: 'artifact-update', taskId: run.id, artifact: { artifactId: `artifact-${run.id}`, parts: [{ kind: 'text', text: final }] } });
    write({ kind: 'status-update', taskId: run.id, final: true, status: { state: 'completed' } });
  } catch (e) {
    await ctx.store.finishRun(run.id, { status: 'error', error: e.message });
    write({ kind: 'status-update', taskId: run.id, final: true, status: { state: 'failed', message: { role: 'agent', parts: [{ kind: 'text', text: e.message }] } } });
  } finally {
    ctx.aborts.delete(run.id);
    try { res.end(); } catch { /* closed */ }
  }
}

// AG-UI: one request in, one ordered stream of typed events out.
async function handleAgUi(req, res, ctx, user) {
  const body = await readJson(req);
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const lastUser = [...messages].reverse().find((m) => m?.role === 'user');
  const message = typeof body?.message === 'string' ? body.message : typeof lastUser?.content === 'string' ? lastUser.content : partsText(lastUser?.content);
  if (!message) return sendError(res, 422, 'message required');

  const { conversation, run } = await newRun(ctx, user, 'ag-ui');
  const threadId = body?.threadId ?? conversation.id;
  const ac = new AbortController();
  ctx.aborts.set(run.id, ac);
  res.writeHead(200, SSE_HEADERS);
  const send = (event) => { try { res.write(sseFrame(event)); } catch { /* closed */ } };

  send(runStarted(run.id, threadId));
  let messageId = `msg-${run.id}`;
  try {
    for await (const evt of orchestrate({ message, provider: defaultProvider(), user, store: ctx.store, conversationId: conversation.id, runId: run.id, signal: ac.signal })) {
      for (const e of toAgUiEvents(evt, { messageId })) send(e);
    }
    await ctx.store.finishRun(run.id, { status: 'ok' });
    send(runFinished(run.id, threadId));
  } catch (e) {
    await ctx.store.finishRun(run.id, { status: 'error', error: e.message });
    send(runError(e.message));
  } finally {
    ctx.aborts.delete(run.id);
    try { res.end(); } catch { /* closed */ }
  }
}

// Video studio routes. Enabled with VILLAGE_VIDEO=1; the core server and all
// other routes are unaffected when it is off.
async function handleVideo(req, res, url, ctx, user) {
  const method = req.method;
  const seg = url.pathname.split('/').filter(Boolean).slice(2);
  const projects = await import('./lib/video/projects.mjs');
  const sources = await import('./lib/video/sources.mjs');
  const pipeline = await import('./lib/video/pipeline.mjs');
  const render = await import('./lib/video/render.mjs');

  if (seg[0] === 'capabilities' && method === 'GET') {
    sendJson(res, 200, { ...render.renderCapabilities(), ffmpeg: await render.ffmpegAvailable(), sourcing: sources.sourcingPolicy() });
    return;
  }
  if (seg[0] === 'plan' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.message !== 'string' || !body.message.trim()) return sendError(res, 422, 'message required');
    const trendReferences = Array.isArray(body.trendReferences) ? body.trendReferences : [];
    const plan = pipeline.fallbackPlan({ message: body.message, durationMs: body.durationMs ?? 15000, styleBrief: body.styleBrief });
    const plannerPrompt = pipeline.buildVideoPlanPrompt({ message: body.message, durationMs: body.durationMs ?? 15000, platform: plan.platform, styleBrief: body.styleBrief, trendReferences });
    sendJson(res, 200, { plan, plannerPrompt, checklist: pipeline.renderChecklist(), ffmpeg: await render.ffmpegAvailable() });
    return;
  }
  if (seg[0] === 'storyboard' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.brief !== 'string' || !body.brief.trim()) return sendError(res, 422, 'brief required');
    const storyboard = await import('./lib/video/storyboard.mjs');
    const sb = storyboard.buildStoryboard({ brief: body.brief, arc: body.arc, durationMs: body.durationMs ?? 15000, platform: body.platform ?? 'tiktok' });
    const plannerPrompt = storyboard.buildStoryboardPrompt({ brief: body.brief, arc: sb.arc, durationMs: body.durationMs ?? 15000, platform: body.platform ?? 'tiktok', trendReferences: Array.isArray(body.trendReferences) ? body.trendReferences : [] });
    return sendJson(res, 200, { storyboard: sb, plannerPrompt });
  }
  if (seg[0] === 'camera-moves' && method === 'GET') {
    const { movesByFeeling, listCameraMoves } = await import('./lib/video/camera.mjs');
    const feeling = url.searchParams.get('feeling');
    const moves = feeling ? movesByFeeling(feeling) : listCameraMoves();
    return sendJson(res, 200, { count: moves.length, moves });
  }
  if (seg[0] === 'captions' && method === 'POST') {
    const body = await readJson(req);
    const { buildCaptionSpec } = await import('./lib/video/captions.mjs');
    const spec = buildCaptionSpec({ words: Array.isArray(body.words) ? body.words : [], preset: body.preset ?? 'tiktok', platform: body.platform ?? 'tiktok', maxWordsPerCue: body.maxWordsPerCue ?? 3 });
    return sendJson(res, 200, { spec });
  }
  if (seg[0] === 'metadata' && method === 'POST') {
    const body = await readJson(req);
    const { buildMetadata } = await import('./lib/video/metadata.mjs');
    return sendJson(res, 200, buildMetadata({ title: body.title, topic: body.topic, platform: body.platform ?? 'tiktok', tags: Array.isArray(body.tags) ? body.tags : [] }));
  }
  if (seg[0] === 'brand-kit' && method === 'POST') {
    const body = await readJson(req);
    const { buildBrandKit } = await import('./lib/video/brand.mjs');
    return sendJson(res, 200, buildBrandKit({ logoUrl: body.logoUrl, handle: body.handle, endCardText: body.endCardText, outroDurationMs: body.outroDurationMs, position: body.position }));
  }
  if (seg[0] === 'director' && method === 'POST') {
    const body = await readJson(req);
    if (typeof body.brief !== 'string' || !body.brief.trim()) return sendError(res, 422, 'brief required');
    const director = await import('./lib/video/director.mjs');
    const pkg = director.runDirector({
      brief: body.brief,
      durationMs: body.durationMs ?? 15000,
      platform: body.platform ?? 'tiktok',
      arc: body.arc,
      referenceSheet: body.referenceSheet,
      captions: body.captions,
      musicMood: body.musicMood,
      brand: body.brand,
    });
    return sendJson(res, 200, pkg);
  }
  if (seg[0] === 'effects' && method === 'GET') {
    const { listEffects } = await import('./lib/video/effects.mjs');
    return sendJson(res, 200, { effects: listEffects() });
  }
  if (seg[0] === 'export-presets' && method === 'GET') {
    const { listExportPresets } = await import('./lib/video/export.mjs');
    return sendJson(res, 200, { presets: listExportPresets() });
  }
  if (seg[0] === 'audio-mix' && method === 'POST') {
    const body = await readJson(req);
    const { buildAudioMix } = await import('./lib/video/audio.mjs');
    return sendJson(res, 200, buildAudioMix({ tracks: Array.isArray(body.tracks) ? body.tracks : [], ducking: body.ducking ?? null, masterVolume: body.masterVolume ?? 1.0 }));
  }
  if (seg[0] === 'projects') {
    if (seg.length === 1 && method === 'GET') return sendJson(res, 200, { projects: projects.listProjects(ctx.store, user) });
    if (seg.length === 1 && method === 'POST') {
      const body = await readJson(req);
      const project = await projects.createProject(ctx.store, { user, title: body.title ?? 'Untitled edit', quality: body.quality ?? '1080p60' });
      return sendJson(res, 201, projects.projectSummary(project));
    }
    if (seg.length === 2 && method === 'GET') {
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      return sendJson(res, 200, { ...projects.projectSummary(project), timeline: project.timeline });
    }
    if (seg.length === 3 && seg[2] === 'assets' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      try { sources.assertLicensedUrl(body.src); } catch (e) { return sendError(res, 422, e.message); }
      const asset = await projects.addAssetToProject(ctx.store, project, body);
      return sendJson(res, 201, asset);
    }
    if (seg.length === 3 && seg[2] === 'edit-pack' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      if (typeof body.attribution !== 'string' || !body.attribution.trim()) return sendError(res, 422, 'attribution required for edit packs');
      let info;
      try { info = sources.assertEditPackUrl(body.src); } catch (e) { return sendError(res, 422, e.message); }
      if (info.attribution === 'required' && body.attribution.trim().length < 4) return sendError(res, 422, 'attribution must be substantive for this source');
      try {
        const asset = await projects.addAssetToProject(ctx.store, project, { kind: body.kind ?? 'video', src: body.src, license: `edit-pack (${info.source})`, attribution: body.attribution.trim(), durationMs: body.durationMs });
        asset.editPackSource = info.source;
        asset.attributionRequirement = info.attribution;
        await projects.saveProject(ctx.store, project);
        return sendJson(res, 201, asset);
      } catch (e) { return sendError(res, 422, e.message); }
    }
    if (seg.length === 3 && seg[2] === 'clips' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      try {
        const clip = await projects.addClipToProject(ctx.store, project, body);
        return sendJson(res, 201, clip);
      } catch (e) { return sendError(res, 422, e.message); }
    }
    if (seg.length === 3 && seg[2] === 'watermark' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      try {
        sources.assertWatermarkConsent({ consent: body.consent, consentId: body.consentId, sourceUrl: body.sourceUrl });
        const filter = sources.watermarkFilter({ mode: body.mode ?? 'delogo', box: body.box });
        const asset = await projects.addAssetToProject(ctx.store, project, { kind: 'video', src: body.sourceUrl, license: 'social-unverified', attribution: 'watermark-stripped source' });
        asset.watermarkFilter = filter;
        await projects.saveProject(ctx.store, project);
        await sources.recordWatermarkConsent(ctx.store, { user, sourceUrl: body.sourceUrl, consentId: body.consentId });
        return sendJson(res, 201, { assetId: asset.id, filter, disclaimer: 'You are responsible for copyright and platform terms.' });
      } catch (e) { return sendError(res, 422, e.message); }
    }
    if (seg.length === 3 && seg[2] === 'render' && method === 'POST') {
      const body = await readJson(req);
      const project = projects.getProject(ctx.store, seg[1], user);
      if (!project) return sendError(res, 404, 'project not found');
      const job = await projects.createJob(ctx.store, { projectId: project.id, user, kind: 'render' });
      await projects.updateJob(ctx.store, job.id, { status: 'running' });
      const root = fileURLToPath(new URL('media/renders/', import.meta.url));
      const target = resolve(root, body.outputPath ?? `${project.id}.mp4`);
      if (!target.startsWith(root)) {
        await projects.updateJob(ctx.store, job.id, { status: 'error', error: 'outputPath outside media/renders' });
        return sendError(res, 422, 'outputPath must stay inside media/renders');
      }
      try {
        const result = await render.renderTimeline(project.timeline, { outputPath: target });
        if (result.render === 'unsupported') {
          await projects.updateJob(ctx.store, job.id, { status: 'unsupported', result: { timeline: project.timeline } });
          return sendJson(res, 200, { jobId: job.id, render: 'unsupported', reason: result.reason, timeline: project.timeline });
        }
        const verify = await (await import('./lib/video/verify.mjs')).verifyRender(result.outputPath, project.timeline);
        await projects.updateJob(ctx.store, job.id, { status: 'done', percent: 100, result: { outputPath: result.outputPath, durationMs: result.durationMs, verification: verify } });
        return sendJson(res, 200, { jobId: job.id, render: 'ok', ...result, verification: verify });
      } catch (e) {
        await projects.updateJob(ctx.store, job.id, { status: 'error', error: e.message });
        return sendError(res, 500, e.message);
      }
    }
  }
  if (seg[0] === 'jobs' && seg.length === 2 && method === 'GET') {
    const job = projects.getJob(ctx.store, seg[1]);
    if (!job || (user && job.user !== user)) return sendError(res, 404, 'job not found');
    return sendJson(res, 200, job);
  }
  sendError(res, 404, 'not found');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { server, store, ctx } = createApp();
  await store.load();
  server.listen(PORT, HOST, () => console.log(`Agent Village v3 listening on http://${HOST}:${PORT}`));

  // Graceful shutdown (#4): stop accepting new runs, abort in-flight runs,
  // flush the store, then close. A hard timeout guarantees exit if drain hangs
  // (e.g. a stuck SSE client or a slow provider that ignores the abort).
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} received; draining`);
    const forceExit = setTimeout(() => { console.error('[server] drain timed out; forcing exit'); process.exit(1); }, 10_000);
    forceExit.unref();
    Promise.resolve()
      .then(() => ctx.beginDrain())
      .then(() => new Promise((r) => server.close(r)))
      .then(() => { clearTimeout(forceExit); console.log('[server] drained cleanly'); process.exit(0); })
      .catch((e) => { console.error('[server] drain error:', e); process.exit(1); });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}