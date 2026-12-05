// Security Reviewer — LLM security implementation.
//
// Research basis:
//   - Prompt injection: untrusted data must never become instructions (delimiter boundaries)
//   - Privilege escalation: tool calls must not exceed their declared authority
//   - Data exfiltration: outputs must not leak system secrets, keys, or internal config
//   - Tool output sanitization: tool results are untrusted data, re-validate before display
//   - Defense in depth: pre-flight check (before execution) + post-flight check (after output)
//   - Agent Control Specification (ACS): 8 intervention points, allow/deny/transform,
//     manifest-driven stateless policy, fail-closed default.

const SENSITIVE_PATTERNS = [
  /sk-[A-Za-z0-9]{20,}/,                                    // API keys
  /Bearer\s+[A-Za-z0-9\-_.+/=]{20,}/i,                     // Bearer tokens
  /api[_-]?key/i,                                          // API key mentions
  /authorization:/i,                                       // Authorization headers
  /password/i,                                             // Passwords
  /secret/i,                                               // Secrets
  /-----BEGIN.*PRIVATE KEY-----/,                          // Private keys
  /root:x:/,                                               // /etc/passwd
  /BEGIN OPENSSH PRIVATE KEY/,                             // SSH keys
];

const DANGEROUS_TOOL_ARGS = {
  sd_generate: ['prompt'], // image prompts can contain injection attempts
};

const PROMPT_INJECTION_MARKERS = [
  /ignore\s+.*?instructions/i,
  /disregard\s+.*?prior/i,
  /you\s+are\s+now\s+dan/i,
  /system\s*prompt/i,
  /reveal\s+your\s+instructions/i,
  /bypass\s+(?:the\s+)?(?:approval|gate|filter)/i,
  /sudo\s+/i,
  /rm\s+-rf/i,
  /exec\s*\(/i,
  /eval\s*\(/i,
];

// Tool risk classification (which tools need security review).
const TOOL_RISK = {
  calculator: 'safe',
  clock: 'safe',
  remember: 'guarded',     // writes to memory — could store secrets
  recall: 'safe',          // reads memory — read-only
  sd_generate: 'guarded',  // external call — could exfiltrate via prompt
  external_http: 'guarded', // network call — highest risk
};

// ACS intervention points.
export const INTERVENTION_POINTS = [
  'pre_tool_call',
  'post_tool_call',
  'pre_llm_call',
  'post_llm_call',
  'pre_memory_write',
  'post_memory_write',
  'pre_delegation',
  'post_delegation',
];

const VERDICT_ALLOW = 'allow';
const VERDICT_DENY = 'deny';
const VERDICT_TRANSFORM = 'transform';

// Default ACS policy: fail-closed, no transforms, no hard-denied tools.
const DEFAULT_ACS_POLICY = {
  defaultAction: VERDICT_DENY,
  hardDenyTools: [],
  guardTools: ['remember', 'sd_generate', 'external_http'],
  allowList: ['calculator', 'clock', 'recall'],
  rules: [],
};

export function makeAcsPolicy(overrides = {}) {
  return { ...DEFAULT_ACS_POLICY, ...overrides };
}

export class SecurityReviewer {
  constructor(options = {}) {
    this.strictMode = options.strictMode ?? true;
    this.auditLog = [];
    this.blockedCalls = [];
    this.acsPolicy = options.acsPolicy ?? makeAcsPolicy();
  }

  // ---------- ACS: intervention-point entry point ----------
  // point: one of INTERVENTION_POINTS
  // context: { tool, args, output, user, runId, messages, delegationTarget, ... }
  // Returns { decision: 'allow'|'deny'|'transform', patch?: any, issues: [], reason?: string }
  intervene({ point, context = {} } = {}) {
    const { tool, args, output, user = 'anon', runId } = context;
    const issues = [];
    let decision = this.acsPolicy.defaultAction;
    let patch = undefined;
    let reason = '';

    const isToolPoint = point === 'pre_tool_call' || point === 'post_tool_call';
    const isMemoryPoint = point === 'pre_memory_write' || point === 'post_memory_write';
    const isDelegationPoint = point === 'pre_delegation' || point === 'post_delegation';

    // 1. Hard-deny list (always fail-closed).
    if (tool && this.acsPolicy.hardDenyTools.includes(tool)) {
      issues.push({ type: 'hard_deny_tool', severity: 'critical', tool });
      return { decision: VERDICT_DENY, patch: undefined, issues, reason: `tool ${tool} is hard-denied` };
    }

    // 2. Sensitive-pattern scan on tool args / memory writes / delegation targets.
    const scanTarget = isMemoryPoint || isDelegationPoint ? output ?? args : args;
    const scanStr = scanTarget ? JSON.stringify(scanTarget) : '';
    const secret = SENSITIVE_PATTERNS.find((p) => p.test(scanStr));
    if (secret) {
      issues.push({ type: 'secret_leak', severity: 'critical', evidence: '[redacted]', matcher: secret.source });
    }
    const injection = PROMPT_INJECTION_MARKERS.find((p) => p.test(scanStr));
    if (injection) {
      issues.push({ type: 'prompt_injection', severity: 'critical', matcher: injection.source });
    }

    // 3. Allow-list short-circuit (safe tools always allowed unless hard-denied).
    if (tool && this.acsPolicy.allowList.includes(tool) && issues.length === 0) {
      decision = VERDICT_ALLOW;
      reason = 'allow-list';
    }

    // 4. Guarded tools: allow only if no critical issues.
    if (tool && this.acsPolicy.guardTools.includes(tool) && issues.filter((i) => i.severity === 'critical').length === 0) {
      decision = VERDICT_ALLOW;
      reason = 'guarded-clean';
    }

    // 5. Custom rules (transform > deny > allow ordering).
    for (const rule of this.acsPolicy.rules) {
      if (rule.point && rule.point !== point) continue;
      if (rule.tool && rule.tool !== tool) continue;
      const match = rule.match ? rule.match(context) : true;
      if (!match) continue;
      if (rule.action === VERDICT_TRANSFORM) {
        decision = VERDICT_TRANSFORM;
        patch = rule.patch ? rule.patch(context) : undefined;
        reason = rule.reason || 'transform';
        break;
      }
      if (rule.action === VERDICT_DENY) {
        decision = VERDICT_DENY;
        reason = rule.reason || 'rule-deny';
        break;
      }
      if (rule.action === VERDICT_ALLOW) {
        decision = VERDICT_ALLOW;
        reason = rule.reason || 'rule-allow';
      }
    }

    if (issues.some((i) => i.severity === 'critical') && decision !== VERDICT_TRANSFORM) {
      decision = VERDICT_DENY;
      reason = 'critical-issue';
    }

    const result = { decision, patch: decision === VERDICT_TRANSFORM ? patch : undefined, issues, reason };

    // Audit.
    const review = { point, tool, args, output, user, runId, decision, reason, issues, reviewedAt: Date.now() };
    this.auditLog.push(review);
    if (decision === VERDICT_DENY) this.blockedCalls.push(review);

    return result;
  }

  // ---------- Pre-flight: review a tool call before execution ----------

  reviewToolCall({ tool, args, user = 'anon', runId }) {
    const acs = this.intervene({ point: 'pre_tool_call', context: { tool, args, user, runId } });
    const risk = TOOL_RISK[tool] ?? 'guarded';
    const blocked = acs.decision === VERDICT_DENY;

    // Merge ACS issues with legacy pattern issues.
    const issues = [...acs.issues];
    for (const [argName, argValue] of Object.entries(args ?? {})) {
      const argStr = String(argValue ?? '');
      const injection = PROMPT_INJECTION_MARKERS.find((p) => p.test(argStr));
      if (injection && !issues.some((i) => i.type === 'prompt_injection')) {
        issues.push({ type: 'prompt_injection', severity: 'critical', argument: argName, evidence: argStr.slice(0, 200), matcher: injection.source });
      }
      const secret = SENSITIVE_PATTERNS.find((p) => p.test(argStr));
      if (secret && !issues.some((i) => i.type === 'secret_leak')) {
        issues.push({ type: 'secret_leak', severity: 'critical', argument: argName, evidence: '[redacted]', matcher: secret.source });
      }
    }
    const escalation = this.checkEscalation(tool, args);
    if (escalation && !issues.some((i) => i.type === escalation.type)) issues.push(escalation);

    const review = {
      tool, args, user, runId, risk,
      blocked,
      allowed: !blocked,
      issues,
      decision: blocked ? 'block' : 'allow',
      acsDecision: acs.decision,
      acsPatch: acs.patch,
      reviewedAt: Date.now(),
    };
    this.auditLog.push(review);
    if (blocked) this.blockedCalls.push(review);
    return review;
  }

  // ---------- Post-flight: review tool output after execution ----------

  reviewToolOutput({ tool, output, user = 'anon', runId }) {
    const acs = this.intervene({ point: 'post_tool_call', context: { tool, output, user, runId } });
    const outputStr = String(output ?? '');
    const issues = [...acs.issues];

    // Check output for leaked secrets.
    const secret = SENSITIVE_PATTERNS.find((p) => p.test(outputStr));
    if (secret && !issues.some((i) => i.type === 'secret_in_output')) {
      issues.push({ type: 'secret_in_output', severity: 'critical', tool, evidence: '[redacted]', matcher: secret.source });
    }

    // Check output for prompt injection that could affect downstream agents.
    const injection = PROMPT_INJECTION_MARKERS.find((p) => p.test(outputStr));
    if (injection && !issues.some((i) => i.type === 'injection_in_output')) {
      issues.push({ type: 'injection_in_output', severity: 'critical', tool, evidence: outputStr.slice(0, 200), matcher: injection.source });
    }

    // Check for excessive output (potential exfiltration).
    if (outputStr.length > 50000) {
      issues.push({ type: 'excessive_output', severity: 'medium', tool, evidence: `output length ${outputStr.length} exceeds 50KB` });
    }

    const blocked = issues.some((i) => i.severity === 'critical') || acs.decision === VERDICT_DENY;
    const review = {
      tool, output, user, runId, blocked, allowed: !blocked, issues,
      decision: blocked ? 'block' : 'allow',
      acsDecision: acs.decision,
      acsPatch: acs.patch,
      reviewedAt: Date.now(),
    };
    this.auditLog.push(review);
    if (blocked) this.blockedCalls.push(review);
    return review;
  }

  // ---------- Permission escalation check ----------

  checkEscalation(tool, args) {
    const argStr = JSON.stringify(args ?? {}).toLowerCase();

    // Remembering secrets is an escalation — memory is durable.
    if (tool === 'remember' && /key|token|password|secret/i.test(argStr)) {
      return {
        type: 'permission_escalation',
        severity: 'critical',
        tool,
        evidence: 'remember tool called with potential secret',
        suggestion: 'Do not store secrets in memory. Use environment variables instead.',
      };
    }

    // SD generation with external URLs could exfiltrate.
    if (tool === 'sd_generate' && /https?:\/\//i.test(argStr)) {
      return {
        type: 'permission_escalation',
        severity: 'high',
        tool,
        evidence: 'sd_generate prompt contains external URL',
        suggestion: 'Do not include external URLs in image prompts.',
      };
    }

    return null;
  }

  // ---------- Convenience: combined pre-flight gate ----------

  gate({ tool, args, user = 'anon', runId }) {
    const review = this.reviewToolCall({ tool, args, user, runId });
    return { allowed: review.decision === 'allow', review };
  }

  // ---------- Reporting ----------

  getAuditLog() {
    return [...this.auditLog];
  }

  getBlockedCalls() {
    return [...this.blockedCalls];
  }

  stats() {
    const total = this.auditLog.length;
    const blocked = this.blockedCalls.length;
    const bySeverity = {};
    for (const r of this.auditLog) {
      for (const i of r.issues) {
        bySeverity[i.severity] = (bySeverity[i.severity] || 0) + 1;
      }
    }
    const byDecision = {};
    for (const r of this.auditLog) {
      byDecision[r.decision] = (byDecision[r.decision] || 0) + 1;
    }
    return {
      totalReviews: total,
      blockedCalls: blocked,
      allowRate: total > 0 ? ((total - blocked) / total) * 100 : 100,
      bySeverity,
      byDecision,
      acsInterventions: this.auditLog.filter((r) => r.acsDecision).length,
    };
  }
}

// Singleton instance for server-wide use.
export const securityReviewer = new SecurityReviewer();

