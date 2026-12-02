const SUMMARY_CAP_CHARS = 2000; // ~500 tokens

export function summarizeOutput(value, cap = SUMMARY_CAP_CHARS) {
  if (value == null) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length <= cap) return text;
  return `${text.slice(0, cap)}…[truncated ${text.length - cap} chars]`;
}

export function normalizeNodeResult(result) {
  if (result && typeof result === 'object' && !Array.isArray(result) && 'output' in result && 'output_summary' in result) {
    return { ...result, output_summary: summarizeOutput(result.output_summary) };
  }
  const output = result;
  return { output, output_summary: summarizeOutput(output) };
}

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
    this.results = new Map();
    this.failed = null;
  }

  cancel(reason = 'cancelled') {
    if (this.failed) return;
    this.failed = reason;
    for (const c of this.controllers.values()) c.abort();
  }

  _deps(node) { return this.edges.filter((e) => e.to === node).map((e) => e.from); }

  _summaryView() {
    const out = new Map();
    for (const [id, r] of this.results) out.set(id, r?.output_summary ?? summarizeOutput(r));
    return out;
  }

  async run({ checkpoint } = {}) {
    if (checkpoint) {
      for (const id of checkpoint.completed ?? []) this.completed.add(id);
      for (const [id, r] of Object.entries(checkpoint.results ?? {})) this.results.set(id, normalizeNodeResult(r));
    }
    const pending = new Set(this.nodes.map((n) => n.id));
    for (const id of this.completed) pending.delete(id);

    while (pending.size > 0) {
      if (this.failed) throw new Error(this.failed);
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
          const raw = await node.run({ signal: ac.signal, budget: this.budget, results: this._summaryView() });
          const result = normalizeNodeResult(raw);
          this.results.set(id, result);
          this.completed.add(id);
          pending.delete(id);
          this.onEvent({ type: 'node_end', nodeId: id, result });
        } catch (e) {
          if (e.name === 'AbortError' || this.failed) return;
          this.onEvent({ type: 'node_error', nodeId: id, error: e.message });
          if (!node.optional) this.failed = e.message;
          pending.delete(id);
          this.completed.add(id);
        } finally {
          this.controllers.delete(id);
        }
      }));
    }
    return Object.fromEntries(this.results);
  }
}