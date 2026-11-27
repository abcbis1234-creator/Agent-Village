import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_DIR = join(ROOT, 'skills');
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'has', 'have',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'so',
  'that', 'the', 'their', 'this', 'to', 'was', 'we', 'with', 'you', 'your',
]);

function parseFrontmatter(text) {
  if (!text.startsWith('---')) return { meta: {}, body: text };
  const end = text.indexOf('\n---', 3);
  if (end === -1) return { meta: {}, body: text };
  const raw = text.slice(3, end).trim();
  const body = text.slice(end + 4).replace(/^\n+/, '');
  const meta = {};
  for (const line of raw.split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
    meta[key] = value;
  }
  return { meta, body };
}

function tokens(text) {
  return String(text ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

export async function loadSkills(dir = DEFAULT_DIR) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const path = join(dir, entry.name, 'SKILL.md');
    let text;
    try { text = await readFile(path, 'utf8'); } catch { continue; }
    const { meta, body } = parseFrontmatter(text);
    const description = typeof meta.description === 'string' ? meta.description : '';
    const whenToUse = typeof meta.whenToUse === 'string' ? meta.whenToUse : '';
    if (!description && !whenToUse) continue;
    skills.push({
      id: typeof meta.name === 'string' ? meta.name : entry.name,
      name: typeof meta.name === 'string' ? meta.name : entry.name,
      description,
      whenToUse,
      allowedTools: Array.isArray(meta.allowedTools) ? meta.allowedTools : [],
      body,
      path,
    });
  }
  return skills.sort((a, b) => a.id.localeCompare(b.id));
}

export function selectSkills(message, skills, limit = 3) {
  const words = new Set(tokens(message).filter((w) => !STOP_WORDS.has(w) && w.length > 2));
  return (skills ?? [])
    .map((skill) => {
      const haystack = new Set([...tokens(skill.description), ...tokens(skill.whenToUse), ...tokens(skill.id)]);
      let score = 0;
      for (const word of words) if (haystack.has(word)) score += 1;
      return { skill, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.skill.id.localeCompare(b.skill.id))
    .slice(0, limit)
    .map((entry) => entry.skill);
}

export function skillsPrompt(skills) {
  if (!skills?.length) return '';
  return skills.map((skill) => `### ${skill.name}\n${skill.body.trim()}`).join('\n\n');
}

export function publicSkill(skill) {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    whenToUse: skill.whenToUse,
    allowedTools: skill.allowedTools,
  };
}
