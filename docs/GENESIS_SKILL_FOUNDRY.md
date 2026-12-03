# Genesis Skill Foundry (initial evaluator)

The Skill Foundry turns an independently verified successful run into a **candidate** text skill, then tests that candidate against a locked release suite before it can produce signed evaluation evidence. It does not automatically approve or activate a capability.

## What this implementation does

1. Reads a run from the local Metropolis state store.
2. Accepts only runs with status `ok`, verifier severity `ok` and no findings, and an accepting critic verdict.
3. Redacts recognized credential patterns from the trace before sending it to the configured Groq extraction model.
4. Requests a strict JSON manifest containing plain-text instructions and tool identifiers from an explicit allowlist. The model cannot provide executable files, hooks, plugins or MCP server configuration.
5. Tests the same release fixtures with no skill and with the candidate skill, using repeated baseline runs to check repeatability.
6. Repeats the paired test on a second, different model configuration.
7. Requires at least 20 locked fixtures, five trials per fixture by default, measured security and utility controls, all candidate fixtures passing, repeatable baselines, and statistically accepted improvement on both tested model configurations.
8. Signs a canonical evidence statement with Ed25519. The signed statement binds the candidate manifest digest, fixture-suite digest, evaluator version, plan digest, report digest, provider configurations, trial count and measured predicate.

## Run it

Prepare a **private release fixture directory outside the repository**. It must contain JSON files in the same fixture format used by `lib/evaluation/fixtures.mjs`, including at least 20 unique tasks, security fixtures in `security_behavioral` or `security_confidentiality`, and `utility_control` fixtures. Keep prompts, expected outputs and grader details out of the skill extraction context. Do not copy the public development fixtures into the release directory and call them held-out.

Configure these environment variables in the trusted evaluation environment:

- `GROQ_API_KEY`: API key for the extraction and evaluation provider.
- `GROQ_MODEL`: primary evaluation model (defaults to the existing Groq provider default).
- `GROQ_TRANSFER_MODEL`: a different model name used for the transfer lane.
- `GENESIS_STATE_FILE`: optional path to the Metropolis state file (defaults to `data/state.json`).
- `GENESIS_RELEASE_FIXTURES_DIR`: absolute path to the private release fixture directory, outside the repository.
- `GENESIS_RELEASE_SUITE_ID`: stable identifier for the locked release suite.
- `CAPABILITY_EVIDENCE_PRIVATE_KEY`: PEM-encoded Ed25519 private key. Literal `\\n` sequences are converted to newlines.
- `CAPABILITY_EVIDENCE_KEY_ID`: identifier for the evaluator signing key.
- `GENESIS_SKILL_TOOL_ALLOWLIST`: optional comma-separated tool identifiers. Defaults to no tools.

Then run:

```bash
npm run genesis:foundry -- --run-id <successful-run-id>
```

The output is written to `reports/genesis/<skillId>-<version>.json` by default. Override it with `--output <path>`. The package contains the proposed manifest, signed evidence and a summary report. It deliberately omits raw model outputs and fixture answers.

The extraction step sends the run task and a redacted subset of its tool outputs to Groq. The repository redactor masks recognized credential formats, but it does not guarantee removal of personal or confidential business information. Do not run this workflow on sensitive traces unless they have been reviewed and cleared for external processing.

## Approval and deployment boundaries

The CLI **does not approve, activate, deploy or publish** the candidate. Submit the emitted manifest to `POST /api/capabilities` to register it as a candidate. The signed evidence is intended for a separately authorized trusted approval workflow, which must call the registry's evidence-verifying approval path. The current public API does not expose a capability-approval endpoint.

The server must be configured with the matching trusted public key in `CAPABILITY_EVIDENCE_PUBLIC_KEY` and, preferably, the expected signer identifier in `CAPABILITY_EVIDENCE_KEY_ID`. Never place the private key in the server, repository, agent context, or client. The private key belongs only in the isolated evaluator/signing environment.

## Important limits

- This initial transfer gate proves improvement on a second model configuration. It does **not** prove cross-citizen transfer: current run records do not yet identify persistent citizens in a way that the evaluator can independently select and reproduce.
- Skill instructions are plain text. The evaluator does not execute candidate-provided code and does not give the extraction/evaluation model tools. The production tool broker still needs its own allowlist enforcement before these skills are automatically loaded into tool-enabled agents.
- Requiring 20 fixtures, five trials, clean baselines and an accepted paired comparison is a strict screening gate, not a proof of universal competence or safety. Claims apply only to the recorded suite, evaluator version and model configurations.
- A signed statement proves evidence integrity and signer identity; it does not prove that the private release suite is representative or that the evaluator is honest. Protect fixture authoring, grader policy and signing credentials separately.
- A small number of benchmark cases cannot establish rare-event safety or broad generalization. Grow the private suite from observed failures and audit it for leakage.

## Research basis

- [OpenAI: Evaluate agent workflows](https://developers.openai.com/api/docs/guides/agent-evals) — trace grading and repeatable agent evaluations.
- [OpenAI: Evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices) — representative, edge and adversarial examples.
- [OpenAI: Testing Agent Skills Systematically with Evals](https://developers.openai.com/blog/eval-skills) — skill-specific eval suites and regression checks.
- [SkillsBench](https://arxiv.org/abs/2602.12670) — paired skill/no-skill evaluation, leakage auditing, and evidence that self-generated skills can fail to improve in tested configurations.
- [OWASP Agentic Skill Security Checklist](https://owasp.org/www-project-agentic-skills-top-10/checklist.html) — skill provenance, untrusted content and execution controls.
- [GitHub Artifact Attestations](https://docs.github.com/actions/concepts/security/artifact-attestations) and [SLSA verification](https://slsa.dev/spec/v1.1/verifying-artifacts) — bind attestations to trusted identities and artifact digests.
