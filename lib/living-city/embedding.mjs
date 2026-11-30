// Pinned, dependency-free embedding model for Phase B.
//
// This is a signed feature-hashing vectorizer (the same family as scikit-learn's
// HashingVectorizer): tokens are hashed into a fixed number of buckets with a
// stable sign, term frequencies are log-scaled, and the vector is L2-normalized.
// It is deterministic across machines and requires no network or API key.
//
// The model id is part of the ledger contract. Changing the tokenizer, hash,
// dimensions, or normalization requires a new model id and a ledger version
// bump, because old and new vectors are not comparable.

export const EMBEDDING_MODEL = 'living-city-hash-v1';
export const EMBEDDING_DIMENSIONS = 256;

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function tokenize(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? [];
}

export function embedText(text, { dimensions = EMBEDDING_DIMENSIONS } = {}) {
  if (!Number.isInteger(dimensions) || dimensions < 8 || dimensions > 4_096) {
    throw new RangeError('embedding dimensions must be an integer from 8 to 4096');
  }

  const vector = new Array(dimensions).fill(0);
  const counts = new Map();
  for (const token of tokenize(text)) counts.set(token, (counts.get(token) ?? 0) + 1);

  for (const [token, count] of counts) {
    const hash = fnv1a(token);
    const index = hash % dimensions;
    const sign = hash & 0x80000000 ? -1 : 1;
    vector[index] += sign * (1 + Math.log(count));
  }

  let squared = 0;
  for (const value of vector) squared += value * value;
  if (squared === 0) return vector;
  const norm = Math.sqrt(squared);
  return vector.map((value) => value / norm);
}

export function embeddingInfo() {
  return { model: EMBEDDING_MODEL, dimensions: EMBEDDING_DIMENSIONS };
}
