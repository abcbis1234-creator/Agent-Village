import { embed, cosine, hybridScores } from './memory.mjs';
import { checkContent, CONTEXTS } from './security.mjs';
import { extractJson } from './json.mjs';

const TYPES = ['episodic', 'semantic', 'procedural', 'core'];

export class Archivist {
  constructor(store, opts = {}) {
    this.store = store;
    this.reflectionThreshold = opts.reflectionThreshold ?? 30; // Smallville importance_trigger_max
    this.decayHalfLifeDays = opts.decayHalfLifeDays ?? 30;
    this.maxMemories = opts.maxMemories ?? 5000;
    this._reflectionPressure = 0;
  }

  async record({ type = 'episodic', text, importance = 3, tags = [], user = 'anon', provenance = [], confidence = 1 }) {
    if (!TYPES.includes(type)) throw new Error(`unknown type: ${type}`);
    const clean = String(text ?? '').trim();
    if (!clean) throw new Error('text is required');

    // Memory-write guard: never persist secrets or invisible-unicode payloads.
    // `high` includes credential-shaped strings (password/api_key) that are not
    // as unambiguous as `critical` but still must not become durable memories.
    const guard = checkContent(clean, { context: CONTEXTS.MEMORY_WRITE });
    if (guard.severity === 'critical' || guard.severity === 'high') {
      const err = new Error('refusing to store unsafe content in memory');
      err.code = 'UNSAFE_MEMORY';
      err.status = 422;
      err.findings = guard.findings;
      throw err;
    }

    const vec = embed(clean);

    const existing = this.store.listMemories(user);
    for (const m of existing) {
      if (m.supersededBy) continue;
      if (m.type === type && cosine(vec, Float32Array.from(m.vec ?? [])) > 0.96) {
        // Idempotent: refresh recency and access count instead of duplicating.
        m.lastAccessedAt = Date.now();
        m.accessCount = (m.accessCount ?? 0) + 1;
        return m;
      }
    }

    const entry = {
      id: crypto.randomUUID(), type, text: clean,
      importance: clamp(importance, 1, 5), tags, user, provenance,
      createdAt: Date.now(), lastAccessedAt: Date.now(), accessCount: 0,
      confidence, supersededBy: null,
      vec: Array.from(vec, (x) => Math.round(x * 1e4) / 1e4),
    };
    await this.store.addMemoryRecord(entry);

    // Cap memory so it cannot grow without bound. Cap per user so one noisy
    // user cannot evict another user's durable beliefs.
    const mems = this.store.data?.memories;
    if (Array.isArray(mems)) {
      const mine = mems.filter((m) => (m.user ?? 'anon') === user);
      if (mine.length > this.maxMemories) {
        const drop = new Set(mine.slice(0, mine.length - this.maxMemories).map((m) => m.id));
        const kept = mems.filter((m) => !drop.has(m.id));
        mems.splice(0, mems.length, ...kept);
        await this.store.save?.();
      }
    }

    // Smallville reflection trigger: poignancy pressure. When the accumulated
    // importance crosses the threshold, queue a reflection for the Archivist.
    this._reflectionPressure += entry.importance;
    if (this._reflectionPressure >= this.reflectionThreshold) {
      this._reflectionPressure = 0;
      try {
        const queued = await this.store.queueReflection?.(user);
        if (queued) entry.reflectionQueued = true;
      } catch { /* queue is best-effort */ }
    }

    return entry;
  }

  // Contradiction handling: never overwrite. Mark the old belief superseded and
  // append the correction with provenance back to it.
  async correct(memoryId, { correction, user = 'anon' } = {}) {
    const target = this.store.listMemories(user).find((m) => m.id === memoryId);
    if (!target) throw new Error('memory not found');
    target.confidence = Math.max(0.1, (target.confidence ?? 1) - 0.4);
    target.supersededBy = 'corrected';
    return this.record({
      type: target.type,
      text: correction,
      importance: target.importance ?? 3,
      user,
      provenance: [memoryId],
      tags: ['correction'],
    });
  }

  retrieve(query, { user = 'anon', k = 6, types = null, minScore = 0.12 } = {}) {
    const now = Date.now();
    const all = this.store.listMemories(user).filter((m) => !m.supersededBy);
    const pool = types ? all.filter((m) => types.includes(m.type)) : all;
    // Hybrid retrieval (MEM-001): BM25 for exact/rare terms, cosine for
    // paraphrase, then recency and importance so durable beliefs survive.
    const hybrid = hybridScores(query, pool.map((m) => m.text ?? ''), pool.map((m) => m.vec ?? []));
    return pool
      .map((m, i) => {
        const relevance = hybrid[i].semantic;
        const lexical = hybrid[i].lexical;
        const ageDays = (now - m.createdAt) / 86_400_000;
        const recency = Math.exp(-ageDays / this.decayHalfLifeDays);
        const importance = (m.importance ?? 3) / 5;
        return {
          memory: m,
          score: 0.4 * relevance + 0.25 * lexical + 0.2 * recency + 0.15 * importance,
          relevance, lexical, recency, importance,
        };
      })
      // Recency and importance should break ties between relevant memories,
      // not retrieve memories that match the query at all. Require at least
      // one real relevance signal (vector or lexical) before scoring.
      .filter((s) => (s.relevance > 0 || s.lexical > 0) && s.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }

  /* ---------- reflection (Smallville-style synthesis) ---------- */

  async reflect({ user = 'anon', llm, provider } = {}) {
    if (!llm?.chatStream) return { skipped: true, reason: 'no llm', beliefs: [] };

    const recent = (this.store.listMemories(user) ?? [])
      .filter((m) => m.type === 'episodic' && !m.supersededBy)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, 20);

    if (recent.length < 3) return { skipped: true, reason: 'not enough episodic memories', beliefs: [] };

    const system = `You are the Archivist. Synthesize the following episodic memories into 1-3 higher-order semantic beliefs.
Return ONLY JSON: {"beliefs":[{"text":"...","importance":1-5,"supports":["memory ids"]}]}
Rules:
- Each belief must be supported by at least one listed memory id.
- Do not invent facts beyond the memories.
- Max 3 beliefs. Return ONLY JSON. No prose.`;

    const body = recent.map((m) => `[${m.id}] (importance ${m.importance}) ${m.text}`).join('\n');

    // Prefer the failover-aware stream when the caller injects it; fall back to
    // the plain stream so older callers/tests keep working. The provider chain
    // is supplied by the caller (providerChain(primary)) when available.
    const stream = llm.chatStreamWithFallback && Array.isArray(llm.providerChain)
      ? llm.chatStreamWithFallback({ providers: llm.providerChain(provider), system, messages: [{ role: 'user', content: body }], maxTokens: 300 })
      : llm.chatStream({ provider, system, messages: [{ role: 'user', content: body }], maxTokens: 300 });

    let text = '';
    for await (const { delta, done } of stream) {
      if (done) break;
      text += delta;
    }

    const parsed = extractJson(text);
    if (!parsed || !Array.isArray(parsed.beliefs)) return { skipped: true, reason: 'unparseable', beliefs: [] };

    const created = [];
    for (const b of parsed.beliefs.slice(0, 3)) {
      if (!b || typeof b.text !== 'string' || !b.text.trim()) continue;
      const entry = await this.record({
        type: 'semantic',
        text: b.text,
        importance: b.importance ?? 3,
        user,
        provenance: Array.isArray(b.supports) ? b.supports : [],
        tags: ['reflection'],
      });
      created.push(entry);
    }

    // A completed synthesis drains any pending reflection request for this
    // user; otherwise the queue would grow forever.
    try { await this.store.completeReflection?.(user); } catch { /* best effort */ }

    return { beliefs: created, basis: `reflection_over_${recent.length}_episodic_memories`, generatedAt: Date.now() };
  }

  /* ---------- memory management ---------- */

  list({ user = 'anon' } = {}) {
    return this.store.listMemories(user)
      .filter((m) => !m.supersededBy)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .map(publicMemory);
  }

  get(id, { user = 'anon' } = {}) {
    const memory = this.store.listMemories(user).find((m) => m.id === id);
    return memory ? publicMemory(memory) : null;
  }

  async update(id, { text, tags, importance } = {}, { user = 'anon' } = {}) {
    const memory = this.store.listMemories(user).find((m) => m.id === id);
    if (!memory) throw new Error('memory not found');
    if (text != null) {
      const clean = String(text).trim();
      if (!clean) throw new Error('text is required');
      const guard = checkContent(clean, { context: CONTEXTS.MEMORY_WRITE });
      if (guard.severity === 'critical') {
        const err = new Error('refusing to store unsafe content in memory');
        err.code = 'UNSAFE_MEMORY';
        err.findings = guard.findings;
        throw err;
      }
      memory.text = clean;
      memory.vec = Array.from(embed(clean), (x) => Math.round(x * 1e4) / 1e4);
    }
    if (Array.isArray(tags)) memory.tags = tags.map(String);
    if (importance != null) memory.importance = clamp(importance, 1, 5);
    memory.updatedAt = Date.now();
    await this.store.save?.();
    return publicMemory(memory);
  }

  async forget(id, { user = 'anon' } = {}) {
    const before = this.store.data?.memories?.length ?? 0;
    if (Array.isArray(this.store.data?.memories)) {
      this.store.data.memories = this.store.data.memories.filter((m) => !(m.id === id && m.user === user));
    }
    const removed = (this.store.data?.memories?.length ?? 0) !== before;
    if (removed) await this.store.save?.();
    return removed;
  }

  exportMemory({ user = 'anon' } = {}) {
    return {
      version: 1,
      exportedAt: Date.now(),
      user,
      memories: this.store.listMemories(user).map(publicMemory),
    };
  }

  /* ---------- reporting ---------- */

  stats({ user = null } = {}) {
    const all = (this.store?.data?.memories ?? this.store?.listMemories?.('') ?? [])
      .filter((m) => !user || (m.user ?? 'anon') === user);
    const total = all.length;
    const byType = {};
    for (const m of all) byType[m.type ?? 'episodic'] = (byType[m.type ?? 'episodic'] ?? 0) + 1;
    const superseded = all.filter((m) => m.supersededBy).length;
    return {
      totalMemories: total,
      activeMemories: total - superseded,
      superseded,
      byType,
      reflectionPressure: this._reflectionPressure,
      reflectionThreshold: this.reflectionThreshold,
    };
  }

  async consolidate({ user = 'anon' } = {}) {
    const now = Date.now();
    const memories = this.store.listMemories(user).filter((m) => !m.supersededBy);
    let merged = 0, decayed = 0, promoted = 0;

    for (const m of memories) {
      const ageDays = (now - m.createdAt) / 86_400_000;
      if (ageDays > 7 && (m.accessCount ?? 0) === 0 && (m.importance ?? 3) <= 2) { m.importance = Math.max(1, (m.importance ?? 3) - 1); decayed++; }
    }
    for (const m of memories) {
      if (m.type === 'episodic' && (m.accessCount ?? 0) >= 3 && (m.importance ?? 3) >= 3) {
        await this.record({ type: 'semantic', text: m.text, importance: m.importance, user, provenance: [m.id], tags: ['promoted'] });
        m.supersededBy = 'promoted';
        promoted++;
      }
    }
    const seen = new Set();
    for (const m of memories) {
      if (m.supersededBy || seen.has(m.id)) continue;
      for (const other of memories) {
        if (other.id === m.id || seen.has(other.id) || other.supersededBy) continue;
        if (cosine(Float32Array.from(m.vec ?? []), Float32Array.from(other.vec ?? [])) > 0.94) {
          other.supersededBy = m.id;
          seen.add(other.id);
          merged++;
        }
      }
      seen.add(m.id);
    }
    await this.store.save?.();
    return { merged, decayed, promoted };
  }
}

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

function publicMemory(m) {
  return {
    id: m.id,
    type: m.type ?? 'episodic',
    text: m.text,
    importance: m.importance,
    tags: m.tags ?? [],
    confidence: m.confidence ?? 1,
    provenance: m.provenance ?? [],
    createdAt: m.createdAt,
    updatedAt: m.updatedAt ?? null,
    lastAccessedAt: m.lastAccessedAt ?? null,
    accessCount: m.accessCount ?? 0,
    supersededBy: m.supersededBy ?? null,
  };
}