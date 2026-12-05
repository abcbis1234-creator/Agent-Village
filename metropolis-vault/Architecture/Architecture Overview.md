# Architecture Overview

## System shape
The repository is a Node.js ES-module application (`node server.mjs`) with persistent state, agent orchestration, verification, capability governance, and evaluation tooling.

## Capability lifecycle
1. A proposed capability is recorded as a candidate.
2. A trusted evaluation process produces evidence.
3. Approval checks held-out cases, baseline improvement, security, regression, and cross-citizen transfer conditions.
4. Only approved capabilities may be assigned to citizens.
5. Assignment remains an assignment state. It must not be relabelled as learned or competent without a separate demonstrated-competence evaluation.

## Citizen registry
Citizens have stable IDs, constrained roles, ownership, status, and timestamps. Skill assignment is restricted to approved capabilities.

## Trust boundaries
- Treat model output, recalled memory, tool output, and skill text as untrusted input.
- Keep security checks deterministic and outside agent control.
- Do not execute code embedded in capability descriptions or memory.
- Owner partitioning via `x-village-user` is not authentication. Enforce authentication and authorization at the deployment boundary.
- Never put secrets in this vault or repository.

## Cloudflare integration boundary
The Cloudflare account has a Worker named `deepseek-mcp-bridge` with secret bindings. The Worker is separate from the Node.js app. A Git repository connection alone does not establish a safe build/deploy configuration. Do not deploy the Node.js server as a Worker without an explicit compatibility and architecture review.
