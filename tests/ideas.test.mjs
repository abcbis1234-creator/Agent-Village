import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const IDEAS = join(ROOT, 'ideas');

test('improvement catalog contains a contiguous 1,200-item sequence', async () => {
  const files = (await readdir(IDEAS)).filter((name) => /^\d{2}-.*\.md$/.test(name)).sort();
  assert.equal(files.length, 6);

  const numbers = [];
  for (const file of files) {
    const text = await readFile(join(IDEAS, file), 'utf8');
    for (const match of text.matchAll(/^(\d+)\.\s+\*\*/gm)) numbers.push(Number(match[1]));
  }

  assert.equal(numbers.length, 1200);
  const sorted = [...numbers].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i += 1) assert.equal(sorted[i], i + 1);
});

test('improvement catalog index links every part', async () => {
  const index = await readFile(join(IDEAS, 'README.md'), 'utf8');
  const files = (await readdir(IDEAS)).filter((name) => /^\d{2}-.*\.md$/.test(name)).sort();
  for (const file of files) assert.ok(index.includes(`(${file})`), `missing link to ${file}`);
});
