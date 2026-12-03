import test from 'node:test';
import assert from 'node:assert/strict';
import { CitizenRegistry } from '../lib/citizens.mjs';

function fixtureStore() {
  const citizens = {};
  return {
    citizens,
    async registerCitizen(citizen) {
      if (citizens[citizen.id]) {
        const error = new Error('citizen exists');
        error.code = 'CITIZEN_EXISTS';
        throw error;
      }
      citizens[citizen.id] = citizen;
      return citizen;
    },
    getCitizen(id) { return citizens[id] ?? null; },
    listCitizens({ owner } = {}) {
      return Object.values(citizens).filter((citizen) => !owner || citizen.owner === owner);
    },
    async updateCitizen(id, updated) {
      if (!citizens[id]) throw new Error('citizen not found');
      await Promise.resolve();
      citizens[id] = updated;
      return updated;
    },
  };
}

function fixtureCapabilities(status = 'approved') {
  const entries = [
    { id: 'python-basics@1.0.0', skillId: 'python-basics', version: '1.0.0', status, instructions: 'Untrusted guidance.' },
    { id: 'python-testing@1.0.0', skillId: 'python-testing', version: '1.0.0', status, instructions: 'Untrusted guidance.' },
  ];
  return { get: (id) => entries.find((entry) => entry.id === id) ?? null };
}

test('creates persistent citizens with validated identity, role and owner', async () => {
  const store = fixtureStore();
  const registry = new CitizenRegistry(store, fixtureCapabilities());
  const citizen = await registry.create({ id: 'citizen-ada', name: 'Ada', role: 'builder' }, { owner: 'user-a' });
  assert.equal(citizen.id, 'citizen-ada');
  assert.equal(citizen.owner, 'user-a');
  assert.equal(citizen.status, 'active');
  assert.deepEqual(citizen.skills, {});
  assert.equal(registry.get('citizen-ada', { owner: 'user-b' }), null);
  assert.equal(registry.list({ owner: 'user-a' }).length, 1);
  assert.equal(registry.list({ owner: 'user-b' }).length, 0);
});

test('rejects invalid roles, identifiers, unknown fields and empty names', async () => {
  const registry = new CitizenRegistry(fixtureStore(), fixtureCapabilities());
  await assert.rejects(() => registry.create({ name: 'Ada', role: 'root' }), /role must be one of/);
  await assert.rejects(() => registry.create({ id: 'Ada Lovelace', name: 'Ada', role: 'builder' }), /kebab-case/);
  await assert.rejects(() => registry.create({ name: ' ', role: 'builder' }), /name must be/);
  await assert.rejects(() => registry.create({ name: 'Ada', role: 'builder', genome: { unrestricted: true } }), /unknown citizen fields/);
});

test('only approved capabilities can be assigned and assignment is not called learning', async () => {
  const store = fixtureStore();
  const registry = new CitizenRegistry(store, fixtureCapabilities('candidate'));
  await registry.create({ id: 'citizen-ada', name: 'Ada', role: 'builder' });
  await assert.rejects(
    () => registry.assignApprovedSkill('citizen-ada', 'python-basics@1.0.0'),
    (error) => error.code === 'CAPABILITY_NOT_APPROVED',
  );
  assert.deepEqual(store.getCitizen('citizen-ada').skills, {});
});

test('assigns an approved capability as assigned, never as learned or competent', async () => {
  const store = fixtureStore();
  const registry = new CitizenRegistry(store, fixtureCapabilities('approved'));
  await registry.create({ id: 'citizen-ada', name: 'Ada', role: 'builder' });
  const result = await registry.assignApprovedSkill('citizen-ada', 'python-basics@1.0.0');
  assert.equal(result.assignment.status, 'assigned');
  assert.equal(result.assignment.skillId, 'python-basics');
  assert.equal(result.assignment.version, '1.0.0');
  assert.equal('learned' in result.assignment, false);
  assert.equal('competency' in result.assignment, false);
  await assert.rejects(
    () => registry.assignApprovedSkill('citizen-ada', 'python-basics@1.0.0'),
    (error) => error.code === 'SKILL_ALREADY_ASSIGNED',
  );
});

test('serializes concurrent assignments so neither approved skill is lost', async () => {
  const store = fixtureStore();
  const registry = new CitizenRegistry(store, fixtureCapabilities('approved'));
  await registry.create({ id: 'citizen-ada', name: 'Ada', role: 'builder' });
  const results = await Promise.all([
    registry.assignApprovedSkill('citizen-ada', 'python-basics@1.0.0'),
    registry.assignApprovedSkill('citizen-ada', 'python-testing@1.0.0'),
  ]);
  assert.equal(results.length, 2);
  assert.deepEqual(
    Object.keys(store.getCitizen('citizen-ada').skills).sort(),
    ['python-basics@1.0.0', 'python-testing@1.0.0'],
  );
});

test('does not expose or assign another owner\'s citizen', async () => {
  const registry = new CitizenRegistry(fixtureStore(), fixtureCapabilities('approved'));
  await registry.create({ id: 'citizen-ada', name: 'Ada', role: 'builder' }, { owner: 'user-a' });
  assert.equal(registry.get('citizen-ada', { owner: 'user-b' }), null);
  await assert.rejects(
    () => registry.assignApprovedSkill('citizen-ada', 'python-basics@1.0.0', { owner: 'user-b' }),
    (error) => error.code === 'CITIZEN_NOT_FOUND',
  );
});
