// Shared CLI helpers for the Living City scripts. No dependencies.

import { fileURLToPath } from 'node:url';
import { isAbsolute, join, relative, resolve } from 'node:path';

export function repoRoot() {
  return fileURLToPath(new URL('../..', import.meta.url));
}

export function parseArgs(argv = process.argv.slice(2)) {
  const values = new Map();
  const flags = new Set();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`);
    const body = arg.slice(2);
    if (!body) throw new Error('empty flag');
    const equals = body.indexOf('=');
    if (equals !== -1) {
      values.set(body.slice(0, equals), body.slice(equals + 1));
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      values.set(body, next);
      i += 1;
    } else {
      flags.add(body);
    }
  }

  return { values, flags };
}

export function stringArg(args, key, fallback = undefined) {
  if (args.values.has(key)) return args.values.get(key);
  return fallback;
}

export function intArg(args, key, { fallback, required = false, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = args.values.get(key);
  if (raw === undefined) {
    if (required) throw new Error(`--${key} is required`);
    return fallback;
  }
  if (!/^-?\d+$/.test(raw)) throw new Error(`--${key} must be an integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`--${key} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function listArg(args, key, fallback = []) {
  const raw = args.values.get(key);
  if (raw === undefined) return fallback;
  const values = raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      if (!/^-?\d+$/.test(value)) throw new Error(`--${key} must be a comma-separated list of integers`);
      return Number(value);
    });
  return [...new Set(values)];
}

export function boolArg(args, key) {
  if (args.flags.has(key)) return true;
  const value = args.values.get(key);
  if (value === undefined) return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`--${key} must be true or false`);
}

export function livingCityPaths(args, { root } = {}) {
  const base = resolve(root ?? stringArg(args, 'root', join(repoRoot(), 'living-city')));
  return {
    root: base,
    ledgerPath: resolve(base, stringArg(args, 'ledger', join(base, 'ledger.jsonl'))),
    headPath: resolve(base, stringArg(args, 'head', join(base, 'ledger.head'))),
    runsDir: resolve(base, stringArg(args, 'runs', join(base, 'runs'))),
    ratingsDir: resolve(base, stringArg(args, 'ratings', join(base, 'ratings'))),
  };
}

export function artifactPathFor(paths, gen, seed) {
  return join(paths.runsDir, `gen${gen}`, `seed${seed}`, 'artifact.json');
}

export function rootRelative(paths, path) {
  const rel = relative(paths.root, path);
  return rel.startsWith('..') ? path : rel.split('\\').join('/');
}

export function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function runCli(main) {
  Promise.resolve()
    .then(main)
    .catch((error) => {
      process.stderr.write(`error: ${error.message}\n`);
      if (process.env.LIVING_CITY_DEBUG === '1') process.stderr.write(`${error.stack}\n`);
      process.exitCode = 1;
    });
}

export function isPathInside(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}
