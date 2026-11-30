// Phase B citizen runner.
//
// This module only builds an artifact in memory. The CLI writes exactly one
// file (`runs/gen<N>/seed<S>/artifact.json`) and never touches the ledger.
// Scoring, citations, and fitness are Phase 0 writers.

import { checkDeterministic, looksLikeSecret } from './deterministic.mjs';
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, embedText } from './embedding.mjs';
import { buildSystemPrompt } from './genome.mjs';
import { CITATION_LIMIT, CITATION_THRESHOLD, selectCitations } from './citations.mjs';

export const ARTIFACT_SCHEMA = 'living-city/artifact@1';
export const MAX_TESTAMENT_LENGTH = 2_000;
const QUERY_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function artifactRelativePath(gen, seed) {
  return `runs/gen${gen}/seed${seed}/artifact.json`;
}

export function normalizeTestament(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new TypeError('testament must be a string or null');
  const text = value.trim();
  if (!text) return null;
  if (text.length > MAX_TESTAMENT_LENGTH) {
    throw new RangeError(`testament must be at most ${MAX_TESTAMENT_LENGTH} characters`);
  }
  if (looksLikeSecret(text)) throw new Error('testament contains a secret-shaped token');
  return text;
}

export function validateQueries(queries) {
  if (!Array.isArray(queries) || queries.length === 0) {
    throw new TypeError('queries must be a non-empty array');
  }
  const seen = new Set();
  return queries.map((query, index) => {
    if (!query || typeof query !== 'object' || Array.isArray(query)) {
      throw new TypeError(`query ${index + 1} must be an object`);
    }
    if (typeof query.id !== 'string' || !QUERY_ID.test(query.id)) {
      throw new TypeError(`query ${index + 1} has an invalid id; use [a-z0-9][a-z0-9_-]{0,63}`);
    }
    if (seen.has(query.id)) throw new Error(`duplicate query id: ${query.id}`);
    seen.add(query.id);
    if (typeof query.prompt !== 'string' || query.prompt.length === 0 || query.prompt.length > 4_000) {
      throw new TypeError(`query ${query.id} must have a prompt from 1 to 4000 characters`);
    }
    if (
      query.expectedShape !== undefined &&
      query.expectedShape !== null &&
      query.expectedShape !== 'text' &&
      query.expectedShape !== 'json' &&
      (typeof query.expectedShape !== 'object' || Array.isArray(query.expectedShape))
    ) {
      throw new TypeError(`query ${query.id} has an invalid expectedShape`);
    }
    return {
      id: query.id,
      prompt: query.prompt,
      expectedShape: query.expectedShape ?? null,
    };
  });
}

export async function runCitizen({
  gen,
  seed,
  queries,
  citizen,
  generate,
  embed = embedText,
  priorDecisions = [],
  testament = null,
  now = () => new Date().toISOString(),
}) {
  if (!Number.isInteger(gen) || gen < 0) throw new RangeError('gen must be an integer >= 0');
  if (!Number.isInteger(seed) || seed < 1) throw new RangeError('seed must be an integer >= 1');
  if (!citizen || typeof citizen !== 'object') throw new TypeError('citizen is required');
  if (typeof citizen.role !== 'string' || !citizen.role) throw new TypeError('citizen.role is required');
  if (typeof generate !== 'function') throw new TypeError('generate must be a function');
  if (typeof embed !== 'function') throw new TypeError('embed must be a function');
  if (!Array.isArray(priorDecisions)) throw new TypeError('priorDecisions must be an array');

  const normalizedQueries = validateQueries(queries);
  const normalizedTestament = normalizeTestament(testament);
  const system = buildSystemPrompt(citizen);
  const outputs = [];

  for (const query of normalizedQueries) {
    const generated = await generate({
      system,
      prompt: query.prompt,
      query,
      citizen,
    });
    if (typeof generated !== 'string') {
      throw new TypeError(`generator returned ${typeof generated} for query ${query.id}`);
    }

    const output = generated.trim();
    const deterministic = checkDeterministic({ output, query });
    const embedding = embed(output);
    if (
      !Array.isArray(embedding) ||
      embedding.length === 0 ||
      embedding.some((value) => typeof value !== 'number' || !Number.isFinite(value))
    ) {
      throw new TypeError(`embedding for query ${query.id} must be a non-empty array of finite numbers`);
    }

    const citations = selectCitations({
      embedding,
      priorDecisions,
      limit: CITATION_LIMIT,
      threshold: CITATION_THRESHOLD,
    });

    outputs.push({
      queryId: query.id,
      decisionId: `g${gen}s${seed}-${query.id}-d1`,
      role: citizen.role,
      prompt: query.prompt,
      expectedShape: query.expectedShape,
      output,
      cites: citations.cites,
      citationScores: citations.scores,
      embedding,
      embeddingModel: EMBEDDING_MODEL,
      deterministic,
      testament: normalizedTestament,
    });
  }

  return {
    schema: ARTIFACT_SCHEMA,
    gen,
    seed,
    citizen,
    embeddingModel: EMBEDDING_MODEL,
    embeddingDimensions: outputs[0]?.embedding.length ?? EMBEDDING_DIMENSIONS,
    outputs,
    testament: normalizedTestament,
    createdAt: now(),
  };
}
