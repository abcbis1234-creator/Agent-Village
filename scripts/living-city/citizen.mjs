#!/usr/bin/env node
// Phase B citizen runner.
//
// Reads the query set and the ledger (read-only, for citations), runs one
// citizen, and writes exactly one file:
//   runs/gen<N>/seed<S>/artifact.json
//
// It never appends to the ledger. `--stateless` is the control condition: the
// same role and prompt path, with every genome trait and drive zeroed.

import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  chatStreamWithFallback,
  defaultProvider,
  providerChain,
} from '../../lib/llm.mjs';
import { readLedger, verifyLedger } from '../../lib/living-city/ledger.mjs';
import {
  artifactPathFor,
  boolArg,
  intArg,
  livingCityPaths,
  parseArgs,
  printJson,
  repoRoot,
  runCli,
  stringArg,
} from '../../lib/living-city/cli.mjs';
import { citizenFor } from '../../lib/living-city/genome.mjs';
import { artifactRelativePath, runCitizen } from '../../lib/living-city/citizen.mjs';
import { EMBEDDING_MODEL } from '../../lib/living-city/embedding.mjs';

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

runCli(async () => {
  const args = parseArgs();
  const gen = intArg(args, 'gen', { required: true, min: 0 });
  const seed = intArg(args, 'seed', { required: true, min: 1 });
  const paths = livingCityPaths(args);
  const stateless = boolArg(args, 'stateless');

  const queriesPath = resolve(
    stringArg(args, 'queries', join(repoRoot(), 'living-city', 'queries.json')),
  );
  const parsed = JSON.parse(await readFile(queriesPath, 'utf8'));
  const queries = Array.isArray(parsed) ? parsed : parsed?.queries;
  if (!Array.isArray(queries)) {
    throw new Error(`${queriesPath} must contain an array or an object with a queries array`);
  }

  const { events, head } = await readLedger({
    ledgerPath: paths.ledgerPath,
    headPath: paths.headPath,
  });
  const check = verifyLedger(events, { head: events.length ? head : head ?? null });
  if (!check.ok) throw new Error(`ledger verification failed: ${check.errors[0]}`);

  if (events.some((event) => event.type === 'decision' && event.gen === gen && event.seed === seed)) {
    throw new Error(
      `gen ${gen} seed ${seed} already has decisions in the ledger; create a new generation instead of overwriting history`,
    );
  }

  const artifactPath = resolve(
    paths.root,
    stringArg(args, 'artifact', artifactPathFor(paths, gen, seed)),
  );
  const force = boolArg(args, 'force');
  if (!force && (await exists(artifactPath))) {
    throw new Error(`artifact already exists: ${artifactPath}; pass --force to replace an unscored artifact`);
  }

  const citizen = citizenFor({ gen, seed, stateless });
  const provider = stringArg(args, 'provider', defaultProvider());
  const testament = stringArg(args, 'testament', null);

  const priorDecisions = events.filter(
    (event) =>
      event.type === 'decision' &&
      event.gen < gen &&
      event.deterministic?.pass === true,
  );

  const generate = async ({ system, prompt }) => {
    let text = '';
    for await (const chunk of chatStreamWithFallback({
      providers: providerChain(provider, { includeMock: true }),
      system,
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 1_200,
    })) {
      if (chunk.delta) text += chunk.delta;
    }
    return text;
  };

  const artifact = await runCitizen({
    gen,
    seed,
    queries,
    citizen,
    generate,
    priorDecisions,
    testament,
  });

  await mkdir(dirname(artifactPath), { recursive: true });
  await writeFile(
    artifactPath,
    `${JSON.stringify(artifact, null, 2)}\n`,
    force ? { mode: 0o600 } : { mode: 0o600, flag: 'wx' },
  );

  const deterministicPassed = artifact.outputs.filter((output) => output.deterministic.pass).length;
  const citations = artifact.outputs.reduce((total, output) => total + output.cites.length, 0);

  printJson({
    gen,
    seed,
    stateless,
    role: citizen.role,
    genomeId: citizen.genomeId,
    embeddingModel: EMBEDDING_MODEL,
    queries: artifact.outputs.length,
    deterministicPassed,
    citations,
    artifactPath,
    artifactRelativePath: artifactRelativePath(gen, seed),
    provider,
  });
});
