// Human ratings for the Living City scoreboard.
//
// Policy: exactly five stratified samples per generation, rated 1..5 by a
// human. The five samples must cover every seed declared for the generation.
// Normalization is min-max: (rating - 1) / 4.
//
// Ratings live in `ratings/gen<N>.json` and are intentionally outside the
// ledger: a human can revise a rating before the generation is finalized, and
// the last fitness event for each (gen, seed) is canonical.

import { readFile } from 'node:fs/promises';
import { humanScore } from './fitness.mjs';

export const HUMAN_SAMPLES = 5;

export class RatingsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RatingsError';
    this.code = 'RATINGS_ERROR';
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export async function readRatings(path, { gen, seeds }) {
  let raw;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { samples: [], status: 'missing', score: 0, path };
    }
    throw error;
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    throw new RatingsError(`${path} is not valid JSON: ${error.message}`);
  }

  if (!isObject(data)) throw new RatingsError(`${path} must contain a JSON object`);
  if (data.gen !== gen) throw new RatingsError(`${path}: gen ${data.gen} does not match ${gen}`);
  if (!Array.isArray(data.samples)) throw new RatingsError(`${path}: samples must be an array`);
  if (data.samples.length !== HUMAN_SAMPLES) {
    throw new RatingsError(`${path}: expected exactly ${HUMAN_SAMPLES} samples, got ${data.samples.length}`);
  }

  const expectedSeeds = [...new Set(seeds)].sort((a, b) => a - b);
  const seenIds = new Set();
  const seenSeeds = new Set();
  const decisionPattern = new RegExp(`^g${gen}s(\\d+)-[a-z0-9][a-z0-9_-]*-d1$`);

  data.samples.forEach((sample, index) => {
    if (!isObject(sample)) throw new RatingsError(`${path}: sample ${index + 1} must be an object`);
    if (typeof sample.decisionId !== 'string' || !decisionPattern.test(sample.decisionId)) {
      throw new RatingsError(`${path}: sample ${index + 1} has an invalid decisionId`);
    }
    if (seenIds.has(sample.decisionId)) {
      throw new RatingsError(`${path}: duplicate decisionId ${sample.decisionId}`);
    }
    seenIds.add(sample.decisionId);
    seenSeeds.add(Number(sample.decisionId.match(decisionPattern)[1]));
    if (!Number.isInteger(sample.rating) || sample.rating < 1 || sample.rating > 5) {
      throw new RatingsError(`${path}: sample ${index + 1} rating must be an integer from 1 to 5`);
    }
  });

  for (const seed of expectedSeeds) {
    if (!seenSeeds.has(seed)) {
      throw new RatingsError(
        `${path}: five samples must cover every declared seed; seed ${seed} is missing`,
      );
    }
  }

  const scored = humanScore(data.samples);
  return {
    samples: data.samples,
    status: 'complete',
    score: scored.score,
    path,
  };
}
