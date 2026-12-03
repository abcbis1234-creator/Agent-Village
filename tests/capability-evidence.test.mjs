import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { canonicalEvidenceBytes, evidenceDigest, verifySignedCapabilityEvidence } from '../lib/evaluation/capability-evidence.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const now = Date.now();
const statement = {
  predicateType: 'https://ai-agent-metropolis.dev/evidence/capability-evaluation/v1',
  subject: { manifestHash: 'a'.repeat(64) },
  issuedAt: now,
  evaluatorVersion: 'genesis-evaluator/0.1.0',
  planHash: 'b'.repeat(64),
  reportHash: 'c'.repeat(64),
  predicate: { suiteId: 'python-held-out-v1', heldOut: { total: 5, passed: 5 }, security: true, regression: true, transfer: true, baselineScore: 0.6, candidateScore: 0.8 },
};
function envelope(value = statement) {
  return {
    keyId: 'test-evaluator-key',
    statement: value,
    signature: sign(null, canonicalEvidenceBytes(value), privateKey).toString('base64'),
  };
}

test('verifies a valid Ed25519 capability evidence statement bound to a manifest', () => {
  const result = verifySignedCapabilityEvidence(envelope(), { publicKey, expectedManifestHash: 'a'.repeat(64), now });
  assert.equal(result.verified, true);
  assert.equal(result.manifestHash, 'a'.repeat(64));
  assert.match(result.statementDigest, /^[a-f0-9]{64}$/);
});

test('rejects a signature after the signed statement is changed', () => {
  const signed = envelope();
  signed.statement.reportHash = 'd'.repeat(64);
  assert.throws(() => verifySignedCapabilityEvidence(signed, { publicKey, now }), /signature verification failed/);
});

test('rejects evidence for a different candidate manifest', () => {
  assert.throws(() => verifySignedCapabilityEvidence(envelope(), { publicKey, expectedManifestHash: 'e'.repeat(64), now }), /does not match candidate/);
});

test('rejects expired evidence and missing trusted keys', () => {
  assert.throws(() => verifySignedCapabilityEvidence(envelope(), { publicKey, now: now + 8 * 24 * 60 * 60 * 1000 }), /expired/);
  assert.throws(() => verifySignedCapabilityEvidence(envelope(), { now }), /public key is not configured/);
});

test('rejects submitted metrics that differ from the signed predicate', () => {
  assert.throws(() => verifySignedCapabilityEvidence(envelope(), {
    publicKey, now, expectedEvidence: { suiteId: 'python-held-out-v1', heldOut: { total: 5, passed: 4 } },
  }), /does not match submitted evaluation/);
});
