# Continuous Improvement Loop

## Purpose

Create a repeatable, evidence-led cycle for improving Agent Metropolis without allowing an agent to silently rewrite its own production behavior.

The loop is:

1. **Observe** — inspect current code, open issues, failed tests, evaluation traces, and operational constraints.
2. **Research** — investigate relevant primary documentation and peer-reviewed or well-documented engineering practice. Record sources, dates, and uncertainty.
3. **Diagnose** — state the concrete failure or opportunity, its impact, and the evidence that supports it.
4. **Propose** — define a small change, acceptance criteria, risk level, rollback path, and the tests that should fail before the fix.
5. **Implement** — work on an isolated branch; do not edit the production branch directly.
6. **Evaluate** — run the full verification suite and focused regression/security tests. Compare candidate and baseline on the same fixtures where applicable.
7. **Review and promote** — create a pull request with evidence. Human review and the repository's merge protections decide whether it becomes production code.
8. **Learn** — record the result, rejected hypotheses, regressions, and follow-up work in the improvement backlog.

Then begin the next cycle from the newly verified mainline.

## What is automated now

`.github/workflows/improvement-cycle.yml` runs `npm run verify` daily and on manual dispatch. The run is read-only with respect to repository contents and has no deployment credentials. It writes a GitHub Actions run summary.

The existing pull-request CI also runs the repository verification suite, so proposed changes are checked before merge.

The current verification suite includes:
- syntax/lint checks;
- Node test suite;
- improvement-idea catalog validation;
- golden mission evaluation;
- adversarial/security evaluation;
- evaluation-integrity self-test;
- evaluation card generation;
- memory audit.

GitHub scheduled workflows are best-effort and may be delayed. The schedule is a recurring evaluation heartbeat, not a guarantee of exact execution time.

## What is deliberately not automated yet

This workflow does not use a model API, search the web, create patches, open PRs, merge code, or deploy. It does not claim that the project autonomously researches and upgrades itself. Those capabilities require a separately designed research/patch worker, provider credentials, bounded tool permissions, and a secure review boundary.

A future research worker may:
- read public documentation and repository code;
- write a research brief with source links and confidence labels;
- propose a prioritized issue or branch;
- create a patch only in an isolated branch;
- run tests in an unprivileged sandbox;
- open a PR with a machine-readable evidence report.

It must not:
- access secrets from untrusted pull requests;
- change its own evaluator, security policy, approval thresholds, or hidden fixtures;
- merge its own PR;
- write to production data or deploy;
- claim competence based only on self-reported scores.

## Promotion gates

A candidate change is eligible for review only if:
- all required CI checks pass;
- the targeted regression test demonstrates the original failure;
- security invariants pass;
- the change is scoped and documented;
- benchmark comparisons use the same test cases and budgets;
- uncertain or underpowered results are labelled inconclusive;
- rollback or disablement is understood.

For prompt/genome changes, preserve the project invariant:

**No citizen mutates the production genome except through an accepted experiment.**

For citizen skills, preserve the separate invariant:

**Assignment is not competence. A citizen is competent only after a trusted, citizen-bound evaluation accepts sufficient evidence.**

## Research basis

- Anthropic, [Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents): evaluate outcomes and traces; use repeated trials for nondeterministic tasks.
- OpenAI, [Evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices): define evaluation criteria and datasets before comparing changes.
- Google SRE, [Canarying releases](https://sre.google/workbook/canarying-releases/): compare a bounded candidate against a stable baseline and define stop/rollback conditions.
- NIST AI RMF, [Manage playbook](https://airc.nist.gov/airmf-resources/playbook/manage/): monitor, respond, and govern risks through the lifecycle.
- OWASP, [AI Agent Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html): keep tool permissions and approval checks outside model control.
- GitHub, [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows): scheduled workflows are not an exact-time scheduler and workflow dispatch has ref considerations.

These sources are engineering guidance, not proof that this repository already implements the future capabilities described above.
