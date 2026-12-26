import { addShadow, comparisonShadow, logicShadow } from '../../programs/thread/shadow.js';
import { GATE_LIBRARY } from '../hdl.js';

function busWord(data, bus) {
  let word = 0;
  for (let bit = 0; bit < bus.length; bit++) word |= data[bus[bit]] << bit;
  return word;
}

export class GateKeystrokeThread {
  constructor(machine) {
    this.machine = machine;
    this.netlist = machine.netlist;
    this.live = machine.sim.val;
    const { nNets, nGates, latches, pins } = this.netlist;
    this.mask = new Uint8Array(nNets);
    this.fixed = new Uint8Array(nNets);
    for (const bit of pins.ir) this.fixed[bit] = 1;
    this.ram = new Uint8Array(0x10000);
    this.vram = new Uint8Array(1024);
    this.registers = new Uint32Array(32);
    this.boundaryByInput = new Array(nNets);
    this.boundaryOutput = new Uint8Array(nNets);
    this.rules = [];
    for (const latch of latches) {
      this.addRule([latch.d, ...latch.enables], [latch.q, latch.nq], () => {
        const active = latch.enables.every(net => this.live[net]);
        const bit = active ? this.mask[latch.d] : this.mask[latch.q];
        return bit * 3;
      });
    }
    this.installRules();
    this.work = new Int32Array(nGates + this.rules.length);
    this.scheduled = new Uint8Array(this.work.length);
    this.writes = new Int32Array(nNets * 2);
    this.delayed = [];
    this.due = [];
    this.count = 0;
    this.writeCount = 0;
    this.evaluations = 0;
    this.reset();
  }

  reset() {
    this.mask.fill(0);
    this.ram.fill(0);
    this.vram.fill(0);
    this.registers.fill(0);
    this.scheduled.fill(0);
    this.count = 0;
    this.writeCount = 0;
    this.delayed.length = 0;
    this.due.length = 0;
    this.key = null;
    this.keyboardMask = 0;
    this.pcMask = 0;
    this.events = [];
    this.startPc = this.machine.pc;
    this.instruction = 0;
  }

  checkpoint() {
    return {
      mask: this.mask.slice(), ram: this.ram.slice(), vram: this.vram.slice(),
      registers: this.registers.slice(), key: this.key, keyboardMask: this.keyboardMask,
      pcMask: this.pcMask, events: this.events.slice(),
      startPc: this.startPc, instruction: this.instruction, scheduled: this.work.slice(0, this.count),
      due: this.due.slice(),
    };
  }

  restore(state) {
    this.reset();
    if (!state) return;
    for (const name of ['mask', 'ram', 'vram', 'registers']) this[name].set(state[name]);
    for (const name of ['key', 'keyboardMask', 'pcMask', 'startPc', 'instruction']) this[name] = state[name];
    this.events = state.events.slice();
    for (const id of state.scheduled) this.enqueue(id);
    this.due.push(...state.due);
  }

  get pending() { return this.count > 0 || this.due.length > 0; }

  addRule(inputs, outputs, evaluate, twoDelays = false) {
    const id = this.netlist.nGates + this.rules.length;
    this.rules.push({ outputs, evaluate, twoDelays });
    for (const net of new Set(inputs)) {
      if (net >= 2) (this.boundaryByInput[net] ??= []).push(id);
    }
    for (const net of outputs) if (net >= 2) this.boundaryOutput[net] = 1;
    return id;
  }

  installRules() {
    const { pins } = this.netlist;
    const { machine: m } = this.machine;
    const c = m.control;
    const val = bus => busWord(this.live, bus);
    const marked = bus => busWord(this.mask, bus);
    const bit = net => this.live[net];
    const mark = net => this.mask[net];
    const muxMark = (select, no, yes) => {
      if (mark(select)) return mark(no) | mark(yes) | (bit(no) ^ bit(yes));
      return mark(bit(select) ? yes : no);
    };
    const route = (outputs, select, no, yes) => {
      this.addRule([select, ...no, ...yes], outputs, () => marked(bit(select) ? yes : no));
    };

    for (const [source, start] of [[pins.r1, 15], [pins.r2, 20]]) {
      const encoded = m.ir.slice(start, start + 5);
      this.addRule([...encoded, ...m.registers.flat()], source, () => marked(m.registers[val(encoded)]));
    }
    this.addRule([c.usePc, c.useRs1, ...pins.pc, ...pins.r1], pins['operand.aData'],
      () => bit(c.usePc) ? marked(pins.pc) : bit(c.useRs1) ? marked(pins.r1) : 0);
    this.addRule([c.useRs2, ...pins.r2], pins['operand.bData'], () => bit(c.useRs2) ? marked(pins.r2) : 0);
    route(pins['pc.data'], c.takeAlu, pins.npc.slice(2), pins.res.slice(2));
    route(pins.addr, c.inMemory, pins.pc, pins.res);
    this.addRule(pins.pc, pins['pc.increment'], () => {
      let result = 0;
      let carry = 1;
      let carryMark = 0;
      for (let index = 0; index < 30; index++) {
        const data = pins.pc[index + 2];
        result |= (mark(data) | carryMark) << index;
        carryMark = (mark(data) & (carry | carryMark)) | (carryMark & bit(data));
        carry &= bit(data);
      }
      return result;
    });

    for (let i = 0; i < 32; i++) {
      const a = pins.a[i];
      const b = pins.b[i];
      const cin = pins.carry[i];
      this.addRule([a, b, cin, c.sub], [pins.sum[i], pins.carry[i + 1]], () => {
        const left = bit(a);
        const right = bit(b) ^ bit(c.sub);
        const carry = bit(cin);
        const am = mark(a);
        const bm = mark(b);
        const cm = i ? mark(cin) : 0;
        const min = (left & ~am) + (right & ~bm) + (carry & ~cm);
        const max = (left | am) + (right | bm) + (carry | cm);
        return (am | bm | cm) | (Number(min < 2 && max >= 2) << 1);
      }, true);
    }

    const flags = pins['alu.flagsActual'];
    this.addRule([...pins.a, ...pins.b], flags, () => {
      const a = val(pins.a);
      const b = val(pins.b);
      const am = marked(pins.a);
      const bm = marked(pins.b);
      return comparisonShadow('eq', a, b, am, bm)
        | (comparisonShadow('lt', a, b, am, bm) << 1)
        | (comparisonShadow('ltu', a, b, am, bm) << 2);
    });
    const f3 = m.ir.slice(12, 15);
    this.addRule([...f3, ...flags], [c.branchTaken], () => {
      const f = val(f3);
      return mark(flags[f < 4 ? 0 : f < 6 ? 1 : 2]);
    });

    const left = pins['alu.shiftLeft'][0];
    const right = pins['alu.select'][5];
    const fill = pins['alu.shiftFill'][0];
    this.addRule([left, c.arith, pins.a[31]], [fill],
      () => !bit(left) && bit(c.arith) ? mark(pins.a[31]) : 0);
    const reverse = bus => [...bus].reverse();
    let stage = pins['alu.shiftReverse'];
    this.addRule([left, right, ...pins.a], stage,
      () => bit(left) ? marked(reverse(pins.a)) : bit(right) ? marked(pins.a) : 0);
    for (let step = 0; step < 5; step++) {
      const input = stage;
      const select = pins.b[step];
      const distance = 1 << step;
      stage = pins[`alu.shiftStage${step}`];
      // A fill value is logically inverted on alternating physical stages.
      const invertFill = (step & 1) === 0;
      for (let i = 0; i < 32; i++) {
        const no = input[i];
        const yes = input[i + distance] ?? fill;
        this.addRule([left, right, select, no, yes], [stage[i]], () => {
          if (!(bit(left) | bit(right))) return 0;
          if (yes !== fill || !invertFill || !mark(select)) return muxMark(select, no, yes);
          return mark(no) | mark(yes) | (bit(no) ^ bit(yes) ^ 1);
        });
      }
    }
    route(pins['alu.shiftFinal'], left, stage, reverse(stage));
    this.addRule([...c.aluFn, ...pins.sum, ...pins.a, ...pins.b, ...flags, ...pins['alu.shiftFinal']], pins.res, () => {
      const op = val(c.aluFn);
      if (op === 0) return marked(pins.sum);
      if (op === 1 || op === 5) return marked(pins['alu.shiftFinal']);
      if (op === 2 || op === 3) return mark(flags[op - 1]);
      return logicShadow(op, val(pins.a), val(pins.b), marked(pins.a), marked(pins.b));
    });
    this.addRule([c.fromAlu, c.fromLoad, c.fromLink, ...pins.res, ...pins.ld, ...pins.npc], pins.wd,
      () => bit(c.fromAlu) ? marked(pins.res) : bit(c.fromLoad) ? marked(pins.ld)
        : bit(c.fromLink) ? marked(pins.npc) : 0);

    const readInputs = [...pins.addr, ...pins.kbd, ...pins.mrd];
    this.memoryRule = this.addRule(readInputs, pins.rdata, () => {
      const addr = val(pins.addr);
      const mask = marked(pins.addr);
      const region = addr & 0x30000;
      if (mask & 0x30000) return -1;
      if (region === 0x20000) return 0;
      if (region === 0x30000) return mask & 4 ? -1 : addr & 4 ? 0 : this.keyboardMask;
      if (mask & 0xfffc) return -1;
      if (!region) return 0;
      const at = addr & 0xfffc;
      return this.ram[at] | this.ram[at + 1] << 8 | this.ram[at + 2] << 16 | this.ram[at + 3] << 24;
    });
    this.addRule([c.fromLoad, ...pins.addr, ...pins.rdata, ...f3], pins.ld, () => {
      if (!bit(c.fromLoad)) return 0;
      const f = val(f3);
      const addr = val(pins.addr);
      const addressMask = marked(pins.addr);
      const size = f & 2 ? 4 : 1 << (f & 1);
      const laneBits = 4 - size;
      const lane = addr & laneBits;
      const data = val(pins.rdata);
      const dataMask = marked(pins.rdata);
      const shift = 8 * lane;
      let result = dataMask >>> shift;
      for (let other = 0; other < 4; other += size) {
        if (((other ^ lane) & laneBits & ~addressMask) === 0 && other !== lane) {
          result |= (dataMask >>> (other * 8)) | ((data >>> shift) ^ (data >>> (other * 8)));
        }
      }
      const sign = 32 - 8 * size;
      return f & 4 ? (result << sign) >>> sign : (result << sign) >> sign;
    });

    this.addRule([...pins.r2, ...f3], pins.wl, () => {
      const f = val(f3);
      const source = marked(pins.r2);
      if (f & 2) return source;
      if (f & 1) return (source & 65535) * 0x10001;
      return (source & 255) * 0x01010101;
    });
    this.addRule([pins['vram.selected'][0], ...pins.wl], pins['vram.activeData'],
      () => bit(pins['vram.selected'][0]) ? marked(pins.wl) : 0);
  }

  enqueue(id) {
    if (this.scheduled[id]) return;
    this.scheduled[id] = 1;
    this.work[this.count++] = id;
  }

  invalidate(net) {
    const { foStart, fo, gOut } = this.netlist;
    for (let i = foStart[net]; i < foStart[net + 1]; i++) {
      const gate = fo[i];
      if (!this.boundaryOutput[gOut[gate]]) this.enqueue(gate);
    }
    const rules = this.boundaryByInput[net];
    if (rules) for (const rule of rules) this.enqueue(rule);
  }

  mark(net, value) {
    if (net < 2 || this.mask[net] === value) return;
    this.mask[net] = value;
    this.invalidate(net);
  }

  evaluate() {
    if (!this.count) return;
    const { nGates, gOut, gType, gIn, gInStart } = this.netlist;
    for (let i = 0; i < this.count; i++) {
      const id = this.work[i];
      this.scheduled[id] = 0;
      if (id >= nGates) {
        const rule = this.rules[id - nGates];
        const data = rule.evaluate();
        for (let index = 0; index < rule.outputs.length; index++) {
          const net = rule.outputs[index];
          const value = (data >>> index) & 1;
          // The named carry and sum sit after two gates from their incoming
          // carry. Preserve the pending sample even when its value still
          // matches the visible mark, since the prior sample may change it.
          if (rule.twoDelays) this.delayed.push(net, value);
          else this.write(net, value);
        }
        continue;
      }
      const out = gOut[id];
      let zero = 0;
      let marks = 0;
      const start = gInStart[id];
      for (let port = start; port < gInStart[id + 1]; port++) {
        const net = gIn[port];
        const flag = 1 << (port - start);
        if (this.mask[net] && !this.fixed[net]) marks |= flag;
        else if (this.live[net]) zero |= flag;
      }
      if (marks) {
        const table = GATE_LIBRARY[gType[id]].truth;
        const ones = zero | marks;
        this.write(out, ((table >> ones) ^ (table >> zero)) & 1);
        this.evaluations++;
      } else this.write(out, 0);
    }
    this.count = 0;
  }

  write(net, value) {
    if (net < 2 || this.mask[net] === value) return;
    this.writes[this.writeCount++] = net;
    this.writes[this.writeCount++] = value;
  }

  commit() {
    for (let i = 0; i < this.due.length; i += 2) this.mark(this.due[i], this.due[i + 1]);
    this.due.length = 0;
    [this.due, this.delayed] = [this.delayed, this.due];
    for (let i = 0; i < this.writeCount; i += 2) {
      this.mark(this.writes[i], this.writes[i + 1]);
    }
    this.writeCount = 0;
  }

  keyboardOff() {
    if (!this.keyboardMask) return;
    this.keyboardMask = 0;
    for (const net of this.netlist.pins.kbd) this.mark(net, 0);
    this.enqueue(this.memoryRule);
  }

  onQuiet() {
    const m = this.machine;
    if (m.phaseIndex !== 0 || this.key !== null || !this.live[m.machine.control.fromLoad]) return;
    const addr = busWord(this.live, m.probes.addr);
    const f = (m.ir >>> 12) & 7;
    const lane = f & 2 ? 0 : addr & (f & 1 ? 2 : 3);
    if ((addr & 0x30004) !== 0x30000 || lane || !m.kbd) return;
    this.key = m.kbd;
    this.keyboardMask = 255;
    for (const net of this.netlist.pins.kbd) this.mark(net, 1);
    this.enqueue(this.memoryRule);
    this.emit('keyboard', { address: addr >>> 0, value: m.kbd, mask: 255 });
  }

  emit(type, fields) {
    const m = this.machine;
    const state = busWord(this.live, m.probes.sa);
    this.events.push({ type, pc: this.startPc, word: this.instruction, phase: m.phase, state: ['F', 'X', 'M', 'T'][state],
      cycle: (m.cyc + (m.phaseIndex === 0 ? 1 : 0)) >>> 0, time: m.time, ...fields });
  }

  cycleStart() {
    if (this.machine.state === 0) this.startPc = this.machine.pc;
  }

  phaseSettled() {
    const m = this.machine;
    const p = m.probes;
    const c = m.machine.control;
    const sa = busWord(this.live, p.sa);
    const val = bus => busWord(this.live, bus) >>> 0;
    const shadow = bus => busWord(this.mask, bus) >>> 0;
    const address = val(p.addr);
    const addressMask = shadow(p.addr);
    const word = m.ir;
    const f3 = (word >>> 12) & 7;
    const width = f3 & 2 ? 4 : 1 << (f3 & 1);
    const fromStore = !!this.live[c.store];
    const fromLoad = !!this.live[c.fromLoad];
    if (m.phaseIndex === 0) {
      if (sa === 0 && addressMask) this.emit('bus', { bus: 'address', address, mask: addressMask });
      if (sa === 1 || sa === 3) {
        const slots = [['A', p.a, this.live[c.useRs1] ? (word >>> 15) & 31 : null]];
        if (sa === 1) slots.push(['B', p.b, (word >>> 20) & 31]);
        for (const [operand, bus, register] of slots) {
          const mask = shadow(bus);
          if (mask) this.emit('operand', { operand, register, mask, value: val(bus) });
        }
      }
      if (sa === 2) {
        if (addressMask) this.emit('bus', { bus: 'address', address, mask: addressMask, width });
        if (fromLoad && shadow(p.rdata)) this.emit('bus', { bus: 'read-data', address,
          value: val(p.rdata), mask: shadow(p.rdata) });
        if (fromStore) {
          const reg = (word >>> 20) & 31;
          const clip = 0xffffffff >>> (32 - 8 * width);
          const mask = (shadow(p.r2) & clip) >>> 0;
          if (mask) this.emit('bus', { bus: 'store-data', register: reg, address, addressMask,
            value: (val(p.r2) & clip) >>> 0, mask, width });
        }
      }
    }
    if (m.phaseIndex !== 2) return;
    if (sa === 0) {
      this.instruction = word;
      if (shadow(p.ir)) this.emit('fetch', { address, value: word, mask: shadow(p.ir) });
      const { carries } = addShadow(this.startPc, 4, this.pcMask, 0, false);
      if (carries.length) this.emit('carry', { adder: 'npc', carries });
      return;
    }
    const fn = val(c.aluFn);
    if (sa === 3 || (sa === 1 && (fn === 0 || fn === 2 || fn === 3))) {
      const carries = [];
      for (let i = 1; i < p.carry.length; i++) {
        if (this.mask[p.carry[i]]) carries.push({ position: i, value: this.live[p.carry[i]] });
      }
      if (carries.length) this.emit('carry', { adder: 'alu', carries });
    }
    if (sa === 1 && this.live[c.tkWrite] && this.mask[p.tk]) {
      this.emit('branch', { taken: !!this.live[p.tk], mask: 1 });
    }
    if (sa === 3 && this.mask[p.tk]) this.emit('branch-select', { taken: !!this.live[p.tk], mask: 1 });
    if (sa === 1 && this.live[c.fromAlu] && shadow(p.res)) this.emit('alu-result', { mask: shadow(p.res) });
    if (sa === 2) {
      const mask = shadow(p.ld);
      if (fromLoad && mask) this.emit('bus', { bus: 'load-data', address, addressMask, width, mask, value: val(p.ld) });
      if (fromStore) this.store();
    }
    const rd = (word >>> 7) & 31;
    if (rd && this.live[c.rdWrite]) {
      const mask = shadow(p.reg[rd]);
      if (mask) this.emit('register', { register: rd, mask, value: val(p.reg[rd]) });
    }
    const mask = shadow(p.pc);
    if (mask && this.live[c.pcWrite]) this.emit('pc-write', { address: m.pc, mask });
  }

  store() {
    const m = this.machine;
    const region = busWord(this.live, m.probes.addr) & 0x30000;
    if (region !== 0x10000 && region !== 0x20000) return;
    const write = busWord(this.live, m.probes.wstb);
    const addr = busWord(this.live, m.probes.addr);
    const base = addr & (region === 0x10000 ? 0xfffc : 0x3fc);
    const values = busWord(this.live, m.probes.wl);
    const shadows = busWord(this.mask, m.probes.wl);
    const storage = region === 0x10000 ? this.ram : this.vram;
    const type = region === 0x10000 ? 'ram' : 'vram';
    for (let lane = 0; lane < 4; lane++) {
      if (!(write & (1 << lane))) continue;
      const offset = base + lane;
      const value = (values >>> (lane * 8)) & 255;
      const mask = (shadows >>> (lane * 8)) & 255;
      const previousMask = storage[offset];
      storage[offset] = mask;
      if (mask | previousMask) this.emit('memory', { region: type, address: region + offset, offset, value, mask, previousMask });
      if (type === 'vram') for (let bit = 7; bit >= 0; bit--) {
        const flag = 1 << bit;
        if (mask & value & flag) this.emit('pixel', { address: region + offset, bit, value: 1, mask: flag,
          x: 8 * (offset & 15) + 7 - bit, y: offset >>> 4 });
      }
    }
    if (region === 0x10000 && write) this.enqueue(this.memoryRule);
  }

  step() {
    const eventStart = this.events.length;
    const cycles = this.machine.stepInstr();
    return { cycles, events: this.events.slice(eventStart) };
  }

  syncArchitectural() {
    this.pcMask = busWord(this.mask, this.machine.probes.pc) >>> 0;
    for (let reg = 1; reg < 32; reg++) {
      this.registers[reg] = busWord(this.mask, this.machine.probes.reg[reg]) >>> 0;
    }
  }
}
