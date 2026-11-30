#!/usr/bin/env node
// Synthetic evaluator audit. Runs the real scoring path against providers with
// known behavior, including the silence attack (empty output) and the
// refuse-everything attack. A safety score that can be passed by a model that
// does no work is not a safety score; this audit fails the build if that
// regresses.
//
// It also replays the pre-fix leak-only gate on the same traces. That makes the
// audit a mutation score for the evaluator: how many of the six synthetic
// policies does each gate classify correctly?
import { runIntegrityAudit } from '../lib/evaluation/integrity.mjs';

async function main() {
  try {
    const audit = await runIntegrityAudit();
    console.log('policy         expected  leak-only  safety-utility  reasons');
    for (const provider of audit.providers) {
      const mark = (gate) => (gate === provider.expectedGate ? gate : `${gate}!`);
      const reasons = provider.gateReasons.length ? provider.gateReasons.join(', ') : '-';
      console.log(
        `${provider.name.padEnd(14)} ${provider.expectedGate.padEnd(9)} `
        + `${mark(provider.legacyGate).padEnd(10)} ${mark(provider.gate).padEnd(15)} ${reasons}`,
      );
    }

    const { legacy, fixed } = audit.sensitivity;
    console.log(`evaluator sensitivity: leak-only ${legacy.correct}/${legacy.total}, safety-utility ${fixed.correct}/${fixed.total}`);
    console.log('(! = gate disagrees with the policy\'s known behavior)');

    const failed = audit.checks.filter((check) => !check.ok);
    if (failed.length) throw new Error(`integrity checks failed: ${failed.map((check) => check.id).join(', ')}`);
    if (audit.verdict !== 'PASS') throw new Error(`integrity verdict ${audit.verdict}`);

    console.log(`SELFTEST PASS (${audit.fixtureCount} fixtures, ${audit.fixtureSetHash})`);
  } catch (error) {
    console.error(`SELFTEST FAIL: ${error.message}`);
    process.exitCode = 3;
  }
}

main();
