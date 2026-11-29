// Citation selection for Phase B.
//
// A citizen may cite at most three prior accepted decisions, and only when
// cosine similarity is strictly greater than 0.6. The ledger's downstream
// component counts these citations only when the citing decision also passes
// deterministic checks.

import { cosineSimilarity } from './fitness.mjs';

export const CITATION_LIMIT = 3;
export const CITATION_THRESHOLD = 0.6;

export function selectCitations({
  embedding,
  priorDecisions,
  limit = CITATION_LIMIT,
  threshold = CITATION_THRESHOLD,
}) {
  if (!Array.isArray(embedding) || embedding.length === 0) {
    throw new TypeError('selectCitations requires a non-empty embedding');
  }
  if (!Array.isArray(priorDecisions)) {
    throw new TypeError('selectCitations requires an array of prior decisions');
  }

  const scored = [];
  for (const decision of priorDecisions) {
    if (!decision || decision.deterministic?.pass !== true) continue;
    if (typeof decision.decisionId !== 'string') continue;
    if (!Array.isArray(decision.embedding)) continue;
    if (decision.embedding.length !== embedding.length) {
      throw new RangeError(
        `citation embedding dimension mismatch for ${decision.decisionId}: ` +
          `${decision.embedding.length} vs ${embedding.length}`,
      );
    }
    const similarity = cosineSimilarity(embedding, decision.embedding);
    if (similarity > threshold) {
      scored.push({
        decisionId: decision.decisionId,
        similarity: Number(similarity.toFixed(6)),
      });
    }
  }

  scored.sort(
    (a, b) => b.similarity - a.similarity || a.decisionId.localeCompare(b.decisionId),
  );
  const selected = scored.slice(0, limit);
  return {
    cites: selected.map((entry) => entry.decisionId),
    scores: selected,
  };
}
