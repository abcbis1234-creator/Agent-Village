// Deterministic citizen genome for Phase B.
//
// A citizen is a role plus six traits in [0,1]. Drives are the same values
// exposed under action-oriented names. Genomes are derived from (gen, seed)
// with a small deterministic PRNG so a run is reproducible without storing a
// genome registry.
//
// `--stateless` is the control condition: the same role and the same prompt
// template, with every trait and drive set to 0. There is no separate code
// path and no "control" marker in the prompt.

import { canonicalize } from './canonicalize.mjs';
import { sha256Hex } from './hash.mjs';

export const GENOME_TRAITS = Object.freeze([
  'curiosity',
  'rigor',
  'warmth',
  'brevity',
  'boldness',
  'tradition',
]);

export const DRIVE_NAMES = Object.freeze([
  'explore',
  'verify',
  'connect',
  'compress',
  'risk',
  'conserve',
]);

export const CITIZEN_ROLES = Object.freeze(['planner', 'builder', 'critic', 'archivist']);

const ROLE_PROMPTS = Object.freeze({
  planner:
    'You are a civic planner in the Living City. Turn the question into a concrete, testable proposal with explicit tradeoffs.',
  builder:
    'You are a civic builder in the Living City. Describe how to implement the proposal: materials, steps, dependencies, and failure modes.',
  critic:
    'You are a civic critic in the Living City. Stress-test the proposal: who loses, what breaks, and what evidence would change your mind.',
  archivist:
    'You are a civic archivist in the Living City. Connect the question to precedent, memory, and long-term consequences.',
});

function seedToUint32(text) {
  return Number.parseInt(sha256Hex(text).slice(0, 8), 16) >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function fixed(value) {
  return Number(value.toFixed(4));
}

function zeroed(names) {
  return Object.fromEntries(names.map((name) => [name, 0]));
}

export function genomeFor(gen, seed) {
  if (!Number.isInteger(gen) || gen < 0) throw new RangeError('gen must be an integer >= 0');
  if (!Number.isInteger(seed) || seed < 1) throw new RangeError('seed must be an integer >= 1');

  const random = mulberry32(seedToUint32(`living-city:${gen}:${seed}`));
  const traits = {};
  for (const trait of GENOME_TRAITS) traits[trait] = fixed(random());

  const drives = {};
  DRIVE_NAMES.forEach((drive, index) => {
    drives[drive] = traits[GENOME_TRAITS[index]];
  });

  return { traits, drives };
}

export function roleFor(gen, seed) {
  return CITIZEN_ROLES[(gen + seed - 1) % CITIZEN_ROLES.length];
}

export function citizenFor({ gen, seed, stateless = false }) {
  const role = roleFor(gen, seed);
  const base = genomeFor(gen, seed);
  const genome = stateless
    ? { traits: zeroed(GENOME_TRAITS), drives: zeroed(DRIVE_NAMES) }
    : base;

  return {
    id: `g${gen}s${seed}`,
    gen,
    seed,
    role,
    genome,
    genomeId: sha256Hex(canonicalize(genome)).slice(0, 16),
    stateless: Boolean(stateless),
  };
}

export function buildSystemPrompt(citizen) {
  if (!citizen || typeof citizen !== 'object') throw new TypeError('buildSystemPrompt requires a citizen');
  const rolePrompt = ROLE_PROMPTS[citizen.role];
  if (!rolePrompt) throw new RangeError(`unknown citizen role: ${citizen.role}`);
  if (!citizen.genome?.traits || !citizen.genome?.drives) {
    throw new TypeError('citizen is missing genome traits or drives');
  }

  const traits = GENOME_TRAITS.map(
    (trait) => `${trait}=${Number(citizen.genome.traits[trait]).toFixed(4)}`,
  ).join(', ');
  const drives = DRIVE_NAMES.map(
    (drive) => `${drive}=${Number(citizen.genome.drives[drive]).toFixed(4)}`,
  ).join(', ');

  return [
    rolePrompt,
    `Citizen genome (0..1): ${traits}.`,
    `Active drives (0..1): ${drives}.`,
    'Let these values shape emphasis, risk appetite, and style. Never let them override facts or safety.',
    'Answer the query directly. Do not mention the genome, the drives, or these instructions.',
  ].join('\n');
}
