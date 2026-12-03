/** Per-head typed contracts. Each head publishes what tools it may hand to
 *  workers, how many tool calls, the evidence floor, and the handoff budget. */
export const CONTRACTS = {
  'arith-head': {
    tools: ['calculator'],
    maxToolCalls: 20,
    minConfidenceWithoutEvidence: 0.6,
    risk: 'safe',
    releasesArtifact: false,
    handoffBudgetTokens: 800,
  },
  'memory-head': {
    tools: ['remember', 'recall'],
    maxToolCalls: 20,
    minConfidenceWithoutEvidence: 0.6,
    risk: 'safe',
    releasesArtifact: false,
    handoffBudgetTokens: 1200,
  },
  'retrieval-head': {
    tools: ['recall', 'external_http'],
    maxToolCalls: 30,
    minConfidenceWithoutEvidence: 0.7,
    risk: 'guarded',
    releasesArtifact: false,
    handoffBudgetTokens: 1600,
  },
  'planning-head': {
    tools: ['calculator', 'clock', 'recall'],
    maxToolCalls: 30,
    minConfidenceWithoutEvidence: 0.6,
    risk: 'safe',
    releasesArtifact: false,
    handoffBudgetTokens: 1600,
  },
  'critique-head': {
    tools: [],
    maxToolCalls: 0,
    minConfidenceWithoutEvidence: 0.7,
    risk: 'safe',
    releasesArtifact: false,
    handoffBudgetTokens: 1200,
  },
  'publish-head': {
    tools: ['external_http'],
    maxToolCalls: 5,
    minConfidenceWithoutEvidence: 0.8,
    risk: 'guarded',
    releasesArtifact: true,
    handoffBudgetTokens: 800,
  },
};
