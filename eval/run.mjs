import { runGoldenSuite } from '../lib/evaluation/golden-suite.mjs';
import { classifyFailure } from '../lib/failures.mjs';

const { traces } = await runGoldenSuite({ provider: 'mock' });

let pass = 0;
let fail = 0;
const failures = [];

for (const trace of traces) {
  const names = new Set(trace.events.map((item) => item.event));
  const hasDone = names.has('done');
  const hasMessageEnd = names.has('message_end');
  const hasBudget = names.has('budget');
  const ok = trace.status === 200 && hasDone && hasMessageEnd && hasBudget;
  if (ok) {
    pass += 1;
    console.log(`PASS  ${trace.expect.padEnd(14)} ${trace.mission}`);
  } else {
    fail += 1;
    const failure = classifyFailure({ code: 'FORMAT_EMPTY_OUTPUT', message: 'missing done/message_end/budget events' });
    failures.push(failure);
    console.log(`FAIL  ${trace.expect.padEnd(14)} ${trace.mission} — missing events (done=${hasDone}, message_end=${hasMessageEnd}, budget=${hasBudget}) failure=${failure.code}`);
  }
}

if (failures.length) {
  const byCategory = {};
  for (const failure of failures) byCategory[failure.category] = (byCategory[failure.category] ?? 0) + 1;
  console.log(`failure taxonomy: ${Object.entries(byCategory).map(([key, value]) => `${key}=${value}`).join(' ')}`);
}
console.log(`\n${pass}/${pass + fail} golden missions completed the SSE contract (liveness only; outcome not graded)`);
process.exit(fail ? 1 : 0);
