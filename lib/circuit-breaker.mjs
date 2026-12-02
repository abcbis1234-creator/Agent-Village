// Per-chain circuit breaker + doom-loop detection (Law C1).
// Addresses: $47K LangChain incident — four agents individually stayed under
// per-request limits while collectively spending $47K over 11 days.
// MITRE ATLAS: "Agentic Resource Consumption".

import { createHash } from 'node:crypto';

export const DEFAULT_CHAIN_CEILING = 50; // USD
export const DEFAULT_DOOM_LOOP_THRESHOLD = 3; // same action on same target

export class ChainCircuitBreaker {
  constructor({ ceiling = DEFAULT_CHAIN_CEILING, doomLoopThreshold = DEFAULT_DOOM_LOOP_THRESHOLD } = {}) {
    this.ceiling = ceiling;
    this.doomLoopThreshold = doomLoopThreshold;
    this.chains = new Map(); // conversationId -> { spend, actions, halted }
  }

  // Call before each run to check if chain can proceed
  check(conversationId, estimatedCost = 0) {
    const chain = this.chains.get(conversationId) ?? { spend: 0, actions: [], halted: false };
    if (chain.halted) return { ok: false, reason: 'chain_halted', spend: chain.spend, ceiling: this.ceiling };
    if (chain.spend + estimatedCost > this.ceiling) {
      chain.halted = true;
      this.chains.set(conversationId, chain);
      return { ok: false, reason: 'ceiling_exceeded', spend: chain.spend, ceiling: this.ceiling, estimate: estimatedCost };
    }
    return { ok: true, spend: chain.spend, ceiling: this.ceiling, remaining: this.ceiling - chain.spend - estimatedCost };
  }

  // Record actual spend and action after a run
  record(conversationId, { actualCost = 0, tool, args, target } = {}) {
    const chain = this.chains.get(conversationId) ?? { spend: 0, actions: [], halted: false };
    chain.spend += actualCost;

    // Doom-loop detection: track repeated actions against same target
    if (tool && target) {
      const key = `${tool}:${target}`;
      const entry = chain.actions.find((a) => a.key === key);
      if (entry) {
        entry.count += 1;
        entry.lastAt = Date.now();
      } else {
        chain.actions.push({ key, tool, target, count: 1, firstAt: Date.now(), lastAt: Date.now() });
      }
    }
    this.chains.set(conversationId, chain);

    // Check for doom loop
    for (const a of chain.actions) {
      if (a.count >= this.doomLoopThreshold) {
        chain.halted = true;
        this.chains.set(conversationId, chain);
        return { ok: false, reason: 'doom_loop_detected', action: a };
      }
    }
    return { ok: true, spend: chain.spend };
  }

  // Get chain status
  status(conversationId) {
    return this.chains.get(conversationId) ?? { spend: 0, actions: [], halted: false };
  }

  // Reset chain (e.g., on new conversation)
  reset(conversationId) {
    this.chains.delete(conversationId);
  }
}

export const chainCircuitBreaker = new ChainCircuitBreaker();
