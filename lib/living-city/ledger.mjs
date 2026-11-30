// Append-only hash-chained ledger for the Living City scoreboard.
//
// One file (`ledger.jsonl`) is the single source of truth. Every line is a
// sealed event; `ledger.head` anchors the newest hash outside the file so a
// truncated or replaced tail is detectable.
//
// Single-writer invariant is enforced in code, not just documented:
//   score    -> run_started, decision, citation, fitness
//   finalize -> run_ended
//   verdict  -> verdict
// Phase B (citizen) never imports this module.

import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { eventHash, isHash, sealEvent } from './hash.mjs';

export const LEDGER_SCHEMA = 1;
export const LEDGER_FILE = 'ledger.jsonl';
export const HEAD_FILE = 'ledger.head';

export const EVENT_TYPES = Object.freeze([
  'run_started',
  'decision',
  'citation',
  'fitness',
  'run_ended',
  'verdict',
]);

const EVENT_TYPE_SET = new Set(EVENT_TYPES);

export const WRITER_EVENTS = Object.freeze({
  score: Object.freeze(['run_started', 'decision', 'citation', 'fitness']),
  finalize: Object.freeze(['run_ended']),
  verdict: Object.freeze(['verdict']),
});

const WRITER_FOR_TYPE = Object.freeze(
  Object.fromEntries(
    Object.entries(WRITER_EVENTS).flatMap(([writer, types]) => types.map((type) => [type, writer])),
  ),
);

export const WEIGHTS = Object.freeze({
  deterministic: 0.4,
  downstream: 0.3,
  human: 0.2,
  novelty: 0.1,
});

export class LedgerError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'LedgerError';
    this.code = 'LEDGER_ERROR';
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isInteger(value, min = Number.MIN_SAFE_INTEGER) {
  return Number.isInteger(value) && value >= min;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isUnit(value) {
  return isFiniteNumber(value) && value >= 0 && value <= 1;
}

function isString(value, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

function push(errors, where, message) {
  errors.push(`${where}: ${message}`);
}

function validateDeterministic(value, errors, where) {
  if (!isObject(value)) return push(errors, where, 'deterministic must be an object');
  if (typeof value.pass !== 'boolean') push(errors, `${where}.pass`, 'must be boolean');
  if (!isUnit(value.score)) push(errors, `${where}.score`, 'must be a number in [0,1]');
  if (!Array.isArray(value.checks)) {
    push(errors, `${where}.checks`, 'must be an array');
    return;
  }
  value.checks.forEach((check, i) => {
    if (!isObject(check)) return push(errors, `${where}.checks[${i}]`, 'must be an object');
    if (!isString(check.name)) push(errors, `${where}.checks[${i}].name`, 'must be a non-empty string');
    if (typeof check.pass !== 'boolean') push(errors, `${where}.checks[${i}].pass`, 'must be boolean');
  });
}

function validateEmbedding(value, errors, where) {
  if (!Array.isArray(value) || value.length === 0) {
    return push(errors, where, 'must be a non-empty array of finite numbers');
  }
  value.forEach((n, i) => {
    if (!isFiniteNumber(n)) push(errors, `${where}[${i}]`, 'must be a finite number');
  });
}

function validateComponents(value, errors, where) {
  if (!isObject(value)) return push(errors, where, 'must be an object');
  for (const key of Object.keys(WEIGHTS)) {
    if (!isUnit(value[key])) push(errors, `${where}.${key}`, 'must be a number in [0,1]');
  }
  for (const key of Object.keys(value)) {
    if (!(key in WEIGHTS)) push(errors, `${where}.${key}`, 'unknown fitness component');
  }
}

function validateWeights(value, errors, where) {
  if (!isObject(value)) return push(errors, where, 'must be an object');
  let sum = 0;
  for (const [key, expected] of Object.entries(WEIGHTS)) {
    if (value[key] !== expected) push(errors, `${where}.${key}`, `must equal ${expected}`);
    if (isFiniteNumber(value[key])) sum += value[key];
  }
  if (Math.abs(sum - 1) > 1e-9) push(errors, where, 'weights must sum to 1');
}

function validateCommon(event, errors, where) {
  if (event.v !== LEDGER_SCHEMA) push(errors, `${where}.v`, `must equal ${LEDGER_SCHEMA}`);
  if (!isString(event.id, { max: 200 })) push(errors, `${where}.id`, 'must be a non-empty string');
  if (!EVENT_TYPE_SET.has(event.type)) push(errors, `${where}.type`, `unknown event type: ${event.type}`);
  if (!isString(event.at) || Number.isNaN(Date.parse(event.at))) {
    push(errors, `${where}.at`, 'must be an ISO-8601 timestamp');
  }
  const expectedWriter = WRITER_FOR_TYPE[event.type];
  if (expectedWriter && event.writer !== expectedWriter) {
    push(errors, `${where}.writer`, `type ${event.type} must be written by ${expectedWriter}`);
  }
  if (event.prevHash !== null && !isHash(event.prevHash)) {
    push(errors, `${where}.prevHash`, 'must be null or a 64-character lowercase hex hash');
  }
  if (!isHash(event.hash)) push(errors, `${where}.hash`, 'must be a 64-character lowercase hex hash');
}

function validateRunStarted(event, errors, where) {
  if (!isInteger(event.gen, 0)) push(errors, `${where}.gen`, 'must be an integer >= 0');
  if (!isInteger(event.seed, 1)) push(errors, `${where}.seed`, 'must be an integer >= 1');
  if (!isInteger(event.attempt, 1)) push(errors, `${where}.attempt`, 'must be an integer >= 1');
  if (!isHash(event.artifactHash)) push(errors, `${where}.artifactHash`, 'must be a sha256 hash');
  if (!isString(event.artifactPath, { max: 500 })) {
    push(errors, `${where}.artifactPath`, 'must be a non-empty relative path');
  }
}

function validateDecision(event, errors, where) {
  if (!isInteger(event.gen, 0)) push(errors, `${where}.gen`, 'must be an integer >= 0');
  if (!isInteger(event.seed, 1)) push(errors, `${where}.seed`, 'must be an integer >= 1');
  if (!isString(event.decisionId, { max: 200 })) push(errors, `${where}.decisionId`, 'must be a string');
  else if (!event.decisionId.startsWith(`g${event.gen}s${event.seed}-`) || !event.decisionId.endsWith('-d1')) {
    push(errors, `${where}.decisionId`, 'must match g<gen>s<seed>-<queryId>-d1');
  }
  if (!isString(event.queryId, { max: 200 })) push(errors, `${where}.queryId`, 'must be a string');
  if (!isString(event.role, { max: 100 })) push(errors, `${where}.role`, 'must be a string');
  if (!isString(event.output, { min: 0, max: 100_000 })) push(errors, `${where}.output`, 'must be a string');
  if (!Array.isArray(event.cites) || event.cites.some((id) => !isString(id, { max: 200 }))) {
    push(errors, `${where}.cites`, 'must be an array of decision ids');
  }
  validateEmbedding(event.embedding, errors, `${where}.embedding`);
  if (!isString(event.embeddingModel, { max: 200 })) {
    push(errors, `${where}.embeddingModel`, 'must be a non-empty string');
  }
  validateDeterministic(event.deterministic, errors, `${where}.deterministic`);
  if (!isHash(event.artifactHash)) push(errors, `${where}.artifactHash`, 'must be a sha256 hash');
}

function validateCitation(event, errors, where) {
  if (!isInteger(event.gen, 0)) push(errors, `${where}.gen`, 'must be an integer >= 0');
  if (!isString(event.citingDecisionId, { max: 200 })) {
    push(errors, `${where}.citingDecisionId`, 'must be a string');
  }
  if (!isString(event.citedDecisionId, { max: 200 })) {
    push(errors, `${where}.citedDecisionId`, 'must be a string');
  }
  if (event.citingDecisionId === event.citedDecisionId) {
    push(errors, where, 'a decision cannot cite itself');
  }
}

function validateFitness(event, errors, where) {
  if (!isInteger(event.gen, 0)) push(errors, `${where}.gen`, 'must be an integer >= 0');
  if (!isInteger(event.seed, 1)) push(errors, `${where}.seed`, 'must be an integer >= 1');
  if (!isUnit(event.fitness)) push(errors, `${where}.fitness`, 'must be a number in [0,1]');
  validateComponents(event.components, errors, `${where}.components`);
  validateWeights(event.weights, errors, `${where}.weights`);
  if (!Array.isArray(event.decisionIds) || event.decisionIds.some((id) => !isString(id, { max: 200 }))) {
    push(errors, `${where}.decisionIds`, 'must be an array of decision ids');
  }
  if (!isInteger(event.decisions, 0)) push(errors, `${where}.decisions`, 'must be an integer >= 0');
  if (!isInteger(event.accepted, 0)) push(errors, `${where}.accepted`, 'must be an integer >= 0');
  if (isInteger(event.accepted, 0) && isInteger(event.decisions, 0) && event.accepted > event.decisions) {
    push(errors, where, 'accepted cannot exceed decisions');
  }
  if (Array.isArray(event.decisionIds) && isInteger(event.decisions, 0) && event.decisionIds.length !== event.decisions) {
    push(errors, `${where}.decisions`, 'must equal decisionIds.length');
  }
  if (isObject(event.components) && isUnit(event.fitness)) {
    const sum = Object.entries(WEIGHTS).reduce(
      (total, [key, weight]) => total + (isUnit(event.components[key]) ? weight * event.components[key] : 0),
      0,
    );
    if (Math.abs(sum - event.fitness) > 1e-6) {
      push(errors, `${where}.fitness`, `does not equal the weighted component sum (${sum})`);
    }
  }
  if (!isObject(event.human)) {
    push(errors, `${where}.human`, 'must be an object');
  } else {
    if (!isInteger(event.human.samples, 0)) push(errors, `${where}.human.samples`, 'must be an integer >= 0');
    if (!isUnit(event.human.score)) push(errors, `${where}.human.score`, 'must be a number in [0,1]');
    if (!['complete', 'missing'].includes(event.human.status)) {
      push(errors, `${where}.human.status`, 'must be complete or missing');
    }
    if (event.human.status === 'complete' && event.human.samples !== 5) {
      push(errors, `${where}.human.samples`, 'must equal 5 when status is complete');
    }
    if (event.human.status === 'missing' && event.human.samples !== 0) {
      push(errors, `${where}.human.samples`, 'must equal 0 when status is missing');
    }
  }
  if (!isObject(event.downstream)) {
    push(errors, `${where}.downstream`, 'must be an object');
  } else {
    if (!isInteger(event.downstream.cited, 0)) push(errors, `${where}.downstream.cited`, 'must be >= 0');
    if (!isInteger(event.downstream.total, 0)) push(errors, `${where}.downstream.total`, 'must be >= 0');
    if (!isUnit(event.downstream.score)) push(errors, `${where}.downstream.score`, 'must be in [0,1]');
    if (isInteger(event.downstream.cited, 0) && isInteger(event.downstream.total, 0)) {
      if (event.downstream.cited > event.downstream.total) {
        push(errors, `${where}.downstream.cited`, 'cannot exceed total');
      }
      const expected = event.downstream.total === 0 ? 0 : event.downstream.cited / event.downstream.total;
      if (isUnit(event.downstream.score) && Math.abs(event.downstream.score - expected) > 1e-9) {
        push(errors, `${where}.downstream.score`, 'must equal cited / total');
      }
    }
  }
  if (!isObject(event.novelty)) {
    push(errors, `${where}.novelty`, 'must be an object');
  } else {
    if (!isUnit(event.novelty.mean)) push(errors, `${where}.novelty.mean`, 'must be in [0,1]');
    if (!isInteger(event.novelty.samples, 0)) push(errors, `${where}.novelty.samples`, 'must be >= 0');
    if (event.novelty.samples === 0 && event.novelty.mean !== 0) {
      push(errors, `${where}.novelty.mean`, 'must be 0 when there are no samples');
    }
  }
  if (!isHash(event.artifactHash)) push(errors, `${where}.artifactHash`, 'must be a sha256 hash');
  if (event.formula !== 'living-city/fitness@1') {
    push(errors, `${where}.formula`, 'must equal living-city/fitness@1');
  }
}

function validateRunEnded(event, errors, where) {
  if (!isInteger(event.gen, 0)) push(errors, `${where}.gen`, 'must be an integer >= 0');
  if (!isInteger(event.seed, 1)) push(errors, `${where}.seed`, 'must be an integer >= 1');
  if (!isString(event.fitnessEventId, { max: 200 })) {
    push(errors, `${where}.fitnessEventId`, 'must be a string');
  }
  if (!isUnit(event.fitness)) push(errors, `${where}.fitness`, 'must be a number in [0,1]');
  if (!Array.isArray(event.decisionIds) || event.decisionIds.some((id) => !isString(id, { max: 200 }))) {
    push(errors, `${where}.decisionIds`, 'must be an array of decision ids');
  }
}

function validateStats(value, errors, where) {
  if (!isObject(value)) return push(errors, where, 'must be an object');
  if (!isFiniteNumber(value.mean)) push(errors, `${where}.mean`, 'must be finite');
  if (!isFiniteNumber(value.sd) || value.sd < 0) push(errors, `${where}.sd`, 'must be finite and >= 0');
  if (!isInteger(value.n, 0)) push(errors, `${where}.n`, 'must be an integer >= 0');
}

function validateVerdict(event, errors, where) {
  if (!isInteger(event.gen, 1)) push(errors, `${where}.gen`, 'must be an integer >= 1');
  if (!isInteger(event.baselineGen, 0)) push(errors, `${where}.baselineGen`, 'must be an integer >= 0');
  if (event.baselineGen >= event.gen) push(errors, where, 'baselineGen must be earlier than gen');
  if (!['PASS', 'FAIL', 'PAUSE'].includes(event.outcome)) {
    push(errors, `${where}.outcome`, 'must be PASS, FAIL, or PAUSE');
  }
  if (!isFiniteNumber(event.lift)) push(errors, `${where}.lift`, 'must be finite');
  if (!isFiniteNumber(event.pooledSd) || event.pooledSd < 0) {
    push(errors, `${where}.pooledSd`, 'must be finite and >= 0');
  }
  if (!isFiniteNumber(event.threshold) || event.threshold < 0) {
    push(errors, `${where}.threshold`, 'must be finite and >= 0');
  }
  validateStats(event.baseline, errors, `${where}.baseline`);
  validateStats(event.candidate, errors, `${where}.candidate`);
  if (isObject(event.baseline) && isObject(event.candidate)) {
    if (isFiniteNumber(event.baseline.mean) && isFiniteNumber(event.candidate.mean) && isFiniteNumber(event.lift)) {
      if (Math.abs(event.lift - (event.candidate.mean - event.baseline.mean)) > 1e-9) {
        push(errors, `${where}.lift`, 'must equal candidate.mean - baseline.mean');
      }
    }
    if (isFiniteNumber(event.pooledSd) && isFiniteNumber(event.threshold)) {
      if (Math.abs(event.threshold - 2 * event.pooledSd) > 1e-9) {
        push(errors, `${where}.threshold`, 'must equal 2 * pooledSd');
      }
    }
    if (Array.isArray(event.seeds)) {
      if (event.baseline.n !== event.seeds.length) push(errors, `${where}.baseline.n`, 'must equal seeds.length');
      if (event.candidate.n !== event.seeds.length) push(errors, `${where}.candidate.n`, 'must equal seeds.length');
    }
    if (isFiniteNumber(event.lift) && isFiniteNumber(event.threshold)) {
      if (event.outcome === 'PASS' && !(event.lift > event.threshold)) {
        push(errors, `${where}.outcome`, 'PASS requires lift > threshold');
      }
      if (event.outcome !== 'PASS' && event.lift > event.threshold) {
        push(errors, `${where}.outcome`, 'only PASS may have lift > threshold');
      }
    }
  }
  if (!Array.isArray(event.seeds) || event.seeds.length < 2 || event.seeds.some((s) => !isInteger(s, 1))) {
    push(errors, `${where}.seeds`, 'must be an array of at least two seed integers');
  }
  if (!Array.isArray(event.fitnessEventIds) || event.fitnessEventIds.some((id) => !isString(id, { max: 200 }))) {
    push(errors, `${where}.fitnessEventIds`, 'must be an array of event ids');
  } else if (Array.isArray(event.seeds) && event.fitnessEventIds.length !== event.seeds.length * 2) {
    push(errors, `${where}.fitnessEventIds`, 'must contain one baseline and one candidate fitness event per seed');
  }
  if (!Array.isArray(event.prior)) push(errors, `${where}.prior`, 'must be an array');
}

function validateEvent(event, errors, where) {
  validateCommon(event, errors, where);
  switch (event.type) {
    case 'run_started': return validateRunStarted(event, errors, where);
    case 'decision': return validateDecision(event, errors, where);
    case 'citation': return validateCitation(event, errors, where);
    case 'fitness': return validateFitness(event, errors, where);
    case 'run_ended': return validateRunEnded(event, errors, where);
    case 'verdict': return validateVerdict(event, errors, where);
    default: return undefined;
  }
}

function crossCheck(events, errors) {
  const decisions = new Map();
  const eventById = new Map();

  for (const event of events) {
    if (isString(event.id)) {
      if (eventById.has(event.id)) errors.push(`duplicate event id: ${event.id}`);
      eventById.set(event.id, event);
    }
    if (event.type === 'decision') {
      if (decisions.has(event.decisionId)) errors.push(`duplicate decisionId: ${event.decisionId}`);
      decisions.set(event.decisionId, event);
    }
  }

  for (const event of events) {
    if (event.type === 'citation') {
      const citing = decisions.get(event.citingDecisionId);
      const cited = decisions.get(event.citedDecisionId);
      if (!citing) {
        errors.push(`citation ${event.id}: unknown citing decision ${event.citingDecisionId}`);
      } else if (citing.gen !== event.gen) {
        errors.push(
          `citation ${event.id}: citation.gen ${event.gen} must equal citing decision gen ${citing.gen}`,
        );
      }
      if (!cited) {
        errors.push(`citation ${event.id}: unknown cited decision ${event.citedDecisionId}`);
      } else {
        if (!(cited.gen < event.gen)) {
          errors.push(`citation ${event.id}: cited decision ${cited.decisionId} must be from an earlier generation`);
        }
        if (cited.deterministic?.pass !== true) {
          errors.push(`citation ${event.id}: cited decision ${cited.decisionId} did not pass deterministic checks`);
        }
      }
    }

    if (event.type === 'fitness') {
      for (const decisionId of event.decisionIds ?? []) {
        const decision = decisions.get(decisionId);
        if (!decision) {
          errors.push(`fitness ${event.id}: unknown decision ${decisionId}`);
        } else if (decision.gen !== event.gen || decision.seed !== event.seed) {
          errors.push(`fitness ${event.id}: decision ${decisionId} does not belong to gen ${event.gen} seed ${event.seed}`);
        }
      }
    }

    if (event.type === 'run_ended') {
      const fitness = eventById.get(event.fitnessEventId);
      if (!fitness || fitness.type !== 'fitness') {
        errors.push(`run_ended ${event.id}: unknown fitness event ${event.fitnessEventId}`);
      } else if (fitness.gen !== event.gen || fitness.seed !== event.seed) {
        errors.push(`run_ended ${event.id}: fitness event does not match gen/seed`);
      } else if (
        Array.isArray(fitness.decisionIds) &&
        Array.isArray(event.decisionIds) &&
        JSON.stringify(fitness.decisionIds) !== JSON.stringify(event.decisionIds)
      ) {
        errors.push(`run_ended ${event.id}: decisionIds do not match the fitness event`);
      }
    }

    if (event.type === 'verdict') {
      for (const eventId of event.fitnessEventIds ?? []) {
        const fitness = eventById.get(eventId);
        if (!fitness || fitness.type !== 'fitness') {
          errors.push(`verdict ${event.id}: unknown fitness event ${eventId}`);
        }
      }
    }
  }
}

export function verifyLedger(events, { head } = {}) {
  const errors = [];
  if (!Array.isArray(events)) {
    return { ok: false, errors: ['ledger must be an array of events'], head: null, count: 0 };
  }

  let previous = null;
  events.forEach((event, index) => {
    const where = `event ${index + 1}`;
    if (!isObject(event)) {
      errors.push(`${where}: must be a JSON object`);
      previous = null;
      return;
    }
    if (event.prevHash !== previous) {
      errors.push(`${where}: prevHash does not match the previous event hash`);
    }
    const computed = eventHash(event);
    if (event.hash !== computed) {
      errors.push(`${where}: hash mismatch (expected ${computed})`);
    }
    validateEvent(event, errors, where);
    previous = isHash(event.hash) ? event.hash : null;
  });

  if (head !== undefined) {
    if (events.length === 0) {
      if (head !== null) errors.push('head is set but the ledger is empty');
    } else if (head === null || head === undefined) {
      errors.push('ledger.head is missing; refusing to trust an unanchored ledger');
    } else if (head !== previous) {
      errors.push(`ledger.head ${head} does not match the last event hash ${previous}`);
    }
  }

  crossCheck(events, errors);

  return { ok: errors.length === 0, errors, head: previous, count: events.length };
}

export async function readLedger({ ledgerPath, headPath }) {
  let raw;
  try {
    raw = await readFile(ledgerPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { events: [], head: null, exists: false };
    throw error;
  }

  const lines = raw.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const events = lines.map((line, index) => {
    if (!line.trim()) throw new LedgerError(`${ledgerPath}:${index + 1}: blank line in ledger`);
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new LedgerError(`${ledgerPath}:${index + 1}: invalid JSON: ${error.message}`);
    }
  });

  let head = null;
  try {
    const text = (await readFile(headPath, 'utf8')).trim();
    head = text || null;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  return { events, head, exists: true };
}

async function writeHead(headPath, head) {
  await mkdir(dirname(headPath), { recursive: true });
  const temp = `${headPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, `${head}\n`, { mode: 0o600 });
  await rename(temp, headPath);
}

async function withLedgerLock(ledgerPath, fn, { timeoutMs = 10_000, staleMs = 30_000 } = {}) {
  const lockPath = `${ledgerPath}.lock`;
  await mkdir(dirname(ledgerPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  let handle = null;

  while (!handle) {
    try {
      handle = await open(lockPath, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > staleMs) {
          await unlink(lockPath);
          continue;
        }
      } catch {
        // The holder released the lock between EEXIST and stat; retry.
      }
      if (Date.now() >= deadline) {
        throw new LedgerError(`ledger is locked by another writer: ${lockPath}`);
      }
      await sleep(25 + Math.floor(Math.random() * 50));
    }
  }

  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    return await fn();
  } finally {
    await handle.close().catch(() => {});
    await unlink(lockPath).catch(() => {});
  }
}

export async function appendEvents({ ledgerPath, headPath, writer, events }) {
  if (!Array.isArray(events) || events.length === 0) {
    throw new LedgerError('appendEvents requires at least one event');
  }
  const allowed = WRITER_EVENTS[writer];
  if (!allowed) throw new LedgerError(`unknown ledger writer: ${writer}`);
  for (const event of events) {
    if (!event || typeof event !== 'object') throw new LedgerError('events must be objects');
    if (!allowed.includes(event.type)) {
      throw new LedgerError(`writer ${writer} may not append ${event.type}`);
    }
    if (event.writer !== writer) {
      throw new LedgerError(`event ${event.type} must declare writer=${writer}`);
    }
  }

  return withLedgerLock(ledgerPath, async () => {
    const { events: existing, head } = await readLedger({ ledgerPath, headPath });
    const current = verifyLedger(existing, { head: existing.length ? head : head ?? null });
    if (!current.ok) {
      throw new LedgerError(`refusing to append to an invalid ledger: ${current.errors[0]}`);
    }

    let previous = current.head;
    const sealed = [];
    for (const event of events) {
      const base = {
        ...event,
        v: LEDGER_SCHEMA,
        id: event.id ?? randomUUID(),
        at: event.at ?? new Date().toISOString(),
        prevHash: previous,
      };
      delete base.hash;
      const next = sealEvent(base);
      sealed.push(next);
      previous = next.hash;
    }

    const combined = verifyLedger([...existing, ...sealed], { head: previous });
    if (!combined.ok) {
      throw new LedgerError(`refusing to append an invalid event: ${combined.errors[0]}`);
    }

    await mkdir(dirname(ledgerPath), { recursive: true });
    const handle = await open(ledgerPath, 'a', 0o600);
    try {
      await handle.writeFile(`${sealed.map((event) => JSON.stringify(event)).join('\n')}\n`);
      await handle.sync();
    } finally {
      await handle.close();
    }

    try {
      await writeHead(headPath, previous);
    } catch (error) {
      throw new LedgerError(
        `events were appended but ledger.head could not be updated (${error.message}); run verify-ledger before continuing`,
        { cause: error },
      );
    }

    return { appended: sealed.length, head: previous, events: sealed };
  });
}

export function eventsFor(events, type) {
  return events.filter((event) => event.type === type);
}

export function latestEvent(events, type, predicate = () => true) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i].type === type && predicate(events[i])) return events[i];
  }
  return null;
}
