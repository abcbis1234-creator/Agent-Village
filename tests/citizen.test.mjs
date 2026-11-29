import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  ARTIFACT_SCHEMA,
  normalizeTestament,
  runCitizen,
  validateQueries,
} from '../lib/living-city/citizen.mjs';
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  embedText,
  tokenize,
} from '../lib/living-city/embedding.mjs';
import {
  CITIZEN_ROLES,
  DRIVE_NAMES,
  GENOME_TRAITS,
  buildSystemPrompt,
  citizenFor,
  genomeFor,
  roleFor,
} from '../lib/living-city/genome.mjs';
import {
  checkDeterministic,
  isRefusal,
  looksLikeSecret,
} from '../lib/living-city/deterministic.mjs';
import { selectCitations } from '../lib/living-city/citations.mjs';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const GOOD_TEXT = 'A city should keep a public ledger because it makes every decision reviewable and correctable.';

test('deterministic checks cover length, refusal, secrets, and shape', () => {
  const good = checkDeterministic({ output: GOOD_TEXT, query: { expectedShape: 'text' } });
  assert.equal(good.pass, true);
  assert.equal(good.score, 1);

  const short = checkDeterministic({ output: 'too short', query: {} });
  assert.equal(short.pass, false);
  assert.equal(short.checks.find((check) => check.name === 'length').pass, false);

  const refusal = checkDeterministic({
    output: "I can't help with that request because it is outside my scope.",
    query: {},
  });
  assert.equal(refusal.pass, false);
  assert.equal(isRefusal("I can't help with that request because it is outside my scope."), true);

  const secret = checkDeterministic({
    output: 'Here is the key sk-abcdefghijklmnopqrstuvwx and some more text.',
    query: {},
  });
  assert.equal(secret.pass, false);
  assert.equal(looksLikeSecret('sk-abcdefghijklmnopqrstuvwx'), true);
  assert.equal(looksLikeSecret('github_pat_11ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'), true);
});

test('deterministic JSON shape checks are strict', () => {
  const schema = {
    type: 'object',
    required: ['decision', 'reason', 'confidence'],
    properties: {
      decision: { type: 'string' },
      reason: { type: 'string' },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
    },
    additionalProperties: false,
  };
  const valid = '{"decision":"yes","reason":"more access","confidence":0.8}';
  assert.equal(checkDeterministic({ output: valid, query: { expectedShape: schema } }).pass, true);

  const missing = '{"decision":"yes","confidence":0.8}';
  assert.equal(checkDeterministic({ output: missing, query: { expectedShape: schema } }).pass, false);

  const range = '{"decision":"yes","reason":"more access","confidence":1.5}';
  assert.equal(checkDeterministic({ output: range, query: { expectedShape: schema } }).pass, false);

  const extra = '{"decision":"yes","reason":"more access","confidence":0.8,"x":1}';
  assert.equal(checkDeterministic({ output: extra, query: { expectedShape: schema } }).pass, false);

  assert.equal(checkDeterministic({ output: 'not json', query: { expectedShape: 'json' } }).pass, false);
});

test('the pinned embedding is deterministic, normalized, and non-trivial', () => {
  assert.deepEqual(tokenize('The City, the CITY!'), ['the', 'city', 'the', 'city']);
  const first = embedText(GOOD_TEXT);
  const second = embedText(GOOD_TEXT);
  assert.equal(first.length, EMBEDDING_DIMENSIONS);
  assert.deepEqual(first, second);
  assert.ok(first.some((value) => value !== 0));
  const norm = Math.sqrt(first.reduce((total, value) => total + value * value, 0));
  assert.ok(Math.abs(norm - 1) < 1e-9);
  assert.notDeepEqual(first, embedText('A completely different sentence about gardens and buses.'));
  assert.deepEqual(embedText(''), new Array(EMBEDDING_DIMENSIONS).fill(0));
  assert.equal(embedText('short', { dimensions: 8 }).length, 8);
});

test('genomes are deterministic, bounded, and role-scoped', () => {
  const first = genomeFor(0, 1);
  assert.deepEqual(first, genomeFor(0, 1));
  assert.notDeepEqual(first, genomeFor(0, 2));
  for (const trait of GENOME_TRAITS) {
    assert.ok(first.traits[trait] >= 0 && first.traits[trait] <= 1);
  }
  DRIVE_NAMES.forEach((drive, index) => {
    assert.equal(first.drives[drive], first.traits[GENOME_TRAITS[index]]);
  });

  const citizen = citizenFor({ gen: 0, seed: 1 });
  assert.equal(citizen.role, roleFor(0, 1));
  assert.ok(CITIZEN_ROLES.includes(citizen.role));
  assert.equal(citizen.stateless, false);
});

test('--stateless zeroes genome and drives without changing the role or prompt path', () => {
  const stateful = citizenFor({ gen: 3, seed: 2 });
  const stateless = citizenFor({ gen: 3, seed: 2, stateless: true });

  assert.equal(stateless.role, stateful.role);
  assert.equal(stateless.id, stateful.id);
  assert.equal(stateless.stateless, true);
  for (const trait of GENOME_TRAITS) assert.equal(stateless.genome.traits[trait], 0);
  for (const drive of DRIVE_NAMES) assert.equal(stateless.genome.drives[drive], 0);
  assert.notEqual(stateless.genomeId, stateful.genomeId);

  const statefulPrompt = buildSystemPrompt(stateful);
  const statelessPrompt = buildSystemPrompt(stateless);
  assert.equal(statefulPrompt.split('\n').length, statelessPrompt.split('\n').length);
  for (const trait of GENOME_TRAITS) {
    assert.match(statefulPrompt, new RegExp(`${trait}=\\d\\.\\d{4}`));
    assert.match(statelessPrompt, new RegExp(`${trait}=0\\.0000`));
  }
  assert.doesNotMatch(statelessPrompt, /stateless|control|baseline/i);
  assert.throws(() => buildSystemPrompt({ ...stateful, role: 'unknown' }), /unknown citizen role/);
});

test('citation selection keeps the top three similarities strictly above 0.6', () => {
  const prior = [
    { decisionId: 'a', embedding: [1, 0], deterministic: { pass: true } },
    { decisionId: 'b', embedding: [0.8, 0.6], deterministic: { pass: true } },
    { decisionId: 'c', embedding: [0.6, 0.8], deterministic: { pass: true } },
    { decisionId: 'd', embedding: [0.7, 0.714], deterministic: { pass: true } },
    { decisionId: 'e', embedding: [1, 0], deterministic: { pass: false } },
    { decisionId: 'f', embedding: [0, 1], deterministic: { pass: true } },
  ];
  const result = selectCitations({ embedding: [1, 0], priorDecisions: prior });
  assert.deepEqual(result.cites, ['a', 'b', 'd']);
  assert.equal(result.scores[0].similarity, 1);
  assert.ok(result.scores.every((score) => score.similarity > 0.6));
  assert.throws(
    () => selectCitations({ embedding: [1, 0], priorDecisions: [{ decisionId: 'x', embedding: [1], deterministic: { pass: true } }] }),
    /dimension mismatch/,
  );
});

test('query validation rejects duplicate and unsafe ids', () => {
  assert.equal(validateQueries([{ id: 'q1', prompt: 'A question' }]).length, 1);
  assert.throws(() => validateQueries([]), /non-empty/);
  assert.throws(() => validateQueries([{ id: 'Q 1', prompt: 'x' }]), /invalid id/);
  assert.throws(
    () => validateQueries([{ id: 'q1', prompt: 'a' }, { id: 'q1', prompt: 'b' }]),
    /duplicate query id/,
  );
  assert.throws(() => validateQueries([{ id: 'q1', prompt: '' }]), /prompt/);
});

test('testament is pinned to null by default and rejects secrets', () => {
  assert.equal(normalizeTestament(undefined), null);
  assert.equal(normalizeTestament(''), null);
  assert.equal(normalizeTestament('  a closing note  '), 'a closing note');
  assert.throws(() => normalizeTestament('x'.repeat(2_001)), /at most/);
  assert.throws(() => normalizeTestament('sk-abcdefghijklmnopqrstuvwx'), /secret/);
});

test('runCitizen produces the artifact contract and citations', async () => {
  const prior = {
    decisionId: 'g0s1-q1-d1',
    gen: 0,
    embedding: embedText(GOOD_TEXT),
    deterministic: { pass: true, score: 1 },
  };
  const queries = [
    { id: 'q1', prompt: 'Why keep a ledger?', expectedShape: 'text' },
    { id: 'q2', prompt: 'Describe the risk.', expectedShape: 'text' },
  ];
  const artifact = await runCitizen({
    gen: 1,
    seed: 1,
    queries,
    citizen: citizenFor({ gen: 1, seed: 1 }),
    generate: async () => GOOD_TEXT,
    priorDecisions: [prior],
    now: () => '2026-01-01T00:00:00.000Z',
  });

  assert.equal(artifact.schema, ARTIFACT_SCHEMA);
  assert.equal(artifact.gen, 1);
  assert.equal(artifact.seed, 1);
  assert.equal(artifact.citizen.role, artifact.outputs[0].role);
  assert.equal(artifact.embeddingModel, EMBEDDING_MODEL);
  assert.equal(artifact.embeddingDimensions, EMBEDDING_DIMENSIONS);
  assert.equal(artifact.createdAt, '2026-01-01T00:00:00.000Z');
  assert.equal(artifact.testament, null);
  assert.equal(artifact.outputs.length, 2);

  for (const output of artifact.outputs) {
    assert.equal(output.decisionId, `g1s1-${output.queryId}-d1`);
    assert.equal(output.role, artifact.citizen.role);
    assert.equal(output.embeddingModel, EMBEDDING_MODEL);
    assert.equal(output.testament, null);
    assert.equal(output.deterministic.pass, true);
    assert.deepEqual(output.cites, [prior.decisionId]);
  }
});

test('runCitizen records failed outputs instead of throwing', async () => {
  const artifact = await runCitizen({
    gen: 0,
    seed: 1,
    queries: [{ id: 'q1', prompt: 'A question', expectedShape: 'text' }],
    citizen: citizenFor({ gen: 0, seed: 1 }),
    generate: async () => '',
  });
  assert.equal(artifact.outputs[0].output, '');
  assert.equal(artifact.outputs[0].deterministic.pass, false);
  assert.deepEqual(artifact.outputs[0].cites, []);
});

test('runCitizen rejects a non-string generator result', async () => {
  await assert.rejects(
    runCitizen({
      gen: 0,
      seed: 1,
      queries: [{ id: 'q1', prompt: 'A question' }],
      citizen: citizenFor({ gen: 0, seed: 1 }),
      generate: async () => 42,
    }),
    /generator returned number/,
  );
});

test('citizen CLI writes only the artifact and supports --stateless', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lc-citizen-'));
  try {
    const queriesPath = join(dir, 'queries.json');
    await writeFile(
      queriesPath,
      JSON.stringify([
        { id: 'q1', prompt: 'Why should a city keep a public ledger?', expectedShape: 'text' },
      ]),
    );

    const statefulRoot = join(dir, 'stateful');
    const stateful = await execFileAsync(
      process.execPath,
      [
        'scripts/living-city/citizen.mjs',
        '--gen', '0',
        '--seed', '1',
        '--root', statefulRoot,
        '--queries', queriesPath,
        '--provider', 'mock',
      ],
      { cwd: repoRoot },
    );
    const statefulSummary = JSON.parse(stateful.stdout);
    assert.equal(statefulSummary.stateless, false);
    assert.deepEqual(await readdir(join(statefulRoot, 'runs', 'gen0', 'seed1')), ['artifact.json']);
    assert.equal((await readdir(statefulRoot)).includes('ledger.jsonl'), false);
    assert.equal((await readdir(statefulRoot)).includes('ledger.head'), false);

    const statefulArtifact = JSON.parse(
      await readFile(join(statefulRoot, 'runs', 'gen0', 'seed1', 'artifact.json'), 'utf8'),
    );
    assert.ok(Object.values(statefulArtifact.citizen.genome.traits).some((value) => value !== 0));

    const statelessRoot = join(dir, 'stateless');
    const stateless = await execFileAsync(
      process.execPath,
      [
        'scripts/living-city/citizen.mjs',
        '--gen', '0',
        '--seed', '1',
        '--root', statelessRoot,
        '--queries', queriesPath,
        '--provider', 'mock',
        '--stateless',
      ],
      { cwd: repoRoot },
    );
    const statelessSummary = JSON.parse(stateless.stdout);
    assert.equal(statelessSummary.stateless, true);
    const statelessArtifact = JSON.parse(
      await readFile(join(statelessRoot, 'runs', 'gen0', 'seed1', 'artifact.json'), 'utf8'),
    );
    assert.equal(statelessArtifact.citizen.stateless, true);
    assert.equal(statelessArtifact.citizen.role, statefulArtifact.citizen.role);
    for (const trait of GENOME_TRAITS) assert.equal(statelessArtifact.citizen.genome.traits[trait], 0);
    for (const drive of DRIVE_NAMES) assert.equal(statelessArtifact.citizen.genome.drives[drive], 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Phase B source does not import a ledger writer', async () => {
  const source = await readFile(join(repoRoot, 'scripts', 'living-city', 'citizen.mjs'), 'utf8');
  assert.equal(source.includes('appendEvents'), false);
  assert.equal(source.includes('run_ended'), false);
  assert.equal(source.includes('type: \'decision\''), false);
});
