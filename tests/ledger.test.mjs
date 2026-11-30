import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  LedgerError,
  WEIGHTS,
  appendEvents,
  readLedger,
  verifyLedger,
} from '../lib/living-city/ledger.mjs';
import { canonicalize } from '../lib/living-city/canonicalize.mjs';
import { eventHash, sealEvent } from '../lib/living-city/hash.mjs';
import { computeFitness } from '../lib/living-city/fitness.mjs';

const ARTIFACT_HASH = 'a'.repeat(64);

async function tempPaths() {
  const dir = await mkdtemp(join(tmpdir(), 'lc-ledger-'));
  return {
    dir,
    ledgerPath: join(dir, 'ledger.jsonl'),
    headPath: join(dir, 'ledger.head'),
  };
}

function runStarted(overrides = {}) {
  return {
    type: 'run_started',
    writer: 'score',
    gen: 0,
    seed: 1,
    attempt: 1,
    artifactHash: ARTIFACT_HASH,
    artifactPath: 'runs/gen0/seed1/artifact.json',
    ...overrides,
  };
}

function fitnessEvent(overrides = {}) {
  const components = {
    deterministic: 1,
    downstream: 0,
    human: 1,
    novelty: 1,
    ...overrides.components,
  };
  return {
    type: 'fitness',
    writer: 'score',
    gen: 0,
    seed: 1,
    fitness: computeFitness(components),
    components,
    weights: { ...WEIGHTS },
    decisionIds: [],
    decisions: 0,
    accepted: 0,
    human: { samples: 5, score: 1, status: 'complete' },
    downstream: { cited: 0, total: 0, score: components.downstream },
    novelty: { mean: components.novelty, samples: 1 },
    artifactHash: ARTIFACT_HASH,
    formula: 'living-city/fitness@1',
    ...overrides,
  };
}

function decisionEvent(overrides = {}) {
  return {
    type: 'decision',
    writer: 'score',
    gen: 0,
    seed: 1,
    decisionId: 'g0s1-q1-d1',
    queryId: 'q1',
    role: 'planner',
    output: 'A sufficiently long deterministic output for the test.',
    cites: [],
    embedding: [1, 0, 0],
    embeddingModel: 'living-city-hash-v1',
    deterministic: { pass: true, score: 1, checks: [] },
    artifactHash: ARTIFACT_HASH,
    ...overrides,
  };
}

test('canonicalize sorts keys recursively and preserves arrays', () => {
  assert.equal(
    canonicalize({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } }),
    '{"a":{"c":[3,{"y":2,"z":1}],"d":2},"b":1}',
  );
  assert.equal(canonicalize(-0), '0');
  assert.equal(canonicalize('é'), '"é"');
});

test('canonicalize rejects values that are not canonical JSON', () => {
  assert.throws(() => canonicalize({ a: undefined }), /undefined/);
  assert.throws(() => canonicalize([1, Number.NaN]), /non-finite/);
  assert.throws(() => canonicalize({ a: 1n }), /BigInt/);
  assert.throws(() => canonicalize(new Date()), /non-plain/);
  const cycle = {};
  cycle.self = cycle;
  assert.throws(() => canonicalize(cycle), /cycle/);
});

test('event hashes are stable and ignore the hash field', () => {
  const event = { v: 1, type: 'run_started', gen: 0, seed: 1, prevHash: null };
  const first = eventHash(event);
  assert.equal(eventHash({ ...event, hash: 'ignored' }), first);
  assert.notEqual(eventHash({ ...event, seed: 2 }), first);
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(sealEvent(event).hash, first);
});

test('appendEvents writes a verifiable chain and head anchor', async () => {
  const paths = await tempPaths();
  try {
    const first = await appendEvents({
      ...paths,
      writer: 'score',
      events: [runStarted(), fitnessEvent()],
    });
    assert.equal(first.appended, 2);

    const ended = await appendEvents({
      ...paths,
      writer: 'finalize',
      events: [
        {
          type: 'run_ended',
          writer: 'finalize',
          gen: 0,
          seed: 1,
          fitnessEventId: first.events[1].id,
          fitness: first.events[1].fitness,
          decisionIds: [],
        },
      ],
    });
    assert.equal(ended.appended, 1);

    const { events, head } = await readLedger(paths);
    assert.equal(events.length, 3);
    assert.equal(head, events[2].hash);
    assert.deepEqual(verifyLedger(events, { head }), {
      ok: true,
      errors: [],
      head: events[2].hash,
      count: 3,
    });
    assert.equal((await readFile(paths.headPath, 'utf8')).trim(), events[2].hash);
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('appendEvents enforces the single-writer invariant', async () => {
  const paths = await tempPaths();
  try {
    await assert.rejects(
      appendEvents({
        ...paths,
        writer: 'score',
        events: [{ type: 'run_ended', writer: 'score', gen: 0, seed: 1 }],
      }),
      /may not append run_ended/,
    );
    await assert.rejects(
      appendEvents({
        ...paths,
        writer: 'finalize',
        events: [fitnessEvent({ writer: 'finalize' })],
      }),
      /may not append fitness/,
    );
    await assert.rejects(
      appendEvents({
        ...paths,
        writer: 'citizen',
        events: [runStarted()],
      }),
      /unknown ledger writer/,
    );
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('tampering with an event, the head, or truncating the log is detected', async () => {
  const paths = await tempPaths();
  try {
    await appendEvents({ ...paths, writer: 'score', events: [runStarted(), fitnessEvent()] });
    const original = await readFile(paths.ledgerPath, 'utf8');

    await writeFile(paths.ledgerPath, original.replace('"attempt":1', '"attempt":2'));
    let { events, head } = await readLedger(paths);
    let result = verifyLedger(events, { head });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /hash mismatch/);

    await writeFile(paths.ledgerPath, original);
    await writeFile(paths.headPath, `${'0'.repeat(64)}\n`);
    ({ events, head } = await readLedger(paths));
    result = verifyLedger(events, { head });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /ledger\.head/);

    await writeFile(paths.headPath, `${original.trim().split('\n').at(-1)}\n`);
    const lines = original.trim().split('\n');
    await writeFile(paths.ledgerPath, `${lines[0]}\n`);
    ({ events, head } = await readLedger(paths));
    result = verifyLedger(events, { head });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /ledger\.head/);
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('verifyLedger rejects a writer that does not own the event type', () => {
  const event = sealEvent({
    v: 1,
    id: 'event-1',
    at: new Date().toISOString(),
    prevHash: null,
    ...fitnessEvent({ writer: 'finalize' }),
  });
  const result = verifyLedger([event], { head: event.hash });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /must be written by score/);
});

test('verifyLedger rejects duplicate decision ids', () => {
  const first = sealEvent({
    v: 1,
    id: 'event-1',
    at: new Date().toISOString(),
    prevHash: null,
    ...decisionEvent(),
  });
  const second = sealEvent({
    v: 1,
    id: 'event-2',
    at: new Date().toISOString(),
    prevHash: first.hash,
    ...decisionEvent(),
  });
  const result = verifyLedger([first, second], { head: second.hash });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /duplicate decisionId/);
});

test('verifyLedger enforces citation generation and acceptance rules', () => {
  const prior = sealEvent({
    v: 1,
    id: 'event-1',
    at: new Date().toISOString(),
    prevHash: null,
    ...decisionEvent({ deterministic: { pass: false, score: 0.5, checks: [] } }),
  });
  const citing = sealEvent({
    v: 1,
    id: 'event-2',
    at: new Date().toISOString(),
    prevHash: prior.hash,
    ...decisionEvent({
      decisionId: 'g1s1-q1-d1',
      queryId: 'q1',
      gen: 1,
      cites: [prior.decisionId],
    }),
  });
  const citation = sealEvent({
    v: 1,
    id: 'event-3',
    at: new Date().toISOString(),
    prevHash: citing.hash,
    type: 'citation',
    writer: 'score',
    gen: 1,
    citingDecisionId: citing.decisionId,
    citedDecisionId: prior.decisionId,
  });
  const result = verifyLedger([prior, citing, citation], { head: citation.hash });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /did not pass deterministic checks/);
});

test('readLedger reports a missing ledger as empty', async () => {
  const paths = await tempPaths();
  try {
    assert.deepEqual(await readLedger(paths), { events: [], head: null, exists: false });
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('appendEvents refuses to continue a ledger with a broken chain', async () => {
  const paths = await tempPaths();
  try {
    await appendEvents({ ...paths, writer: 'score', events: [runStarted()] });
    const raw = await readFile(paths.ledgerPath, 'utf8');
    await writeFile(paths.ledgerPath, raw.replace('"attempt":1', '"attempt":9'));
    await assert.rejects(
      appendEvents({ ...paths, writer: 'score', events: [fitnessEvent()] }),
      LedgerError,
    );
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});
