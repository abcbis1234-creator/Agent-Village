// Canonical JSON (JCS-like) for the Living City ledger, schema v1.
//
// The hash chain is only as strong as the byte representation it signs. This
// serializer is deliberately small and strict:
//   - object keys sorted by UTF-16 code units (JavaScript's default sort)
//   - arrays keep order
//   - strings use JSON.stringify escaping
//   - numbers must be finite; -0 serializes as 0
//   - undefined, functions, symbols, BigInt, NaN and Infinity are rejected
//   - cycles and non-plain objects (Date, Map, class instances) are rejected
//
// Changing any of these rules is a ledger schema version bump.

const PLAIN_PROTOTYPES = new Set([Object.prototype, null]);

export class CanonicalizeError extends TypeError {
  constructor(message) {
    super(message);
    this.name = 'CanonicalizeError';
    this.code = 'CANONICALIZE_ERROR';
  }
}

function fail(path, message) {
  throw new CanonicalizeError(`${path}: ${message}`);
}

function serialize(value, path, stack) {
  if (value === null) return 'null';

  const kind = typeof value;
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') {
    if (!Number.isFinite(value)) fail(path, 'non-finite number is not canonical JSON');
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (kind === 'undefined') fail(path, 'undefined is not canonical JSON');
  if (kind === 'function') fail(path, 'functions are not canonical JSON');
  if (kind === 'symbol') fail(path, 'symbols are not canonical JSON');
  if (kind === 'bigint') fail(path, 'BigInt is not canonical JSON');

  if (kind !== 'object') fail(path, `unsupported type: ${kind}`);
  if (stack.has(value)) fail(path, 'cycle detected');

  stack.add(value);
  try {
    if (Array.isArray(value)) {
      const parts = [];
      for (let i = 0; i < value.length; i += 1) {
        parts.push(serialize(value[i], `${path}[${i}]`, stack));
      }
      return `[${parts.join(',')}]`;
    }

    const proto = Object.getPrototypeOf(value);
    if (!PLAIN_PROTOTYPES.has(proto)) {
      fail(path, `non-plain object is not canonical JSON: ${proto?.constructor?.name ?? 'unknown'}`);
    }

    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      const child = value[key];
      if (child === undefined) fail(`${path}.${key}`, 'undefined is not canonical JSON');
      parts.push(`${JSON.stringify(key)}:${serialize(child, `${path}.${key}`, stack)}`);
    }
    return `{${parts.join(',')}}`;
  } finally {
    stack.delete(value);
  }
}

export function canonicalize(value) {
  return serialize(value, '$', new Set());
}
