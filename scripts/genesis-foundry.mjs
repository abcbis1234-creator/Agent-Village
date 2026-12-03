#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../lib/store.mjs';
import { loadFixtures } from '../lib/evaluation/fixtures.mjs';
import { createGroqProvider } from '../lib/evaluation/providers/groq.mjs';
import { buildSuccessfulRunTrace, extractSkillManifestFromTrace, evaluateCapabilityCandidate } from '../lib/evaluation/capability-foundry.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);

function arg(name, fallback) {
  const index = args.findIndex((value) => value === `--${name}`);
  if (index >= 0) return args[index + 1] ?? fallback;
  const inline = args.find((value) => value.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const runId = arg('run-id');
  if (!runId) throw new Error('usage: npm run genesis:foundry -- --run-id <successful-run-id>');
  const releaseDir = resolve(requiredEnv('GENESIS_RELEASE_FIXTURES_DIR'));
  const relRelease = relative(root, releaseDir);
  if (!relRelease.startsWith('..') && !isAbsolute(relRelease)) {
    throw new Error('GENESIS_RELEASE_FIXTURES_DIR must be outside the repository so release prompts and answers are not committed');
  }
  const transferModel = requiredEnv('GROQ_TRANSFER_MODEL');
  const primaryModel = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  if (transferModel === primaryModel) throw new Error('GROQ_TRANSFER_MODEL must differ from GROQ_MODEL');

  const statePath = resolve(process.env.GENESIS_STATE_FILE || resolve(root, 'data/state.json'));
  const store = await new Store(statePath).load();
  const trace = buildSuccessfulRunTrace(store, runId);
  const primaryProvider = createGroqProvider({ model: primaryModel });
  const transferProvider = createGroqProvider({ model: transferModel });
  const allowedToolIds = (process.env.GENESIS_SKILL_TOOL_ALLOWLIST || '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  const manifest = await extractSkillManifestFromTrace(trace, primaryProvider, { allowedToolIds });
  const fixtures = await loadFixtures(releaseDir);
  const privateKey = requiredEnv('CAPABILITY_EVIDENCE_PRIVATE_KEY').replace(/\\n/g, '\n');
  const keyId = requiredEnv('CAPABILITY_EVIDENCE_KEY_ID');
  const suiteId = requiredEnv('GENESIS_RELEASE_SUITE_ID');

  const result = await evaluateCapabilityCandidate({
    manifest,
    fixtures,
    provider: primaryProvider,
    transferProvider,
    privateKey,
    keyId,
    suiteId,
    trials: Number(arg('trials', '5')),
  });

  const defaultOutput = resolve(root, 'reports/genesis', `${manifest.skillId}-${manifest.version}.json`);
  const outputPath = resolve(arg('output', defaultOutput));
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    runId,
    manifest: { ...manifest, manifestHash: result.manifestHash },
    evidence: result.evidence,
    report: result.report,
    note: 'This package contains signed evaluation evidence. It does not approve or activate the capability.',
  }, null, 2)}\\n`);
  console.log(`Skill candidate: ${manifest.skillId}@${manifest.version}`);
  console.log(`Evidence package: ${outputPath}`);
  console.log('Approval: NOT performed. Submit the candidate through /api/capabilities and use the trusted approval path after review.');
}

main().catch((error) => {
  console.error(`Genesis Skill Foundry failed: ${error.message}`);
  process.exitCode = 1;
});
