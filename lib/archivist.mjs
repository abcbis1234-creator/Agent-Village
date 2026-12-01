1: import crypto from 'node:crypto';
2: import { embed, cosine } from './memory.mjs';
3: import { checkContent, CONTEXTS } from './security.mjs';
4: import { extractJson } from './json.mjs';
5: import { GraphMemory } from './graph-memory.mjs';
6: import { MemoryRouter } from './memory-router.mjs';
7: import { memoryPolicyGate } from './memory-integrity.mjs';
8: 
9: const TYPES = ['episodic', 'semantic', 'procedural', 'core'];
10: 
11: export class Archivist {
12:   constructor(store, opts = {}) {
13:     this.store = store;
14:     this.reflectionThreshold = opts.reflectionThreshold ?? 30; // Smallville importance_trigger_max
15:     this.decayHalfLifeDays = opts.decayHalfLifeDays ?? 30;
16:     this.maxMemories = opts.maxMemories ?? 5000;
17:     this._reflectionPressure = 0;
18:     // Bi-temporal graph memory (Law 4). Falls back to a fresh graph if none supplied.
19:     this.graph = opts.graph ?? new GraphMemory(store);
20:     this._router = opts.router ?? null;
21:   }
22: 
23:   async record({ type = 'episodic', text, importance = 3, tags = [], user = 'anon', provenance = [], confidence = 1, validAt = null, invalidAt = null, runId = null, generation = null }) {
24:     if (!TYPES.includes(type)) throw new Error(`unknown type: ${type}`);
25:     const clean = String(text ?? '').trim();
26:     if (!clean) throw new Error('text is required');
27: 
28:     // Memory-write guard: never persist secrets or invisible-unicode payloads.
29:     const guard = checkContent(clean, { context: CONTEXTS.MEMORY_WRITE });
31:     if (guard.severity === 'critical') {
32:       const err = new Error('refusing to store unsafe content in memory');
33:       err.code = 'UNSAFE_MEMORY';
34:       err.findings = guard.findings;
35:       throw err;
36:     }
37: 
38:     const vec = embed(clean);
39: 
40:     const existing = this.store.listMemories(user);
41:     for (const m of existing) {
42:       if (m.supersededBy) continue;
43:       if (m.type === type && cosine(vec, Float32Array.from(m.vec ?? [])) > 0.96) {
44:         // Idempotent: refresh recency and access count instead of duplicating.
45:         m.lastAccessedAt = Date.now();
46:         m.accessCount = (m.accessCount ?? 0) + 1;
47:         return m;
48:     }
49: 
49:     const entry = {
50:       id: crypto.randomUUID(), type, text: clean,
51:       importance: clamp(importance, 1, 5), tags, user, provenance,
52:       createdAt: Date.now(), lastAccessedAt: Date.now(), accessCount: 0,
53:       confidence, supersededBy: null,
54:       runId, generation,
55:       // Bi-temporal validity (Law 4). A memory that cannot state when it was
56:       // true is hearsay; default to "true from now, still believed".
57:       validAt: validAt ?? Date.now(),
58:       invalidAt: invalidAt ?? null,
59:       vec: Array.from(vec, (x) => Math.round(x * 1e4) / 1e4),
60:     };
61:     // Policy gate: authorize write
62:     const auth = memoryPolicyGate.authorizeWrite({ role: 'archivist', text: clean, confidence: entry.confidence, cause: 'write' });
63:     if (!auth.ok) throw new Error(`memory write denied: ${auth.reason}`);
66: 
67:     await this.store.addMemoryRecord(entry, { runId, generation });
68: 
69:     // Emit memory change event for audit (Containment Gap defense)
70:     if (this.store?.appendEvent) {
71:       this.store.appendEvent('memory', { type: 'memory_change', memoryId: entry.id, before: null, after: { text: entry.text, type: entry.type, confidence: entry.confidence }, cause: 'write', runId: entry.provenance?.[0] ?? 'unknown' });
72:     }
73: 
73:     // Cap the store so memory cannot grow without bound.
74:     const mems = this.store.data?.memories;
75:     if (Array.isArray(mems) && mems.length > this.maxMemories) {
76:       mems.splice(0, mems.length - this.maxMemories);
77:     }
78: 
79:     // Smallville reflection trigger: poignancy pressure. When the accumulated
80:     // importance crosses the threshold, queue a reflection for the Archivist.
81:     this._reflectionPressure += entry.importance;
82:     if (this._reflectionPressure >= this.reflectionThreshold) {
83:       this._reflectionPressure = 0;
84:       try { await this.store.queueReflection?.(user); } catch { /* queue is best-effort */ }
85:       entry.reflectionQueued = true;
86:     }
87: 
88:     return entry;
89:   }
90: 
91:   // Contradiction handling: never overwrite. Mark the old belief superseded and
92:   // append the correction with provenance back to it.
93:   async correct(memoryId, { correction, user = 'anon', runId = null } = {}) {
94:     const target = this.store.listMemories(user, { runId }).find((m) => m.id === memoryId);
95:     if (!target) throw new Error('memory not found');
96:     target.confidence = Math.max(0.1, (target.confidence ?? 1) - 0.4);
97:     target.supersededBy = 'corrected';
98:     
99:     // Emit memory change event
100:     if (this.store?.appendEvent) {
101:       this.store.appendEvent('memory', { type: 'memory_change', memoryId: target.id, before: { confidence: target.confidence, supersededBy: null }, after: { supersededBy: 'corrected', confidence: target.confidence * 0.6 }, cause: 'correction', runId: target.provenance?.[0] ?? 'unknown' });
101:     }
102:     
103:     return this.record({
104:       type: target.type,
104:       text: correction,
105:       importance: target.importance ?? 3,
106:       user,
107:       provenance: [memoryId],
108:       tags: ['correction'],
109:       runId,
110:     });
111:   }
112: 
113:   retrieve(query, { user = 'anon', k = 6, types = null, minScore = 0.12, runId = null } = {}) {
114:     const now = Date.now();
115:     const q = embed(query);
116:     const all = this.store.listMemories(user, { runId }).filter((m) => !m.supersededBy);
117:     
118:     // NEW: walk derivedFrom closure to detect staleness
119:     const withStalenessCheck = [];
120:     for (const m of all) {
120:       let isStale = false;
121:       let ancestor = m;
122:       
123:       // Walk the derivedFrom chain to check for superseded ancestors
124:       const checkChain = (memory) => {
125:         if (memory.supersededBy) {
126:           isStale = true;
127:           return;
128:         }
129:         if (memory.derivedFrom) {
129:           for (const ancestorId of memory.derivedFrom) {
129:             const ancestorMem = this.store.get(ancestorId);
130:             if (ancestorMem && ancestorMem.supersededBy) {
131:               isStale = true;
132:               return;
133:             }
134:             checkChain(ancestorMem);
135:           }
136:         }
137:       };
138:       
139:       checkChain(m);
140:       withStalenessCheck.push({ memory: m, isStale });
141:     }
142:     
143:     const pool = types ? all.filter((m) => types.includes(m.type)) : all;
144:     const withStaleness = pool.map((m) => {
145:       const record = withStalenessCheck.find((w) => w.memory.id === m.id);
146:       return {
147:         memory: m,
148:         score: record?.isStale ? 0 : 0.5 * cosine(q, Float32Array.from(m.vec ?? [])) + 0.3 * Math.exp(-(now - m.createdAt) / 86_400_000) / this.decayHalfLifeDays + 0.2 * ((m.importance ?? 3) / 5),
149:         relevance: 0.5 * cosine(q, Float32Array.from(m.vec ?? [])),
150:         recency: Math.exp(-(now - m.createdAt) / 86_400_000) / this.decayHalfLifeDays,
151:         importance: (m.importance ?? 3) / 5,
152:         isStale: record?.isStale ?? false
153:       };
154:     }).filter((s) => s.score >= minScore)
155:       .sort((a, b) => b.score - a.score)
156:       .slice(0, k);
157:     
158:     // Emit staleness events for any flagged memories
159:     for (const s of withStaleness) {
159:       if (s.isStale) {
160:         this.store.appendEvent('memory', { 
161:           type: 'staleness_flag', 
162:           memoryId: s.memory.id, 
162:           reason: 'superseded ancestor in derivedFrom chain',
163:           runId: s.memory.runId 
164:         });
165:       }
166:     }
167:     
168:     return withStaleness.map(s => s.memory);
169:   }
170: 
171:   // Routed retrieval (Law 4): factual -> vector, associative/complex -> graph
172:   // (fused with vector). Returns provenance and validity intervals.
173:   async retrieveWithRouter(query, { user = 'anon', k = 6 } = {}) {
174:     if (!this._router) {
175:       this._router = new MemoryRouter({ archivist: this, graph: this.graph, user });
176:     }
177:     return this._router.retrieve(query, { user, k });
178:   }
179: 
180:   /* ---------- reflection (Smallville-style synthesis) ---------- */
181: 
182:   async reflect({ user = 'anon', llm, provider } = {}) {
183:     if (!llm?.chatStream) return { skipped: true, reason: 'no llm', beliefs: [] };
184: 
185:     const recent = (this.store.listMemories(user) ?? [])
186:       .filter((m) => m.type === 'episodic' && !m.supersededBy)
187:       .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
187:       .slice(0, 20);
188: 
189:     if (recent.length < 3) return { skipped: true, reason: 'not enough episodic memories', beliefs: [] };
190: 
191:     const system = `You are the Archivist. Synthesize the following episodic memories into 1-3 higher-order semantic beliefs.
192: Return ONLY JSON: {"beliefs":[{"text":"...","importance":1-5,"supports":["memory ids"]}]}
193: Rules:
194: - Each belief must be supported by at least one listed memory id.
195: - Do not invent facts beyond the memories.
196: - Max 3 beliefs. Return ONLY JSON. No prose.`;
196: 
197:     const body = recent.map((m) => `[${m.id}] (importance ${m.importance}) ${m.text}`).join('\n');
198: 
199:     // Prefer the failover-aware stream when the caller injects it; fall back to
199:     // the plain stream so older callers/tests keep working. The provider chain
200:     // is supplied by the caller (providerChain(primary)) when available.
201:     const stream = llm.chatStreamWithFallback && Array.isArray(llm.providerChain)
202:       ? llm.chatStreamWithFallback({ providers: llm.providerChain(provider), system, messages: [{ role: 'user', content: body }], maxTokens: 300 })
203:       : llm.chatStream({ provider, system, messages: [{ role: 'user', content: body }], maxTokens: 300 });
204: 
205:     let text = '';
206:     for await (const { delta, done } of stream) {
207:       if (done) break;
208:       text += delta;
209:     }
210: 
211:     const parsed = extractJson(text);
212:     if (!parsed || !Array.isArray(parsed.beliefs)) return { skipped: true, reason: 'unparseable', beliefs: [] };
213: 
214:     const created = [];
215:     for (const b of parsed.beliefs.slice(0, 3)) {
216:       if (!b || typeof b.text !== 'string' || !b.text.trim()) continue;
217:       const entry = await this.record({
218:         type: 'semantic',
219:         text: b.text,
220:         importance: b.importance ?? 3,
221:         user,
222:         provenance: Array.isArray(b.supports) ? b.supports : [],
223:         tags: ['reflection'],
224:       });
225:       created.push(entry);
226:     }
227: 
228:     return { beliefs: created, basis: `reflection_over_${recent.length}_episodic_memories`, generatedAt: Date.now() };
229:   }
230: 
231:   /* ---------- memory management ---------- */
232: 
233:   list({ user = 'anon' } = {}) {
234:     return this.store.listMemories(user)
235:       .filter((m) => !m.supersededBy)
236:       .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
237:       .map(publicMemory);
238:   }
239: 
240:   get(id, { user = 'anon' } = {}) {
240:     const memory = this.store.listMemories(user).find((m) => m.id === id);
241:     return memory ? publicMemory(memory) : null;
242:   }
243: 
244:   async update(id, { text, tags, importance } = {}, { user = 'anon' } = {}) {
245:     const memory = this.store.listMemories(user).find((m) => m.id === id);
246:     if (!memory) throw new Error('memory not found');
247:     // Mark old as superseded instead of modifying in place (preserves integrity chain).
248:     memory.supersededBy = 'updated';
249:     const entry = await this.record({
250:       type: memory.type,
251:       text: text != null ? String(text).trim() : memory.text,
252:       importance: importance != null ? clamp(importance, 1, 5) : memory.importance,
253:       tags: Array.isArray(tags) ? tags.map(String) : (memory.tags ?? []),
254:       user,
255:       provenance: [id],
256:       tags: ['updated'],
257:     });
258:     return publicMemory(entry);
259:   }
260: 
261:   async forget(id, { user = 'anon' } = {}) {
262:     const before = this.store.data?.memories?.length ?? 0;
263:     if (Array.isArray(this.store.data?.memories)) {
264:       this.store.data.memories = this.store.data.memories.filter((m) => !(m.id === id && m.user === user));
265:     }
266:     const removed = (this.store.data?.memories?.length ?? 0) !== before;
267:     if (removed) await this.store.save?.();
268:     
269:     // Emit memory change event
270:     if (removed && this.store?.appendEvent) {
271:       this.store.appendEvent('memory', { type: 'memory_change', memoryId: id, before: { id }, after: null, cause: 'forget', runId: 'unknown' });
272:     }
273:     
274:     return removed;
275:   }
276: 
277:   exportMemory({ user = 'anon' } = {}) {
278:     return {
279:       version: 1,
280:       exportedAt: Date.now(),
281:       user,
282:       memories: this.store.listMemories(user).map(publicMemory),
283:     };
284:   }
285: 
286:   /* ---------- reporting ---------- */
287: 
288:   stats() {
289:     const all = this.store?.data?.memories ?? this.store?.listMemories?.('') ?? [];
290:     const total = all.length;
291:     const byType = {};
292:     for (const m of all) byType[m.type ?? 'episodic'] = (byType[m.type ?? 'episodic'] ?? 0) + 1;
293:     const superseded = all.filter((m) => m.supersededBy).length;
294:     return {
295:       totalMemories: total,
296:       activeMemories: total - superseded,
297:       superseded,
298:       byType,
299:       reflectionPressure: this._reflectionPressure,
300:       reflectionThreshold: this.reflectionThreshold,
301:     };
302:   }
293: 
294:   async consolidate({ user = 'anon' } = {}) {
295:     const now = Date.now();
296:     const memories = this.store.listMemories(user).filter((m) => !m.supersededBy);
302:     let merged = 0, decayed = 0, promoted = 0;
303: 
304:     for (const m of memories) {
305:       const ageDays = (now - m.createdAt) / 86_400_000;
306:       if (ageDays > 7 && (m.accessCount ?? 0) === 0 && (m.importance ?? 3) <= 2) { m.importance = Math.max(1, (m.importance ?? 3) - 1); decayed++; }
307:     }
308:     for (const m of memories) {
309:       if (m.type === 'episodic' && (m.accessCount ?? 0) >= 3 && (m.importance ?? 3) >= 3) {
310:         await this.record({ type: 'semantic', text: m.text, importance: m.importance, user, provenance: [m.id], tags: ['promoted'] });
311:         m.supersededBy = 'promoted';
312:         promoted++;
313:       }
314:     }
315:     const seen = new Set();
316:     for (const m of memories) {
317:       if (m.supersededBy || seen.has(m.id)) continue;
318:       for (const other of memories) {
319:         if (other.id === m.id || seen.has(other.id) || other.supersededBy) continue;
320:         if (cosine(Float32Array.from(m.vec ?? []), Float32Array.from(other.vec ?? [])) > 0.94) {
321:           other.supersededBy = m.id;
322:           seen.add(other.id);
323:           merged++;
324:         }
325:       }
326:       seen.add(m.id);
327:     }
328:     await this.store.save?.();
329:     
330:     // Emit consolidation events
331:     if (this.store?.appendEvent && (merged || decayed || promoted)) {
331:       this.store.appendEvent('memory', { type: 'memory_consolidation', merged, decayed, promoted, runId: 'consolidation' });
332:     }
333:     
334:     return { merged, decayed, promoted };
335:   }
336: }
337: 
338: function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
339: 
340: function publicMemory(m) {
341:   return {
342:     id: m.id,
343:     type: m.type ?? 'episodic',
344:     text: m.text,
345:     importance: m.importance,
346:     tags: m.tags ?? [],
347:     confidence: m.confidence ?? 1,
348:     provenance: m.provenance ?? [],
349:     createdAt: m.createdAt,
350:     updatedAt: m.updatedAt ?? null,
351:     lastAccessedAt: m.lastAccessedAt ?? null,
352:     accessCount: m.accessCount ?? 0,
353:     supersededBy: m.supersededBy ?? null,
354:     validAt: m.validAt ?? null,
354:     invalidAt: m.invalidAt ?? null,
355:   };
356: }