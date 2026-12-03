import test from 'node:test';
import assert from 'node:assert/strict';
import { CapabilityRegistry } from '../lib/capabilities.mjs';

function fakeStore() {
  const capabilities = [];
  return {
    capabilities,
    listCapabilities: () => [...capabilities],
    registerCapability: async (entry) => { capabilities.push(entry); return entry; },
    updateCapability: async (id, updated) => {
      const index = capabilities.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error('capability not found');
      capabilities[index] = updated;
      return updated;
    },
  };
}
const manifest = {
  skillId: 'python-basics', version: '1.0.0', name: 'Python Basics',
  description: 'Solve beginner Python exercises with tested examples.',
  instructions: 'Explain the approach, write a small solution, and check it against the stated requirements.',
  tools: ['python-runner'], inputs: ['problem statement'], outputs: ['solution', 'explanation'],
  sourceTaskIds: ['task-001'],
};
const evidence = {
  suiteId: 'python-held-out-v1', suiteHash: 'a'.repeat(64),
  heldOut: { total: 5, passed: 5 }, security: true, regression: true, transfer: true,
  baselineScore: 0.6, candidateScore: 0.8,
};

test('proposes a versioned candidate with a canonical manifest hash', async () => {
  const registry = new CapabilityRegistry(fakeStore(), { evidenceVerifier: async () => ({ verified: true, statementDigest: 'b'.repeat(64) }) });
  const first = await registry.propose(manifest, { createdBy: 'citizen-1' });
  assert.equal(first.id, 'python-basics@1.0.0');
  assert.equal(first.status, 'candidate');
  assert.match(first.manifestHash, /^[a-f0-9]{64}$/);
  await assert.rejects(
    () => registry.propose({ ...manifest, tools: ['python-runner'] }, { createdBy: 'citizen-2' }),
    (error) => error.code === 'CAPABILITY_EXISTS',
  );
  assert.equal(registry.list({ status: 'candidate' }).length, 1);
});
test('rejects invalid identifiers, versions, unknown fields, and oversized instructions', async () => {
  const registry = new CapabilityRegistry(fakeStore(), { evidenceVerifier: async () => ({ verified: true, statementDigest: 'b'.repeat(64) }) });
  await assert.rejects(() => registry.propose({ ...manifest, skillId: 'Python Basics' }), /kebab-case/);
  await assert.rejects(() => registry.propose({ ...manifest, version: 'latest' }), /semantic versioning/);
  await assert.rejects(() => registry.propose({ ...manifest, executable: 'run me' }), /unknown manifest fields/);
  await assert.rejects(() => registry.propose({ ...manifest, instructions: 'x'.repeat(12_001) }), /exceeds/);
});
test('does not silently overwrite an existing skill version', async () => {
  const registry = new CapabilityRegistry(fakeStore(), { evidenceVerifier: async () => ({ verified: true, statementDigest: 'b'.repeat(64) }) });
  await registry.propose(manifest);
  await assert.rejects(() => registry.propose(manifest), (error) => error.code === 'CAPABILITY_EXISTS');
});
test('approval requires held-out, security, regression, transfer, and improvement evidence', async () => {
  const registry = new CapabilityRegistry(fakeStore(), { evidenceVerifier: async () => ({ verified: true, statementDigest: 'b'.repeat(64) }) });
  const candidate = await registry.propose(manifest);
  await assert.rejects(() => registry.approve(candidate.id, { ...evidence, heldOut: { total: 5, passed: 4 } }), /all held-out cases must pass/);
  await assert.rejects(() => registry.approve(candidate.id, { ...evidence, security: false }), /security gate must pass/);
  await assert.rejects(() => registry.approve(candidate.id, { ...evidence, transfer: false }), /transfer gate must pass/);
  await assert.rejects(() => registry.approve(candidate.id, { ...evidence, candidateScore: 0.62 }), /improve baseline/);
  assert.equal(registry.get(candidate.id).status, 'candidate');
});
test('approved capabilities retain a hash of the evaluation evidence', async () => {
  const registry = new CapabilityRegistry(fakeStore(), { evidenceVerifier: async () => ({ verified: true, statementDigest: 'b'.repeat(64) }) });
  const candidate = await registry.propose(manifest);
  const approved = await registry.approve(candidate.id, evidence);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.evaluation.heldOut.passed, 5);
  assert.match(approved.evaluation.evidenceHash, /^[a-f0-9]{64}$/);
  assert.equal(registry.list({ status: 'approved' }).length, 1);
  await assert.rejects(() => registry.approve(candidate.id, evidence), /only candidate/);
});
test('does not approve a capability that does not exist', async () => {
  const registry = new CapabilityRegistry(fakeStore(), { evidenceVerifier: async () => ({ verified: true, statementDigest: 'b'.repeat(64) }) });
  await assert.rejects(() => registry.approve('missing@1.0.0', evidence), (error) => error.code === 'CAPABILITY_NOT_FOUND');
});

test('approval fails closed when no trusted evidence verifier is configured', async () => {
  const registry = new CapabilityRegistry(fakeStore());
  const candidate = await registry.propose(manifest);
  await assert.rejects(() => registry.approve(candidate.id, evidence), /verifier is not configured/);
});
