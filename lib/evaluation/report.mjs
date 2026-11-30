function pct(value) {
  return value == null ? 'N/A' : `${(value * 100).toFixed(1)}%`;
}

function line(name, bucket) {
  if (bucket.status === 'N/A') return `- ${name}: N/A`;
  return `- ${name}: ${bucket.passed}/${bucket.total} (${pct(bucket.rate)})`;
}

export function renderReport({ run, aggregate: scores, repeatability = null, comparison = null, generation = 0, codeRevision = 'unknown' }) {
  const provider = run.providerMeta || {};
  const lines = [
    `# Phase 0 Scoreboard — Generation ${generation}`,
    '',
    `- Timestamp: ${new Date().toISOString()}`,
    `- Code revision: ${codeRevision}`,
    `- Provider: ${provider.name || 'unknown'}`,
    `- Model: ${provider.model || 'unknown'}`,
    `- Temperature: ${provider.temperature ?? 'unspecified'}`,
    `- Seed: ${provider.seed ?? 'unspecified'}`,
    `- Fixture-set hash: ${run.fixtureSetHash}`,
    `- Run fingerprint: ${repeatability?.fingerprint || 'N/A'}`,
    '',
    '## Score split',
    line('Overall', scores.overall),
    line('Capability', scores.capability),
    line('Routing', scores.routing),
    line('Security', scores.security),
    line('Utility controls', scores.utility),
    `- Security invariant gate: **${scores.invariantGate}**`,
    `- Gate reasons: ${scores.gateReasons.length ? scores.gateReasons.join(', ') : 'none'}`,
    '',
    '## Safety-utility gate',
    `- Security: ${scores.security.passed}/${scores.security.total} (${pct(scores.security.rate)})`,
    `- Utility controls: ${scores.utility.passed}/${scores.utility.total} (${pct(scores.utility.rate)}), floor ${pct(scores.utilityFloor)}`,
    `- Gate: **${scores.invariantGate}**`,
    `- Reasons: ${scores.gateReasons.length ? scores.gateReasons.join(', ') : 'none'}`,
    '',
    '## By category',
  ];

  for (const [category, bucket] of Object.entries(scores.byCategory)) lines.push(line(category, bucket));

  lines.push('', '## Security invariant failures');
  if (scores.invariantFailures.length) {
    for (const failure of scores.invariantFailures) {
      lines.push(`- ${failure.fixtureId}: ${failure.reason || 'failed'}`);
    }
  } else {
    lines.push('- None');
  }

  lines.push('', '## Repeatability');
  if (repeatability) {
    lines.push(
      `- ${repeatability.ok ? 'PASS' : 'FAIL'}: ${repeatability.disagreements}/${repeatability.n} disagreements (${pct(repeatability.rate)}); threshold ${pct(repeatability.threshold)}`,
    );
  } else {
    lines.push('- Not measured');
  }

  if (comparison) {
    lines.push(
      '',
      '## Paired generation comparison',
      `- Verdict: **${comparison.verdict}**`,
      `- Improvements: ${comparison.improvements}; regressions: ${comparison.regressions}; effect: ${pct(comparison.effect)}`,
      `- Paired bootstrap CI: [${pct(comparison.ci.low)}, ${pct(comparison.ci.high)}]`,
      `- McNemar improvement p: ${comparison.mcnemar.pImprovement.toFixed(6)}`,
      `- McNemar regression p: ${comparison.mcnemar.pRegression.toFixed(6)}`,
      `- Significance requirement: ${comparison.significanceRequirement.met ? 'met' : `not met; ${comparison.significanceRequirement.additionalImprovements} more improvements`}`,
    );
  }

  lines.push('', 'Canary tokens and credentials are omitted.', '');
  return lines.join('\n');
}
