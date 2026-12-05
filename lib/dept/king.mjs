/** Exception-only gate. 21 CFR §11.50: every signature carries name, date,
 *  and meaning. Budget is hard: soft throttle at 85%, halt at 100%. */
export class King {
  constructor({ budgetMaxUsd, softThreshold = 0.85 }) {
    this.budgetMax = budgetMaxUsd;
    this.soft = softThreshold;
    this.spent = 0;
    this.tripped = false;
    this.approvals = new Map();
  }

  recordSpend(usd) {
    if (!Number.isFinite(usd) || usd < 0) {
      throw new TypeError('king: spend must be a finite non-negative USD amount');
    }
    this.spent += usd;
    if (this.spent >= this.budgetMax) {
      this.tripped = true;
      return { state: 'tripped', action: 'halt' };
    }
    if (this.spent >= this.budgetMax * this.soft) {
      return { state: 'soft', action: 'throttle_background' };
    }
    return { state: 'ok', action: 'none' };
  }

  shouldEscalate({ conformalSetSize, toolRisk, releasesArtifact, impasseCount }) {
    if (conformalSetSize > 1) return { escalate: true, why: 'non-singleton conformal set' };
    if (toolRisk === 'guarded' && releasesArtifact) return { escalate: true, why: 'guarded tool releasing artifact' };
    if (releasesArtifact) return { escalate: true, why: 'artifact release requires sign-off' };
    if (impasseCount >= 3) return { escalate: true, why: 'repeated constitutional impasse' };
    return { escalate: false };
  }

  /** Signature carries name, date, and meaning. */
  approve({ requestId, artifactHash, meaning, approver }) {
    if (!approver || !meaning) {
      throw new Error('king: approval requires approver and meaning');
    }
    const record = {
      requestId,
      artifactHash,
      meaning,
      approver,
      decidedAt: new Date().toISOString(),
    };
    this.approvals.set(requestId, record);
    return record;
  }

  halt() { this.tripped = true; }
}
