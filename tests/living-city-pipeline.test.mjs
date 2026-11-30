import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { appendEvents, readLedger, verifyLedger } from '../lib/living-city/ledger.mjs';
import { computeFitness } from '../lib/living-city/fitness.mjs';
import { citizenFor } from '../lib/living-city/genome.mjs';
import { runCitizen } from '../lib/living-city/citizen.mjs';
import { WEIGHTS } from '../lib/living-city/ledger.mjs';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const GOOD_TEXT = 'A city should keep a public ledger because it makes every decision reviewable and correctable.';
const QUERIES = [
  { id: 'q1', prompt: 'Why should a city keep a public ledger?', expectedShape: 'text' },
  { id: 'q2', prompt: 'Describe one risk of a public ledger.', expectedShape: 'text' },
];

async function tempRoot() {
  return mkdtemp(join(tmpdir(), 'lc-pipeline-'));
}

async function run(script, args) {
  const { stdout } = await execFileAsync(
    process.execPath,
    [`scripts/living-city/${script}`, ...args],
    { cwd: repoRoot },
  );
  return JSON.parse(stdout);
}

async function expectFailure(promise, pattern) {
  let error = null;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  assert.ok(error, 'expected the command to fail');
  const text = `${error.message}\n${error.stderr ?? ''}\n${error.stdout ?? ''}`;
  assert.match(text, pattern);
}

async function writeArtifact(root, { gen, seed, output, priorDecisions = [] }) {
  const artifact = await runCitizen({
    gen,
    seed,
    queries: QUERIES,
    citizen: citizenFor({ gen, seed }),
    generate: async () => output,
    priorDecisions,
    now: () => `2026-01-0${gen + 1}T00:00:0${seed}.000Z`,
  });
  const path = join(root, 'runs', `gen${gen}`, `seed${seed}`, 'artifact.json');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(artifact, null, 2)}\n`);
  return { artifact, path };
}

async function writeRatings(root, gen, rating) {
  const samples = [
    { decisionId: `g${gen}s1-q1-d1`, rating, rater: 'human-1' },
    { decisionId: `g${gen}s1-q2-d1`, rating, rater: 'human-1' },
    { decisionId: `g${gen}s2-q1-d1`, rating, rater: 'human-2' },
    { decisionId: `g${gen}s2-q2-d1`, rating, rater: 'human-2' },
    { decisionId: `g${gen}s3-q1-d1`, rating, rater: 'human-3' },
  ];
  await mkdir(join(root, 'ratings'), { recursive: true });
  await writeFile(join(root, 'ratings', `gen${gen}.json`), `${JSON.stringify({ gen, samples }, null, 2)}\n`);
}

async function scoreAll(root, gen) {
  for (const seed of [1, 2, 3]) {
    await run('score.mjs', [
      '--gen', String(gen),
      '--seed', String(seed),
      '--root', root,
      '--seeds', '1,2,3',
    ]);
  }
}

async function finalizeAll(root, gen) {
  for (const seed of [1, 2, 3]) {
    await run('finalize.mjs', [
      '--gen', String(gen),
      '--seed', String(seed),
      '--root', root,
    ]);
  }
}

function syntheticFitness({ gen, seed, value, human }) {
  const components = {
    deterministic: value,
    downstream: 0,
    human: value,
    novelty: value,
  };
  return {
    type: 'fitness',
    writer: 'score',
    gen,
    seed,
    fitness: computeFitness(components),
    components,
    weights: { ...WEIGHTS },
    decisionIds: [],
    decisions: 0,
    accepted: 0,
    human,
    downstream: { cited: 0, total: 0, score: 0 },
    novelty: { mean: value, samples: 1 },
    artifactHash: 'b'.repeat(64),
    formula: 'living-city/fitness@1',
  };
}

test('Phase 0 end-to-end: score, finalize, and PASS verdict', async () => {
  const root = await tempRoot();
  try {
    for (const seed of [1, 2, 3]) {
      await writeArtifact(root, { gen: 0, seed, output: 'short' });
    }
    await writeRatings(root, 0, 1);
    await scoreAll(root, 0);
    await finalizeAll(root, 0);

    for (const seed of [1, 2, 3]) {
      await writeArtifact(root, { gen: 1, seed, output: GOOD_TEXT });
    }
    await writeRatings(root, 1, 5);
    await scoreAll(root, 1);
    await finalizeAll(root, 1);

    const verdict = await run('verdict.mjs', [
      '--gen', '1',
      '--baseline', '0',
      '--seeds', '1,2,3',
      '--root', root,
    ]);
    assert.equal(verdict.outcome, 'PASS');
    assert.ok(verdict.lift > verdict.threshold);

    const verified = await run('verify-ledger.mjs', ['--root', root]);
    assert.equal(verified.ok, true);
    assert.equal(verified.counts.run_started, 6);
    assert.equal(verified.counts.decision, 12);
    assert.equal(verified.counts.fitness, 6);
    assert.equal(verified.counts.run_ended, 6);
    assert.equal(verified.counts.verdict, 1);

    const { events } = await readLedger({
      ledgerPath: join(root, 'ledger.jsonl'),
      headPath: join(root, 'ledger.head'),
    });
    const gen0Decisions = events.filter((event) => event.type === 'decision' && event.gen === 0);
    const gen1Decisions = events.filter((event) => event.type === 'decision' && event.gen === 1);
    assert.ok(gen0Decisions.every((decision) => decision.deterministic.pass === false));
    assert.ok(gen1Decisions.every((decision) => decision.deterministic.pass === true));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('score refuses to edit a scored artifact and finalize is idempotent', async () => {
  const root = await tempRoot();
  try {
    const { artifact, path } = await writeArtifact(root, { gen: 0, seed: 1, output: GOOD_TEXT });
    await run('score.mjs', ['--gen', '0', '--seed', '1', '--root', root, '--seeds', '1']);

    await writeFile(path, `${JSON.stringify({ ...artifact, createdAt: 'later' }, null, 2)}\n`);
    await expectFailure(
      run('score.mjs', ['--gen', '0', '--seed', '1', '--root', root, '--seeds', '1']),
      /artifact hash changed/,
    );

    const finalized = await run('finalize.mjs', ['--gen', '0', '--seed', '1', '--root', root]);
    assert.equal(finalized.appended, 1);
    const again = await run('finalize.mjs', ['--gen', '0', '--seed', '1', '--root', root]);
    assert.equal(again.alreadyFinalized, true);

    await expectFailure(
      run('score.mjs', ['--gen', '0', '--seed', '1', '--root', root, '--seeds', '1']),
      /already finalized/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('score recomputes deterministic checks instead of trusting the artifact', async () => {
  const root = await tempRoot();
  try {
    const { artifact, path } = await writeArtifact(root, { gen: 0, seed: 1, output: 'short' });
    artifact.outputs[0].deterministic = { pass: true, score: 1, checks: [] };
    await writeFile(path, `${JSON.stringify(artifact, null, 2)}\n`);

    await run('score.mjs', ['--gen', '0', '--seed', '1', '--root', root, '--seeds', '1']);
    const { events } = await readLedger({
      ledgerPath: join(root, 'ledger.jsonl'),
      headPath: join(root, 'ledger.head'),
    });
    const decision = events.find((event) => event.type === 'decision' && event.decisionId === 'g0s1-q1-d1');
    assert.equal(decision.deterministic.pass, false);
    assert.equal(decision.selfReportedDeterministic.pass, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('score rejects citations to an unknown or same-generation decision', async () => {
  const root = await tempRoot();
  try {
    await writeArtifact(root, { gen: 0, seed: 2, output: GOOD_TEXT });
    await run('score.mjs', ['--gen', '0', '--seed', '2', '--root', root, '--seeds', '1']);

    const { events } = await readLedger({
      ledgerPath: join(root, 'ledger.jsonl'),
      headPath: join(root, 'ledger.head'),
    });
    const sameGen = events.find((event) => event.type === 'decision' && event.decisionId === 'g0s2-q1-d1');

    await writeArtifact(root, {
      gen: 0,
      seed: 1,
      output: GOOD_TEXT,
      priorDecisions: [
        {
          decisionId: sameGen.decisionId,
          gen: 0,
          embedding: sameGen.embedding,
          deterministic: sameGen.deterministic,
        },
      ],
    });
    await expectFailure(
      run('score.mjs', ['--gen', '0', '--seed', '1', '--root', root, '--seeds', '1']),
      /may only cite earlier generations/,
    );

    const unknownRoot = await tempRoot();
    try {
      const { artifact, path } = await writeArtifact(unknownRoot, { gen: 0, seed: 1, output: GOOD_TEXT });
      artifact.outputs[0].cites = ['g9s9-q1-d1'];
      artifact.outputs[0].citationScores = [{ decisionId: 'g9s9-q1-d1', similarity: 1 }];
      await writeFile(path, `${JSON.stringify(artifact, null, 2)}\n`);
      await expectFailure(
        run('score.mjs', ['--gen', '0', '--seed', '1', '--root', unknownRoot, '--seeds', '1']),
        /cites unknown decision/,
      );
    } finally {
      await rm(unknownRoot, { recursive: true, force: true });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('verdict refuses unfinalized runs and missing human ratings', async () => {
  const root = await tempRoot();
  try {
    const ledgerPath = join(root, 'ledger.jsonl');
    const headPath = join(root, 'ledger.head');
    const scoreEvents = [];
    for (const gen of [0, 1]) {
      for (const seed of [1, 2, 3]) {
        scoreEvents.push({
          type: 'run_started',
          writer: 'score',
          gen,
          seed,
          attempt: 1,
          artifactHash: 'b'.repeat(64),
          artifactPath: `runs/gen${gen}/seed${seed}/artifact.json`,
          decisions: 0,
        });
        scoreEvents.push(
          syntheticFitness({
            gen,
            seed,
            value: gen === 0 ? 0.2 : 0.8,
            human: { samples: 0, score: 0, status: 'missing' },
          }),
        );
      }
    }
    const scored = await appendEvents({ ledgerPath, headPath, writer: 'score', events: scoreEvents });

    await expectFailure(
      run('verdict.mjs', ['--gen', '1', '--baseline', '0', '--seeds', '1,2,3', '--root', root]),
      /is not finalized/,
    );

    const finalizeEvents = scored.events
      .filter((event) => event.type === 'fitness')
      .map((event) => ({
        type: 'run_ended',
        writer: 'finalize',
        gen: event.gen,
        seed: event.seed,
        fitnessEventId: event.id,
        fitness: event.fitness,
        decisionIds: [],
      }));
    await appendEvents({ ledgerPath, headPath, writer: 'finalize', events: finalizeEvents });

    await expectFailure(
      run('verdict.mjs', ['--gen', '1', '--baseline', '0', '--seeds', '1,2,3', '--root', root]),
      /five human ratings/,
    );

    const { events, head } = await readLedger({ ledgerPath, headPath });
    assert.equal(verifyLedger(events, { head }).ok, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('verify-ledger exits non-zero when a line is tampered with', async () => {
  const root = await tempRoot();
  try {
    await writeArtifact(root, { gen: 0, seed: 1, output: GOOD_TEXT });
    await run('score.mjs', ['--gen', '0', '--seed', '1', '--root', root, '--seeds', '1']);
    const ledgerPath = join(root, 'ledger.jsonl');
    const raw = await readFile(ledgerPath, 'utf8');
    await writeFile(ledgerPath, raw.replace('"attempt":1', '"attempt":2'));

    try {
      await run('verify-ledger.mjs', ['--root', root]);
      assert.fail('verify-ledger should have failed');
    } catch (error) {
      assert.equal(error.code, 1);
      const output = JSON.parse(error.stdout);
      assert.equal(output.ok, false);
      assert.match(output.errors.join('\n'), /hash mismatch/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
