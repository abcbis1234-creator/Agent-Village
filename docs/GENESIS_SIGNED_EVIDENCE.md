# Genesis signed evaluation evidence

Capability approval now fails closed unless the server has a trusted evidence verifier. The verifier checks a detached Ed25519 signature over canonical JSON and binds the statement to the exact candidate manifest hash and submitted evaluation metrics.

## Configure the trusted evaluator key

Set these server environment variables:

- `CAPABILITY_EVIDENCE_PUBLIC_KEY`: PEM-encoded Ed25519 public key for the trusted evaluator. For environment systems that store newlines as literal `\\n`, the server converts them to newline characters.
- `CAPABILITY_EVIDENCE_KEY_ID`: optional expected key identifier. When set, the signed envelope's `keyId` must match it.

The private signing key must stay in the trusted evaluation/signing environment. It must never be placed in the Metropolis repository, client, agent prompt, or ordinary application environment. If the public key is not configured, candidate capabilities can still be proposed and listed, but approval is rejected.

## Signed envelope

An approval request supplies the existing evaluation fields plus an `attestation`:

```json
{
  "suiteId": "python-held-out-v1",
  "suiteHash": "<sha256>",
  "heldOut": { "total": 40, "passed": 40 },
  "security": true,
  "regression": true,
  "transfer": true,
  "baselineScore": 0.6,
  "candidateScore": 0.8,
  "attestation": {
    "keyId": "genesis-evaluator-2026-01",
    "statement": {
      "predicateType": "https://ai-agent-metropolis.dev/evidence/capability-evaluation/v1",
      "subject": { "manifestHash": "<candidate-manifest-sha256>" },
      "issuedAt": 1796328000000,
      "evaluatorVersion": "genesis-evaluator/0.1.0",
      "planHash": "<sha256>",
      "reportHash": "<sha256>",
      "predicate": {
        "suiteId": "python-held-out-v1",
        "suiteHash": "<sha256>",
        "heldOut": { "total": 40, "passed": 40 },
        "security": true,
        "regression": true,
        "transfer": true,
        "baselineScore": 0.6,
        "candidateScore": 0.8
      }
    },
    "signature": "<base64-ed25519-signature>"
  }
}
```

The signature is Ed25519 over the UTF-8 bytes of the statement serialized as canonical JSON (object keys sorted recursively; arrays retain order). Use `canonicalEvidenceBytes` from `lib/evaluation/capability-evidence.mjs` in the trusted signer so the signer and verifier use identical bytes.

## Security properties and limits

- The submitted metrics must exactly match the signed `statement.predicate`.
- The statement must reference the candidate's actual manifest hash.
- Expired, future-dated, malformed, mismatched, or invalidly signed evidence is rejected.
- The verifier's public key comes from server configuration, never from the submitted envelope.
- The capability registry still enforces held-out, security, regression, transfer, and improvement thresholds after signature verification.
- This change verifies evidence authenticity and integrity. It does **not** implement the evaluator, prove that benchmark fixtures are high quality, or prove that a signed evaluator was honest. The private key must only be available to a trusted, isolated evaluation workflow.
- This is not a full TUF-style distribution or revocation protocol. Key rotation and revocation policy remain a follow-up.

See [OWASP Agentic Supply Chain Vulnerabilities](https://genai.owasp.org/agentic-applications-2026/asi04-agentic-supply-chain-vulnerabilities/), [GitHub Artifact Attestations](https://docs.github.com/actions/concepts/security/artifact-attestations), and [SLSA artifact verification](https://slsa.dev/spec/v1.1/verifying-artifacts).
