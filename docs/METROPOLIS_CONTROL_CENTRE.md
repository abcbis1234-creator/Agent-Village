# Metropolis Control Centre

The repository includes a browser control centre at `/metropolis.html`. It is a
thin interface over the existing Node.js runtime; it does not introduce a second
agent engine.

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm start
```

Open [http://127.0.0.1:3000/metropolis.html](http://127.0.0.1:3000/metropolis.html).

The control centre can:

- inspect the existing agent-role catalogue;
- create and list persistent citizens;
- inspect versioned capability records and their candidate/approved state;
- view recent run summaries;
- launch a mission through the existing Planner/Builder/Verifier pipeline;
- stream progress events and the final answer;
- request cancellation of the active run.

The original conversation interface remains available at `/`, and the Director
studio remains available at `/director.html`.

## Important capability boundaries

- Creating a citizen creates a persistent identity; it does not create a new model.
- Assigning a capability is not proof of learning or competence.
- The dashboard does not issue competence certificates. The trusted evaluator,
  signer configuration, and HTTP assessment workflow are separate work still
  required before competence can be awarded.
- A successful run or completed SSE stream is not, by itself, proof that the
  mission outcome was correct.
- The scheduled GitHub workflow verifies the repository; it does not research,
  patch, merge, or deploy code autonomously.
- No agent can change the production genome through this dashboard.

## Deployment and security

This page is intended for local development against the existing Node.js server.
The current `x-village-user` header is an ownership partition convention, not
authentication. A client can choose that header unless a trusted gateway
authenticates the user and strips/replaces incoming copies. Do not expose this
server as a public multi-user service until a real authentication and
authorization layer is installed and tested.

The existing `VILLAGE_API_TOKEN` protects API routes when configured, but the
static browser UI does not currently implement a secure browser login flow.
Do not publish the token in browser JavaScript, local storage, URLs, or source
control. The default server bind is loopback (`127.0.0.1`), which is suitable
for local use. A public deployment needs a deliberate identity, durable
database, background-worker, secret-management, and sandbox design.

The repository is a Node.js server application. The separately existing
Cloudflare Worker is not this application and is not a verified deployment
target for it.
