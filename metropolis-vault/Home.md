# AI Agent Metropolis

> A persistent, measurable multi-agent system where capabilities are earned through evidence, not merely assigned.

## North-star principles
- **Evidence before claims:** a citizen is not competent just because a skill was assigned.
- **Controlled evolution:** no citizen mutates the production genome except through an accepted experiment.
- **Security is deterministic:** policy and security gates cannot be overridden by agent-generated instructions.
- **Traceability:** retain the benchmark, evidence, and decision trail behind capability approvals.
- **Least privilege:** separate user data and ownership boundaries; never treat an untrusted identity header as authentication.

## Current verified foundations
- Versioned capability registry with candidate and approved lifecycle.
- Approval path requiring held-out evidence and security/regression/transfer checks.
- Persistent citizen registry with stable IDs and role constraints.
- Approved capabilities can be assigned to citizens, but assignment does **not** mean learned or competent.
- Existing orchestration, verification, memory, audit, and evaluation foundations.

## Important boundaries
- A skill assignment is not proof of learning.
- Stored instructions are not executable code.
- `x-village-user` is an ownership convention, not authentication. Production deployments must authenticate at a trusted gateway and prevent owner impersonation.
- The existing application is a Node.js server. The separate `deepseek-mcp-bridge` Cloudflare Worker is not the application deployment.

## Notes
- [[Architecture/Architecture Overview]]
- [[Roadmap/Next Steps]]
