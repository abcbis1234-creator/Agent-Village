#!/usr/bin/env node
// Phase 0 finalizer. The only writer of run_ended events.
//
// A run is ended explicitly after its canonical fitness event exists. This
// keeps "ended" from being inferred from timestamps or file presence.

import {
  appendEvents,
  latestEvent,
  readLedger,
  verifyLedger,
} from '../../lib/living-city/ledger.mjs';
import {
  intArg,
  livingCityPaths,
  parseArgs,
  printJson,
  runCli,
} from '../../lib/living-city/cli.mjs';

runCli(async () => {
  const args = parseArgs();
  const gen = intArg(args, 'gen', { required: true, min: 0 });
  const seed = intArg(args, 'seed', { required: true, min: 1 });
  const paths = livingCityPaths(args);

  const { events, head } = await readLedger({
    ledgerPath: paths.ledgerPath,
    headPath: paths.headPath,
  });
  const check = verifyLedger(events, { head: events.length ? head : head ?? null });
  if (!check.ok) throw new Error(`ledger verification failed: ${check.errors[0]}`);

  const fitness = latestEvent(
    events,
    'fitness',
    (event) => event.gen === gen && event.seed === seed,
  );
  if (!fitness) {
    throw new Error(`no fitness event for gen ${gen} seed ${seed}; run score first`);
  }

  const runStarted = latestEvent(
    events,
    'run_started',
    (event) => event.gen === gen && event.seed === seed,
  );
  if (!runStarted) {
    throw new Error(`no run_started event for gen ${gen} seed ${seed}; run score first`);
  }

  const ended = events.find(
    (event) => event.type === 'run_ended' && event.gen === gen && event.seed === seed,
  );
  if (ended) {
    if (ended.fitnessEventId === fitness.id) {
      printJson({
        gen,
        seed,
        alreadyFinalized: true,
        fitness: ended.fitness,
        fitnessEventId: ended.fitnessEventId,
        head,
      });
      return;
    }
    throw new Error(`gen ${gen} seed ${seed} was already finalized against a different fitness event`);
  }

  const result = await appendEvents({
    ledgerPath: paths.ledgerPath,
    headPath: paths.headPath,
    writer: 'finalize',
    events: [
      {
        type: 'run_ended',
        writer: 'finalize',
        gen,
        seed,
        fitnessEventId: fitness.id,
        fitness: fitness.fitness,
        decisionIds: fitness.decisionIds,
      },
    ],
  });

  printJson({
    gen,
    seed,
    fitness: fitness.fitness,
    fitnessEventId: fitness.id,
    appended: result.appended,
    head: result.head,
  });
});
