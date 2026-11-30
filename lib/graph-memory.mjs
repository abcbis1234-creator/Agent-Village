// lib/graph-memory.mjs
//
// Bi-temporal graph memory (Law 4). Nodes are entities; edges are facts with
// two time axes: valid time (when the fact was true in the world) and
// transaction time (when the system recorded it). Contradictions invalidate
// edges instead of overwriting them, so "what did we believe at generation 3"
// stays answerable. Persisted inside the store's data.graph so it survives
// restarts without a separate database.

import { randomUUID } from 'node:crypto';

function nowMs() { return Date.now(); }

function isActive(edge, at) {
  if (edge.validAt != null && edge.validAt > at) return false;
  if (edge.invalidAt != null && edge.invalidAt <= at) return false;
  return true;
}

export class GraphMemory {
  constructor(store) {
    this.store = store;
    this.data = store?.data ?? {};
    if (!this.data.graph || typeof this.data.graph !== 'object') {
      this.data.graph = { nodes: {}, edges: [] };
    }
    if (!this.data.graph.nodes || typeof this.data.graph.nodes !== 'object') this.data.graph.nodes = {};
    if (!Array.isArray(this.data.graph.edges)) this.data.graph.edges = [];
  }

  _persist() { try { this.store?.save?.(); } catch { /* best-effort */ } }

  upsertNode({ id, label, type = 'entity', properties = {}, user = 'anon' } = {}) {
    if (!id) throw new Error('node id is required');
    const existing = this.data.graph.nodes[id];
    const node = {
      id,
      label: label ?? existing?.label ?? id,
      type: type ?? existing?.type ?? 'entity',
      properties: { ...(existing?.properties ?? {}), ...(properties ?? {}) },
      user: user ?? existing?.user ?? 'anon',
      updatedAt: nowMs(),
    };
    this.data.graph.nodes[id] = node;
    this._persist();
    return node;
  }

  getNode(id, user) {
    const node = this.data.graph.nodes[id];
    if (!node) return undefined;
    if (user != null && node.user !== user) return undefined;
    return node;
  }

  addEdge({ source, predicate, target, user = 'anon', validAt = nowMs(), invalidAt = null, properties = {} } = {}) {
    if (!source || !predicate || !target) throw new Error('source, predicate, target are required');
    const edge = {
      id: randomUUID(),
      source, predicate, target, user,
      validAt: validAt ?? nowMs(),
      invalidAt: invalidAt ?? null,
      properties: properties ?? {},
      createdAt: nowMs(),
    };
    this.data.graph.edges.push(edge);
    this._persist();
    return edge;
  }

  // All edges visible at a point in valid time.
  edgesAt({ user = 'anon', at = nowMs() } = {}) {
    return this.data.graph.edges.filter((e) => e.user === user && isActive(e, at));
  }

  // Close the valid interval of every currently-active edge at `at`.
  // Never deletes: the edge and its history remain for time-travel queries.
  expireEdgesAt({ user = 'anon', at = nowMs() } = {}) {
    let expired = 0;
    for (const edge of this.data.graph.edges) {
      if (edge.user !== user) continue;
      if (!isActive(edge, at)) continue;
      edge.invalidAt = at;
      edge.expiredAt = nowMs();
      expired += 1;
    }
    if (expired > 0) this._persist();
    return { expired, stats: this.stats() };
  }

  // Breadth-first neighborhood from a node, honoring valid time. Endpoints that
  // were never explicitly upserted are synthesized as minimal nodes so the
  // traversal still reports the full reachable set.
  neighborhood({ node, user = 'anon', at = nowMs(), depth = 1 } = {}) {
    const nodes = [];
    const edges = [];
    const visited = new Set();
    const nodeFor = (id) => this.data.graph.nodes[id] ?? { id, label: id, type: 'entity', properties: {}, user };

    const root = nodeFor(node);
    nodes.push(root);
    visited.add(node);

    let frontier = [node];
    for (let d = 0; d < depth; d += 1) {
      const next = [];
      for (const current of frontier) {
        for (const edge of this.data.graph.edges) {
          if (edge.user !== user || !isActive(edge, at)) continue;
          if (edge.source !== current) continue;
          edges.push(edge);
          if (!visited.has(edge.target)) {
            visited.add(edge.target);
            nodes.push(nodeFor(edge.target));
            next.push(edge.target);
          }
        }
      }
      frontier = next;
      if (frontier.length === 0) break;
    }
    return { nodes, edges };
  }

  stats() {
    const now = nowMs();
    const allEdges = this.data.graph.edges;
    const activeEdges = allEdges.filter((e) => isActive(e, now)).length;
    return {
      nodes: Object.keys(this.data.graph.nodes).length,
      edges: allEdges.length,
      activeEdges,
    };
  }
}