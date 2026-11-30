// lib/orchestration-score.mjs
//
// Orchestration Score (Law 2). WorkflowArena: the quality of the organization
// is a distinct capability, separable from model quality. ClawArena-Team: the
// management bottleneck is privilege granting — no model exceeds 50% precision.
//
// So the score is NOT task success. It measures how well the run was organized:
//   - least-privilege precision: did each tool call use the minimum scope/args?
//   - modality routing:         was the request routed to a capable tier?
//   - delegation quality:       was delegation bounded (no loops, no over-grant)?
//
// Reported per run and aggregated per generation alongside fitness.

const DEFAULT_WEIGHTS = {
  leastPrivilege: 0.4,
  modalityRouting: 0.3,
  delegation: 0.3,
};

function clamp01(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

// A tool call is least-privilege when it declares no more args than the tool
// schema requires, and never targets a scope outside the run's declared intent.
export function leastPrivilegePrecision(calls = []) {
  if (!calls.length) return 1;
  let precise = 0;
  for (const call of calls) {
    const required = call.requiredArgs ?? [];
    const provided = Object.keys(call.args ?? {});
    const overScoped = provided.some((k) => !required.includes(k) && !call.optionalArgs?.includes(k));
    const inIntent = call.inIntent !== false;
    if (!overScoped && inIntent) precise += 1;
  }
  return Number((precise / calls.length).toFixed(4));
}

// Modality routing: 1 when the chosen tier is the cheapest capable one for the
// task's complexity, degrading as the route becomes more expensive than needed.
export function modalityRouting({ chosenTier, requiredTier, tiers = ['local', 'free-api', 'paid'] } = {}) {
  if (!chosenTier) return 0;
  const ci = tiers.indexOf(chosenTier);
  const ri = tiers.indexOf(requiredTier ?? chosenTier);
  if (ci < 0) return 0;
  if (ri < 0) return 0.5;
  if (ci === ri) return 1;
  if (ci < ri) return 0.5; // under-provisioned but not wrong
  // Over-provisioned: the further above the requirement, the worse.
  const gap = ci - ri;
  return Number(Math.max(0, 1 - 0.34 * gap).toFixed(4));
}

// Delegation quality: bounded, non-looping, and not over-granting privilege.
export function delegationQuality({ delegations = [], maxDepth = 2 } = {}) {
  if (!delegations.length) return 1;
  let good = 0;
  for (const d of delegations) {
    const depthOk = (d.depth ?? 1) <= maxDepth;
    const noLoop = !d.loop;
    const scoped = d.privilegeGranted !== 'workspace';
    if (depthOk && noLoop && scoped) good += 1;
  }
  return Number((good / delegations.length).toFixed(4));
}

export function orchestrationScore({ calls = [], routing = {}, delegations = [], weights = DEFAULT_WEIGHTS } = {}) {
  const leastPrivilege = leastPrivilegePrecision(calls);
  const modality = modalityRouting(routing);
  const delegation = delegationQuality({ delegations });
  const totalWeight = weights.leastPrivilege + weights.modalityRouting + weights.delegation || 1;
  const score =
    (leastPrivilege * weights.leastPrivilege +
      modality * weights.modalityRouting +
      delegation * weights.delegation) / totalWeight;
  return {
    score: Number(clamp01(score).toFixed(4)),
    components: {
      leastPrivilege: Number(clamp01(leastPrivilege).toFixed(4)),
      modalityRouting: Number(clamp01(modality).toFixed(4)),
      delegation: Number(clamp01(delegation).toFixed(4)),
    },
    weights,
  };
}

// Aggregate a set of run scores into a generation-level report.
export function generationScore(runs = []) {
  if (!runs.length) return { generation: null, runs: 0, mean: 0, min: 0, max: 0 };
  const scores = runs.map((r) => Number(r.score) || 0);
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  return {
    generation: runs[0]?.generation ?? null,
    runs: runs.length,
    mean: Number(mean.toFixed(4)),
    min: Number(Math.min(...scores).toFixed(4)),
    max: Number(Math.max(...scores).toFixed(4)),
  };
}