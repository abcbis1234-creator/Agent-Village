// lib/memory-router.mjs
//
// Memory Router (Law 4). Routes a query to the right backend instead of
// dumping everything into one flat vector store:
//   - factual      -> vector similarity (fast, cheap)
//   - associative  -> graph traversal (relationships between entities)
//   - complex      -> both, fused
// Every retrieval returns provenance (which backend, which edge/memory) and,
// for graph results, the validity interval so a memory that cannot state when
// it was true is treated as hearsay, not evidence.

const FACTUAL_TERMS = ['what is', 'what are', 'who is', 'who was', 'when', 'where', 'define', 'capital', 'is the', 'list of'];
const ASSOCIATIVE_TERMS = ['related', 'how is', 'how are', 'between', 'connect', 'link', 'associate', 'and', 'relationship'];
const COMPLEX_TERMS = ['why', 'because', 'fail', 'failed', 'after', 'change', 'changed', 'system', 'reason', 'cause', 'root cause'];

function countMatches(lower, terms) {
  let n = 0;
  for (const t of terms) if (lower.includes(t)) n += 1;
  return n;
}

export function classifyQuery(text) {
  const lower = String(text ?? '').toLowerCase();
  const factual = countMatches(lower, FACTUAL_TERMS);
  const associative = countMatches(lower, ASSOCIATIVE_TERMS);
  const complex = countMatches(lower, COMPLEX_TERMS);

  // Complex wins ties because it is the most expensive/ambiguous route.
  let route = 'factual';
  let best = factual;
  if (associative > best) { route = 'associative'; best = associative; }
  if (complex >= best && complex > 0) { route = 'complex'; best = complex; }

  // Confidence: how decisively one route dominated, clamped to [0.5, 1].
  const total = factual + associative + complex;
  const dominance = total > 0 ? best / total : 0;
  const confidence = Math.max(0.5, Math.min(1, Number((0.5 + 0.5 * dominance).toFixed(3))));
  return { route, confidence };
}

export class MemoryRouter {
  constructor({ archivist, graph, user = 'anon' } = {}) {
    if (!archivist) throw new Error('archivist is required');
    this.archivist = archivist;
    this.graph = graph ?? archivist.graph;
    this.user = user;
  }

  async retrieve(query, { user, k = 6 } = {}) {
    const u = user ?? this.user;
    const classification = classifyQuery(query);
    const items = [];
    const sources = new Set();

    // Vector arm: always run — cheap and covers factual recall.
    const vectorHits = this.archivist.retrieve(query, { user: u, k });
    for (const hit of vectorHits) {
      items.push({
        source: 'vector',
        score: hit.score,
        memory: hit.memory,
        validity: { validAt: hit.memory.validAt ?? null, invalidAt: hit.memory.invalidAt ?? null },
      });
      sources.add('vector');
    }

    // Graph arm: associative and complex queries traverse relationships.
    if (this.graph && (classification.route === 'associative' || classification.route === 'complex')) {
      const now = Date.now();
      const edges = this.graph.edgesAt({ user: u, at: now });
      const lower = String(query ?? '').toLowerCase();
      for (const edge of edges) {
        const matches = lower.includes(String(edge.source)) ||
          lower.includes(String(edge.target)) ||
          lower.includes(String(edge.predicate));
        if (!matches) continue;
        items.push({
          source: 'graph',
          score: 0.8,
          edge,
          validity: { validAt: edge.validAt ?? null, invalidAt: edge.invalidAt ?? null },
        });
        sources.add('graph');
      }
    }

    return { classification, items, sources: [...sources] };
  }

  statsSnapshot() {
    const arch = this.archivist.stats();
    const graph = this.graph?.stats?.() ?? { nodes: 0, edges: 0, activeEdges: 0 };
    return {
      total: (arch.totalMemories ?? 0) + (graph.edges ?? 0),
      memories: arch.totalMemories ?? 0,
      activeMemories: arch.activeMemories ?? 0,
      graph,
      reflectionPressure: arch.reflectionPressure ?? 0,
      reflectionThreshold: arch.reflectionThreshold ?? 0,
    };
  }
}