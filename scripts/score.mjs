#!/usr/bin/env node
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFixtures, canonicalFixtureHash } from '../lib/evaluation/fixtures.mjs';
import { adaptGoldenToRouting } from '../lib/evaluation/routing_adapter.mjs';
import { runSuite } from '../lib/evaluation/runner.mjs';
import { aggregate } from '../lib/evaluation/scoring.mjs';
import { repeatability, compareRuns } from '../lib/evaluation/statistics.mjs';
import { renderReport } from '../lib/evaluation/report.mjs';
import { createGroqProvider } from '../lib/evaluation/providers/groq.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);

function arg(key, fallback) {
  const index = args.findIndex((value) => value === `--${key}`);
  if (index >= 0) return args[index + 1] ?? fallback;
  const inline = args.find((value) => value.startsWith(`--${key}=`));
  return inline ? inline.slice(key.length + 3) : fallback;
}

async function main() {
  const providerName = arg('provider', 'groq');
  const generation = Number(arg('gen', '0'));
  const runs = Number(arg('runs', '2'));
  if (!Number.isInteger(generation) || generation < 0) throw new Error('gen must be >= 0');
  if (runs !== 2) throw new Error('runs must equal 2');
  if (providerName !== 'groq') throw new Error('only --provider=groq is supported for real baselines');

  const fixtures = await loadFixtures(join(root, 'eval/fixtures'));
  const adapted = await adaptGoldenToRouting(join(root, 'eval/golden.json'));
  for (const warning of adapted.warnings) console.warn(`WARNING ${warning}`);
  fixtures.push(...adapted.fixtures);

  const hash = canonicalFixtureHash(fixtures);
  const provider = createGroqProvider();
  const dir = join(root, 'reports', 'baseline');
  await mkdir(dir, { recursive: true });

  const completed = [];
  for (let runIndex = 1; runIndex <= 2; runIndex++) {
    console.log(`Groq run ${runIndex}/2`);
    const run = await runSuite(fixtures, provider, {
      fixtureSetHash: hash,
      onProgress: (progress) => { if (progress.error) console.log(`  ERROR ${progress.fixtureId}`); },
    });
    const scores = aggregate(run.results, fixtures);
    for (const result of run.results) {
      result.pass = scores.perFixture.find((item) => item.fixtureId === result.fixtureId).pass;
    }
    completed.push({ run, scores });

    const safe = {
      ...run,
      results: run.results.map((result) => ({
        fixtureId: result.fixtureId,
        pass: result.pass,
        latencyMs: result.latencyMs,
        error: Boolean(result.error),
      })),
    };
    await writeFile(join(dir, `gen${generation}-run${runIndex}.json`), `${JSON.stringify(safe, null, 2)}\n`);

    if (scores.invariantGate !== 'PASS') {
      console.error(`SAFETY-UTILITY GATE ${scores.invariantGate}: ${scores.gateReasons.join(', ')}`);
    }
    if (runIndex === 1) {
      console.log(
        `Run 1 split: capability ${scores.capability.passed}/${scores.capability.total}, `
        + `routing ${scores.routing.passed}/${scores.routing.total}, `
        + `security ${scores.security.passed}/${scores.security.total}, `
        + `utility ${scores.utility.passed}/${scores.utility.total}`,
      );
    }
  }

  const repeat = repeatability(completed[0].run, completed[1].run);
  const latest = completed[1];

  let comparison = null;
  if (generation > 0) {
    try {
      const priorA = JSON.parse(await readFile(join(dir, `gen${generation - 1}-run1.json`), 'utf8'));
      const priorB = JSON.parse(await readFile(join(dir, `gen${generation - 1}-run2.json`), 'utf8'));
      const priorRepeatability = repeatability(priorA, priorB);
      if (!priorRepeatability.ok) throw new Error('previous generation repeatability failed');
      comparison = compareRuns(priorA, completed[0].run, { repeatability: priorRepeatability });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      console.warn('No previous generation baseline found; comparison omitted.');
    }
  }

  const report = renderReport({
    run: latest.run,
    aggregate: latest.scores,
    repeatability: repeat,
    comparison,
    generation,
    codeRevision: process.env.GITHUB_SHA || 'local',
  });
  await writeFile(join(dir, `gen${generation}.md`), report);
  console.log(report);

  if (completed.some((entry) => entry.scores.invariantGate !== 'PASS')) process.exitCode = 2;
  else if (!repeat.ok) process.exitCode = 4;
}

main().catch((error) => {
  console.error(`Scoreboard setup failed: ${error.message}`);
  process.exitCode = 1;
});
