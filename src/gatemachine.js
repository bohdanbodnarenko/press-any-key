import { GateSim } from './gatesim.js';
import { STATE_NAMES, STATES } from './machine/control.js';
import { buildLantern } from './machine/lantern.js';
import { GateTimeline } from './machine/rewind.js';
import { GateKeystrokeThread } from './machine/keystroke.js';

export const CLOCK_PHASES = ['phi1', 'gap1', 'phi2', 'gap2'];
// Verified against the generated topology by test/engine/timing.mjs.
export const CLOCK_LENGTHS = [143, 143, 158, 158];
export const CLOCK_PERIOD = CLOCK_LENGTHS.reduce((total, length) => total + length, 0);

let fullMachine;
let simulationMachine;

function word(values, nets) {
  let result = 0;
  for (let bit = 0; bit < nets.length; bit++) result |= values[nets[bit]] << bit;
  return result >>> 0;
}

function checkMemory(mem) {
  if (!(mem instanceof Uint8Array) || mem.length !== 0x20000) {
    throw new Error('GateMachine needs a Uint8Array of 0x20000 bytes');
  }
}

export class GateMachine {
  constructor(mem = new Uint8Array(0x20000), { geometry = true, history = 24, measure = false, pruneClosed = true, rewind = true } = {}) {
    checkMemory(mem);
    this.machine = geometry
      ? (fullMachine ??= buildLantern())
      : (simulationMachine ??= buildLantern({ geometry: false }));
    this.netlist = this.machine.netlist;
    this.probes = this.machine.probes;
    this.mem = mem;
    this.view = new DataView(mem.buffer, mem.byteOffset, mem.byteLength);
    this.sim = new GateSim(this.netlist, { history, measure, pruneClosed });
    this.phaseIndex = 0;
    this.phaseElapsed = 0;
    this.x = new Int32Array(32);
    this.vram = new Uint8Array(1024);
    this.vramGen = 0;
    this.addressDirty = true;
    this.ramVersion = 0;
    this.lastRamWrite = -1;
    this.keyCode = 0;
    this.keyQueue = new Map();
    this.memoryDue = -1;
    this.watchIndex = new Int16Array(this.netlist.nNets);
    this.watchBit = new Uint8Array(this.netlist.nNets);
    const { registers, vram, address } = this.machine;
    for (let reg = 1; reg < 32; reg++) this.watch(registers[reg], reg);
    for (let byte = 0; byte < vram.length; byte++) this.watch(vram[byte], 32 + byte);
    this.watch(address.slice(2, 17), -1);
    this.sim.onChange = (net, value) => {
      this.thread?.invalidate(net);
      const index = this.watchIndex[net];
      if (index === 0) return;
      if (index === -1) {
        this.addressDirty = true;
        return;
      }
      const flag = 1 << this.watchBit[net];
      if (index < 32) this.x[index] = (this.x[index] & ~flag) | (value ? flag : 0);
      else {
        this.vram[index - 32] = (this.vram[index - 32] & ~flag) | (value ? flag : 0);
        this.vramGen++;
      }
    };
    this.settleIdle();
    this.sim.time = 0;
    this.sim.clearHistory();
    this.timeline = rewind ? new GateTimeline(this, CLOCK_PERIOD) : null;
  }

  watch(nets, index) {
    for (let bit = 0; bit < nets.length; bit++) {
      this.watchIndex[nets[bit]] = index;
      this.watchBit[nets[bit]] = bit;
    }
  }

  get pc() { return word(this.sim.val, this.machine.pc); }
  get cyc() { return word(this.sim.val, this.machine.cycleB); }
  get cycle() { return this.cyc; }
  get ir() { return word(this.sim.val, this.machine.ir); }
  get state() { return word(this.sim.val, this.machine.sb); }
  get stateName() { return STATE_NAMES[this.state]; }
  get phase() { return CLOCK_PHASES[this.phaseIndex]; }
  get phaseRemaining() { return CLOCK_LENGTHS[this.phaseIndex] - this.phaseElapsed; }
  get time() { return this.sim.time; }
  get atInstructionBoundary() {
    return this.phaseIndex === 0 && this.phaseElapsed === 0 && this.state === STATES.F;
  }

  get kbd() { return this.keyCode; }
  set kbd(value) { this.setKey(value); }

  setKey(code) {
    let next = this.time - this.phaseElapsed;
    if (this.phaseIndex || this.phaseElapsed) {
      for (let phase = this.phaseIndex; phase < CLOCK_LENGTHS.length; phase++) next += CLOCK_LENGTHS[phase];
    }
    this.timeline?.fork(next);
    this.keyQueue.set(next, code & 255);
  }

  applyKey(value) {
    this.keyCode = value & 255;
    this.drive(this.machine.keyboard, this.keyCode);
  }

  history(net) { return this.sim.history(net); }

  armThread() {
    if (!this.atInstructionBoundary) throw new Error('Arm the keystroke thread at an instruction boundary');
    this.timeline?.fork(this.time);
    this.timeline?.armTimes.add(this.time);
    return this.activateThread();
  }

  activateThread() {
    this.threadModel ??= new GateKeystrokeThread(this);
    this.thread = this.threadModel;
    this.thread.reset();
    return this.thread;
  }

  get rewindStart() { return this.timeline?.start ?? this.time; }
  get rewindEnd() { return this.timeline?.head ?? this.time; }

  seekDelay(time) {
    if (!this.timeline) throw new Error('GateMachine rewind is disabled');
    this.timeline.seek(time);
    return this.time;
  }

  stepBackDelay() {
    return this.seekDelay(Math.max(this.rewindStart, this.time - 1));
  }

  drive(nets, value) {
    for (let bit = 0; bit < nets.length; bit++) this.sim.set(nets[bit], (value >>> bit) & 1);
  }

  sampleMemory() {
    if (!this.addressDirty) return;
    this.addressDirty = false;
    const addr = word(this.sim.val, this.machine.address);
    this.memoryNext = this.view.getUint32(addr & 0x1fffc, true);
    this.memoryDue = this.memoryNext === this.externalWord ? -1 : this.time + 1;
  }

  advanceDelay() {
    this.thread?.evaluate();
    const changed = this.sim.step();
    if (this.memoryDue === this.time) {
      this.externalWord = this.memoryNext;
      this.memoryDue = -1;
      this.drive(this.machine.external, this.externalWord);
    }
    this.sampleMemory();
    this.thread?.commit();
    if (!this.sim.pending && this.memoryDue === -1) this.thread?.onQuiet();
    return changed;
  }

  commitRam() {
    const { ramWrite, wdata } = this.machine.ports;
    const lanes = word(this.sim.val, ramWrite);
    if (lanes === 0) return;
    const addr = word(this.sim.val, this.machine.address) & 0x1fffc;
    const data = word(this.sim.val, wdata);
    for (let lane = 0; lane < 4; lane++) {
      if (lanes & (1 << lane)) this.mem[addr + lane] = data >>> (lane * 8);
    }
    this.ramVersion++;
    this.lastRamWrite = addr;
    this.addressDirty = true;
    this.sampleMemory();
  }

  settleIdle() {
    this.sampleMemory();
    for (let i = 0; this.sim.pending || this.memoryDue !== -1; i++) {
      if (i === 512) throw new Error('Idle gates did not settle');
      this.advanceDelay();
    }
  }

  beginPhase() {
    const [phi1, phi2] = this.machine.clocks;
    if (this.phaseIndex === 0) {
      this.thread?.cycleStart();
      const key = this.keyQueue.get(this.time);
      if (key !== undefined) {
        this.applyKey(key);
        if (!this.timeline) this.keyQueue.delete(this.time);
      }
      this.addressDirty = true;
      this.sampleMemory();
    }
    if (this.phaseIndex === 3) this.commitRam();
    this.sim.set(phi1, this.phaseIndex === 0);
    this.sim.set(phi2, this.phaseIndex === 2);
  }

  endPhase() {
    if (this.sim.pending || this.memoryDue !== -1) throw new Error(`Gates did not settle in ${this.phase} at t=${this.time}`);
    this.thread?.phaseSettled();
    this.phaseElapsed = 0;
    this.phaseIndex = (this.phaseIndex + 1) & 3;
    if (!this.phaseIndex && this.thread) {
      this.thread.keyboardOff();
      if (this.atInstructionBoundary) this.thread.syncArchitectural();
    }
  }

  stepDelay() {
    if (this.phaseElapsed === 0) this.beginPhase();
    const changed = this.advanceDelay();
    if (++this.phaseElapsed === CLOCK_LENGTHS[this.phaseIndex]) this.endPhase();
    this.timeline?.advanced();
    return changed;
  }

  stepPhase() {
    if (this.phaseElapsed === 0) this.beginPhase();
    const length = CLOCK_LENGTHS[this.phaseIndex];
    const remaining = length - this.phaseElapsed;
    while ((this.sim.pending || this.memoryDue !== -1 || this.thread?.pending) && this.phaseElapsed < length) {
      this.advanceDelay();
      this.phaseElapsed++;
    }
    this.sim.time += length - this.phaseElapsed;
    this.endPhase();
    this.timeline?.advanced();
    return remaining;
  }

  stepCycle() {
    do this.stepPhase();
    while (this.phaseIndex !== 0);
    return 1;
  }

  stepInstr() {
    let cycles = 0;
    do {
      this.stepCycle();
      cycles++;
    } while (!this.atInstructionBoundary);
    return cycles;
  }

  getArch() {
    if (!this.atInstructionBoundary) throw new Error('Architectural hand-over requires state F before φ1');
    const kbd = this.keyQueue.get(this.time) ?? this.kbd;
    return { pc: this.pc, x: this.x.slice(), cyc: this.cyc, vram: this.vram.slice(), kbd, mem: this.mem };
  }

  setArch(state) {
    if (!this.atInstructionBoundary) throw new Error('Architectural hand-over requires state F before φ1');
    this.restoreArch(state);
  }

  reset() {
    this.mem.fill(0, 0x10000);
    this.phaseIndex = 0;
    this.phaseElapsed = 0;
    this.ramVersion = 0;
    this.lastRamWrite = -1;
    this.sim.time = 0;
    this.restoreArch({ pc: 0, cyc: 0, kbd: 0, x: new Int32Array(32), vram: new Uint8Array(1024) });
  }

  restoreArch(state) {
    if (state.mem !== undefined && state.mem !== this.mem) {
      checkMemory(state.mem);
      this.mem = state.mem;
      this.view = new DataView(this.mem.buffer, this.mem.byteOffset, this.mem.byteLength);
    }
    const { registers, vram, pc, ir, sa, sb, tk, cycleA, cycleB, clocks } = this.machine;
    // Both clocks are already low after the preceding gap. Force each crossed
    // pair to a consistent state and then settle its actual downstream gates.
    const time = this.time;
    this.sim.frozen = true;
    this.drive(clocks, 0);
    const restore = (nets, value) => {
      for (let bit = 0; bit < nets.length; bit++) {
        const net = nets[bit];
        if (net < 2) continue;
        const latch = this.storageByQ[net];
        const data = (value >>> bit) & 1;
        this.sim.set(net, data);
        this.sim.set(latch.nq, data ^ 1);
      }
    };
    this.storageByQ ??= Object.fromEntries(this.netlist.latches.map(latch => [latch.q, latch]));
    restore(pc, state.pc & ~3);
    restore(cycleA, state.cyc);
    restore(cycleB, state.cyc);
    for (let index = 1; index < 32; index++) restore(registers[index], state.x[index]);
    for (let index = 0; index < 1024; index++) restore(vram[index], state.vram[index]);
    for (const bus of [sa, sb, tk, ir, this.netlist.pins['pc.next'],
      this.netlist.pins['alu.a'], this.netlist.pins['alu.b']]) restore(bus, 0);
    this.x[0] = 0;
    this.keyQueue.clear();
    this.applyKey(state.kbd);
    this.addressDirty = true;
    this.memoryDue = -1;
    this.settleIdle();
    this.sim.frozen = false;
    this.sim.time = time;
    this.sim.clearHistory();
    this.thread?.reset();
    this.timeline?.rebase();
  }
}
