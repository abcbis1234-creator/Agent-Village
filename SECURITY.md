# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| 3.x     | :white_check_mark: |

## Reporting a Vulnerability

Please disclose security concerns responsibly. Open an issue in this repository or contact the maintainer directly. Do not post secrets, API keys, credentials, or proof-of-concept exploit code in public issues.

## Security Design

- **Provider-neutral**: the default provider is mock unless a server-side provider is explicitly configured. No browser-side API keys or secrets.
- **Authentication**: configure `VILLAGE_API_TOKEN` in any non-test deployment. Requests without a valid `Authorization: Bearer` token are rejected; anonymous mode is available only when explicitly passed by an embedding test/local harness.
- **Tenant isolation**: conversations, runs, events, exports, wants, and memory operations are scoped to the authenticated server-derived identity. Godmode is restricted to the configured admin identity.
- **Server-only seam**: credentials and provider keys never reach the browser.
- **Static file guarding**: `serveStatic` in `server.mjs` rejects encoded NUL/traversal input, resolves paths, verifies the real path stays inside `public/`, and serves only regular files.
- **Security headers**: every response sends `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and a restrictive `Content-Security-Policy`.
- **Request limits**: JSON request bodies are capped at 64 KiB and API requests are rate-limited to 120 requests per minute per IP, returning `429` when exceeded.
- **Input validation**: JSON endpoints require object bodies; route-specific handlers validate state transitions, ownership, bounded text, and tool arguments.
- **Graceful shutdown**: `SIGTERM`/`SIGINT` drain tracked runs, abort in-flight work, flush persistence, and retain a forced fallback.

## Contributor Rules

- Never introduce shell execution, arbitrary file writes, or unattended automation.
- Never weaken `staticFile` path guards or security headers.
- Keep all provider connectors behind the server boundary.
