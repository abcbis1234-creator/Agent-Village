const PROVIDERS = {
  openai: {
    kind: 'openai',
    base: () => process.env.OPENAI_BASE ?? 'https://api.openai.com/v1',
    key: () => process.env.OPENAI_API_KEY,
    model: () => process.env.OPENAI_MODEL ?? 'gpt-4o-mini',
  },
  ollama: {
    kind: 'ollama',
    base: () => process.env.OLLAMA_BASE ?? 'http://127.0.0.1:11434',
    key: () => null,
    model: () => process.env.OLLAMA_MODEL ?? 'llama3.2',
  },
  anthropic: {
    kind: 'anthropic',
    base: () => process.env.ANTHROPIC_BASE ?? 'https://api.anthropic.com/v1',
    key: () => process.env.ANTHROPIC_API_KEY,
    model: () => process.env.ANTHROPIC_MODEL ?? 'claude-3-5-haiku-latest',
  },
  mock: { kind: 'mock' },
};

function unsafeProviderHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === 'metadata.google.internal' || host === 'instance-data.ec2.internal') return true;
  if (host.includes(':')) return host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd');
  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = octets;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

const PROBE_CACHE = new Map();
const PROBE_TTL_MS = 300_000;

function configuredProviders(env = process.env) {
  const providers = { ...PROVIDERS };
  const raw = env.VILLAGE_OPENAI_COMPAT_PROVIDERS;
  if (!raw) return providers;
  if (raw.length > 256_000) { console.warn('[providers] ignoring oversized VILLAGE_OPENAI_COMPAT_PROVIDERS'); return providers; }
  let entries;
  try { entries = JSON.parse(raw); } catch { console.warn('[providers] ignoring malformed VILLAGE_OPENAI_COMPAT_PROVIDERS'); return providers; }
  if (!Array.isArray(entries) || entries.length > 200) { console.warn('[providers] ignoring oversized provider registry'); return providers; }
  for (const [index, entry] of entries.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { console.warn(`[providers] skipping invalid provider entry ${index}`); continue; }
    const id = String(entry.id ?? '');
    const base = String(entry.base ?? '');
    const model = String(entry.model ?? '');
    const apiKeyEnv = String(entry.apiKeyEnv ?? '');
    if (!/^[a-z][a-z0-9_-]{1,48}$/i.test(id) || providers[id]) { console.warn(`[providers] skipping invalid provider id at entry ${index}`); continue; }
    let parsed;
    try { parsed = new URL(base); } catch { console.warn(`[providers] skipping invalid provider URL: ${id}`); continue; }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || unsafeProviderHost(parsed.hostname)) { console.warn(`[providers] skipping unsafe provider URL: ${id}`); continue; }
    if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(apiKeyEnv) || !model || model.length > 240) { console.warn(`[providers] skipping invalid provider metadata: ${id}`); continue; }
    providers[id] = { kind: 'openai-compatible', base: () => base.replace(/\/$/, ''), key: () => env[apiKeyEnv], model: () => model };
  }
  return providers;
}

// Per-provider circuit breaker (ported in spirit from llm-fallback-router).
// closed → normal; open → instant skip; half_open → one probe at a time.
export class CircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold ?? 0.5;
    this.windowMs = options.windowMs ?? 30_000;
    this.cooldownMs = options.cooldownMs ?? 15_000;
    this.halfOpenSuccesses = options.halfOpenSuccesses ?? 2;
    this.minimumRequests = options.minimumRequests ?? 5;
    this.maxSamples = options.maxSamples ?? 256;
    this.now = options.now ?? Date.now;
    this.outcomes = [];
    this._state = 'closed';
    this.openedAt = 0;
    this.halfOpenOk = 0;
    this.halfOpenInFlight = 0;
  }

  current() {
    if (this._state === 'open' && this.now() - this.openedAt >= this.cooldownMs) {
      this._state = 'half_open';
      this.halfOpenOk = 0;
      this.halfOpenInFlight = 0;
    }
    return this._state;
  }

  canRequest() {
    const s = this.current();
    if (s === 'open') return false;
    if (s === 'half_open') {
      if (this.halfOpenInFlight > 0) return false;
      this.halfOpenInFlight += 1;
      return true;
    }
    return true;
  }

  onSuccess() {
    this._record(true);
    if (this._state === 'half_open') {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
      this.halfOpenOk += 1;
      if (this.halfOpenOk >= this.halfOpenSuccesses) this._close();
    }
  }

  onFailure() {
    this._record(false);
    if (this._state === 'half_open') { this._trip(); return; }
    if (this._state === 'closed' && this.failureRate() >= this.failureThreshold) this._trip();
  }

  failureRate() {
    this._prune();
    if (this.outcomes.length < this.minimumRequests) return 0;
    return this.outcomes.reduce((n, o) => n + (o.ok ? 0 : 1), 0) / this.outcomes.length;
  }

  _record(ok) { this.outcomes.push({ t: this.now(), ok }); this._prune(); }

  _prune() {
    const cutoff = this.now() - this.windowMs;
    let i = 0;
    while (i < this.outcomes.length && this.outcomes[i].t < cutoff) i += 1;
    const overflow = this.outcomes.length - i - this.maxSamples;
    if (overflow > 0) i += overflow;
    if (i > 0) this.outcomes.splice(0, i);
  }

  _trip() { this._state = 'open'; this.openedAt = this.now(); this.halfOpenInFlight = 0; }
  _close() { this._state = 'closed'; this.outcomes = []; this.halfOpenOk = 0; this.halfOpenInFlight = 0; }
  // Release a half-open probe slot when a request is cancelled before it can
  // succeed or fail (AbortError / consumer stopped early).
  onAbort() {
    if (this._state === 'half_open') this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
  }
  snapshot() { return { state: this.current(), failureRate: Number(this.failureRate().toFixed(3)), samples: this.outcomes.length }; }
}

const BREAKERS = new Map();
export function breakerFor(id) {
  if (!BREAKERS.has(id)) BREAKERS.set(id, new CircuitBreaker());
  return BREAKERS.get(id);
}
export function resetBreakers() { BREAKERS.clear(); PROBE_CACHE.clear(); }
export function providerHealth() {
  return Object.fromEntries([...BREAKERS.entries()].map(([id, b]) => [id, b.snapshot()]));
}

export function listProviders({ env = process.env } = {}) {
  return Object.fromEntries(Object.entries(configuredProviders(env)).map(([id, p]) => [id, {
    id,
    // `configured` means "actually usable": a key for cloud providers, an explicit
    // OLLAMA_BASE for Ollama. Mock is always available.
    configured: p.kind === 'mock' ? true : (id === 'ollama' ? Boolean(env.OLLAMA_BASE) : Boolean(p.key?.())),
    model: p.model?.() ?? null,
    hasKey: p.kind === 'mock' ? false : Boolean(p.key?.()),
  }]));
}

export function defaultProvider() {
  const providers = configuredProviders();
  const explicit = process.env.VILLAGE_PROVIDER;
  if (explicit && providers[explicit]) return explicit;
  for (const [id, p] of Object.entries(providers)) {
    if (id !== 'mock' && p.kind !== 'mock' && p.key?.()) return id;
  }
  return 'mock';
}

// Ordered failover chain for a given primary provider. The primary is always
// first; then every other *configured* provider (cloud with a key, Ollama with
// an explicit OLLAMA_BASE). `mock` is appended only when requested so callers
// that never want silent live fallback (tests, security L2) can opt out. This
// is the single source of truth for failover order across the orchestrator,
// scout, critic, archivist, and security reviewer.
export function providerChain(primary, { includeMock = false } = {}) {
  const chain = [];
  if (primary) chain.push(primary);
  for (const [id, p] of Object.entries(listProviders())) {
    if (id === primary || id === 'mock') continue;
    if (p.configured || (id === 'ollama' && process.env.OLLAMA_BASE)) chain.push(id);
  }
  if (includeMock && !chain.includes('mock')) chain.push('mock');
  return chain;
}

function mockResponse({ system, messages }) {
  const last = String(messages[messages.length - 1]?.content ?? '');
  if (/return only json/i.test(system) || /only.*json/i.test(system)) {
    if (/scout/i.test(system)) return '{"intent":"general","domain":"general","ambiguities":[],"suggestedTools":[]}';
    if (/planner/i.test(system)) {
      const m = last.match(/[-\d\s().+*/]{3,}/g)?.find((c) => /\d/.test(c) && /[+\-*/]/.test(c));
      if (m) return JSON.stringify({ steps: [{ tool: 'calculator', args: { expression: m.trim() } }] });
      return '{"steps":[]}';
    }
    if (/falsification/i.test(system)) return '{"fatal":false,"finding":"none found","evidence":"","confidence":0.75}';
    if (/caller verification/i.test(system)) return '{"satisfies":true,"gaps":[],"confidence":0.75}';
    if (/steelman/i.test(system)) return '{"counterCase":"no strong counter","counterSucceeds":false,"confidence":0.75}';
    return '{"steps":[]}';
  }
  if (/archivist/i.test(system) && /synthesize/i.test(last)) {
    return '{"beliefs":[]}';
  }
  return `[mock] reviewed: "${last.slice(0, 160)}"`;
}

async function* streamText(text, signal) {
  const chunks = text.match(/.{1,8}/g) ?? [];
  for (const c of chunks) { if (signal?.aborted) throw abortError(); yield { delta: c, done: false }; }
  if (signal?.aborted) throw abortError();
  yield { delta: '', done: true };
}

function abortError() { const e = new Error('operation aborted'); e.name = 'AbortError'; return e; }
function providerError(id, status) { const e = new Error(`${id} provider returned HTTP ${status}`); e.code = 'PROVIDER_HTTP_ERROR'; return e; }
function requestSignal(signal, timeoutMs = 120_000) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function* sseOpenAI(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let terminal = false;
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      if (!terminal) throw new Error('openai stream ended before [DONE]');
      return;
    }
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of raw.split('\n')) {
        if (!line.startsWith('data: ')) continue;
        const payload = line.slice(6).trim();
        if (payload === '[DONE]') { terminal = true; yield { delta: '', done: true }; return; }
        try {
          const json = JSON.parse(payload);
          const delta = json.choices?.[0]?.delta?.content;
          if (delta) yield { delta, done: false };
        } catch { throw new Error('openai malformed stream frame'); }
      }
    }
  }
}

async function* sseOllama(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let terminal = false;
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      if (buf.trim()) {
        try { const json = JSON.parse(buf); if (json.message?.content) yield { delta: json.message.content, done: false }; if (json.done) terminal = true; }
        catch { throw new Error('ollama malformed stream frame'); }
      }
      if (!terminal) throw new Error('ollama stream ended before done');
      return;
    }
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const json = JSON.parse(line);
        if (json.message?.content) yield { delta: json.message.content, done: false };
        if (json.done) { terminal = true; yield { delta: '', done: true }; return; }
      } catch { throw new Error('ollama malformed stream frame'); }
    }
  }
}

async function* sseAnthropic(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let terminal = false;
  while (true) {
    const { value, done } = await reader.read();
    if (done) { if (!terminal) throw new Error('anthropic stream ended before message_stop'); return; }
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = '';
      const data = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data.push(line.slice(6));
      }
      if (!data.length) continue;
      try {
        const json = JSON.parse(data.join('\n'));
        if (event === 'content_block_delta' && json.delta?.text) yield { delta: json.delta.text, done: false };
        if (event === 'message_stop') { terminal = true; yield { delta: '', done: true }; return; }
      } catch { throw new Error('anthropic malformed stream frame'); }
    }
  }
}

export async function* chatStream({ provider, model, system, messages, maxTokens = 512, signal }) {
  const id = provider ?? defaultProvider();
  const p = configuredProviders()[id];
  if (!p) throw new Error(`unknown provider: ${id}`);

  if (p.kind === 'mock') {
    yield* streamText(mockResponse({ system, messages }), signal);
    return;
  }

  const breaker = breakerFor(id);
  if (!breaker.canRequest()) {
    const err = new Error(`provider ${id} is unavailable (circuit open)`);
    err.code = 'PROVIDER_UNAVAILABLE';
    throw err;
  }

  try {
    if (p.kind === 'openai' || p.kind === 'openai-compatible') {
      const res = await fetch(`${p.base()}/chat/completions`, {
        method: 'POST', signal: requestSignal(signal),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key()}` },
        body: JSON.stringify({
          model: model ?? p.model(), stream: true, max_tokens: maxTokens,
          messages: [{ role: 'system', content: system }, ...messages],
        }),
      });
      if (!res.ok) throw providerError('openai', res.status);
      yield* sseOpenAI(res);
      breaker.onSuccess();
      return;
    }

    if (p.kind === 'ollama') {
      const res = await fetch(`${p.base()}/api/chat`, {
        method: 'POST', signal: requestSignal(signal),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model ?? p.model(), stream: true, options: { num_predict: maxTokens },
          messages: [{ role: 'system', content: system }, ...messages],
        }),
      });
      if (!res.ok) throw providerError('ollama', res.status);
      yield* sseOllama(res);
      breaker.onSuccess();
      return;
    }

    if (p.kind === 'anthropic') {
      const res = await fetch(`${p.base()}/messages`, {
        method: 'POST', signal: requestSignal(signal),
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': p.key(),
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: p.model(), stream: true, max_tokens: maxTokens, system,
          messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        }),
      });
      if (!res.ok) throw providerError('anthropic', res.status);
      yield* sseAnthropic(res);
      breaker.onSuccess();
      return;
    }

    throw new Error(`unhandled kind: ${p.kind}`);
  } catch (e) {
    if (e?.name !== 'AbortError') breaker.onFailure();
    throw e;
  } finally {
    breaker.onAbort();
  }
}

// Try a priority chain of providers. A provider that fails before emitting any
// text is skipped; a provider that already streamed partial output is rethrown
// (you cannot un-stream a half answer).
export async function* chatStreamWithFallback({ providers, ...options }) {
  const chain = Array.isArray(providers)
    ? providers.filter(Boolean)
    : [providers ?? options.provider ?? defaultProvider()];
  const errors = [];
  for (const id of chain) {
    if (options.signal?.aborted) throw abortError();
    let emitted = false;
    try {
      for await (const chunk of chatStream({ ...options, provider: id, model: options.modelByProvider?.[id] })) {
        if (chunk.delta) emitted = true;
        yield chunk;
      }
      return;
    } catch (e) {
      if (e?.name === 'AbortError' || options.signal?.aborted) throw e;
      errors.push(`${id}: ${String(e.message).slice(0, 160)}`);
      if (emitted) throw e;
    }
  }
  const err = new Error(`all providers failed: ${errors.join(' | ')}`);
  err.code = 'ALL_PROVIDERS_FAILED';
  throw err;
}

export async function probeProvider(id, timeoutMs = 3000) {
  const cached = PROBE_CACHE.get(id);
  if (cached && cached.expiresAt > Date.now()) return { ...cached.result, cached: true };
  const p = configuredProviders()[id];
  if (!p) { const result = { id, ok: false, error: 'unknown' }; PROBE_CACHE.set(id, { result, expiresAt: Date.now() + PROBE_TTL_MS }); return result; }
  if (p.kind === 'mock') { const result = { id, ok: true, kind: 'mock', latencyMs: 0 }; PROBE_CACHE.set(id, { result, expiresAt: Date.now() + PROBE_TTL_MS }); return result; }
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const headers = p.kind === 'anthropic' && p.key?.() ? { 'x-api-key': p.key(), 'anthropic-version': '2023-06-01' } : p.key?.() ? { Authorization: `Bearer ${p.key()}` } : {};
    const res = await fetch(p.base(), { signal: ac.signal, headers });
    const result = { id, ok: res.ok, status: res.status, latencyMs: Date.now() - t0, kind: p.kind };
    PROBE_CACHE.set(id, { result, expiresAt: Date.now() + PROBE_TTL_MS });
    return result;
  } catch (e) {
    const result = { id, ok: false, error: String(e.message).slice(0, 160), latencyMs: Date.now() - t0, kind: p.kind };
    PROBE_CACHE.set(id, { result, expiresAt: Date.now() + PROBE_TTL_MS });
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export async function probeAllProviders() {
  const ids = Object.keys(configuredProviders());
  const results = await Promise.all(ids.map((id) => probeProvider(id)));
  return Object.fromEntries(results.map((r) => [r.id, r]));
}
