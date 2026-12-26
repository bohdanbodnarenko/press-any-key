// Lantern at instruction level. Clock counts follow the F, X, M and T states in SPEC.md 2.4.
import { decodeControls } from './decode.js';
import { rd, rs1, rs2 } from './isa.js';

const ROM_RAM_BYTES = 0x20000;
const VRAM_BYTES = 1024;
const MAX_CHUNK = 0x10000000;

function memoryView(mem) {
  if (!(mem instanceof Uint8Array) || mem.length !== ROM_RAM_BYTES) {
    throw new Error('Emu needs a Uint8Array of 0x20000 bytes');
  }
  return new DataView(mem.buffer, mem.byteOffset, mem.byteLength);
}

function alu(a, b, controls) {
  switch (controls.aluF3) {
    case 0: return controls.sub ? a - b : a + b;
    case 1: return a << b;
    case 2: return Number(a < b);
    case 3: return Number((a >>> 0) < (b >>> 0));
    case 4: return a ^ b;
    case 5: return controls.arith ? a >> b : a >>> b;
    case 6: return a | b;
    default: return a & b;
  }
}

function readWord(view, addr, kbd, cyc) {
  if ((addr & 0x20000) === 0) return view.getInt32(addr & 0x1fffc, true);
  if ((addr & 0x10000) === 0) return 0;
  return addr & 4 ? cyc | 0 : kbd;
}

function loadData(word, addr, width, unsigned) {
  if (width === 4) return word;
  const shift = 32 - 8 * width;
  const lane = (addr & (4 - width)) << 3;
  const bits = (word >>> lane) << shift;
  return unsigned ? bits >>> shift : bits >> shift;
}

/** Is this instruction word a load from the keyboard port? */
export function readsKeyboard(word, x) {
  if ((word & 0x7f) !== 0x03) return false;
  const addr = (x[(word >>> 15) & 31] + (word >> 20)) >>> 0;
  return ((addr >>> 16) & 3) === 3 && (addr & 4) === 0;
}

/** Run a program from its start to the first time it looks at the keyboard. */
export function runToKeyboard(emu, step = () => emu.step()) {
  for (let n = 0; n < 50000 && !readsKeyboard(emu.view.getInt32(emu.pc & 0x1fffc, true), emu.x); n++) step();
}

export class Emu {
  constructor(mem) {
    this.view = memoryView(mem);
    this.mem = mem;
    this.pc = 0;
    this.x = new Int32Array(32);
    this.cyc = 0;
    this.kbd = 0;
    this.vram = new Uint8Array(VRAM_BYTES);
    this.vramGen = 0;
  }

  // Restore power-on state while keeping the ROM image.
  reset() {
    this.pc = 0;
    this.x.fill(0);
    this.cyc = 0;
    this.kbd = 0;
    this.mem.fill(0, 0x10000);
    this.vram.fill(0);
    this.vramGen++;
  }

  getArch() {
    return {
      pc: this.pc,
      x: this.x.slice(),
      cyc: this.cyc,
      vram: this.vram.slice(),
      kbd: this.kbd & 255,
      mem: this.mem,
    };
  }

  setArch(s) {
    if (s.mem !== undefined && s.mem !== this.mem) {
      this.view = memoryView(s.mem);
      this.mem = s.mem;
    }
    this.pc = (s.pc & ~3) >>> 0;
    this.x.set(s.x);
    this.x[0] = 0;
    this.cyc = s.cyc >>> 0;
    this.vram.set(s.vram);
    this.vramGen++;
    this.kbd = s.kbd & 255;
  }

  // One instruction. Returns its cycle count, 2 or 3.
  step() {
    return this.execute(1);
  }

  // Run n instructions and return elapsed cycles without wrapping at 32 bits.
  run(n) {
    let left = Math.floor(n);
    if (!Number.isSafeInteger(left)) throw new RangeError('instruction count must be a finite safe integer');
    let cycles = 0;
    while (left > 0) {
      const chunk = Math.min(left, MAX_CHUNK);
      cycles += this.execute(chunk);
      left -= chunk;
    }
    return cycles;
  }

  execute(n) {
    const x = this.x;
    const view = this.view;
    const kbd = this.kbd & 255;
    let cyc = this.cyc | 0;
    let pc = this.pc & ~3;
    let elapsed = 0;
    x[0] = 0;

    for (let i = 0; i < n; i++) {
      // F sees the next counter value on the phi1 copy. M sees start + 3.
      const word = readWord(view, pc, kbd, cyc + 1);
      const d = decodeControls(word);
      let next = (pc + 4) | 0;
      if (d.kind !== 'NOP') {
        const a = d.a === 'rs1' ? x[rs1(word)] : d.a === 'pc' ? pc : 0;
        const immediate = d.immediate ? d.immediate(word) : 0;
        const b = d.b === 'rs2' ? x[rs2(word)] : immediate;
        let result;
        switch (d.kind) {
          case 'JAL':
          case 'JALR':
            result = next;
            next = (a + b) & ~3;
            break;
          case 'BRANCH': {
            const condition = d.branchTest === 'eq' ? a === b
              : d.branchTest === 'lt' ? a < b : (a >>> 0) < (b >>> 0);
            if (condition !== d.branchInvert) next = (pc + immediate) & ~3;
            break;
          }
          case 'LOAD': {
            const addr = (a + b) | 0;
            const data = readWord(view, addr, kbd, cyc + d.cycles);
            result = loadData(data, addr, d.width, d.unsignedLoad);
            break;
          }
          case 'STORE':
            this.store((a + b) | 0, x[rs2(word)], d.width);
            break;
          default:
            result = alu(a, b, d);
        }
        const dest = rd(word);
        if (d.write && dest) x[dest] = result;
      }
      pc = next;
      cyc = (cyc + d.cycles) | 0;
      elapsed += d.cycles;
    }

    this.pc = pc >>> 0;
    this.cyc = cyc >>> 0;
    return elapsed;
  }

  store(addr, value, width) {
    const region = addr & 0x30000;
    if (region !== 0x10000 && region !== 0x20000) return;
    const mask = region === 0x10000 ? 0x1ffff : 0x3ff;
    const data = region === 0x10000 ? this.mem : this.vram;
    const base = addr & mask & -width;
    for (let lane = 0; lane < width; lane++) data[base + lane] = value >>> (8 * lane);
    if (region === 0x20000) this.vramGen++;
  }
}
