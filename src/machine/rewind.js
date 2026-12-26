// Checkpoints are taken with both clocks low and no scheduled gate events.
// Keep one extra interval so the full 2,000-cycle window is always seekable.
const CHECKPOINT_INTERVAL = 64;
export const REWIND_CYCLES = 2000;

export class GateTimeline {
  constructor(machine, period) {
    this.machine = machine;
    this.period = period;
    this.checkpoints = [];
    this.armTimes = new Set();
    this.rebase();
  }

  rebase() {
    this.checkpoints.length = 0;
    this.armTimes.clear();
    this.head = this.machine.time;
    this.origin = this.head;
    this.capture();
  }

  get start() {
    return Math.max(this.checkpoints[0]?.time ?? this.origin, this.head - this.period * REWIND_CYCLES);
  }

  capture() {
    const m = this.machine;
    this.checkpoints.push({
      time: m.time, val: m.sim.val.slice(), x: m.x.slice(), vram: m.vram.slice(),
      ram: m.mem.slice(0x10000), key: m.kbd, external: m.externalWord,
      ramVersion: m.ramVersion, lastRamWrite: m.lastRamWrite,
      shadow: m.thread?.checkpoint(),
    });
    while (this.checkpoints.length > 1 && this.checkpoints[1].time <= this.start) {
      this.checkpoints.shift();
      const earliest = this.checkpoints[0].time;
      for (const time of m.keyQueue.keys()) if (time < earliest) m.keyQueue.delete(time);
      for (const time of this.armTimes) if (time < earliest) this.armTimes.delete(time);
    }
  }

  advanced() {
    const m = this.machine;
    if (m.time <= this.head) {
      if (this.armTimes.has(m.time)) m.activateThread();
      return;
    }
    this.head = m.time;
    if (!m.phaseIndex && !m.phaseElapsed
      && (this.head - this.origin) % (this.period * CHECKPOINT_INTERVAL) === 0) this.capture();
  }

  fork(keyTime) {
    const at = this.machine.time;
    if (at >= this.head) return;
    while (this.checkpoints.at(-1).time > at) this.checkpoints.pop();
    for (const time of this.machine.keyQueue.keys()) if (time >= keyTime) this.machine.keyQueue.delete(time);
    for (const time of this.armTimes) if (time > at) this.armTimes.delete(time);
    this.head = at;
  }

  seek(target) {
    if (!Number.isSafeInteger(target) || target < this.start || target > this.head) {
      throw new RangeError(`Gate delay ${target} outside retained timeline ${this.start}–${this.head}`);
    }
    const m = this.machine;
    if (target === m.time) return;
    const checkpoint = this.checkpoints.findLast(entry => entry.time <= target);
    const sim = m.sim;
    sim.time = checkpoint.time;
    sim.val.set(checkpoint.val);
    sim.pending = 0;
    sim.changedCount = 0;
    sim.queued.fill(0);
    sim.rebuildActive();
    sim.clearHistory();
    m.x.set(checkpoint.x);
    m.vram.set(checkpoint.vram);
    m.vramGen++;
    m.mem.set(checkpoint.ram, 0x10000);
    m.ramVersion = checkpoint.ramVersion;
    m.lastRamWrite = checkpoint.lastRamWrite;
    m.keyCode = checkpoint.key;
    m.externalWord = checkpoint.external;
    m.memoryDue = -1;
    m.addressDirty = false;
    m.phaseIndex = 0;
    m.phaseElapsed = 0;
    if (this.armTimes.has(checkpoint.time)) m.activateThread();
    else if (checkpoint.shadow) {
      m.thread = m.threadModel;
      m.thread.restore(checkpoint.shadow);
    } else m.thread = null;
    while (m.time + m.phaseRemaining <= target) m.stepPhase();
    while (m.time < target) m.stepDelay();
  }
}
