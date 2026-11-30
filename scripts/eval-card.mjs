#!/usr/bin/env node
// Print an Eval Card for the golden suite: what it asserts, what the candidate
// did, and what remains ungraded. The card is a disclosure, not a victory lap.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGoldenSuite, summarizeGolden, renderEvalCard } from '../lib/evaluation/golden-suite.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  const run = await runGoldenSuite({ provider: 'mock', root });
  const card = summarizeGolden(run);
  const markdown = renderEvalCard(card);
  const dir = join(root, 'reports');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'eval-card.json'), `${JSON.stringify(card, null, 2)}\n`);
  await writeFile(join(dir, 'eval-card.md'), markdown);
  console.log(markdown);
  if (card.verdict === 'BROKEN') {
    console.error('Golden suite liveness failed.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`Eval card failed: ${error.message}`);
  process.exitCode = 1;
});
