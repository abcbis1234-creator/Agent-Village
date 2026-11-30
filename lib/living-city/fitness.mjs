// Fitness math for the Living City scoreboard.
//
// fitness = 0.4 * deterministic + 0.3 * downstream + 0.2 * human + 0.1 * novelty
//
// Every component is normalized to [0,1] before weighting. The functions here
// are pure so the same numbers can be reproduced from the ledger alone.

import { WEIGHTS } from './ledger.mjs';

export const COMPONENT_NAMES = Object.freeze(Object.keys(WEIGHTS));

export function mean(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new RangeError('mean requires a non-empty array');
  }
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function sampleSd(values) {
  if (!Array.isArray(values)) throw new TypeError('sampleSd requires an array');
  if (values.length < 2) return 0;
  const average = mean(values);
  const variance = values.reduce((total, value) => total + (value - average) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

export function generationStats(values) {
  return {
    n: values.length,
    mean: values.length ? mean(values) : 0,
    sd: sampleSd(values),
  };
}

export function pooledSd(baseline, candidate) {
  const n1 = baseline.length;
  const n2 = candidate.length;
  const df = n1 + n2 - 2;
  if (n1 < 2 || n2 < 2 || df <= 0) return 0;
  const variance =
    ((n1 - 1) * sampleSd(baseline) ** 2 + (n2 - 1) * sampleSd(candidate) ** 2) / df;
  return Math.sqrt(variance);
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) throw new TypeError('cosineSimilarity requires arrays');
  if (a.length !== b.length) {
    throw new RangeError(`embedding dimension mismatch: ${a.length} vs ${b.length}`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new TypeError('embedding values must be finite numbers');
    }
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  const value = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(-1, Math.min(1, value));
}

// Novelty = 1 - max cosine similarity against the last `limit` accepted
// outputs. An empty history is maximally novel (1).
export function noveltyFor(embedding, priorAccepted, { limit = 20 } = {}) {
  if (!Array.isArray(priorAccepted)) throw new TypeError('noveltyFor requires an array of prior decisions');
  const window = priorAccepted.slice(-limit);
  let maxSimilarity = 0;
  let compared = 0;
  for (const decision of window) {
    if (!Array.isArray(decision?.embedding)) continue;
    const similarity = cosineSimilarity(embedding, decision.embedding);
    if (similarity > maxSimilarity) maxSimilarity = similarity;
    compared += 1;
  }
  return {
    novelty: Math.max(0, Math.min(1, 1 - maxSimilarity)),
    maxSimilarity,
    compared,
  };
}

// Ratings are 1..5 and normalized to [0,1] with min-max scaling:
// 1 -> 0, 3 -> 0.5, 5 -> 1.
export function humanScore(ratings) {
  if (!Array.isArray(ratings)) throw new TypeError('humanScore requires an array');
  const values = ratings.map((entry) => (typeof entry === 'number' ? entry : entry?.rating));
  for (const value of values) {
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      throw new RangeError(`human rating must be an integer from 1 to 5, got ${value}`);
    }
  }
  if (values.length === 0) return { score: 0, samples: 0 };
  return {
    score: values.reduce((total, value) => total + (value - 1) / 4, 0) / values.length,
    samples: values.length,
  };
}

// Downstream credit is the fraction of accepted decisions from generation
// gen-1 that are cited by an accepted decision in generation gen. Citations
// from decisions that failed deterministic checks do not count.
export function loadNextGenCitations(events, gen) {
  const decisions = new Map();
  for (const event of events) {
    if (event.type === 'decision') decisions.set(event.decisionId, event);
  }
  return events.filter((event) => {
    if (event.type !== 'citation' || event.gen !== gen) return false;
    return decisions.get(event.citingDecisionId)?.deterministic?.pass === true;
  });
}

export function downstreamScore({ gen, decisions, citations }) {
  const prior = decisions.filter((decision) => decision.gen === gen - 1 && decision.deterministic?.pass === true);
  if (prior.length === 0) return { score: 0, cited: 0, total: 0 };

  const acceptedCiting = new Set(
    decisions
      .filter((decision) => decision.gen === gen && decision.deterministic?.pass === true)
      .map((decision) => decision.decisionId),
  );
  const cited = new Set(
    citations
      .filter((citation) => citation.gen === gen && acceptedCiting.has(citation.citingDecisionId))
      .map((citation) => citation.citedDecisionId),
  );

  const hits = prior.filter((decision) => cited.has(decision.decisionId)).length;
  return { score: hits / prior.length, cited: hits, total: prior.length };
}

export function computeFitness(components) {
  if (!components || typeof components !== 'object') throw new TypeError('computeFitness requires components');
  let total = 0;
  for (const [name, weight] of Object.entries(WEIGHTS)) {
    const value = components[name];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new RangeError(`fitness component ${name} must be a number in [0,1]`);
    }
    total += weight * value;
  }
  return total;
}
