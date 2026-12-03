import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, SCHEMA_VERSION } from '../lib/store.mjs';
import { CompetenceRegistry } from '../lib/competence.mjs';
import { canonicalCompetenceBytes, COMPETENCE_PREDICATE_TYPE } from '../lib/evaluation/competence-evidence.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const suite = { suiteId: 'python-heldout-v1', suiteHash: 'b'.repeat(64) };
const capabilityId = 'python-basics@1.0.0';
const capability = {
  id: capabilityId,
  skillId: 'python-basics',
  version: '1.0.0',
  status: 'approved',
  manifestHash: 'a'.repeat(64),
};

async function makeStore() {
  const dir = await mkdtemp(join(tmpdir(), 'av-competence-'));
  const store = new Store(join(dir, 'state.json'));
  await store.load();
  await store.registerCitizen({
    id: 'citizen-ada',
    name: 'Ada',
    role: 'builder',
    owner: 'owner-a',
    status: 'active',
    skills: {
      [capabilityId]: {
        capabilityId,
        skillId: capability.skillId,
        version: capability.version,
        status: 'assigned',
        assignedAt: 1,
        assignedBy: 'owner-a',
      },
    },
    createdAt: 1,
    updatedAt: 1,
  });
  return { store, path: store.path };
}

function signedEnvelope({
  assessmentId = 'assessment-001',
  ownerId = 'owner-a',
  citizenId = 'citizen-ada',
  heldOut = { total: 10, passed: 10 },
  security = true,
  regression = true,
  transfer = true,
  candidateScore = 0.95,
  issuedAt = Date.now(),
} = {}) {
  const statement = {
    predicateType: COMPETENCE_PREDICATE_TYPE,
    assessmentId,
    subject: {
      ownerId,
      citizenId,
      capabilityId,
      capabilityVersion: capability.version,
      manifestHash: capability.manifestHash,
      suiteHash: suite.suiteHash,
    },
    issuedAt,
    evaluatorVersion: 'citizen-evaluator/1.0.0',
    planHash: 'c'.repeat(64),
    reportHash: 'd'.repeat(64),
    predicate: {
      suiteId: suite.suiteId,
      heldOut,
      security,
      regression,
      transfer,
      candidateScore,
    },
  };
  return {
    keyId: 'trusted-evaluator-2026',
    statement,
    signature: sign(null, canonicalCompetenceBytes(statement), privateKey).toString('base64'),
  };
}

// Keep constructor order explicit: (store, capability registry, options).
function registryFor(store, options = {}) {
  return new CompetenceRegistry(store, { get: (id) => id === capabilityId ? capability : null }, {
    trustedKeys: { 'trusted-evaluator-2026': publicKey },
    suites: { [capabilityId]: suite },
    ...options,
  });
}

test('competence history reads require an explicit owner scope', async () => {
  const { store } = await makeStore();
  const registry = registryFor(store);
  assert.throws(() => registry.history({ citizenId: 'citizen-ada' }), /owner must be a non-empty identifier/);
  assert.throws(() => registry.get({ citizenId: 'citizen-ada', capabilityId }), /owner must be a non-empty identifier/);
});

test('trusted signed evidence promotes only the exact assigned citizen capability version', async () => {
  const { store, path } = await makeStore();
  const registry = registryFor(store);
  const result = await registry.recordAssessment('citizen-ada', capabilityId, signedEnvelope(), { owner: 'owner-a' });

  assert.equal(result.outcome, 'pass');
  assert.equal(registry.get({ owner: 'owner-a', citizenId: 'citizen-ada', capabilityId }).status, 'competent');
  assert.equal(store.getCitizen('citizen-ada').skills[capabilityId].status, 'assigned');

  const reloaded = new Store(path);
  await reloaded.load();
  assert.equal(reloaded.listCompetenceAssessments({ owner: 'owner-a' }).length, 1);
  assert.equal(reloaded.listCompetenceAssessments({ owner: 'owner-b' }).length, 0);
});

test('competence is invalidated when the approved capability version changes', async () => {
  const { store } = await makeStore();
  const registry = registryFor(store);
  await registry.recordAssessment('citizen-ada', capabilityId, signedEnvelope(), { owner: 'owner-a' });
  assert.equal(registry.get({ owner: 'owner-a', citizenId: 'citizen-ada', capabilityId }).status, 'competent');

  capability.version = '2.0.0';
  try {
    assert.equal(registry.get({ owner: 'owner-a', citizenId: 'citizen-ada', capabilityId }).status, 'needs_reassessment');
  } finally {
    capability.version = '1.0.0';
  }
});

test('rejects evidence bound to a different owner or citizen', async () => {
  const { store } = await makeStore();
  const registry = registryFor(store);
  await assert.rejects(
    () => registry.recordAssessment('citizen-ada', capabilityId, signedEnvelope({ ownerId: 'owner-b' }), { owner: 'owner-a' }),
    /subject mismatch: ownerId/,
  );
  await assert.rejects(
    () => registry.recordAssessment('citizen-ada', capabilityId, signedEnvelope({ citizenId: 'citizen-grace' }), { owner: 'owner-a' }),
    /subject mismatch: citizenId/,
  );
  await assert.rejects(
    () => registry.recordAssessment('citizen-ada', capabilityId, signedEnvelope(), { owner: 'owner-b' }),
    (error) => error.code === 'CITIZEN_NOT_FOUND',
  );
});

test('underpowered evidence is recorded as inconclusive and never grants competence', async () => {
  const { store } = await makeStore();
  const registry = registryFor(store);
  const result = await registry.recordAssessment(
    'citizen-ada',
    capabilityId,
    signedEnvelope({ heldOut: { total: 5, passed: 5 } }),
    { owner: 'owner-a' },
  );
  assert.equal(result.outcome, 'inconclusive');
  assert.equal(registry.get({ owner: 'owner-a', citizenId: 'citizen-ada', capabilityId }).status, 'inconclusive');
});

test('security failure is a failure even when the held-out sample is underpowered', async () => {
  const { store } = await makeStore();
  const registry = registryFor(store);
  const result = await registry.recordAssessment(
    'citizen-ada',
    capabilityId,
    signedEnvelope({ heldOut: { total: 5, passed: 5 }, security: false }),
    { owner: 'owner-a' },
  );
  assert.equal(result.outcome, 'fail');
  assert.equal(registry.get({ owner: 'owner-a', citizenId: 'citizen-ada', capabilityId }).status, 'not_competent');
});

test('validly signed failed gates are recorded but do not grant competence', async () => {
  const { store } = await makeStore();
  const registry = registryFor(store);
  const result = await registry.recordAssessment(
    'citizen-ada',
    capabilityId,
    signedEnvelope({ security: false }),
    { owner: 'owner-a' },
  );
  assert.equal(result.outcome, 'fail');
  assert.equal(registry.get({ owner: 'owner-a', citizenId: 'citizen-ada', capabilityId }).status, 'not_competent');
});

test('rejects untrusted, tampered, expired and replayed evidence', async () => {
  const { store } = await makeStore();
  const registry = registryFor(store);
  const tampered = signedEnvelope();
  tampered.statement.reportHash = 'e'.repeat(64);
  await assert.rejects(() => registry.recordAssessment('citizen-ada', capabilityId, tampered, { owner: 'owner-a' }), /signature verification failed/);

  const expired = signedEnvelope({ assessmentId: 'assessment-expired', issuedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 });
  await assert.rejects(() => registry.recordAssessment('citizen-ada', capabilityId, expired, { owner: 'owner-a' }), /expired/);

  const untrusted = signedEnvelope({ assessmentId: 'assessment-untrusted' });
  untrusted.keyId = 'unknown-key';
  await assert.rejects(() => registry.recordAssessment('citizen-ada', capabilityId, untrusted, { owner: 'owner-a' }), /signer is not trusted/);

  const valid = signedEnvelope({ assessmentId: 'assessment-replay' });
  await registry.recordAssessment('citizen-ada', capabilityId, valid, { owner: 'owner-a' });
  await assert.rejects(
    () => registry.recordAssessment('citizen-ada', capabilityId, valid, { owner: 'owner-a' }),
    (error) => error.code === 'ASSESSMENT_ALREADY_RECORDED',
  );
});

test('does not assess unassigned or unapproved capabilities or missing trusted suites', async () => {
  const { store } = await makeStore();
  const unassigned = new CompetenceRegistry(store, { get: () => ({ ...capability, status: 'approved' }) }, {
    trustedKeys: { 'trusted-evaluator-2026': publicKey },
    suites: {},
  });
  await assert.rejects(() => unassigned.recordAssessment('citizen-ada', 'other-skill@1.0.0', signedEnvelope(), { owner: 'owner-a' }), /must be assigned/);

  const unapproved = registryFor(store);
  unapproved.capabilities.get = () => ({ ...capability, status: 'candidate' });
  await assert.rejects(() => unapproved.recordAssessment('citizen-ada', capabilityId, signedEnvelope(), { owner: 'owner-a' }), /only an approved capability/);

  const noSuite = registryFor(store, { suites: {} });
  await assert.rejects(() => noSuite.recordAssessment('citizen-ada', capabilityId, signedEnvelope(), { owner: 'owner-a' }), /suite is not configured/);
});

test('schema v3 migrates to v4 and preserves citizen data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'av-competence-migration-'));
  const path = join(dir, 'state.json');
  await writeFile(path, JSON.stringify({
    version: 3,
    conversations: {},
    memories: [],
    runs: {},
    events: {},
    checkpoints: {},
    capabilities: [],
    wants: [],
    world: [],
    audit: [],
    reflections: [],
    video: { projects: {}, jobs: {} },
    citizens: { 'citizen-ada': { id: 'citizen-ada', owner: 'owner-a' } },
  }));
  const store = new Store(path);
  await store.load();
  assert.equal(store.version, SCHEMA_VERSION);
  assert.deepEqual(store.listCompetenceAssessments(), []);
  assert.equal(store.getCitizen('citizen-ada').owner, 'owner-a');
  const backup = JSON.parse(await readFile(`${path}.bak`, 'utf8'));
  assert.equal(backup.version, 3);
});
