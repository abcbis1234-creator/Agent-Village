export class Workflow {
  constructor({ name, nodes, edges = [], policy, budget, onEvent }) {
    this.name = name;
    this.nodes = nodes;
    this.edges = edges;
    this.policy = policy;
    this.budget = budget;
    this.onEvent = onEvent ?? (() => {});
    this.controllers = new Map();
    this.completed = new Set();
    this.failedNodes = new Set();
    this.skipped = new Set();
    this.results = new Map();
    this.failed = null;
  }

  cancel(reason = 'cancelled') {
    if (this.failed) return;
    this.failed = reason;
    for (const c of this.controllers.values()) c.abort();
  }

  _deps(node) { return this.edges.filter((e) => e.to === node).map((e) => e.from); }

  async run({ checkpoint } = {}) {
    if (checkpoint) {
      const ids = new Set(this.nodes.map((n) => n.id));
      for (const id of checkpoint.completed ?? []) {
        if (!ids.has(id)) throw new Error(`checkpoint contains unknown node: ${id}`);
        this.completed.add(id);
      }
      for (const [id, r] of Object.entries(checkpoint.results ?? {})) {
        if (!ids.has(id) || !this.completed.has(id)) throw new Error(`checkpoint result is not completed: ${id}`);
        this.results.set(id, r);
      }
    }
    const pending = new Set(this.nodes.map((n) => n.id));
    for (const id of this.completed) pending.delete(id);

    while (pending.size > 0) {
      if (this.failed) throw new Error(this.failed);
      const blocked = [...pending].filter((id) => this._deps(id).some((d) => this.failedNodes.has(d) || this.skipped.has(d)));
      if (blocked.length) throw new Error(`dependency failed: [${blocked.join(',')}]`);
      const ready = [...pending].filter((id) => this._deps(id).every((d) => this.completed.has(d)));
      if (ready.length === 0) throw new Error(`deadlock: [${[...pending].join(',')}]`);

      await Promise.all(ready.map(async (id) => {
        const node = this.nodes.find((n) => n.id === id);
        const ac = new AbortController();
        this.controllers.set(id, ac);
        try {
          if (node.requiresApproval && this.policy) {
            const d = await this.policy.request({ nodeId: id, tool: node.tool, args: node.args, reason: node.reason });
            if (!d.approved) throw new Error(`approval denied: ${id}`);
          }
          this.budget?.spend('node_starts');
          this.onEvent({ type: 'node_start', nodeId: id });
          const result = await node.run({ signal: ac.signal, budget: this.budget, results: this.results });
          this.results.set(id, result);
          this.completed.add(id);
          pending.delete(id);
          this.onEvent({ type: 'node_end', nodeId: id, result });
        } catch (e) {
          if (e.name === 'AbortError' || this.failed) return;
          this.onEvent({ type: 'node_error', nodeId: id, error: e.message });
          if (!node.optional) this.failed = e.message;
          else this.failedNodes.add(id);
          pending.delete(id);
        } finally {
          this.controllers.delete(id);
        }
      }));
    }
    return Object.fromEntries(this.results);
  }
}
