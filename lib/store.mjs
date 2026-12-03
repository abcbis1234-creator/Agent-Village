import { readFile, writeFile, mkdir, rename, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';

// Genesis prevHash for the first record in the audit hash chain (#14).
const AUDIT_GENESIS = '0'.repeat(64);

function auditHash(prevHash, body) {
  return createHash('sha256').update(prevHash + JSON.stringify(body)).digest('hex');
}

// On-disk schema version. Bump when the shape of state.json changes and add a
// migration from the previous version. Legacy stores with no `version` field
// are treated as version 0.
export const SCHEMA_VERSION = 4;

// Migrations are keyed by the version they upgrade FROM. Each receives the
// parsed data object and returns it (mutated in place or replaced). Run in
// ascending order until SCHEMA_VERSION is reached. A store is backed up to
// `<path>.bak` before any migration mutates it, so a bad migration is recoverable.
const MIGRATIONS = [
  {
    from: 0,
    to: 1,
    run(data) {
      // v1: normalize top-level collections that older snapshots may omit or
      // store with the wrong type, and stamp every run with the schema version.
      if (!data.conversations || typeof data.conversations !== 'object' || Array.isArray(data.conversations)) data.conversations = {};
      if (!Array.isArray(data.memories)) data.memories = [];
      if (!data.runs || typeof data.runs !== 'object' || Array.isArray(data.runs)) data.runs = {};
      if (!data.events || typeof data.events !== 'object' || Array.isArray(data.events)) data.events = {};
      if (!data.checkpoints || typeof data.checkpoints !== 'object' || Array.isArray(data.checkpoints)) data.checkpoints = {};
      if (!Array.isArray(data.capabilities)) data.capabilities = [];
      if (!Array.isArray(data.wants)) data.wants = [];
      if (!Array.isArray(data.world)) data.world = [];
      if (!Array.isArray(data.audit)) data.audit = [];
      if (!Array.isArray(data.reflections)) data.reflections = [];
      return data;
    },
  },
  {
    from: 1,
    to: 2,
    run(data) {
      // v2: video projects and render jobs (creative/video extension).
      if (!data.video || typeof data.video !== 'object' || Array.isArray(data.video)) data.video = { projects: {}, jobs: {} };
      if (!data.video.projects || typeof data.video.projects !== 'object' || Array.isArray(data.video.projects)) data.video.projects = {};
      if (!data.video.jobs || typeof data.video.jobs !== 'object' || Array.isArray(data.video.jobs)) data.video.jobs = {};
      return data;
    },
  },
  {
    from: 2,
    to: 3,
    run(data) {
      // v3: persistent citizen identities and per-citizen skill assignments.
      if (!data.citizens || typeof data.citizens !== 'object' || Array.isArray(data.citizens)) data.citizens = {};
      return data;
    },
  },
  {
    from: 3,
    to: 4,
    run(data) {
      // v4: append-only, signed citizen competence assessment history.
      if (!Array.isArray(data.competenceAssessments)) data.competenceAssessments = [];
      return data;
    },
  },
];

export class Store {
  constructor(path) {
    this.path = path;
    this.data = { version: SCHEMA_VERSION, conversations: {}, memories: [], runs: {}, events: {}, checkpoints: {}, capabilities: [], wants: [], world: [], audit: [], reflections: [], video: { projects: {}, jobs: {} }, citizens: {}, competenceAssessments: [] };
    // Serialize writes: overlapping save() calls used to collide on a single
    // fixed tmp filename (pid-based) and one rename would ENOENT another. We
    // chain through a promise and use a unique tmp per write so concurrent
    // callers (including fire-and-forget ones) queue instead of racing.
    this._saveChain = Promise.resolve();
    this._saveSeq = 0;
  }

  get version() { return this.data.version ?? 0; }

  async load() {
    let raw;
    try {
      raw = await readFile(this.path, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return this; // fresh store, defaults already set
      throw e;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      // Corrupt store: preserve the bad file, then surface a typed error so the
      // caller (server boot or a test) can decide whether to start fresh.
      const bak = `${this.path}.corrupt.${Date.now()}`;
      try { await copyFile(this.path, bak); } catch { /* best effort */ }
      const err = new Error(`state.json is corrupt (preserved at ${bak}): ${e.message}`);
      err.code = 'STORE_CORRUPT';
      throw err;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const bak = `${this.path}.corrupt.${Date.now()}`;
      try { await copyFile(this.path, bak); } catch { /* best effort */ }
      const err = new Error(`state.json is not a JSON object (preserved at ${bak})`);
      err.code = 'STORE_CORRUPT';
      throw err;
    }

    // Detect the on-disk version from the raw parsed data BEFORE merging
    // defaults, otherwise a legacy store (no version field) would inherit the
    // default version and skip migration entirely.
    let from = parsed.version == null ? 0 : Number(parsed.version);
    if (!Number.isInteger(from) || from < 0) from = 0;

    this.data = { ...this.data, ...parsed };
    // Additive collections introduced after a schema version may be missing
    // from an otherwise valid store; normalize them without forcing a bump.
    if (!Array.isArray(this.data.reflections)) this.data.reflections = [];
    if (!this.data.citizens || typeof this.data.citizens !== 'object' || Array.isArray(this.data.citizens)) this.data.citizens = {};
    if (!Array.isArray(this.data.competenceAssessments)) this.data.competenceAssessments = [];

    // Migrate forward to the current schema, backing up before mutating.
    if (from > SCHEMA_VERSION) {
      throw new Error(`state.json version ${from} is newer than supported (${SCHEMA_VERSION}); refusing to downgrade`);
    }
    if (from < SCHEMA_VERSION) {
      try { await copyFile(this.path, `${this.path}.bak`); } catch { /* best effort */ }
      for (const m of MIGRATIONS) {
        if (m.from === from) { this.data = m.run(this.data) ?? this.data; from = m.to; }
      }
      this.data.version = SCHEMA_VERSION;
      await this.save();
    }
    return this;
  }

  save() {
    const seq = ++this._saveSeq;
    const tmp = `${this.path}.${process.pid}.${seq}.tmp`;
    // Serialize: each call waits for the previous save to finish, then writes
    // its own unique tmp and atomically renames. Snapshot the data at call time
    // so a queued write reflects state when it was requested, not later.
    const snapshot = JSON.stringify({ ...this.data, version: SCHEMA_VERSION }, null, 2);
    const write = async () => {
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(tmp, snapshot);
      await rename(tmp, this.path);
    };
    this._saveChain = this._saveChain.then(write, write);
    return this._saveChain;
  }

  // Resolve once all queued writes have completed. Used by graceful shutdown
  // to flush the store before exit.
  async flush() { await this._saveChain; }

  // Records written before user scoping existed are owned by `anon`; treating
  // a missing owner as `anon` keeps legacy conversations/memories visible
  // instead of silently orphaning them.
  listConversations(user = 'anon') { return Object.values(this.data.conversations).filter((c) => !user || (c.user ?? 'anon') === user).sort((a, b) => b.createdAt - a.createdAt); }
  getConversation(id) { return this.data.conversations[id] ?? null; }

  async createConversation({ agentId, title, user = 'anon', provider }) {
    const id = crypto.randomUUID();
    const c = { id, agentId, user, provider, title: title?.trim() || 'New conversation', createdAt: Date.now(), messages: [] };
    this.data.conversations[id] = c;
    await this.save();
    return c;
  }

  async appendMessage(id, message) {
    const c = this.data.conversations[id];
    if (!c) throw new Error('conversation not found');
    const m = { ...message, ts: message.ts ?? Date.now() };
    c.messages.push(m);
    await this.save();
    return m;
  }

  async forkConversation(id, { user = 'anon', title } = {}) {
    const source = this.data.conversations[id];
    if (!source) throw new Error('conversation not found');
    if (source.user !== user) throw new Error('forbidden');
    const fork = {
      ...source,
      id: crypto.randomUUID(),
      title: title?.trim() || `${source.title} (fork)`,
      createdAt: Date.now(),
      parentId: id,
      messages: source.messages.map((m) => ({ ...m })),
    };
    this.data.conversations[fork.id] = fork;
    await this.save();
    return fork;
  }

  listMemories(user = 'anon') { return this.data.memories.filter((m) => !user || (m.user ?? 'anon') === user); }
  async addMemoryRecord(mem) { this.data.memories.push(mem); await this.save(); return mem; }

  // Reflection queue (Smallville-style): poignancy pressure asks for a
  // synthesis pass. Coalesce pending requests per user so a burst of memories
  // cannot enqueue hundreds of duplicate jobs.
  async queueReflection(user = 'anon') {
    this.data.reflections = this.data.reflections ?? [];
    const existing = this.data.reflections.find((r) => r.user === user && r.status === 'pending');
    if (existing) return existing;
    const request = { id: crypto.randomUUID(), user, status: 'pending', requestedAt: Date.now() };
    this.data.reflections.push(request);
    await this.save();
    return request;
  }
  listReflections({ user = null, status = null } = {}) {
    return (this.data.reflections ?? [])
      .filter((r) => !user || (r.user ?? 'anon') === user)
      .filter((r) => !status || r.status === status);
  }
  async completeReflection(user = 'anon') {
    const pending = (this.data.reflections ?? []).filter((r) => (r.user ?? 'anon') === user && r.status === 'pending');
    if (!pending.length) return 0;
    const now = Date.now();
    for (const r of pending) { r.status = 'done'; r.completedAt = now; }
    await this.save();
    return pending.length;
  }

  createRun({ conversationId, provider, user = 'anon', mission = '' }) {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.data.runs[id] = {
      id, conversationId, provider, user, mission, status: 'running',
      createdAt: now, phase: 'queued', progress: 0,
      lastHeartbeatAt: now, heartbeatSeq: 0,
    };
    this.data.events[id] = [];
    return this.data.runs[id];
  }
  getRun(id) { return this.data.runs[id] ?? null; }
  // Newest-first runs, optionally scoped to a user and creation time. Used by
  // the training trace exporter and by operators inspecting a store.
  listRuns({ user = null, sinceMs = 0 } = {}) {
    return Object.values(this.data.runs ?? {})
      .filter((r) => !user || (r.user ?? 'anon') === user)
      .filter((r) => Number(r.createdAt ?? 0) >= sinceMs)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  }

  // Heartbeat (DUR-030): a running run records its current phase and a fresh
  // timestamp on every event. Saves are throttled to once per 5s so a busy
  // stream does not rewrite the whole store for every token; phase changes
  // also get a best-effort save.
  heartbeat(runId, { phase, progress } = {}) {
    const run = this.data.runs[runId];
    if (!run) return null;
    const now = Date.now();
    const phaseChanged = Boolean(phase && phase !== run.phase);
    run.lastHeartbeatAt = now;
    if (phase) run.phase = phase;
    if (typeof progress === 'number') run.progress = progress;
    run.heartbeatSeq = (run.heartbeatSeq ?? 0) + 1;
    this._heartbeatSaves = this._heartbeatSaves ?? new Map();
    const lastSave = this._heartbeatSaves.get(runId) ?? 0;
    if (phaseChanged || now - lastSave >= 5_000) {
      this._heartbeatSaves.set(runId, now);
      this.save().catch(() => {});
    }
    return { runId, phase: run.phase, progress: run.progress, heartbeatAt: now, heartbeatSeq: run.heartbeatSeq };
  }
  async finishRun(runId, { status, error }) {
    const r = this.data.runs[runId];
    if (!r) return;
    const now = Date.now();
    r.status = status;
    r.finishedAt = now;
    r.lastHeartbeatAt = now;
    if (error) r.error = error;
    // A resumed/recovered run must not keep a stale terminal error forever.
    else delete r.error;
    await this.save();
  }
  appendEvent(runId, evt) {
    const events = this.data.events[runId] ?? [];
    const record = { ...evt, seq: events.length + 1, ts: Date.now() };
    events.push(record);
    this.data.events[runId] = events;
    return record;
  }
  listEvents(runId) { return this.data.events[runId] ?? []; }

  async saveCheckpoint(runId, node, data) {
    this.data.checkpoints[`${runId}:${node}`] = { runId, node, data, ts: Date.now() };
    await this.save();
  }
  getCheckpoint(runId, node) { return this.data.checkpoints[`${runId}:${node}`] ?? null; }
  listCheckpoints(runId) {
    return Object.values(this.data.checkpoints ?? {}).filter((c) => c.runId === runId).sort((a, b) => a.ts - b.ts);
  }

  async registerCapability(cap) {
    if (!this.data.capabilities.find((c) => c.id === cap.id)) { this.data.capabilities.push(cap); await this.save(); }
    return cap;
  }
  listCapabilities() { return [...this.data.capabilities]; }
  async updateCapability(id, updated) {
    const index = this.data.capabilities.findIndex((cap) => cap.id === id);
    if (index < 0) throw new Error('capability not found');
    this.data.capabilities[index] = updated;
    await this.save();
    return updated;
  }

  registerCitizen(citizen) {
    this.data.citizens = this.data.citizens ?? {};
    if (this.data.citizens[citizen.id]) {
      const error = new Error(`citizen already exists: ${citizen.id}`);
      error.code = 'CITIZEN_EXISTS';
      throw error;
    }
    this.data.citizens[citizen.id] = citizen;
    return this.save().then(() => citizen);
  }
  getCitizen(id) { return this.data.citizens?.[id] ?? null; }
  listCitizens({ owner = null } = {}) {
    return Object.values(this.data.citizens ?? {})
      .filter((citizen) => !owner || citizen.owner === owner)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  async updateCitizen(id, updated) {
    if (!this.data.citizens?.[id]) throw new Error('citizen not found');
    this.data.citizens[id] = updated;
    await this.save();
    return updated;
  }

  async appendCompetenceAssessment(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new TypeError('competence assessment record is required');
    }
    if (typeof record.assessmentId !== 'string' || !record.assessmentId.trim()) {
      throw new TypeError('assessmentId is required');
    }
    this.data.competenceAssessments = this.data.competenceAssessments ?? [];
    if (this.data.competenceAssessments.some((entry) => entry.assessmentId === record.assessmentId)) {
      const error = new Error(`competence assessment already recorded: ${record.assessmentId}`);
      error.code = 'ASSESSMENT_ALREADY_RECORDED';
      throw error;
    }
    const stored = structuredClone(record);
    this.data.competenceAssessments.push(stored);
    await this.save();
    return structuredClone(stored);
  }

  listCompetenceAssessments({ owner, citizenId, capabilityId, capabilityVersion } = {}) {
    return (this.data.competenceAssessments ?? [])
      .filter((entry) => (!owner || entry.owner === owner)
        && (!citizenId || entry.citizenId === citizenId)
        && (!capabilityId || entry.capabilityId === capabilityId)
        && (!capabilityVersion || entry.capabilityVersion === capabilityVersion))
      .sort((a, b) => a.verifiedAt - b.verifiedAt || a.assessmentId.localeCompare(b.assessmentId))
      .map((entry) => structuredClone(entry));
  }

  async listAudit({ limit = 100 } = {}) { return (this.data.audit ?? []).slice(-limit).reverse(); }

  // Append an audit record to a tamper-evident hash chain (#14). Each record
  // carries prevHash (the previous record's hash) and hash (sha256 of
  // prevHash + the record body). Any mutation to a past record breaks every
  // subsequent hash, so verifyAuditChain() detects tampering offline.
  async writeAudit(record) {
    this.data.audit = this.data.audit ?? [];
    const prevHash = this.data.audit.length
      ? this.data.audit[this.data.audit.length - 1].hash ?? AUDIT_GENESIS
      : AUDIT_GENESIS;
    const { hash: _h, prevHash: _p, seq: _s, ...body } = record;
    const seq = this.data.audit.length + 1;
    const ts = record.ts ?? Date.now();
    const hash = auditHash(prevHash, { ...body, seq, ts });
    const entry = { ...record, seq, ts, prevHash, hash };
    this.data.audit.push(entry);
    await this.save();
    return entry;
  }

  // Verify the audit hash chain end-to-end. Returns { ok, count } or
  // { ok: false, brokenAt, reason }. Records written before the chain feature
  // (no hash field) cause verification to report brokenAt at that index.
  verifyAuditChain() {
    const chain = this.data.audit ?? [];
    let prev = AUDIT_GENESIS;
    for (let i = 0; i < chain.length; i++) {
      const e = chain[i];
      if (!e.hash) return { ok: false, brokenAt: i, reason: 'missing hash (pre-chain record)' };
      if (e.prevHash !== prev) return { ok: false, brokenAt: i, reason: 'prevHash mismatch' };
      const { hash: _h, prevHash: _p, ...body } = e;
      const expect = auditHash(prev, body);
      if (e.hash !== expect) return { ok: false, brokenAt: i, reason: 'hash mismatch' };
      prev = e.hash;
    }
    return { ok: true, count: chain.length };
  }
}

// Crash detection on boot (DUR-031). A run marked `running` cannot actually be
// alive when the process just started: its orchestrator is gone. Runs with no
// heartbeat (or one older than staleAfterMs) are marked `interrupted` and
// receive an event, so clients do not wait forever on a dead stream.
export async function recoverInterruptedRuns(store, { staleAfterMs = 30_000, now = Date.now() } = {}) {
  const recovered = [];
  for (const run of Object.values(store.data?.runs ?? {})) {
    if (!run || run.status !== 'running') continue;
    const last = Number(run.lastHeartbeatAt ?? run.createdAt ?? 0);
    if (Number.isFinite(last) && now - last < staleAfterMs) continue;
    run.status = 'interrupted';
    run.phase = 'interrupted';
    run.finishedAt = now;
    run.error = 'no heartbeat: process restarted or run stalled';
    store.appendEvent?.(run.id, { type: 'interrupted', runId: run.id, reason: run.error });
    recovered.push(run);
  }
  if (recovered.length) await store.save?.();
  return recovered;
}