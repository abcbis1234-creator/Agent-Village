# Next Steps

This is a planning note, not a claim that the items below are already implemented.

## 1. Safe repository automation
- Keep GitHub CI as the source of truth for lint, tests, evaluation, and security evaluation.
- Decide on the intended Cloudflare hosting model for the Node.js application before configuring automatic deployments.
- Keep the existing DeepSeek MCP bridge deployment independent until its source and runtime contract are reviewed.

## 2. Demonstrated citizen competence
- Define a distinct competence record separate from capability assignment.
- Evaluate citizens on held-out tasks with reproducible fixtures.
- Record scores, failure categories, evaluator version, fixture-set hash, and evidence references.
- Prevent a citizen from claiming a skill is learned when the evidence threshold is not met.

## 3. Controlled evolution
- Run candidate-vs-baseline experiments on the same task set.
- Include held-out regression and security fixtures.
- Require statistical evidence and automatic rollback before accepting a production genome change.
- Preserve the invariant: **No citizen mutates the production genome except through an accepted experiment.**

## 4. Obsidian workflow
- Keep this vault limited to public project documentation.
- Keep personal notes and secrets in a separate private vault.
- Update these pages only when verified implementation or an explicitly labelled proposal changes.
