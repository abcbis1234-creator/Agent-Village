#!/usr/bin/env node
// Phase 0 score writer.
//
// Reads one Phase B artifact, recomputes deterministic checks, validates every
// citation, computes fitness, and appends run_started + decision + citation +
// fitness events. It never writes run_ended or verdict.

import { join, resolve } from 'node:path';
import {
  WEIGHTS,
  appendEvents,
  readLedger,
  verifyLedger,
} from '../../lib/living-city/ledger.mjs';
import {
  artifactPathFor,
  intArg,
  listArg,
  livingCityPaths,
  parseArgs,
  printJson,
  rootRelative,
  runCli,
  stringArg,
} from '../../lib/living-city/cli.mjs';
import { readArtifact, validateArtifact } from '../../lib/living-city/artifact.mjs';
import { checkDeterministic } from '../../lib/living-city/deterministic.mjs';
import {
  computeFitness,
  downstreamScore,
  mean,
  noveltyFor,
} from '../../lib/living-city/fitness.mjs';
import { readRatings } from '../../lib/living-city/ratings.mjs';
import { canonicalize } from '../../lib/living-city/canonicalize.mjs';

const DEFAULT_SEEDS = [1, 2, 3];

function round(value, digits = 6) {
  return Number(value.toFixed(digits));
}

function same(left, right) {
  return canonicalize(left) === canonicalize(right);
}

runCli(async () => {
  const args = parseArgs();
  const gen = intArg(args, 'gen', { required: true, min: 0 });
  const seed = intArg(args, 'seed', { required: true, min: 1 });
  const paths = livingCityPaths(args);

  const seeds = listArg(args, 'seeds', DEFAULT_SEEDS);
  if (!seeds.includes(seed)) seeds.push(seed);
  seeds.sort((a, b) => a - b);

  const artifactPath = resolve(
    paths.root,
    stringArg(args, 'artifact', artifactPathFor(paths, gen, seed)),
  );
  const artifact = await readArtifact(artifactPath);
  const { digest, warnings } = validateArtifact(artifact, { gen, seed });
  for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);

  const { events: existing, head } = await readLedger({
    ledgerPath: paths.ledgerPath,
    headPath: paths.headPath,
  });
  const current = verifyLedger(existing, { head: existing.length ? head : head ?? null });
  if (!current.ok) {
    throw new Error(`ledger verification failed: ${current.errors[0]}`);
  }

  if (existing.some((event) => event.type === 'verdict' && event.gen === gen)) {
    throw new Error(`gen ${gen} already has a verdict; create a new generation instead of re-scoring`);
  }
  if (existing.some((event) => event.type === 'run_ended' && event.gen === gen && event.seed === seed)) {
    throw new Error(`gen ${gen} seed ${seed} is already finalized; create a new generation instead`);
  }

  const pairDecisions = existing.filter(
    (event) => event.type === 'decision' && event.gen === gen && event.seed === seed,
  );
  const existingById = new Map(pairDecisions.map((decision) => [decision.decisionId, decision]));
  const artifactIds = new Set(artifact.outputs.map((output) => output.decisionId));

  for (const decision of pairDecisions) {
    if (!artifactIds.has(decision.decisionId)) {
      throw new Error(`artifact omits previously scored decision ${decision.decisionId}`);
    }
    if (decision.artifactHash !== digest) {
      throw new Error(
        `artifact hash changed for gen ${gen} seed ${seed}; create a new generation instead of editing a scored artifact`,
      );
    }
  }

  const records = artifact.outputs.map((output) => ({
    output,
    deterministic: checkDeterministic({ output: output.output, query: output }),
  }));

  let newDecisionCount = 0;
  for (const record of records) {
    const prior = existingById.get(record.output.decisionId);
    if (!prior) {
      newDecisionCount += 1;
      continue;
    }
    const unchanged =
      prior.queryId === record.output.queryId &&
      prior.role === record.output.role &&
      prior.output === record.output.output &&
      prior.embeddingModel === record.output.embeddingModel &&
      same(prior.cites, record.output.cites) &&
      same(prior.embedding, record.output.embedding);
    if (!unchanged) {
      throw new Error(`artifact changed for decision ${record.output.decisionId}; create a new generation`);
    }
  }
  if (pairDecisions.length > 0 && newDecisionCount > 0) {
    throw new Error('cannot add decisions to an already-scored seed; create a new generation');
  }

  // Every citation must point at an earlier, deterministically accepted
  // decision that is already in the ledger.
  const allDecisions = new Map(
    existing
      .filter((event) => event.type === 'decision')
      .map((decision) => [decision.decisionId, decision]),
  );
  for (const record of records) {
    for (const citedId of record.output.cites) {
      const cited = allDecisions.get(citedId);
      if (!cited) {
        throw new Error(`decision ${record.output.decisionId} cites unknown decision ${citedId}`);
      }
      if (!(cited.gen < gen)) {
        throw new Error(`decision ${record.output.decisionId} may only cite earlier generations (${citedId})`);
      }
      if (cited.deterministic?.pass !== true) {
        throw new Error(`decision ${record.output.decisionId} cites ${citedId}, which did not pass deterministic checks`);
      }
    }
  }

  const ratingsPath = resolve(
    paths.root,
    stringArg(args, 'ratings-file', join(paths.ratingsDir, `gen${gen}.json`)),
  );
  const ratings = await readRatings(ratingsPath, { gen, seeds });
  const human =
    ratings.status === 'complete'
      ? { samples: 5, score: ratings.score, status: 'complete' }
      : { samples: 0, score: 0, status: 'missing' };

  const priorAccepted = existing.filter(
    (event) =>
      event.type === 'decision' &&
      event.gen < gen &&
      event.deterministic?.pass === true,
  );
  for (const decision of priorAccepted) {
    if (decision.embeddingModel !== artifact.embeddingModel) {
      throw new Error(
        `embedding model changed: ${decision.embeddingModel} vs ${artifact.embeddingModel}; ` +
          'old and new vectors are not comparable',
      );
    }
    if (decision.embedding.length !== artifact.embeddingDimensions) {
      throw new Error('embedding dimension changed; old and new vectors are not comparable');
    }
  }

  const history = [...priorAccepted];
  let noveltyTotal = 0;
  let noveltySamples = 0;
  for (const record of records) {
    const novelty = noveltyFor(record.output.embedding, history, { limit: 20 });
    record.novelty = novelty;
    if (record.deterministic.pass) {
      noveltyTotal += novelty.novelty;
      noveltySamples += 1;
      history.push({
        decisionId: record.output.decisionId,
        embedding: record.output.embedding,
        deterministic: record.deterministic,
        gen,
        seed,
      });
    }
  }

  const deterministic = mean(records.map((record) => record.deterministic.score));
  const novelty = noveltySamples ? noveltyTotal / noveltySamples : 0;
  const accepted = records.filter((record) => record.deterministic.pass).length;

  const newDecisions = records
    .filter((record) => !existingById.has(record.output.decisionId))
    .map((record) => ({
      decisionId: record.output.decisionId,
      gen,
      seed,
      deterministic: record.deterministic,
      embedding: record.output.embedding,
    }));

  const existingCitations = existing.filter((event) => event.type === 'citation');
  const citationKeys = new Set(
    existingCitations.map((citation) => `${citation.citingDecisionId}\u0000${citation.citedDecisionId}`),
  );
  const newCitations = [];
  for (const record of records) {
    for (const citedId of record.output.cites) {
      const key = `${record.output.decisionId}\u0000${citedId}`;
      if (citationKeys.has(key)) continue;
      citationKeys.add(key);
      newCitations.push({
        type: 'citation',
        writer: 'score',
        gen,
        citingDecisionId: record.output.decisionId,
        citedDecisionId: citedId,
      });
    }
  }

  const downstream = downstreamScore({
    gen,
    decisions: [
      ...existing.filter((event) => event.type === 'decision'),
      ...newDecisions,
    ],
    citations: [...existingCitations, ...newCitations],
  });

  const components = {
    deterministic,
    downstream: downstream.score,
    human: human.score,
    novelty,
  };
  const fitness = computeFitness(components);

  const attempt =
    existing.filter(
      (event) => event.type === 'run_started' && event.gen === gen && event.seed === seed,
    ).length + 1;

  const events = [
    {
      type: 'run_started',
      writer: 'score',
      gen,
      seed,
      attempt,
      artifactHash: digest,
      artifactPath: rootRelative(paths, artifactPath),
      decisions: records.length,
    },
  ];

  for (const record of records) {
    if (existingById.has(record.output.decisionId)) continue;
    events.push({
      type: 'decision',
      writer: 'score',
      gen,
      seed,
      decisionId: record.output.decisionId,
      queryId: record.output.queryId,
      role: record.output.role,
      output: record.output.output,
      cites: record.output.cites,
      embedding: record.output.embedding,
      embeddingModel: record.output.embeddingModel,
      deterministic: record.deterministic,
      selfReportedDeterministic: record.output.deterministic,
      artifactHash: digest,
    });
  }

  events.push(...newCitations);
  events.push({
    type: 'fitness',
    writer: 'score',
    gen,
    seed,
    fitness,
    components,
    weights: { ...WEIGHTS },
    decisionIds: records.map((record) => record.output.decisionId),
    decisions: records.length,
    accepted,
    human,
    downstream: {
      cited: downstream.cited,
      total: downstream.total,
      score: downstream.score,
    },
    novelty: {
      mean: novelty,
      samples: noveltySamples,
    },
    artifactHash: digest,
    formula: 'living-city/fitness@1',
  });

  const result = await appendEvents({
    ledgerPath: paths.ledgerPath,
    headPath: paths.headPath,
    writer: 'score',
    events,
  });

  printJson({
    gen,
    seed,
    fitness: round(fitness),
    components: {
      deterministic: round(components.deterministic),
      downstream: round(components.downstream),
      human: round(components.human),
      novelty: round(components.novelty),
    },
    accepted,
    decisions: records.length,
    humanStatus: human.status,
    appended: result.appended,
    head: result.head,
    artifactHash: digest,
  });
});
