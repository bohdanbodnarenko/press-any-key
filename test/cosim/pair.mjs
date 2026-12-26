import assert from 'node:assert/strict';
import { Emu } from '../../src/emu.js';
import { decode } from '../../src/decode.js';
import { disasm } from '../../src/isa.js';

const viewBuffer = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const address = (n) => '0x' + (n >>> 0).toString(16).padStart(8, '0');
const first = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return { ix: i, emu: a[i], gate: b[i] };
};

export function image(source) {
  const mem = new Uint8Array(0x20000);
  mem.set(source);
  return mem;
}

export class Pair {
  constructor(target, source = new Uint8Array(0x20000)) {
    this.gate = target.create(source.slice());
    this.emu = new Emu(source.slice());
    this.steps = 0;
    this.refresh();
    this.check('power-on');
  }

  refresh() {
    this.emuMem = viewBuffer(this.emu.mem);
    this.gateMem = viewBuffer(this.gate.getArch().mem);
    this.emuScreen = viewBuffer(this.emu.vram);
    this.gateScreen = viewBuffer(this.gate.vram);
  }

  setArch(arch) {
    this.before = null;
    this.emu.setArch({ ...arch, mem: arch.mem.slice() });
    this.gate.setArch({ ...arch, mem: arch.mem.slice() });
    this.refresh();
    this.check('after initial state');
  }

  setKey(code) {
    this.emu.kbd = code;
    this.gate.setKey(code);
  }

  transfer(direction) {
    const [from, to] = direction === 'emu to gates' ? [this.emu, this.gate] : [this.gate, this.emu];
    const arch = from.getArch();
    const dirtyMem = arch.mem.slice();
    dirtyMem[0x10000] ^= 0xff;
    const dirtyRegisters = arch.x.map((value, i) => i === 0 ? 0 : ~value);
    to.setArch({
      pc: (arch.pc ^ 4) >>> 0, cyc: (arch.cyc ^ 1) >>> 0, kbd: arch.kbd ^ 128,
      x: dirtyRegisters, vram: arch.vram.map((value) => value ^ 255), mem: dirtyMem,
    });
    this.before = null;
    to.setArch(arch);
    assert.equal(to.getArch().mem, arch.mem, direction + ' memory identity');
    assert.deepEqual(to.getArch(), arch, direction + ' state');
    // Independent copies let subsequent comparison detect a missing or spurious RAM write.
    to.setArch({ ...arch, mem: arch.mem.slice() });
    this.refresh();
    this.check(direction);
  }

  check(context, cycles) {
    const { emu, gate } = this;
    const diff = emu.pc !== gate.pc ? { field: 'pc', emu: address(emu.pc), gate: address(gate.pc) }
      : emu.cyc !== gate.cyc ? { field: 'cyc', emu: emu.cyc, gate: gate.cyc }
      : emu.kbd !== gate.kbd ? { field: 'kbd', emu: emu.kbd, gate: gate.kbd }
      : cycles && cycles[0] !== cycles[1] ? { field: 'elapsed', emu: cycles[0], gate: cycles[1] }
      : this.diffArrays();
    if (diff) this.fail(context, diff);
  }

  diffArrays() {
    const { emu, gate } = this;
    const registers = first(emu.x, gate.x);
    if (registers) return { field: 'registers', ...registers };
    if (!this.emuMem.equals(this.gateMem)) return { field: 'mem', ...first(this.emuMem, this.gateMem) };
    if (!this.emuScreen.equals(this.gateScreen)) return { field: 'vram', ...first(this.emuScreen, this.gateScreen) };
  }

  fail(context, diff) {
    const [pc, cyc, kbd, word, x, access, data] = this.before ?? [];
    const replay = x ? {
      pc: address(pc), cyc, kbd, word: address(word), assembly: disasm(word, pc),
      registers: Object.fromEntries(x.map((v, i) => [i, v]).filter(([, v]) => v)),
      dataAddress: access === null ? null : address(access), dataWord: access === null ? null : address(data),
    } : undefined;
    const error = new Error(JSON.stringify({ context, step: this.steps + 1, diff, replay }));
    error.difference = diff;
    error.replay = replay;
    throw error;
  }

  step(context) {
    const { emu, gate } = this;
    const pc = emu.pc;
    const cyc = emu.cyc;
    const kbd = emu.kbd;
    const region = pc & 0x30000;
    const word = region < 0x20000 ? emu.view.getUint32(pc & 0x1fffc, true)
      : region === 0x20000 ? 0 : pc & 4 ? (cyc + 1) >>> 0 : kbd;
    const info = decode(word);
    const access = info.width ? (emu.x[info.rs1] + info.imm) >>> 0 : null;
    const data = access === null ? 0 : (access & 0x20000)
      ? this.emuScreen.readUInt32LE(access & 0x3fc)
      : emu.view.getUint32(access & 0x1fffc, true);
    this.before = [pc, cyc, kbd, word, [...emu.x], access, data];
    let actual;
    try {
      actual = gate.stepInstr();
    } catch (error) {
      this.fail(context, { field: 'gate phase', message: error.message });
    }
    const expected = emu.step();
    this.check(context, [expected, actual]);
    this.steps++;
    return word;
  }
}
