import { createHash } from 'node:crypto';

const MAX_DEPTH = 12;
const MAX_ITEMS = 256;
const MAX_STRING = 4096;

function canonical(value, seen = new WeakSet(), depth = 0) {
  if (depth > MAX_DEPTH) throw new TypeError('loop detector input exceeds maximum depth');
  if (value === null) return 'null';
  if (value === undefined) return '"[undefined]"';
  if (typeof value === 'string') return JSON.stringify(value.slice(0, MAX_STRING));
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('loop detector input contains a non-finite number');
    return JSON.stringify(value);
  }
  if (typeof value !== 'object') throw new TypeError('loop detector input must contain JSON-compatible values');
  if (seen.has(value)) throw new TypeError('loop detector input must not contain cycles');
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length > MAX_ITEMS) throw new TypeError('loop detector array exceeds maximum size');
      return `[${value.map((item) => canonical(item, seen, depth + 1)).join(',')}]`;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError('loop detector objects must be plain JSON objects');
    }
    const keys = Object.keys(value).sort();
    if (keys.length > MAX_ITEMS) throw new TypeError('loop detector object exceeds maximum size');
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key], seen, depth + 1)}`).join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

function digest(value) {
  return createHash('sha256').update(canonical(value)).digest('hex').slice(0, 24);
}

/**
 * Per-run duplicate-action and reasoning-state detector.
 * It hashes inputs locally and never retains or emits raw tool arguments or model text.
 */
export class ReasoningLoopDetector {
  constructor({ maxRepeatActions = 3, actionWindow = 20, stateRepeatThreshold = 2 } = {}) {
    if (!Number.isInteger(maxRepeatActions) || maxRepeatActions < 2) {
      throw new TypeError('maxRepeatActions must be an integer >= 2');
    }
    if (!Number.isInteger(actionWindow) || actionWindow < maxRepeatActions) {
      throw new TypeError('actionWindow must be an integer >= maxRepeatActions');
    }
    if (!Number.isInteger(stateRepeatThreshold) || stateRepeatThreshold < 2) {
      throw new TypeError('stateRepeatThreshold must be an integer >= 2');
    }
    this.maxRepeatActions = maxRepeatActions;
    this.actionWindow = actionWindow;
    this.stateRepeatThreshold = stateRepeatThreshold;
    this.recentActions = [];
    this.states = new Map();
    this.actionChecks = 0;
    this.toolLoopBlocks = 0;
    this.reasoningLoops = 0;
  }

  checkToolAction({ tool, args = {} } = {}) {
    if (typeof tool !== 'string' || !tool.trim()) throw new TypeError('tool name is required');
    const actionHash = digest({ tool, args });
    this.actionChecks += 1;
    this.recentActions.push(actionHash);
    if (this.recentActions.length > this.actionWindow) this.recentActions.shift();
    const repeats = this.recentActions.reduce((count, hash) => count + (hash === actionHash ? 1 : 0), 0);
    if (repeats >= this.maxRepeatActions) {
      this.toolLoopBlocks += 1;
      return { ok: false, type: 'repeated_tool_action', actionHash, repeats, limit: this.maxRepeatActions };
    }
    return { ok: true, actionHash, repeats, limit: this.maxRepeatActions };
  }

  observeState({ scope, state } = {}) {
    if (typeof scope !== 'string' || !scope.trim()) throw new TypeError('state scope is required');
    if (typeof state === 'string' && !state.trim()) {
      return { detected: false, type: 'empty_state', scope, repeats: 0 };
    }
    const stateHash = digest(state);
    const previous = this.states.get(scope);
    const repeats = previous?.hash === stateHash ? previous.repeats + 1 : 1;
    this.states.set(scope, { hash: stateHash, repeats });
    const detected = repeats === this.stateRepeatThreshold;
    if (detected) this.reasoningLoops += 1;
    return {
      detected,
      type: detected ? 'state_stagnation' : 'state_observed',
      scope,
      stateHash,
      repeats,
      threshold: this.stateRepeatThreshold,
    };
  }

  snapshot() {
    return {
      actionChecks: this.actionChecks,
      toolLoopBlocks: this.toolLoopBlocks,
      reasoningLoops: this.reasoningLoops,
      recentActionCount: this.recentActions.length,
      trackedStateScopes: this.states.size,
    };
  }
}
