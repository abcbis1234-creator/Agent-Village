#!/usr/bin/env node
// Verify the Living City ledger: hashes, prevHash chain, head anchor, schema,
// single-writer provenance, and cross-event references.

import { readLedger, verifyLedger } from '../../lib/living-city/ledger.mjs';
import {
  livingCityPaths,
  parseArgs,
  printJson,
  runCli,
} from '../../lib/living-city/cli.mjs';

runCli(async () => {
  const args = parseArgs();
  const paths = livingCityPaths(args);
  const { events, head, exists } = await readLedger({
    ledgerPath: paths.ledgerPath,
    headPath: paths.headPath,
  });

  const check = verifyLedger(events, { head: events.length ? head : head ?? null });
  if (!check.ok) {
    printJson({
      ok: false,
      exists,
      count: events.length,
      headFile: head,
      errors: check.errors,
    });
    process.exitCode = 1;
    return;
  }

  const counts = {};
  const generations = new Set();
  const seeds = new Set();
  for (const event of events) {
    counts[event.type] = (counts[event.type] ?? 0) + 1;
    if (Number.isInteger(event.gen)) generations.add(event.gen);
    if (Number.isInteger(event.seed)) seeds.add(event.seed);
  }

  const last = events[events.length - 1];
  printJson({
    ok: true,
    exists,
    empty: events.length === 0,
    count: events.length,
    head: check.head,
    headFile: head,
    counts,
    generations: [...generations].sort((a, b) => a - b),
    seeds: [...seeds].sort((a, b) => a - b),
    last: last
      ? {
          type: last.type,
          id: last.id,
          at: last.at,
          gen: last.gen ?? null,
          seed: last.seed ?? null,
          hash: last.hash,
        }
      : null,
  });
});
