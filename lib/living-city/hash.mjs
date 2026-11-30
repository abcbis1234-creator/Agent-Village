// Event hashing for the Living City ledger.
//
// `hash` authenticates the whole event minus the `hash` field. `prevHash`
// is part of the signed payload, so changing any earlier event breaks every
// later hash. `ledger.head` anchors the newest hash outside the JSONL file.

import { createHash } from 'node:crypto';
import { canonicalize } from './canonicalize.mjs';

export function sha256Hex(input) {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function eventHash(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new TypeError('eventHash expects a plain object');
  }
  const { hash: _ignored, ...payload } = event;
  return sha256Hex(canonicalize(payload));
}

export function sealEvent(event) {
  return { ...event, hash: eventHash(event) };
}

export function isHash(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}
