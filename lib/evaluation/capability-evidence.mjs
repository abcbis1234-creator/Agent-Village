import { verify, createHash } from 'node:crypto';

const HASH_RE = /^[a-f0-9]{64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

export function canonicalEvidenceBytes(statement) {
  return Buffer.from(JSON.stringify(stable(statement)), 'utf8');
}

export function evidenceDigest(statement) {
  return createHash('sha256').update(canonicalEvidenceBytes(statement)).digest('hex');
}

/**
 * Verify a detached Ed25519 signature over a canonical JSON evidence statement.
 * The public key must come from trusted deployment configuration, never from
 * the submitted evidence envelope.
 */
export function verifySignedCapabilityEvidence(envelope, {
  publicKey,
  expectedManifestHash,
  expectedEvidence,
  expectedKeyId,
  now = Date.now(),
  maxAgeMs = 7 * 24 * 60 * 60 * 1000,
} = {}) {
  if (!publicKey) throw new Error('trusted capability evidence public key is not configured');
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) throw new TypeError('signed evidence envelope is required');
  const { statement, signature, keyId } = envelope;
  if (!statement || typeof statement !== 'object' || Array.isArray(statement)) throw new TypeError('evidence statement is required');
  if (typeof signature !== 'string' || !BASE64_RE.test(signature)) throw new TypeError('evidence signature must be base64');
  if (typeof keyId !== 'string' || !keyId.trim() || keyId.length > 128) throw new TypeError('evidence keyId is required');
  if (expectedKeyId && keyId !== expectedKeyId) throw new Error('evidence signer keyId is not trusted');
  if (statement.predicateType !== 'https://ai-agent-metropolis.dev/evidence/capability-evaluation/v1') throw new Error('unsupported evidence predicate type');
  if (!HASH_RE.test(statement.subject?.manifestHash ?? '')) throw new Error('evidence subject manifest hash is invalid');
  if (expectedManifestHash && statement.subject.manifestHash !== expectedManifestHash) throw new Error('evidence does not match candidate manifest');
  if (!Number.isSafeInteger(statement.issuedAt) || statement.issuedAt > now + 60_000 || now - statement.issuedAt > maxAgeMs) {
    throw new Error('evidence is expired or has an invalid issue time');
  }
  if (typeof statement.evaluatorVersion !== 'string' || !statement.evaluatorVersion.trim()) throw new Error('evaluatorVersion is required');
  if (!HASH_RE.test(statement.planHash ?? '') || !HASH_RE.test(statement.reportHash ?? '')) throw new Error('planHash and reportHash must be SHA-256 digests');
  if (!statement.predicate || typeof statement.predicate !== 'object' || Array.isArray(statement.predicate)) throw new Error('signed evaluation predicate is required');
  if (expectedEvidence && JSON.stringify(stable(statement.predicate)) !== JSON.stringify(stable(expectedEvidence))) throw new Error('signed evidence does not match submitted evaluation results');
  let valid = false;
  try { valid = verify(null, canonicalEvidenceBytes(statement), publicKey, Buffer.from(signature, 'base64')); } catch { valid = false; }
  if (!valid) throw new Error('capability evidence signature verification failed');
  return {
    verified: true,
    keyId,
    statementDigest: evidenceDigest(statement),
    manifestHash: statement.subject.manifestHash,
    issuedAt: statement.issuedAt,
    evaluatorVersion: statement.evaluatorVersion,
    planHash: statement.planHash,
    reportHash: statement.reportHash,
  };
}
