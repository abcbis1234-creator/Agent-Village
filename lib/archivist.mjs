import { embed, cosine, hybridScores } from './memory.mjs';
import { checkContent, CONTEXTS } from './security.mjs';
import { extractJson } from './json.mjs';

const TYPES = ['episodic', 'semantic', 'procedural', 'core'];

function asIdList(value) {
  return Array.isArray(value)
    ? [...new Set(value.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))]
    : [];
}

function dependencyEdges(memory, byId) {
  // New records declare dependency edges explicitly. Legacy records overloaded
  // `provenance` with run ids and memory ids; only edges that resolve to a
  // memory are real dependencies. A run id is not a belief.
  if (Array.isArray(memory.derivedFrom)) {
    return { ids: asIdList(memory.derivedFrom), explicit: true };
  }
  return { ids: asIdList(memory.provenance).filter((id) => byId.has(id)), explicit: false };
}

// Legacy corrections and promotions stored a marker (`corrected`, `promoted`)
// instead of the replacing record's id. Treat the record that points back at
// the superseded memory as its replacement, not as a stale descendant. New
// records store the replacement id, which is unambiguous.
function isReplacement(memory, dependencyId, dependency, byId) {
  if (dependency.supersededBy === memory.id) return true;
  // Legacy markers (`corrected`, `promoted`) did not store the replacing
  // record's id. Recognize the old shapes, but only for the actual replacement
  // record (tagged `correction` / `promoted`, pointing back at the ancestor),
  // not for an arbitrary derived belief.
  const marker = dependency.supersededBy;
  if (!byId.has(marker)) {
    const requiredTag = marker === 'corrected' ? 'correction' : marker === 'promoted' ? 'promoted' : null;
    if (requiredTag
      && asIdList(memory.tags).includes(requiredTag)
      && asIdList(memory.provenance).includes(dependencyId)) return true;
  }
  return false;
}

// Query-time dependency walk. A belief is stale when any ancestor is
// superseded, missing (if explicitly declared), revised after the belief was
// derived, or part of a dependency cycle. The walk is deterministic and
// LLM-free; it answers "what did this belief rest on, and is that still true?"
export function buildDependencyIndex(memories = []) {
  const byId = new Map(memories.map((memory) => [memory.id, memory]));
  const memo = new Map();
  const visiting = new Set();

  function compute(id) {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return { stale: true, reasons: [{ id, reason: 'dependency_cycle' }] };
    const memory = byId.get(id);
    if (!memory) return { stale: true, reasons: [{ id, reason: 'missing_memory' }] };

    visiting.add(id);
    const reasons = [];
    if (memory.supersededBy) {
      reasons.push({ id, reason: 'superseded', supersededBy: memory.supersededBy });
    }

    const { ids, explicit } = dependencyEdges(memory, byId);
    for (const dependencyId of ids) {
      const dependency = byId.get(dependencyId);
      if (!dependency) {
        if (explicit) reasons.push({ id: dependencyId, reason: 'missing_ancestor' });
        continue;
      }

      // A correction derives from the belief it replaces. That ancestor is
      // superseded by this very record, so the correction is the replacement,
      // not a stale descendant of it. Do not recurse into a superseded
      // ancestor: its own state is stale by definition, and inheriting that
      // reason would make every correction stale.
      if (dependency.supersededBy) {
        if (!isReplacement(memory, dependencyId, dependency, byId)) {
          reasons.push({ id: dependencyId, reason: 'superseded', supersededBy: dependency.supersededBy });
        }
        continue;
      }

      const state = compute(dependencyId);
      for (const reason of state.reasons) reasons.push({ ...reason, via: dependencyId });

      // Compare the ancestor's last content revision with the descendant's
      // last content revision, not its original creation time. A descendant
      // that was itself rewritten after the ancestor changed no longer rests
      // on the old premise in the same way.
      const revisedAt = Number(dependency.contentUpdatedAt ?? dependency.createdAt ?? 0);
      const derivedAt = Number(memory.contentUpdatedAt ?? memory.createdAt ?? 0);
      if (revisedAt > derivedAt) {
        reasons.push({ id: dependencyId, reason: 'revised_after_derivation' });
      }
    }

    visiting.delete(id);
    const unique = [];
    const seen = new Set();
    for (const reason of reasons) {
      const key = `${reason.id}|${reason.reason}|${reason.via ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(reason);
    }
    const state = { stale: unique.length > 0, reasons: unique };
    memo.set(id, state);
    return state;
  }

  return { byId, stateFor: (id) => compute(id) };
}

export class Archivist {
  constructor(store, opts = {}) {
    this.store = store;
    this.reflectionThreshold = opts.reflectionThreshold ?? 30; // Smallville importance_trigger_max
    this.decayHalfLifeDays = opts.decayHalfLifeDays ?? 30;
    this.maxMemories = opts.maxMemories ?? 5000;
    this._reflectionPressure = 0;
  }

  // Dependency walks must see superseded records: the whole point is to notice
  // that an active belief points at an ancestor that is no longer current. Some
  // store implementations filter superseded records from listMemories(), so
  // prefer the raw collection when the store exposes one.
  _allMemories(user = 'anon') {
    const data = this.store?.data?.memories;
    const all = Array.isArray(data) ? data : this.store.listMemories(user);
    return user ? all.filter((m) => (m.user ?? 'anon') === user) : all;
  }

  async record({ type = 'episodic', text, importance = 3, tags = [], user = 'anon', provenance = [], derivedFrom, confidence = 1, excludeFromDedupe = [] }) {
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
    const allForUser = this._allMemories(user);
    const knownIds = new Set(allForUser.map((m) => m.id));
    // Explicit edges may point at a missing ancestor: that is a real integrity
    // signal. Legacy provenance may contain run ids, so only keep ids that
    // actually resolve to a memory.
    const edges = Array.isArray(derivedFrom)
      ? asIdList(derivedFrom)
      : asIdList(provenance).filter((id) => knownIds.has(id));

    const existing = this.store.listMemories(user);
    for (const m of existing) {
      if (m.supersededBy || excludeFromDedupe.includes(m.id)) continue;
      if (m.type === type && cosine(vec, Float32Array.from(m.vec ?? [])) > 0.96) {
        // Idempotent: refresh recency and access count instead of duplicating.
        // Merge dependency edges: recording the same belief twice with
        // different supports must not silently discard the new supports.
        m.lastAccessedAt = Date.now();
        m.accessCount = (m.accessCount ?? 0) + 1;
        const merged = new Set([
          ...(Array.isArray(m.derivedFrom) ? m.derivedFrom : []),
          ...(!Array.isArray(m.derivedFrom)
            ? asIdList(m.provenance).filter((id) => knownIds.has(id))
            : []),
          ...edges.filter((id) => id !== m.id),
        ]);
        if (merged.size) m.derivedFrom = [...merged];
        await this.store.save?.();
        return m;
      }
    }

    const now = Date.now();
    const entry = {
      id: crypto.randomUUID(), type, text: clean,
      importance: clamp(importance, 1, 5), tags, user, provenance,
      derivedFrom: edges,
      createdAt: now, contentUpdatedAt: now, lastAccessedAt: now, accessCount: 0,
      confidence, supersededBy: null,
      vec: Array.from(vec, (x) => Math.round(x * 1e4) / 1e4),
    };
    await this.store.addMemoryRecord(entry);

    // Cap memory so it cannot grow without bound. Cap per user so one noisy
    // user cannot evict another user's durable beliefs. Never evict a live
    // ancestor that an active belief still cites: doing so would turn every
    // descendant stale and destroy the evidence the dependency walk needs.
    const mems = this.store.data?.memories;
    if (Array.isArray(mems)) {
      const mine = mems.filter((m) => (m.user ?? 'anon') === user);
      if (mine.length > this.maxMemories) {
        const referenced = new Set();
        for (const m of mine) {
          for (const id of asIdList(m.derivedFrom ?? [])) referenced.add(id);
        }
        const target = mine.length - this.maxMemories;
        const drop = new Set();
        for (const m of mine.slice().sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))) {
          if (drop.size >= target) break;
          if (referenced.has(m.id)) continue;
          drop.add(m.id);
        }
        if (drop.size) {
          const kept = mems.filter((m) => !drop.has(m.id));
          mems.splice(0, mems.length, ...kept);
          await this.store.save?.();
        }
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

  // Contradiction handling: never overwrite. Mark the old belief superseded by
  // the correction and append the correction with an explicit dependency edge
  // back to the belief it replaces. The edge is what lets every downstream
  // belief discover that its premise changed.
  async correct(memoryId, { correction, user = 'anon' } = {}) {
    const target = this.store.listMemories(user).find((m) => m.id === memoryId);
    if (!target) throw new Error('memory not found');
    const replacement = await this.record({
      type: target.type,
      text: correction,
      importance: target.importance ?? 3,
      user,
      provenance: [memoryId],
      derivedFrom: [memoryId],
      tags: ['correction'],
      // A correction may be nearly identical to the belief it replaces. Do not
      // let the idempotency check return the target and self-supersede it.
      excludeFromDedupe: [memoryId],
    });
    target.confidence = Math.max(0.1, (target.confidence ?? 1) - 0.4);
    target.supersededBy = replacement.id;
    await this.store.save?.();
    return replacement;
  }

  retrieve(query, { user = 'anon', k = 6, types = null, minScore = 0.12 } = {}) {
    const now = Date.now();
    const all = this._allMemories(user);
    const index = buildDependencyIndex(all);
    const active = all.filter((m) => !m.supersededBy);
    const pool = types ? active.filter((m) => types.includes(m.type)) : active;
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
        const state = index.stateFor(m.id);
        return {
          memory: m,
          score: 0.4 * relevance + 0.25 * lexical + 0.2 * recency + 0.15 * importance,
          relevance, lexical, recency, importance,
          stale: state.stale,
          staleReasons: state.reasons,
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
        derivedFrom: Array.isArray(b.supports) ? b.supports : [],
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
    const all = this._allMemories(user);
    const index = buildDependencyIndex(all);
    return all
      .filter((m) => !m.supersededBy)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .map((m) => publicMemory(m, index.stateFor(m.id)));
  }

  get(id, { user = 'anon' } = {}) {
    const all = this._allMemories(user);
    const memory = all.find((m) => m.id === id);
    if (!memory) return null;
    const index = buildDependencyIndex(all);
    return publicMemory(memory, index.stateFor(id));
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
      // Only a content revision invalidates descendants. Editing tags or
      // importance changes metadata, not the premise a derived belief rests on.
      if (memory.text !== clean) {
        memory.text = clean;
        memory.vec = Array.from(embed(clean), (x) => Math.round(x * 1e4) / 1e4);
        memory.contentUpdatedAt = Date.now();
      }
    }
    if (Array.isArray(tags)) memory.tags = tags.map(String);
    if (importance != null) memory.importance = clamp(importance, 1, 5);
    memory.updatedAt = Date.now();
    await this.store.save?.();
    const all = this._allMemories(user);
    const index = buildDependencyIndex(all);
    return publicMemory(memory, index.stateFor(id));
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
    const all = this._allMemories(user);
    const index = buildDependencyIndex(all);
    return {
      version: 1,
      exportedAt: Date.now(),
      user,
      memories: all.map((m) => publicMemory(m, index.stateFor(m.id))),
    };
  }

  /* ---------- reporting ---------- */

  stats({ user = null } = {}) {
    const all = this._allMemories(user);
    const index = buildDependencyIndex(all);
    const total = all.length;
    const byType = {};
    for (const m of all) byType[m.type ?? 'episodic'] = (byType[m.type ?? 'episodic'] ?? 0) + 1;
    const superseded = all.filter((m) => m.supersededBy).length;
    const active = all.filter((m) => !m.supersededBy);
    const staleBeliefs = active.filter((m) => index.stateFor(m.id).stale).length;
    return {
      totalMemories: total,
      activeMemories: total - superseded,
      superseded,
      byType,
      staleBeliefs,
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
        const promotedRecord = await this.record({ type: 'semantic', text: m.text, importance: m.importance, user, provenance: [m.id], derivedFrom: [m.id], tags: ['promoted'] });
        m.supersededBy = promotedRecord.id;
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

function publicMemory(m, state = null) {
  return {
    id: m.id,
    type: m.type ?? 'episodic',
    text: m.text,
    importance: m.importance,
    tags: m.tags ?? [],
    confidence: m.confidence ?? 1,
    provenance: m.provenance ?? [],
    derivedFrom: m.derivedFrom ?? [],
    createdAt: m.createdAt,
    contentUpdatedAt: m.contentUpdatedAt ?? m.createdAt ?? null,
    updatedAt: m.updatedAt ?? null,
    lastAccessedAt: m.lastAccessedAt ?? null,
    accessCount: m.accessCount ?? 0,
    supersededBy: m.supersededBy ?? null,
    stale: state?.stale ?? false,
    staleReasons: state?.reasons ?? [],
  };
}