import crypto from 'node:crypto';
import { embed, cosine } from './memory.mjs';
import { checkContent, CONTEXTS } from './security.mjs';
import { extractJson } from './json.mjs';
import { GraphMemory } from './graph-memory.mjs';
import { MemoryRouter } from './memory-router.mjs';
import { memoryPolicyGate } from './memory-integrity.mjs';

const TYPES = ['episodic', 'semantic', 'procedural', 'core'];

export class Archivist {
  constructor(store, opts = {}) {
    this.store = store;
    this.reflectionThreshold = opts.reflectionThreshold ?? 30; // Smallville importance_trigger_max
    this.decayHalfLifeDays = opts.decayHalfLifeDays ?? 30;
    this.maxMemories = opts.maxMemories ?? 5000;
    this._reflectionPressure = 0;
    // Bi-temporal graph memory (Law 4). Falls back to a fresh graph if none supplied.
    this.graph = opts.graph ?? new GraphMemory(store);
    this._router = opts.router ?? null;
  }
  
  async record({ type = 'episodic', text, importance = 3, tags = [], user = 'anon', provenance = [], confidence = 1, validAt = null, invalidAt = null, runId = null, generation = null }) {
    if (!TYPES.includes(type)) throw new Error(`unknown type: ${type}`);
    const clean = String(text ?? '').trim();
    if (!clean) throw new Error('text is required');

    // Memory-write guard: never persist secrets or invisible-unicode payloads.
    const guard = checkContent(clean, { context: CONTEXTS.MEMORY_WRITE });
    if (guard.severity === 'critical') {
      const err = new Error('refusing to store unsafe content in memory');
      err.code = 'UNSAFE_MEMORY';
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
      runId, generation,
      // Bi-temporal validity (Law 4). A memory that cannot state when it was
      // true is hearsay; default to "true from now, still believed".
      validAt: validAt ?? Date.now(),
      invalidAt: invalidAt ?? null,
      vec: Array.from(vec, (x) => Math.round(x * 1e4) / 1e4),
    };
    // Policy gate: authorize write
    const auth = memoryPolicyGate.authorizeWrite({ role: 'archivist', text: clean, confidence: entry.confidence, cause: 'write' });
    if (!auth.ok) throw new Error(`memory write denied: ${auth.reason}`);

    await this.store.addMemoryRecord(entry, { runId, generation });

    // Emit memory change event for audit (Containment Gap defense)
    if (this.store?.appendEvent) {
      this.store.appendEvent('memory', { type: 'memory_change', memoryId: entry.id, before: null, after: { text: entry.text, type: entry.type, confidence: entry.confidence }, cause: 'write', runId: entry.provenance?.[0] ?? 'unknown' });
    }

    // Cap the store so memory cannot grow without bound.
    const mems = this.store.data?.memories;
    if (Array.isArray(mems) && mems.length > this.maxMemories) {
      mems.splice(0, mems.length - this.maxMemories);
    }

    // Smallville reflection trigger: poignancy pressure. When the accumulated
    // importance crosses the threshold, queue a reflection for the Archivist.
    this._reflectionPressure += entry.importance;
    if (this._reflectionPressure >= this.reflectionThreshold) {
      this._reflectionPressure = 0;
      try { await this.store.queueReflection?.(user); } catch { /* queue is best-effort */ }
      entry.reflectionQueued = true;
    }

    return entry;
  }

  // Contradiction handling: never overwrite. Mark the old belief superseded and
  // append the correction with provenance back to it.
  async correct(memoryId, { correction, user = 'anon', runId = null } = {}) {
    const target = this.store.listMemories(user, { runId }).find((m) => m.id === memoryId);
    if (!target) throw new Error('memory not found');
    target.confidence = Math.max(0.1, (target.confidence ?? 1) - 0.4);
    target.supersededBy = 'corrected';
    
    // Emit memory change event
    if (this.store?.appendEvent) {
      this.store.appendEvent('memory', { type: 'memory_change', memoryId: target.id, before: { confidence: target.confidence, supersededBy: null }, after: { supersededBy: 'corrected', confidence: target.confidence * 0.6 }, cause: 'correction', runId: target.provenance?.[0] ?? 'unknown' });
    }
    
    return this.record({
      type: target.type,
      text: correction,
      importance: target.importance ?? 3,
      user,
      provenance: [memoryId],
      tags: ['correction'],
      runId,
    });
  }

  retrieve(query, { user = 'anon', k = 6, types = null, minScore = 0.12, runId = null } = {}) {
    const now = Date.now();
    const q = embed(query);
    const all = this.store.listMemories(user, { runId }).filter((m) => !m.supersededBy);
    
    // NEW: walk derivedFrom closure to detect staleness
    const withStalenessCheck = [];
    for (const m of all) {
      let isStale = false;
      
      // Walk the derivedFrom chain to check for superseded ancestors
      const checkChain = (memory) => {
        if (memory.supersededBy) {
          isStale = true;
          return;
        }
        if (memory.derivedFrom) {
          for (const ancestorId of memory.derivedFrom) {
            const ancestorMem = this.store.get(ancestorId);
            if (ancestorMem && ancestorMem.supersededBy) {
              isStale = true;
              return;
            }
            checkChain(ancestorMem);
          }
        }
      };
      
      checkChain(m);
      withStalenessCheck.push({ memory: m, isStale });
    }
    
    const pool = types ? all.filter((m) => types.includes(m.type)) : all;
    const withStaleness = pool.map((m) => {
      const record = withStalenessCheck.find((w) => w.memory.id === m.id);
      return {
        memory: m,
        score: record?.isStale ? 0 : 0.5 * cosine(q, Float32Array.from(m.vec ?? [])) + 0.3 * Math.exp(-(now - m.createdAt) / 86_400_000) / this.decayHalfLifeDays + 0.2 * ((m.importance ?? 3) / 5),
        relevance: 0.5 * cosine(q, Float32Array.from(m.vec ?? [])),
        recency: Math.exp(-(now - m.createdAt) / 86_400_000) / this.decayHalfLifeDays,
        importance: (m.importance ?? 3) / 5,
        isStale: record?.isStale ?? false
      };
    }).filter((s) => s.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
    
    // Emit staleness events for any flagged memories
    for (const s of withStaleness) {
      if (s.isStale) {
        this.store.appendEvent('memory', { 
          type: 'staleness_flag', 
          memoryId: s.memory.id, 
          reason: 'superseded ancestor in derivedFrom chain',
          runId: s.memory.runId 
        });
      }
    }
    
    return withStaleness.map(s => ({ memory: s.memory }));
  }

  // Routed retrieval (Law 4): factual -> vector, associative/complex -> graph
  // (fused with vector). Returns provenance and validity intervals.
  async retrieveWithRouter(query, { user = 'anon', k = 6 } = {}) {
    if (!this._router) {
      this._router = new MemoryRouter({ archivist: this, graph: this.graph, user });
    }
    return this._router.retrieve(query, { user, k });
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
    // Mark old as superseded instead of modifying in place (preserves integrity chain).
    memory.supersededBy = 'updated';
    const chain = this._memoryChain.get(user) ?? { lastHash: GENESIS, lastSeq: 0 };
    const seq = chain.lastSeq + 1;
    const signed = signRecord(chain.lastHash, { ...mem, runId, generation });
    const entry = { ...mem, runId, generation, ...signed, integrity: { seq: signed.seq, hash: signed.hash, prevHash: signed.prevHash } };
    this.data.memories.push(entry);
    this._memoryChain.set(user, { lastHash: signed.hash, lastSeq: signed.seq });
    await this.store.save();
    return publicMemory(entry);
  }

  async forget(id, { user = 'anon' } = {}) {
    const before = this.store.data?.memories?.length ?? 0;
    if (Array.isArray(this.store.data?.memories)) {
      this.store.data.memories = this.store.data.memories.filter((m) => !(m.id === id && m.user === user));
    }
    const removed = (this.store.data?.memories?.length ?? 0) !== before;
    if (removed) await this.store.save?.();
    
    // Emit memory change event
    if (removed && this.store?.appendEvent) {
      this.store.appendEvent('memory', { type: 'memory_change', memoryId: id, before: { id }, after: null, cause: 'forget', runId: 'unknown' });
    }
    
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

  stats() {
    const all = this.store?.data?.memories ?? this.store?.listMemories?.('') ?? [];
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
    
    // Emit consolidation events
    if (this.store?.appendEvent && (merged || decayed || promoted)) {
      this.store.appendEvent('memory', { type: 'memory_consolidation', merged, decayed, promoted, runId: 'consolidation' });
    }
    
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
    validAt: m.validAt ?? null,
    invalidAt: m.invalidAt ?? null,
  };
}
