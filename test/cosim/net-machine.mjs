import { EventSim } from './event-sim.mjs';

function bits(values, bus) {
  let word = 0;
  for (let i = 0; i < bus.length; i++) word |= values[bus[i]] << i;
  return word >>> 0;
}

export class NetMachine {
  constructor(topology, mem, { delays, scale = 1 } = {}) {
    this.topology = topology;
    this.mem = mem;
    this.view = new DataView(mem.buffer, mem.byteOffset, mem.byteLength);
    this.lengths = topology.lengths.map((length) => length * scale);
    this.maxSettle = [0, 0, 0, 0];
    this.phase = 0;
    this.kbd = 0;
    this.x = new Int32Array(32);
    this.vram = new Uint8Array(1024);
    this.addressNets = new Uint8Array(topology.netlist.nNets);
    for (const n of topology.address.slice(2, 17)) this.addressNets[n] = 1;
    this.addressDirty = true;
    this.memoryDue = 0;
    this.registerBits = new Int16Array(topology.netlist.nNets);
    this.videoBits = new Int16Array(topology.netlist.nNets);
    for (let r = 1; r < 32; r++) {
      topology.regs[r].forEach((net, i) => { this.registerBits[net] = 32 * r + i; });
    }
    topology.vram.forEach((net, i) => { this.videoBits[net] = i + 1; });

    const sim = new EventSim(topology, delays ?? new Uint8Array(topology.netlist.nGates).fill(1), (net, value) => {
      if (this.addressNets[net]) this.addressDirty = true;
      const reg = this.registerBits[net];
      if (reg) this.x[reg >> 5] ^= 1 << (reg & 31);
      const bit = this.videoBits[net] - 1;
      if (bit >= 0) this.vram[bit >> 3] ^= 1 << (bit & 7);
    });
    this.sim = sim;
    this.complements = new Int32Array(topology.netlist.nNets);
    for (const { q, nq } of topology.latches) {
      this.complements[q] = nq;
      sim.val[nq] = 1;
      sim.frozen[q] = sim.frozen[nq] = 1;
    }
    for (let i = 0; i < topology.netlist.nGates; i++) sim.evaluate(i);
    if (this.settle(1500) < 0) throw new Error('power-on logic did not settle with latches held');
    sim.frozen.fill(0);
    for (let i = 0; i < topology.netlist.nGates; i++) sim.evaluate(i);
    if (this.settle(1500) < 0) throw new Error('power-on logic did not settle after releasing latches');
  }

  get pc() { return bits(this.sim.val, this.topology.pc); }
  get cyc() { return bits(this.sim.val, this.topology.cyc); }
  get ir() { return bits(this.sim.val, this.topology.ir); }

  drive(bus, data) {
    for (let i = 0; i < bus.length; i++) this.sim.set(bus[i], (data >>> i) & 1);
  }

  setKey(code) {
    this.kbd = code & 255;
    this.drive(this.topology.keyboard, this.kbd);
  }

  settle(limit) {
    const start = this.sim.time;
    const { sim, topology } = this;
    for (;;) {
      if (this.addressDirty) {
        this.addressDirty = false;
        const at = bits(sim.val, topology.address) & 0x1fffc;
        const word = this.view.getUint32(at, true);
        this.memoryDue = word === this.externalWord ? 0 : sim.time + 1;
        this.memoryWord = word;
      }
      sim.flushInputs();
      if (!sim.pending && !this.memoryDue) return sim.time - start;
      if (sim.time - start >= limit) return -1;
      sim.step();
      if (this.memoryDue === sim.time) {
        this.memoryDue = 0;
        this.externalWord = this.memoryWord;
        this.drive(topology.external, this.externalWord);
      }
    }
  }

  commitRam() {
    const { topology, sim } = this;
    const addr = bits(sim.val, topology.address);
    if ((addr & 0x30000) !== 0x10000) return;
    const lanes = bits(sim.val, topology.ramWrite);
    if (!lanes) return;
    const data = bits(sim.val, topology.wdata);
    const at = addr & 0x1fffc;
    for (let lane = 0; lane < 4; lane++) {
      if (lanes & (1 << lane)) this.mem[at + lane] = data >>> (8 * lane);
    }
    this.addressDirty = true;
  }

  stepPhase() {
    if (this.phase === 3) this.commitRam();
    const [p1, p2] = this.topology.clocks;
    this.sim.set(p1, Number(this.phase === 0));
    this.sim.set(p2, Number(this.phase === 2));
    if (this.phase === 0) this.addressDirty = true;
    const length = this.lengths[this.phase];
    const elapsed = this.settle(length);
    if (elapsed < 0) throw new Error('unsettled phase ' + this.phase + ' after ' + length + ' delays');
    this.maxSettle[this.phase] = Math.max(this.maxSettle[this.phase], elapsed);
    this.sim.time += length - elapsed;
    this.phase = (this.phase + 1) & 3;
    return length;
  }

  stepInstr() {
    for (let n = 1; n <= 3; n++) {
      for (let p = 0; p < 4; p++) this.stepPhase();
      if (bits(this.sim.val, this.topology.state) === 0) return n;
    }
    throw new Error('instruction did not return to Fetch');
  }

  getArch() { return { pc: this.pc, cyc: this.cyc, kbd: this.kbd, x: this.x.slice(), vram: this.vram.slice(), mem: this.mem }; }

  setArch(state) {
    this.mem = state.mem;
    this.view = new DataView(this.mem.buffer, this.mem.byteOffset, this.mem.byteLength);
    const restore = (bus, data) => {
      for (let i = 0; i < bus.length; i++) {
        const net = bus[i];
        if (net < 2) continue;
        const bit = (data >>> i) & 1;
        const inverse = this.complements[net];
        if (!inverse) throw new Error('hand-over net is not a latch: ' + this.topology.netlist.netName(net));
        this.sim.set(net, bit);
        this.sim.set(inverse, bit ^ 1);
      }
    };
    const p = this.topology;
    restore(p.pc, state.pc & ~3);
    restore(p.cyc, state.cyc);
    restore(p.clockCopy, state.cyc);
    for (let r = 1; r < 32; r++) restore(p.regs[r], state.x[r]);
    for (let i = 0; i < p.vram.length; i++) {
      const net = p.vram[i];
      const bit = (state.vram[i >> 3] >>> (i & 7)) & 1;
      this.sim.set(net, bit);
      this.sim.set(this.complements[net], bit ^ 1);
    }
    for (const bus of p.scratch) restore(bus, 0);
    this.setKey(state.kbd);
    this.addressDirty = true;
    if (this.settle(1500) < 0) throw new Error('hand-over did not settle');
  }
}
