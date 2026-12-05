import { DepartmentHead } from './head.mjs';
import { CONTRACTS } from './contracts.mjs';

/** Wires org + king + pipeline adapter into the Metropolis dispatch loop.
 *  route() is deterministic (zero tokens). dispatch() runs one task through
 *  exactly one head + worker pair, then the King decides escalation. */
export class Metropolis {
  constructor({ org, king, runPipeline, contracts = CONTRACTS, routeWithFallback = null }) {
    this.org = org;
    this.king = king;
    this.runPipeline = runPipeline;
    this.contracts = contracts;
    this.routeWithFallback = routeWithFallback;
    this.heads = new Map();
    for (const d of org.departments) {
      for (const h of d.heads) {
        this.heads.set(h.id, new DepartmentHead({
          id: h.id,
          toolSet: h.toolSet,
          workerTypes: h.workerTypes,
          maxConcurrentWorkers: h.maxConcurrentWorkers,
        }));
      }
    }
  }

  /** Deterministic department router. Zero tokens. Returns null on miss. */
  route(task) {
    for (const d of this.org.departments) {
      const head = d.heads.find((h) => h.workerTypes.includes(task.fixtureClass));
      if (head) return { department: d, head, source: 'deterministic', confidence: 1.0 };
    }
    return null;
  }

  /** Validates any model-assisted suggestion against the registered org roster. */
  async resolveRoute(task) {
    const deterministic = this.route(task);
    if (deterministic) {
      return { ...deterministic, workerType: task.fixtureClass };
    }
    if (typeof this.routeWithFallback !== 'function') return null;

    const roster = this.org.departments.map((department) => ({
      departmentId: department.id,
      heads: department.heads.map((head) => ({
        headId: head.id,
        workerTypes: [...head.workerTypes],
      })),
    }));
    const suggestion = await this.routeWithFallback({ task, roster });
    if (!suggestion || typeof suggestion.headId !== 'string' || typeof suggestion.workerType !== 'string') return null;

    const confidence = Number(suggestion.confidence);
    if (!Number.isFinite(confidence) || confidence < 0.5 || confidence > 1) return null;

    for (const department of this.org.departments) {
      const head = department.heads.find((candidate) => candidate.id === suggestion.headId);
      if (head && head.workerTypes.includes(suggestion.workerType)) {
        return { department, head, workerType: suggestion.workerType, source: 'fallback', confidence };
      }
    }
    return null;
  }

  async dispatch(task, { signal }) {
    if (this.king.tripped) throw new Error('king: budget tripped, dispatch refused');

    const route = await this.resolveRoute(task);
    if (!route) return { ok: false, reason: 'no_valid_route', task };

    const head = this.heads.get(route.head.id);
    const contract = this.contracts[route.head.id];
    if (!contract) {
      return { ok: false, reason: `no contract for head ${route.head.id}`, task };
    }

    const result = await head.spawnAndRun({
      workerType: route.workerType ?? task.fixtureClass,
      task,
      contract,
      tools: contract.tools,
      runPipeline: this.runPipeline,
      signal,
    });

    const costUsd = result.state?.budget?.costUsd ?? result.costUsd ?? null;
    let spendAction = null;
    let spendTracked = false;
    if (costUsd != null) {
      if (!Number.isFinite(costUsd) || costUsd < 0) {
        this.king.halt();
        throw new TypeError('king: department returned an invalid metered cost');
      }
      spendAction = this.king.recordSpend(costUsd);
      spendTracked = true;
    } else if (result.costTrackingError ||
      (result.state?.provenance?.provider && result.state.provenance.provider !== 'mock')) {
      // Fail closed after a billable execution whose cost could not be established.
      this.king.halt();
    }

    const escalation = this.king.shouldEscalate({
      conformalSetSize: result.state?.claims?.filter((c) => c.confidence < 0.6).length ?? 0,
      toolRisk: contract.risk,
      releasesArtifact: Boolean(contract.releasesArtifact && (result.state?.artifacts?.length ?? 0) > 0),
      impasseCount: 0,
    });

    return {
      ...result, escalation, routedVia: route.source, head: route.head.id,
      spend: { tracked: spendTracked, costUsd, action: spendAction },
    };
  }

  stats() {
    return {
      heads: Object.fromEntries([...this.heads].map(([id, h]) => [id, {
        active: h.active,
        health: Object.fromEntries(h.workerTypes.map((t) => [t, h.healthScore(t)])),
      }])),
      spent: this.king.spent,
      tripped: this.king.tripped,
    };
  }
}
