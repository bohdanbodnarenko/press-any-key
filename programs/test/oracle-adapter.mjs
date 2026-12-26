import { create } from '../../oracle/rv32i-ref.mjs';

// Adapter for these ROMs. Fetch stays in ROM and all halfwords and words
// used by the programs are naturally aligned.
export class OracleLantern {
  constructor(image) {
    this.pc = 0;
    this.kbd = 0;
    this.cyc = 0;
    this.x = new Int32Array(32);
    this.vram = new Uint8Array(1024);
    this.mem = new Uint8Array(0x20000);
    this.mem.set(image);
    const ram = new DataView(this.mem.buffer, 0x10000);

    this.cpu = create({
      memorySize: 0x10000,
      onLoad: (addr, size) => {
        const offset = addr & 0xffff;
        switch (addr & 0x30000) {
          case 0:
            if (addr !== offset) throw new Error('This adapter expects ROM reads at canonical addresses');
            return undefined;
          case 0x10000:
            if (size === 1) return ram.getUint8(offset);
            if (size === 2) return ram.getUint16(offset, true);
            return ram.getUint32(offset, true);
          case 0x20000:
            return 0;
          case 0x30000:
            return ((addr & 4) ? this.cyc + 3 : this.kbd) >>> ((addr & 3) * 8);
        }
      },
      onStore: (addr, size, value) => {
        const region = addr & 0x30000;
        if (region === 0x10000) {
          const offset = addr & 0xffff;
          if (size === 1) ram.setUint8(offset, value);
          else if (size === 2) ram.setUint16(offset, value, true);
          else ram.setUint32(offset, value, true);
        } else if (region === 0x20000) {
          const offset = addr & 0x3ff;
          for (let i = 0; i < size; i++) this.vram[offset + i] = value >>> (8 * i);
        }
        return true;
      },
    });
    this.cpu.reset(image);
  }

  step() {
    const step = this.cpu.step();
    if (step.trap) {
      throw new Error(`Oracle trapped at 0x${this.pc.toString(16)}: ${step.trap.cause}`);
    }
    const op = step.instruction & 127;
    const cycles = op === 0x03 || op === 0x23 || op === 0x63 ? 3 : 2;
    this.cyc = (this.cyc + cycles) >>> 0;
    this.pc = step.nextPc;
    if (step.rd !== null) this.x[step.rd] = step.value;
    return cycles;
  }
}
