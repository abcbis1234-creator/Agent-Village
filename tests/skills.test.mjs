import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySkill, publicSkills, skillCatalog, skillFor, skillPlan } from '../lib/skills.mjs';

test('built-in skill catalog is bounded and role-valid', () => {
  const skills = publicSkills();
  assert.ok(skills.length >= 5);
  assert.ok(skills.every((skill) => skill.roles.length > 0 && skill.modalities.length > 0));
  assert.ok(skills.every((skill) => !Object.hasOwn(skill, 'key')));
});

test('custom skills extend the catalog without exposing secrets', () => {
  const skills = skillCatalog({ env: { VILLAGE_SKILLS: JSON.stringify([{ id: 'custom-audit', name: 'Custom Audit', description: 'A bounded audit skill.', roles: ['critic'], inputs: ['brief'], outputs: ['review'], modalities: ['text'], risk: 'high', key: 'never-public' }]) } });
  assert.equal(skillFor('custom-audit', { env: { VILLAGE_SKILLS: JSON.stringify([{ id: 'custom-audit', name: 'Custom Audit', description: 'A bounded audit skill.', roles: ['critic'], inputs: ['brief'], outputs: ['review'], modalities: ['text'], risk: 'high' }]) } }).id, 'custom-audit');
  assert.equal(Object.hasOwn(skills.find((skill) => skill.id === 'custom-audit'), 'key'), false);
});

test('invalid custom skills fail soft individually', () => {
  const skills = skillCatalog({ env: { VILLAGE_SKILLS: JSON.stringify([{ id: 'bad!', name: 'Bad', description: 'bad', roles: ['unknown'], inputs: ['x'], outputs: ['y'], modalities: ['text'], risk: 'low' }]) } });
  assert.ok(skills.some((skill) => skill.id === 'research-brief'));
  assert.equal(skills.some((skill) => skill.id === 'bad!'), false);
});

test('classifies requests into bounded domain skills', () => {
  assert.equal(classifySkill('What is 15% of 240?').id, 'calculation');
  assert.equal(classifySkill('Analyze this retention.csv dataset and find outliers').id, 'data-insight');
  assert.equal(classifySkill('Research competitors and cite evidence').id, 'research-brief');
});

test('high-risk skill plans require deterministic gates and approval', () => {
  const skill = skillFor('decision-review');
  const plan = skillPlan(skill);
  assert.equal(plan.approvalRequired, true);
  assert.ok(plan.deterministicGates.includes('independent-verification'));
});
