// Artifact loading and validation for Phase B outputs.
//
// Phase B owns the file; Phase 0 owns the interpretation. Validation is strict
// so a malformed or hand-edited artifact cannot enter the ledger.

import { readFile } from 'node:fs/promises';
import { canonicalize } from './canonicalize.mjs';
import { sha256Hex } from './hash.mjs';
import { ARTIFACT_SCHEMA } from './citizen.mjs';
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from './embedding.mjs';
import { checkDeterministic } from './deterministic.mjs';

export class ArtifactError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ArtifactError';
    this.code = 'ARTIFACT_ERROR';
  }
}

const QUERY_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isString(value, min = 1, max = Number.MAX_SAFE_INTEGER) {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

function assert(condition, message) {
  if (!condition) throw new ArtifactError(message);
}

export async function readArtifact(path) {
  let raw;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new ArtifactError(`artifact not found: ${path}`);
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new ArtifactError(`artifact is not valid JSON: ${path}: ${error.message}`);
  }
}

export function artifactDigest(artifact) {
  return sha256Hex(canonicalize(artifact));
}

export function validateArtifact(artifact, { gen, seed }) {
  assert(isObject(artifact), 'artifact must be a JSON object');
  assert(artifact.schema === ARTIFACT_SCHEMA, `artifact.schema must equal ${ARTIFACT_SCHEMA}`);
  assert(artifact.gen === gen, `artifact.gen ${artifact.gen} does not match --gen ${gen}`);
  assert(artifact.seed === seed, `artifact.seed ${artifact.seed} does not match --seed ${seed}`);
  assert(isObject(artifact.citizen), 'artifact.citizen must be an object');
  assert(isString(artifact.citizen.role), 'artifact.citizen.role must be a string');
  assert(typeof artifact.citizen.stateless === 'boolean', 'artifact.citizen.stateless must be boolean');
  assert(artifact.embeddingModel === EMBEDDING_MODEL, `artifact.embeddingModel must equal ${EMBEDDING_MODEL}`);
  assert(
    artifact.embeddingDimensions === EMBEDDING_DIMENSIONS,
    `artifact.embeddingDimensions must equal ${EMBEDDING_DIMENSIONS}`,
  );
  assert(Array.isArray(artifact.outputs) && artifact.outputs.length > 0, 'artifact.outputs must be a non-empty array');
  assert(
    artifact.testament === null || isString(artifact.testament, 1, 2_000),
    'artifact.testament must be null or a non-empty string',
  );

  const queryIds = new Set();
  const decisionIds = new Set();
  const warnings = [];

  artifact.outputs.forEach((output, index) => {
    const where = `artifact.outputs[${index}]`;
    assert(isObject(output), `${where} must be an object`);
    assert(isString(output.queryId) && QUERY_ID.test(output.queryId), `${where}.queryId is invalid`);
    assert(!queryIds.has(output.queryId), `${where}.queryId is duplicated: ${output.queryId}`);
    queryIds.add(output.queryId);

    const expectedDecisionId = `g${gen}s${seed}-${output.queryId}-d1`;
    assert(output.decisionId === expectedDecisionId, `${where}.decisionId must equal ${expectedDecisionId}`);
    assert(!decisionIds.has(output.decisionId), `${where}.decisionId is duplicated`);
    decisionIds.add(output.decisionId);

    assert(output.role === artifact.citizen.role, `${where}.role must come from citizen.role`);
    assert(isString(output.prompt, 1, 4_000), `${where}.prompt must be a string`);
    assert(
      output.expectedShape === null ||
        output.expectedShape === 'text' ||
        output.expectedShape === 'json' ||
        isObject(output.expectedShape),
      `${where}.expectedShape is invalid`,
    );
    assert(typeof output.output === 'string', `${where}.output must be a string`);
    assert(Array.isArray(output.cites), `${where}.cites must be an array`);
    assert(new Set(output.cites).size === output.cites.length, `${where}.cites contains duplicates`);
    assert(output.cites.every((id) => isString(id, 1, 200)), `${where}.cites must contain decision ids`);
    assert(!output.cites.includes(output.decisionId), `${where} cannot cite itself`);

    assert(Array.isArray(output.embedding) && output.embedding.length > 0, `${where}.embedding is empty`);
    assert(
      output.embedding.every((value) => typeof value === 'number' && Number.isFinite(value)),
      `${where}.embedding must contain finite numbers`,
    );
    assert(
      output.embedding.length === artifact.embeddingDimensions,
      `${where}.embedding length must equal artifact.embeddingDimensions`,
    );
    assert(output.embeddingModel === artifact.embeddingModel, `${where}.embeddingModel must match the artifact`);
    assert(
      output.testament === null || isString(output.testament, 1, 2_000),
      `${where}.testament must be null or a non-empty string`,
    );

    assert(isObject(output.deterministic), `${where}.deterministic must be an object`);
    assert(typeof output.deterministic.pass === 'boolean', `${where}.deterministic.pass must be boolean`);
    assert(
      typeof output.deterministic.score === 'number' &&
        output.deterministic.score >= 0 &&
        output.deterministic.score <= 1,
      `${where}.deterministic.score must be in [0,1]`,
    );
    assert(Array.isArray(output.deterministic.checks), `${where}.deterministic.checks must be an array`);

    // Recompute now. The score writer recomputes again and never trusts this
    // field; a mismatch is recorded as a warning instead of accepted.
    const recomputed = checkDeterministic({ output: output.output, query: output });
    if (
      recomputed.pass !== output.deterministic.pass ||
      Math.abs(recomputed.score - output.deterministic.score) > 1e-9
    ) {
      warnings.push(
        `${where}.deterministic self-report does not match recomputation; score will use the recomputed values`,
      );
    }

    if (output.cites.length > 0) {
      assert(Array.isArray(output.citationScores), `${where}.citationScores must be an array`);
      assert(
        output.citationScores.length === output.cites.length,
        `${where}.citationScores must match cites`,
      );
      output.citationScores.forEach((score, i) => {
        assert(isObject(score), `${where}.citationScores[${i}] must be an object`);
        assert(score.decisionId === output.cites[i], `${where}.citationScores[${i}] must match cites order`);
        assert(
          typeof score.similarity === 'number' && score.similarity > 0.6 && score.similarity <= 1,
          `${where}.citationScores[${i}].similarity must be > 0.6`,
        );
      });
    }
  });

  return { digest: artifactDigest(artifact), warnings };
}
