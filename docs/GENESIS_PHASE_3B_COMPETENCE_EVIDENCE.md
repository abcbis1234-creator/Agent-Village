# Genesis Phase 3B: Citizen Competence Evidence

Status: proposed architecture. This document does not claim that citizen-level competence evaluation is implemented.

## Why this phase exists

Genesis 3A persists citizen identities and approved capability assignments. An assignment is not evidence that a particular citizen can perform the capability.

The repository also contains the separate Living City experimental scoreboard. Its generation/seed fitness and genome verdicts evaluate an experimental population-level prompt/genome process. They are not per-citizen skill assessments and must not be used to mark a persistent registry citizen competent.

Phase 3B adds a separate, evidence-backed competence record for the tuple:

`(owner, citizenId, capabilityId, capabilityVersion)`

The system must preserve the invariant:

**A citizen's capability remains `assigned` until a trusted evaluator accepts a signed, citizen-bound assessment.**

## Scope and non-goals

In scope:
- A versioned competence assessment schema.
- A trusted evaluator that runs a capability-specific, immutable fixture suite against one citizen.
- Held-out task evidence, deterministic/security checks, evaluator identity, and a reproducible evidence digest.
- An append-only assessment history and a current competence projection.
- Explicit transitions: `assigned -> competent` only after trusted evidence verification; a later failed reassessment may mark the projection `needs_reassessment`, but must not erase the historical pass.

Not in scope:
- Model-weight training or claims that prompts change model weights.
- Automatic execution of code stored in capability instructions.
- Automatic mutation of production prompts/genomes.
- Reusing Living City generation fitness as competence evidence.
- Treating a user-supplied score, pass flag, or self-test as trusted evidence.
- Public deployment until the identity header is replaced or protected by real authentication and authorization.

## Assessment record

A signed assessment should bind at least:
- Schema version and unique assessment ID.
- Owner ID, citizen ID, capability ID, and exact capability version.
- Capability manifest hash.
- Fixture suite ID, immutable suite hash, fixture count, and held-out split identifier.
- Evaluator implementation/version and assessment timestamp.
- Per-fixture result references and aggregate score; do not store secrets or unnecessary raw prompts.
- Deterministic checks, security gate, regression gate, and transfer gate.
- Baseline and candidate scores, with the comparison method and threshold version.
- Final outcome (`pass` or `fail`), evidence digest, signer key ID, and signature.

The signature must cover the canonicalized payload, including the citizen and owner identifiers. This prevents valid evidence for one citizen, owner, skill version, or fixture set from being replayed for another.

## Evaluation protocol

1. Resolve the citizen through the authenticated owner boundary.
2. Confirm that the exact capability version is approved and assigned to that citizen.
3. Load the immutable, versioned assessment suite for that capability.
4. Run the citizen and baseline under the same bounded execution contract and fixture inputs.
5. Keep held-out fixtures unavailable to the candidate prompt/skill authoring process.
6. Recompute deterministic results inside the trusted evaluator; ignore submitted aggregate scores.
7. Require all security and regression gates to pass. Require the configured minimum held-out sample count and a predeclared performance threshold.
8. Sign the canonical assessment result with a trusted evaluator key.
9. Verify the signature and all bound identifiers before updating the citizen's competence projection.
10. Record the assessment event and decision in an append-only audit trail.

Fixture count and statistical thresholds must be calibrated for the task family. Tiny samples are not adequate evidence for broad competence claims. The existing Living City default of three seeds and its two-pooled-standard-deviation verdict are experimental scoreboard rules, not a substitute for a sufficiently powered, paired citizen assessment. Prefer paired comparisons on the same fixtures, a predeclared minimum practical effect, confidence intervals, and a permutation test where the sample size supports it. A result that lacks sufficient evidence must remain `inconclusive`, not pass.

## State model

- `assigned`: approved capability assigned; no competence claim.
- `assessment_pending`: a trusted assessment has been requested or is running.
- `competent`: latest required assessment passed and its signature verified.
- `needs_reassessment`: a prior pass exists, but an explicit expiry, capability version change, or failed reassessment invalidated the current projection.
- `inconclusive`: evidence was insufficient or evaluation could not complete.

Keep assessment history immutable. A new capability version starts a new competence track; it must not inherit competence from an earlier version.

## API boundary

Proposed read endpoints:
- `GET /api/citizens/:id/competencies` — current projection and assessment references for the authenticated owner.
- `GET /api/citizens/:id/competencies/:capabilityId` — one capability's history.

Proposed request endpoint:
- `POST /api/citizens/:id/competencies/:capabilityId/assessments` — enqueue a bounded assessment request; it must not accept a score or pass flag.

Only the trusted assessment worker may append a signed result or promote the projection to `competent`. The public HTTP route must not accept evaluator signatures as arbitrary caller-controlled claims unless verification is performed against a pinned trusted public key and all payload bindings are checked.

## Security and operations

- The current `x-village-user` value is an ownership convention, not authentication. Enforce authenticated identity at a trusted gateway and prevent header spoofing before multi-user exposure.
- Treat capability instructions, memories, model output, fixture text, and tool results as untrusted data.
- Enforce time, token, output-size, and concurrency budgets.
- Do not let an agent select hidden fixtures, alter evaluator thresholds, choose its own signing key, or approve its own result.
- Keep signing private keys outside the repository and public vault. Store only public verification keys or key identifiers in deployment configuration.
- Make assessment retries idempotent and preserve failed/inconclusive results for audit.

## Acceptance criteria

- Assignment alone never yields `competent`.
- Evidence for another citizen, owner, capability version, manifest hash, or suite hash is rejected.
- Unsigned, malformed, stale, replayed, or tampered evidence is rejected.
- A caller cannot submit an arbitrary passing score or trigger a direct competence promotion.
- Security or regression failure prevents promotion regardless of aggregate score.
- Inconclusive or underpowered evidence never becomes a pass.
- A capability version change invalidates the current projection for the new version without rewriting history.
- Tests cover migration, ownership, replay, signature failure, tampering, idempotency, and all state transitions.

## Implementation sequence

1. Finalize schema and canonical signing payload.
2. Add store migration and append-only assessment history.
3. Add a pure evaluator contract with deterministic test fixtures.
4. Add trusted signer/verifier tests and replay protections.
5. Add bounded assessment queue and owner-scoped read/request APIs.
6. Add the competence projection only after the trusted evidence path is complete.
7. Run full `npm run verify`, security evaluation, and migration tests before merge.

No production genome or prompt mutation is part of this phase. The existing invariant remains unchanged:

**No citizen mutates the production genome except through an accepted experiment.**
