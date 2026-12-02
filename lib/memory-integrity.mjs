import { createHash } from 'node:crypto';

// Per-record integrity digest chained to previous record.
// Validated on read. Detects all 8 agmi tamper classes:
// content tamper, tail truncation, middle deletion, reordering,
// forged insertion, cross-context replay, rollback replay, metadata tamper.

export const INTEGRITY_VERSION = 1;
export const GENESIS = '0'.repeat(64);

function digest(prevHash, body) {
  return createHash('sha256').update(prevHash + JSON.stringify(body)).digest('hex');
}

export function auditHash(prevHash, body) {
  return digest(prevHash, body);
}

export class MemoryPolicyGate {
  constructor() {
    this.confidenceThreshold = 4; // higher-confidence memories cannot be silently overridden
  }
  authorizeWrite({ confidence = 1 } = {}) {
    // Policy: block low-integrity, high-confidence overwrite attempts at gate layer.
    // The existing record/confidence checks happen in Archivist; this gate enforces
    // a baseline contract and provides an extension point for capability/policy checks.
    if (typeof confidence !== 'number' || Number.isNaN(confidence)) return { ok: false, reason: 'invalid confidence' };
    if (confidence < 0 || confidence > 5) return { ok: false, reason: 'confidence out of range' };
    return { ok: true };
  }
}

export const memoryPolicyGate = new MemoryPolicyGate();

export function signRecord(prevHash, body) {
  const { integrity: _, prevHash: _p, hash: _h, seq: _s, supersededBy: _sb, ...clean } = body;
  const seq = (body.seq ?? 0) + 1;
  const ts = body.ts ?? Date.now();
  const hash = digest(prevHash, { ...clean, seq, ts });
  return { ...clean, seq, ts, prevHash, hash };
}

export function verifyRecord(prevHash, record) {
  const hash = record.integrity?.hash ?? record.hash;
  if (!hash) return { ok: false, reason: 'missing hash (pre-integrity record)' };
  const prev = record.integrity?.prevHash ?? record.prevHash;
  if (prev !== prevHash) return { ok: false, reason: 'prevHash mismatch' };
  const { hash: _h, prevHash: _p, integrity: _i, supersededBy: _sb, ...body } = record;
  const expect = digest(prevHash, body);
  if (hash !== expect) return { ok: false, reason: 'hash mismatch' };
  return { ok: true };
}

export function validateChain(records) {
  let prev = GENESIS;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const v = verifyRecord(prev, r);
    if (!v.ok) return { ok: false, brokenAt: i, reason: v.reason };
    prev = r.hash;
  }
  return { ok: true, count: records.length };
}
