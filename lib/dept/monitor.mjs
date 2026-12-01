/** Event-driven trigger. The head does not poll — a monitor fires and the
 *  head spawns. Cheap idle state, expensive work only on signal. */
export class Monitor {
  constructor({ id, signal, headId, workerType, contract, cooldownMs = 30_000 }) {
    this.id = id;
    this.signalName = signal;
    this.headId = headId;
    this.workerType = workerType;
    this.contract = contract;
    this.cooldownMs = cooldownMs;
    this.lastFired = 0;
  }

  async tick({ head, readSignal, contract, runPipeline, signal }) {
    if (Date.now() - this.lastFired < this.cooldownMs) return null;
    const payload = await readSignal(this.signalName);
    if (!payload) return null;

    this.lastFired = Date.now();
    const result = await head.spawnAndRun({
      workerType: this.workerType,
      task: { message: payload.message, maxContextTokens: 8000 },
      contract,
      tools: contract.tools,
      runPipeline,
      signal,
    });
    return { monitorId: this.id, payload, result };
  }
}
