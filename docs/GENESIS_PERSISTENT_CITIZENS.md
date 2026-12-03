# Genesis Phase 3A: Persistent Citizens

This phase adds durable citizen identities and a safe first step for sharing approved capabilities.

## What is persisted

The state store schema is now version 3. It migrates older stores with a backup and adds a `citizens` collection. Existing conversations, memories, runs, capabilities, video projects and audit records are preserved.

Each citizen record contains:
- Stable ID, display name and one existing Metropolis agent role
- Owner identity
- Active status
- Creation and update timestamps
- A map of capability assignments

## API

All endpoints are partitioned by the application's existing `x-village-user` identity value. This follows the repository's current ownership convention; that header is not, by itself, an authentication mechanism. Deployments exposed beyond a trusted local environment must enforce authenticated identity at the gateway and prevent clients from impersonating another owner.

- `GET /api/citizens` — list the current user's citizens
- `POST /api/citizens` — create a citizen with `{ "id": "citizen-ada", "name": "Ada", "role": "builder" }`; omit `id` to generate one
- `GET /api/citizens/:id` — retrieve one owned citizen
- `GET /api/citizens/:id/skills` — list assigned capabilities
- `POST /api/citizens/:id/skills` — assign an approved capability using `{ "capabilityId": "python-basics@1.0.0" }`

Roles must match the existing agent registry. Unknown fields and invalid identifiers are rejected. A citizen cannot be read or modified through these routes by a different owner.

## Critical distinction: assigned is not learned

This phase deliberately records a skill as `assigned`, not `learned` or `competent`. Only capabilities already approved by the signed-evidence registry can be assigned. The citizen API does not accept self-reported scores, pass flags or competency claims. The current owner partition is not a substitute for authenticated multi-user access control.

The system does not yet inject skill instructions into agent prompts or execute them automatically. That requires a separate controlled skill loader with prompt-injection boundaries and broker-side tool allowlists. The next phase must add citizen-specific held-out assessments with trusted signed evidence before a skill can be marked learned.

## Validation

Tests cover:
- v2-to-v3 migration and backup preservation
- persistence across store reloads
- owner scoping
- role and identifier validation
- approved-only assignment
- rejection of duplicate assignments
- the invariant that assignment never implies competence
