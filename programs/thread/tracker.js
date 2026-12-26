import { decode } from '../../src/decode.js';
import { addShadow, comparisonShadow, logicShadow, shiftShadow } from './shadow.js';

function widthMask(width) {
  return width === 4 ? -1 : (1 << (8 * width)) - 1;
}

function readBus(cpu, address, cycle) {
  if (!(address & 0x20000)) {
    const base = address & 0x1fffc;
    const m = cpu.mem;
    return m[base] | (m[base + 1] << 8) | (m[base + 2] << 16) | (m[base + 3] << 24);
  }
  if (!(address & 0x10000)) return 0;
  return address & 4 ? cycle | 0 : cpu.kbd & 255;
}

function readShadow(ram, address, addressMask, keyboardMask) {
  const region = address & 0x30000;
  if (addressMask & 0x30000) return -1;
  if (region === 0x20000) return 0;
  if (region === 0x30000) {
    if (addressMask & 4) return -1;
    return address & 4 ? 0 : keyboardMask;
  }
  if (addressMask & 0xfffc) return -1;
  if (region === 0) return 0;
  const base = address & 0xfffc;
  return ram[base] | (ram[base + 1] << 8) | (ram[base + 2] << 16) | (ram[base + 3] << 24);
}

function extend(data, width, unsigned) {
  const shift = 32 - 8 * width;
  return unsigned ? (data << shift) >>> shift : (data << shift) >> shift;
}

function branchTaken(d, a, b) {
  const test = d.branchTest === 'eq' ? a === b
    : d.branchTest === 'lt' ? a < b : (a >>> 0) < (b >>> 0);
  return test !== d.branchInvert;
}

function aluMask(d, a, b, aMask, bMask, addition) {
  switch (d.aluF3) {
    case 0: return addition.mask;
    case 1: return shiftShadow(a, b, aMask, bMask, true, false);
    case 2: return comparisonShadow('lt', a, b, aMask, bMask);
    case 3: return comparisonShadow('ltu', a, b, aMask, bMask);
    case 5: return shiftShadow(a, b, aMask, bMask, false, d.arith);
    default: return logicShadow(d.aluF3, a, b, aMask, bMask);
  }
}

export class KeystrokeThread {
  constructor(cpu) {
    this.cpu = cpu;
    this.registers = new Uint32Array(32);
    this.ram = new Uint8Array(0x10000);
    this.vram = new Uint8Array(1024);
    this.arm();
  }

  // Discard the old thread. The next nonzero keyboard data read starts one.
  arm() {
    this.registers.fill(0);
    this.ram.fill(0);
    this.vram.fill(0);
    this.pcMask = 0;
    this.cycle = this.cpu.cyc >>> 0;
    this.key = null;
  }

  step() {
    const cpu = this.cpu;
    const startCycle = this.cycle;
    if ((startCycle >>> 0) !== cpu.cyc) {
      throw new Error('Step the emulator through KeystrokeThread or re-arm after moving it');
    }
    const pc = cpu.pc;
    const word = readBus(cpu, pc, startCycle + 1) >>> 0;
    const d = decode(word);
    const endCycle = startCycle + d.cycles;
    const events = [];
    const emit = (offset, phase, state, type, fields) =>
      events.push({ cycle: startCycle + offset, phase, state, pc, word, type, ...fields });
    const fetchMask = readShadow(this.ram, pc, this.pcMask, 0);
    if (this.pcMask) {
      emit(1, 'phi1', 'F', 'bus', { bus: 'address', address: pc, mask: this.pcMask });
    }
    if (fetchMask) {
      emit(1, 'phi2', 'F', 'fetch', { address: pc, value: word, mask: fetchMask >>> 0 });
    }
    const increment = addShadow(pc, 4, this.pcMask, 0, false);
    if (increment.carries.length) {
      emit(1, 'phi2', 'F', 'carry', { adder: 'npc', carries: increment.carries });
    }

    const a = d.a === 'rs1' ? cpu.x[d.rs1] : d.a === 'pc' ? pc | 0 : 0;
    const b = d.b === 'rs2' ? cpu.x[d.rs2] : d.imm;
    const aMask = d.a === 'rs1' ? this.registers[d.rs1] : d.a === 'pc' ? this.pcMask : 0;
    const bMask = d.b === 'rs2' ? this.registers[d.rs2] : 0;
    const npcMask = increment.mask & ~3;
    let nextMask = npcMask;
    let resultMask = 0;

    if (d.kind !== 'NOP') {
      if (aMask) {
        emit(2, 'phi1', 'X', 'operand', {
          operand: 'A', register: d.a === 'rs1' ? d.rs1 : null, value: a >>> 0, mask: aMask >>> 0,
        });
      }
      if (bMask) {
        emit(2, 'phi1', 'X', 'operand', {
          operand: 'B', register: d.rs2, value: b >>> 0, mask: bMask >>> 0,
        });
      }
      const usesAdder = d.aluF3 === 0 || d.aluF3 === 2 || d.aluF3 === 3;
      const addition = usesAdder ? addShadow(a, b, aMask, bMask, d.sub) : null;
      if (addition?.carries.length) {
        emit(2, 'phi2', 'X', 'carry', { adder: 'alu', carries: addition.carries });
      }

      switch (d.kind) {
        case 'JAL':
        case 'JALR':
          nextMask = addition.mask & ~3;
          resultMask = npcMask;
          break;
        case 'BRANCH': {
          const taken = branchTaken(d, a, b);
          const mask = comparisonShadow(d.branchTest, a, b, aMask, bMask);
          if (mask) emit(2, 'phi2', 'X', 'branch', { taken, mask });
          if (this.pcMask) {
            emit(3, 'phi1', 'T', 'operand', { operand: 'A', register: null, value: pc, mask: this.pcMask });
          }
          const target = addShadow(pc, d.imm, this.pcMask, 0, false);
          if (target.carries.length) emit(3, 'phi2', 'T', 'carry', { adder: 'alu', carries: target.carries });
          if (mask) emit(3, 'phi2', 'T', 'branch-select', { taken, mask });
          if (taken) nextMask = target.mask & ~3;
          break;
        }
        case 'LOAD':
        case 'STORE': {
          const address = (a + b) >>> 0;
          const addressMask = addition.mask >>> 0;
          if (addressMask) {
            emit(3, 'phi1', 'M', 'bus', { bus: 'address', address, mask: addressMask, width: d.width });
          }
          if (d.kind === 'LOAD') resultMask = this.load(address, addressMask, d, endCycle, emit);
          else this.store(address, addressMask, d, emit);
          break;
        }
        default: {
          resultMask = aluMask(d, a, b, aMask, bMask, addition);
          if (resultMask) emit(2, 'phi2', 'X', 'alu-result', { mask: resultMask >>> 0 });
        }
      }
    }

    const cycles = cpu.step();
    if (cycles !== d.cycles) throw new Error('Lantern cycle count disagrees with its decoder');

    if (d.write && d.rd) {
      this.registers[d.rd] = resultMask;
      if (resultMask) {
        emit(d.cycles, 'phi2', d.kind === 'LOAD' ? 'M' : 'X', 'register', {
          register: d.rd, value: cpu.x[d.rd] >>> 0, mask: resultMask >>> 0,
        });
      }
    }
    this.pcMask = nextMask >>> 0;
    if (nextMask) {
      emit(d.cycles, 'phi2', d.kind === 'BRANCH' ? 'T' : d.cycles === 3 ? 'M' : 'X', 'pc-write', {
        address: cpu.pc, mask: this.pcMask,
      });
    }
    this.cycle = endCycle;
    return { pc, word, startCycle, endCycle, cycles, events };
  }

  load(address, addressMask, d, cycle, emit) {
    const laneMask = 4 - d.width;
    const selectedLane = address & laneMask;
    const shift = selectedLane * 8;
    const data = readBus(this.cpu, address, cycle);
    const keyboard = (address & 0x30004) === 0x30000;
    let keyboardMask = 0;
    if (keyboard && shift === 0 && data && this.key === null) {
      this.key = data;
      keyboardMask = 255;
      emit(3, 'phi1', 'M', 'keyboard', { address, value: data, mask: keyboardMask });
    }
    const busMask = readShadow(this.ram, address, addressMask, keyboardMask);
    if (busMask) {
      emit(3, 'phi1', 'M', 'bus', { bus: 'read-data', address, value: data >>> 0, mask: busMask >>> 0 });
    }
    const fixedLanes = laneMask & ~addressMask;
    let selectedMask = busMask >>> shift;
    for (let lane = 0; lane < 4; lane += d.width) {
      if (lane === selectedLane || ((lane ^ selectedLane) & fixedLanes)) continue;
      const otherShift = lane * 8;
      selectedMask |= (busMask >>> otherShift) | ((data >>> shift) ^ (data >>> otherShift));
    }
    const mask = extend(selectedMask, d.width, d.unsignedLoad) >>> 0;
    if (mask) {
      emit(3, 'phi2', 'M', 'bus', {
        bus: 'load-data', address, addressMask, width: d.width,
        value: extend(data >>> shift, d.width, d.unsignedLoad) >>> 0, mask,
      });
    }
    return mask;
  }

  store(address, addressMask, d, emit) {
    const value = (this.cpu.x[d.rs2] & widthMask(d.width)) >>> 0;
    const mask = (this.registers[d.rs2] & widthMask(d.width)) >>> 0;
    if (mask) {
      emit(3, 'phi1', 'M', 'bus', {
        bus: 'store-data', register: d.rs2, address, addressMask, value, mask, width: d.width,
      });
    }
    const region = address & 0x30000;
    if (region !== 0x10000 && region !== 0x20000) return;
    const shadow = region === 0x10000 ? this.ram : this.vram;
    const base = address & (shadow.length - 1) & -d.width;
    for (let i = 0; i < d.width; i++) {
      const offset = base + i;
      const byte = (value >>> (8 * i)) & 255;
      const byteMask = (mask >>> (8 * i)) & 255;
      const previousMask = shadow[offset];
      shadow[offset] = byteMask;
      if (!(previousMask | byteMask)) continue;
      emit(3, 'phi2', 'M', 'memory', {
        region: region === 0x10000 ? 'ram' : 'vram', address: region + offset,
        offset, value: byte, mask: byteMask, previousMask,
      });
      if (region !== 0x20000) continue;
      for (let bit = 7; bit >= 0; bit--) {
        const bitMask = 1 << bit;
        if (!(byte & byteMask & bitMask)) continue;
        emit(3, 'phi2', 'M', 'pixel', {
          address: region + offset, bit, value: 1, mask: bitMask,
          x: (offset & 15) * 8 + 7 - bit, y: offset >>> 4,
        });
      }
    }
  }
}
