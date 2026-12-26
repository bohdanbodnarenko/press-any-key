import { create } from '../../oracle/rv32i-ref.mjs';

function readWord(mem, address, kbd, cycle) {
  switch ((address >>> 16) & 3) {
    case 0:
    case 1: {
      const at = address & 0x1fffc;
      return (mem[at] | mem[at + 1] << 8 | mem[at + 2] << 16 | mem[at + 3] << 24) >>> 0;
    }
    case 2: return 0;
    default: return address & 4 ? cycle >>> 0 : kbd;
  }
}

export class OracleAdapter {
  constructor(mem) {
    this.mem = mem;
    this.pc = 0;
    this.x = new Int32Array(32);
    this.vram = new Uint8Array(1024);
    this.cyc = 0;
    this.kbd = 0;
    this.input = { pc: 0, memory: new Uint8Array(4), registers: new Uint32Array(32) };
    this.fetch = new DataView(this.input.memory.buffer);
    this.oracle = create({
      memorySize: 4,
      onLoad: address => readWord(this.mem, address, this.kbd, this.cyc + 3) >>> ((address & 3) * 8),
      onStore: (address, size, value) => {
        const region = (address >>> 16) & 3;
        if (region === 1 || region === 2) {
          const output = region === 1 ? this.mem : this.vram;
          const index = address & (region === 1 ? 0x1ffff : 0x3ff);
          for (let byte = 0; byte < size; byte++) output[index + byte] = value >>> (8 * byte);
        }
        return true;
      },
    });
  }

  setArch(state) {
    this.pc = state.pc >>> 0;
    this.cyc = state.cyc >>> 0;
    this.x.set(state.x);
    this.x[0] = 0;
    this.vram.set(state.vram);
    this.kbd = state.kbd & 255;
  }

  step() {
    const pc = this.pc;
    const raw = readWord(this.mem, pc, this.kbd, this.cyc + 1);
    const op = raw & 127;
    const f3 = (raw >>> 12) & 7;
    const b30 = raw & 0x40000000;
    const inputs = this.input.registers;
    inputs.set(this.x);
    let cycles = 2;
    let w = raw;
    // Canonicalize Lantern's reserved fields and alignment for the strict
    // reference. Instruction semantics still execute in rv32i-ref.mjs.
    switch (op) {
      case 0x17:
      case 0x37:
        break;
      case 0x13:
        if (f3 === 1 || f3 === 5) w = (w & 0x01ffffff) | (f3 === 5 ? b30 : 0);
        break;
      case 0x33:
        w = (w & 0x01ffffff) | (f3 === 0 || f3 === 5 ? b30 : 0);
        break;
      case 0x67:
        w &= ~0x7000;
        break;
      case 0x6f:
        w &= ~(1 << 21);
        break;
      case 0x63:
        cycles++;
        w &= ~0x100;
        if (f3 < 4) w &= ~0x2000;
        break;
      case 0x03:
      case 0x23: {
        cycles++;
        const size = f3 & 2 ? 4 : 1 << (f3 & 1);
        const code = size === 4 ? 2 : (f3 & 1) | (op === 0x03 ? f3 & 4 : 0);
        const base = inputs[(raw >>> 15) & 31];
        const imm = op === 0x03 ? raw >> 20 : ((raw >> 25) << 5) | ((raw >>> 7) & 31);
        const pad = (base + imm) & (size - 1);
        const scratch = ((raw >>> 20) & 31) === 31 ? 30 : 31;
        inputs[scratch] = base - pad;
        w = (raw & ~0xff000) | (code << 12) | (scratch << 15);
        break;
      }
      default:
        w = 0x0000000f; // Lantern retires all other opcode classes as NOP.
    }
    this.fetch.setUint32(0, w, true);
    this.oracle.setState(this.input);
    const trace = this.oracle.step();
    if (trace.trap) {
      // Only an absolute JALR target can still have bit 1 set.
      if (op !== 0x67 || trace.trap.cause !== 'instruction-address-misaligned') {
        throw new Error(`Unexpected oracle trap ${JSON.stringify(trace)} for ${raw.toString(16)}`);
      }
      const rd = (raw >>> 7) & 31;
      if (rd) this.x[rd] = pc + 4;
      this.pc = (trace.trap.tval & ~3) >>> 0;
    } else {
      this.pc = op === 0x67 ? trace.nextPc : (pc + trace.nextPc) >>> 0;
      if (trace.rd !== null) {
        const value = op === 0x6f || op === 0x67 ? pc + 4
          : op === 0x17 ? pc + trace.value : trace.value;
        this.x[trace.rd] = value;
      }
    }
    this.cyc = (this.cyc + cycles) >>> 0;
    return cycles;
  }
}
