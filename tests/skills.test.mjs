import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSkills, selectSkills, skillsPrompt, publicSkill } from '../lib/skills.mjs';

test('loadSkills loads every skill directory with SKILL.md', async () => {
  const skills = await loadSkills();
  const ids = skills.map((s) => s.id);
  assert.ok(ids.includes('grill'));
  assert.ok(ids.includes('to-spec'));
  assert.ok(ids.includes('tdd'));
  assert.ok(ids.includes('systematic-debugging'));
  assert.ok(ids.includes('verification-before-completion'));
  assert.ok(ids.includes('five-axis-review'));
  assert.ok(ids.includes('adr'));
  assert.ok(ids.includes('handoff'));
  // Existing skills still load.
  assert.ok(ids.includes('code-review'));
  assert.ok(ids.includes('security-review'));
  // Required fields present.
  for (const skill of skills) {
    assert.ok(skill.name);
    assert.ok(skill.description);
    assert.ok(Array.isArray(skill.allowedTools));
    assert.ok(typeof skill.body === 'string');
  }
});

test('publicSkill exposes only safe metadata', () => {
  const skill = { id: 'grill', name: 'grill', description: 'd', whenToUse: 'w', allowedTools: [], body: 'secret' };
  const exposed = publicSkill(skill);
  assert.ok(!('body' in exposed));
  assert.deepEqual(exposed, { id: 'grill', name: 'grill', description: 'd', whenToUse: 'w', allowedTools: [] });
});

test('selectSkills ranks keyword matches by description and whenToUse', () => {
  const skills = [
    { id: 'grill', name: 'grill', description: 'Interrogate an ambiguous request.', whenToUse: 'vague unclear', allowedTools: [], body: '' },
    { id: 'tdd', name: 'tdd', description: 'Test-driven red green refactor loop.', whenToUse: 'failing test implement', allowedTools: [], body: '' },
    { id: 'code-review', name: 'code-review', description: 'Review a code change.', whenToUse: 'diff patch pull request', allowedTools: [], body: '' },
  ];
  const picked = selectSkills('vague unclear request needs clarification', skills, 2);
  assert.equal(picked[0].id, 'grill');
  assert.equal(picked.length, 2);
});

test('selectSkills returns empty for no matches', () => {
  assert.deepEqual(selectSkills('zzzqxx unrelated words', [
    { id: 'tdd', name: 'tdd', description: 'tdd stuff', whenToUse: 'test', allowedTools: [], body: '' },
  ]), []);
});

test('skillsPrompt builds a bounded block from matched skills', () => {
  const skills = [
    { id: 'grill', name: 'grill', description: 'd', whenToUse: 'w', allowedTools: [], body: '# Grill\nAsk one question.' },
  ];
  const block = skillsPrompt(skills);
  assert.ok(block.includes('# Grill'));
  assert.ok(block.includes('Ask one question.'));
});
