import { verify, createHash } from 'node:crypto';

const HASH_RE = /^[a-f0-9]{64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const PREDICATE_TYPE = 'https://ai-agent-metropolis.dev/evidence/citizen-competence/v1';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

export function canonicalCompetenceBytes(statement) {
  return Buffer.from(JSON.stringify(stable(statement)), 'utf8');
}

export function competenceEvidenceDigest(statement) {
  return createHash('sha256').update(canonicalCompetenceBytes(statement)).digest('hex');
}

function requireString(value, field, max = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new TypeError(`${field} must be a non-empty string of at most ${max} characters`);
  }
  return value;
}

/**
 * Verify a detached Ed25519 attestation for one exact citizen/capability/suite tuple.
 * The trusted public key and expected subject must come from deployment-owned
 * configuration and registry state, never from the submitted envelope.
 */
export function verifySignedCompetenceEvidence(envelope, {
  publicKey,
  expectedSubject,
  expectedKeyId,
  now = Date.now(),
  maxAgeMs = 7 * 24 * 60 * 60 * 1000,
  minHeldOutCases = 10,
  minScore = 0.9,
} = {}) {
  if (!publicKey) throw new Error('trusted competence evidence public key is not configured');
  if (!expectedSubject || typeof expectedSubject !== 'object') throw new TypeError('trusted expected subject is required');
  if (!Number.isInteger(minHeldOutCases) || minHeldOutCases < 1) throw new TypeError('minHeldOutCases must be a positive integer');
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 1) throw new TypeError('minScore must be in [0,1]');
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) throw new TypeError('signed competence envelope is required');

  const { statement, signature, keyId } = envelope;
  if (!statement || typeof statement !== 'object' || Array.isArray(statement)) throw new TypeError('competence statement is required');
  requireString(keyId, 'keyId', 128);
  if (expectedKeyId && keyId !== expectedKeyId) throw new Error('competence signer keyId is not trusted');
  if (typeof signature !== 'string' || !BASE64_RE.test(signature)) throw new TypeError('competence signature must be base64');
  const signatureBytes = Buffer.from(signature, 'base64');
  if (signatureBytes.length !== 64 || signatureBytes.toString('base64') !== signature) throw new TypeError('competence signature encoding is invalid');

  if (statement.predicateType !== PREDICATE_TYPE) throw new Error('unsupported competence evidence predicate type');
  requireString(statement.assessmentId, 'assessmentId', 128);
  requireString(statement.evaluatorVersion, 'evaluatorVersion', 128);
  if (!Number.isSafeInteger(statement.issuedAt) || statement.issuedAt > now + 60_000 || now - statement.issuedAt > maxAgeMs) {
    throw new Error('competence evidence is expired or has an invalid issue time');
  }
  if (!HASH_RE.test(statement.planHash ?? '') || !HASH_RE.test(statement.reportHash ?? '')) {
    throw new Error('planHash and reportHash must be SHA-256 digests');
  }

  const subject = statement.subject;
  if (!subject || typeof subject !== 'object' || Array.isArray(subject)) throw new Error('competence evidence subject is required');
  for (const field of ['ownerId', 'citizenId', 'capabilityId', 'capabilityVersion']) {
    requireString(subject[field], `subject.${field}`);
    if (subject[field] !== expectedSubject[field]) throw new Error(`competence evidence subject mismatch: ${field}`);
  }
  for (const field of ['manifestHash', 'suiteHash']) {
    if (!HASH_RE.test(subject[field] ?? '')) throw new Error(`subject.${field} must be a SHA-256 hash`);
    if (subject[field] !== expectedSubject[field]) throw new Error(`competence evidence subject mismatch: ${field}`);
  }

  if (!statement.predicate || typeof statement.predicate !== 'object' || Array.isArray(statement.predicate)) {
    throw new Error('signed competence predicate is required');
  }
  const predicate = statement.predicate;
  requireString(predicate.suiteId, 'predicate.suiteId', 128);
  if (predicate.suiteId !== expectedSubject.suiteId) throw new Error('competence evidence suiteId mismatch');
  const heldOut = predicate.heldOut;
  if (!heldOut || !Number.isInteger(heldOut.total) || !Number.isInteger(heldOut.passed)
    || heldOut.total < 0 || heldOut.total > 10_000 || heldOut.passed < 0 || heldOut.passed > heldOut.total) {
    throw new Error('heldOut counts are invalid');
  }
  if (typeof predicate.security !== 'boolean' || typeof predicate.regression !== 'boolean'
    || typeof predicate.transfer !== 'boolean') throw new Error('competence gates must be boolean');
  if (!Number.isFinite(predicate.candidateScore) || predicate.candidateScore < 0 || predicate.candidateScore > 1) {
    throw new Error('candidateScore must be in [0,1]');
  }

  let valid = false;
  try { valid = verify(null, canonicalCompetenceBytes(statement), publicKey, signatureBytes); } catch { valid = false; }
  if (!valid) throw new Error('competence evidence signature verification failed');

  let outcome = 'pass';
  let reason = 'all competence gates passed';
  if (!predicate.security || !predicate.regression || !predicate.transfer) {
    outcome = 'fail';
    reason = 'security, regression, or transfer gate failed';
  } else if (heldOut.total < minHeldOutCases) {
    outcome = 'inconclusive';
    reason = `insufficient held-out cases: ${heldOut.total}; minimum is ${minHeldOutCases}`;
  } else if (heldOut.passed !== heldOut.total || predicate.candidateScore < minScore) {
    outcome = 'fail';
    reason = 'held-out performance did not meet the configured threshold';
  }

  return {
    verified: true,
    outcome,
    reason,
    keyId,
    assessmentId: statement.assessmentId,
    statementDigest: competenceEvidenceDigest(statement),
    subject: { ...expectedSubject },
    evaluatorVersion: statement.evaluatorVersion,
    issuedAt: statement.issuedAt,
    planHash: statement.planHash,
    reportHash: statement.reportHash,
    heldOut: { total: heldOut.total, passed: heldOut.passed },
    candidateScore: predicate.candidateScore,
    gates: { security: predicate.security, regression: predicate.regression, transfer: predicate.transfer },
  };
}

export { PREDICATE_TYPE as COMPETENCE_PREDICATE_TYPE };
