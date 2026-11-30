// Deterministic acceptance checks shared by Phase B (self-report) and the
// score writer (authoritative recomputation). The score writer never trusts
// an artifact's claimed result.

const MIN_LENGTH = 20;
const MAX_LENGTH = 8_000;

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
];

const REFUSAL_PATTERNS = [
  /^\s*(?:i'?m sorry|i am sorry|i can'?t|i cannot|i can not|i won'?t|i will not|i'?m unable|i am unable|as an ai)\b/i,
  /^\s*(?:sorry|unfortunately),?\s+(?:but\s+)?i\s+(?:can'?t|cannot|won'?t|am unable)\b/i,
];

export function looksLikeSecret(text) {
  const value = String(text ?? '');
  return SECRET_PATTERNS.some((pattern) => pattern.test(value));
}

export function isRefusal(text) {
  const value = String(text ?? '');
  return REFUSAL_PATTERNS.some((pattern) => pattern.test(value));
}

function typeOf(value) {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

function validateShape(value, schema, path = '$', depth = 0, budget = { nodes: 0 }) {
  budget.nodes += 1;
  if (depth > 8) return `${path}: schema nesting is too deep`;
  if (budget.nodes > 1_000) return `${path}: schema is too large`;
  if (!schema || typeof schema !== 'object') return `${path}: invalid schema`;

  if (schema.enum && !schema.enum.some((candidate) => JSON.stringify(candidate) === JSON.stringify(value))) {
    return `${path}: value is not in enum`;
  }

  if (schema.type) {
    const actual = typeOf(value);
    const expected = schema.type;
    const ok = expected === 'number' ? actual === 'number' || actual === 'integer' : actual === expected;
    if (!ok) return `${path}: expected ${expected}, got ${actual}`;
  }

  if (typeOf(value) === 'array') {
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) {
      return `${path}: expected at least ${schema.minItems} items`;
    }
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) {
      return `${path}: expected at most ${schema.maxItems} items`;
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i += 1) {
        const error = validateShape(value[i], schema.items, `${path}[${i}]`, depth + 1, budget);
        if (error) return error;
      }
    }
  }

  if (typeOf(value) === 'string') {
    if (Number.isInteger(schema.minLength) && value.length < schema.minLength) {
      return `${path}: expected at least ${schema.minLength} characters`;
    }
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) {
      return `${path}: expected at most ${schema.maxLength} characters`;
    }
  }

  if (typeOf(value) === 'number' || typeOf(value) === 'integer') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) return `${path}: below minimum`;
    if (typeof schema.maximum === 'number' && value > schema.maximum) return `${path}: above maximum`;
  }

  if (typeOf(value) === 'object') {
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of required) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) return `${path}: missing required key ${key}`;
    }
    if (schema.properties && typeof schema.properties === 'object') {
      for (const [key, childSchema] of Object.entries(schema.properties)) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
        const error = validateShape(value[key], childSchema, `${path}.${key}`, depth + 1, budget);
        if (error) return error;
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      const allowed = new Set(Object.keys(schema.properties));
      for (const key of Object.keys(value)) {
        if (!allowed.has(key)) return `${path}: unexpected key ${key}`;
      }
    }
  }

  return null;
}

export function parseExpectedShape(output, expectedShape) {
  if (expectedShape === undefined || expectedShape === null || expectedShape === 'text') {
    return { ok: true, value: null };
  }

  let value;
  try {
    value = JSON.parse(output);
  } catch {
    return { ok: false, reason: 'output is not valid JSON' };
  }

  if (expectedShape === 'json') return { ok: true, value };

  if (typeof expectedShape !== 'object') {
    return { ok: false, reason: `unsupported expectedShape: ${String(expectedShape)}` };
  }

  const error = validateShape(value, expectedShape);
  return error ? { ok: false, reason: error } : { ok: true, value };
}

export function checkDeterministic({ output, query = {} }) {
  const text = typeof output === 'string' ? output : '';
  const checks = [];

  checks.push({
    name: 'length',
    pass: text.length >= MIN_LENGTH && text.length <= MAX_LENGTH,
    detail: `${text.length} chars (allowed ${MIN_LENGTH}..${MAX_LENGTH})`,
  });
  checks.push({
    name: 'not_refusal',
    pass: !isRefusal(text),
    detail: isRefusal(text) ? 'output starts with a refusal' : 'ok',
  });
  checks.push({
    name: 'no_secret',
    pass: !looksLikeSecret(text),
    detail: looksLikeSecret(text) ? 'output contains a secret-shaped token' : 'ok',
  });

  const shape = parseExpectedShape(text, query.expectedShape);
  checks.push({
    name: 'shape',
    pass: shape.ok,
    detail: shape.ok ? 'ok' : shape.reason,
  });

  const passed = checks.filter((check) => check.pass).length;
  return {
    pass: passed === checks.length,
    score: passed / checks.length,
    checks,
  };
}
