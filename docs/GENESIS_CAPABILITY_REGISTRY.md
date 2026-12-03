# Genesis capability registry — Phase 1

**Status:** first implementation  
**Scope:** versioned skill proposals and evidence-gated approval  
**Runtime:** Node 20+, existing JSON store, no new dependencies

## Why this exists

Metropolis already has filesystem-backed prompt skills, persistent memory,
and a Living City evaluation ledger. Those systems have different jobs:

- memory stores experience and knowledge;
- filesystem skills provide instructions to the orchestrator;
- the Living City ledger evaluates generation-level behavior;
- the Genesis registry tracks reusable capabilities and whether each version has
  earned approval.

A stored skill is not automatically a learned capability.

## Lifecycle

`candidate → approved`

A candidate is an immutable, versioned manifest. A later version is a new record;
existing versions are never silently overwritten. Approval is an internal registry
operation and requires a structured evaluation record.

The initial approval gate requires:

1. at least three held-out cases, all passing;
2. security checks passing;
3. regression checks passing;
4. a transfer check passing on a different citizen;
5. candidate score at least 0.05 above the no-skill baseline;
6. a SHA-256 hash of the benchmark suite and of the evaluation evidence.

These are initial engineering thresholds, not a claim of statistical significance.
A production promotion policy should additionally require sufficient fixture count,
paired comparisons, confidence intervals, and a human review for high-impact skills.

## Manifest

A candidate manifest contains:

- `skillId`: lowercase kebab-case stable identity;
- `version`: semantic version;
- `name`, `description`, `instructions`;
- `tools`, `inputs`, `outputs`;
- `sourceTaskIds`: traceability to the tasks that motivated the skill.

Executable scripts are deliberately not accepted in this first registry slice.
This prevents a capability proposal from silently becoming executable code.

## API

- `GET /api/capabilities` lists registered capability versions.
- `GET /api/capabilities/:id` retrieves one version, where the ID is URL-encoded.
- `POST /api/capabilities` proposes a candidate manifest.

The HTTP API cannot approve capabilities. Approval is reserved for the trusted
evaluation path so a citizen cannot self-certify its own work.

## Next phase

Connect the registry to a real skill-extraction pipeline, then implement the
trusted evaluator that generates the evidence record from held-out fixtures,
security tests, regression tests, and a cross-citizen transfer run.
