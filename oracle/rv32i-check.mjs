// Independent execution engine for cross-checking. Match fixed bit patterns,
// then apply the associated operation to extracted fields.
const field = (n, start, count) => (n >>> start) & (2 ** count - 1);
const sext = (n, count) => n >= 2 ** (count - 1) ? n - 2 ** count : n;
const sx32 = (n) => sext(n, 32);
const table = [];
const add = (mask, bits, operands, execute) => table.push({ mask, bits, operands, execute });
const op = (bits, operands, execute) => add(0x7f, bits, operands, execute);
const f3 = (bits, operands, execute) => add(0x707f, bits, operands, execute);

op(0x37, "d", (s) => s.write(field(s.w, 12, 20) * 4096));
op(0x17, "d", (s) => s.write(s.pc + field(s.w, 12, 20) * 4096));
op(0x6f, "d", (s) => {
  const delta = field(s.w, 21, 10) * 2 + field(s.w, 20, 1) * 2048 +
    field(s.w, 12, 8) * 4096 - field(s.w, 31, 1) * 1048576;
  s.jump(s.pc + delta, true);
});
f3(0x67, "da", (s) => s.jump((s.a + s.imm) & 0xfffffffe, true));

const comparisons = [
  (a, b) => a === b, (a, b) => a !== b, null, null,
  (a, b) => sx32(a) < sx32(b), (a, b) => sx32(a) >= sx32(b),
  (a, b) => a < b, (a, b) => a >= b,
];
comparisons.forEach((test, f) => {
  if (test) f3(f * 4096 + 0x63, "ab", (s) => {
    if (!test(s.a, s.b)) return;
    const delta = field(s.w, 8, 4) * 2 + field(s.w, 25, 6) * 32 +
      field(s.w, 7, 1) * 2048 - field(s.w, 31, 1) * 4096;
    s.jump(s.pc + delta);
  });
});

for (const [f, width, signed] of [[0, 1, true], [1, 2, true], [2, 4, false], [4, 1, false], [5, 2, false]]) {
  f3(f * 4096 + 3, "da", (s) => s.load((s.a + s.imm) >>> 0, width, signed));
}
for (const [f, width] of [[0, 1], [1, 2], [2, 4]]) {
  f3(f * 4096 + 0x23, "ab", (s) => {
    const delta = sext(field(s.w, 25, 7) * 32 + s.d, 12);
    s.store((s.a + delta) >>> 0, width, s.b % 2 ** (8 * width));
  });
}

const alu = [
  (a, b) => a + b,
  (a, b) => a << (b % 32),
  (a, b) => +(sx32(a) < sx32(b)),
  (a, b) => +(a < b),
  (a, b) => a ^ b,
  (a, b) => a >>> (b % 32),
  (a, b) => a | b,
  (a, b) => a & b,
];
alu.forEach((operation, f) => {
  const selector = f * 4096;
  add(0xfe00707f, selector + 0x33, "dab", (s) => s.write(operation(s.a, s.b)));
  if (f === 1 || f === 5) {
    add(0xfe00707f, selector + 0x13, "da", (s) => s.write(operation(s.a, s.bIndex)));
  } else {
    f3(selector + 0x13, "da", (s) => s.write(operation(s.a, s.imm >>> 0)));
  }
});
add(0xfe00707f, 0x40000033, "dab", (s) => s.write(s.a - s.b));
add(0xfe00707f, 0x40005033, "dab", (s) => s.write(s.a >> (s.b % 32)));
add(0xfe00707f, 0x40005013, "da", (s) => s.write(s.a >> s.bIndex));
f3(0x0f, "", () => {});
add(-1, 0x73, "", (s) => s.trap("ecall", 0));
add(-1, 0x100073, "", (s) => s.trap("breakpoint", s.pc));

export function create({ memorySize = 65536, rv32e = false, onLoad, onStore, onTrap } = {}) {
  const ram = new Uint8Array(memorySize);
  const view = new DataView(ram.buffer);
  const regs = new Uint32Array(rv32e ? 16 : 32);
  let pc = 0;

  function step() {
    const out = {
      pc, instruction: null, rd: null, value: null,
      memAddress: null, memSize: null, memValue: null, nextPc: pc, trap: null,
    };
    const trap = (cause, tval) => { out.trap = { cause, tval }; };
    if (pc % 4) {
      trap("instruction-address-misaligned", pc);
    } else if (pc + 4 > ram.length) {
      trap("instruction-access-fault", pc);
    } else {
      const w = out.instruction = view.getUint32(pc, true);
      const d = field(w, 7, 5);
      const aIndex = field(w, 15, 5);
      const bIndex = field(w, 20, 5);
      const rule = table.find(({ mask, bits }) => (w & mask) === bits);
      const used = { d, a: aIndex, b: bIndex };
      if (!rule || [...rule.operands].some((key) => used[key] >= regs.length)) {
        trap("illegal-instruction", w);
      } else {
        let target = (pc + 4) >>> 0;
        const write = (value) => {
          if (d) {
            out.rd = d;
            out.value = value >>> 0;
          }
        };
        rule.execute({
          pc, w, d, bIndex, a: regs[aIndex], b: regs[bIndex], imm: sext(w >>> 20, 12), write, trap,
          jump(address, link) {
            target = address >>> 0;
            if (target % 4) trap("instruction-address-misaligned", target);
            else if (link) write(pc + 4);
          },
          load(address, width, signed) {
            if (address % width) return trap("load-address-misaligned", address);
            let data = onLoad?.(address, width);
            if (data === undefined) {
              if (address + width > ram.length) return trap("load-access-fault", address);
              const read = { 1: "getUint8", 2: "getUint16", 4: "getUint32" }[width];
              data = view[read](address, true);
            }
            const bits = width * 8;
            data = (data >>> 0) % 2 ** bits;
            write(signed ? sext(data, bits) : data);
          },
          store(address, width, value) {
            if (address % width) return trap("store-address-misaligned", address);
            if (onStore?.(address, width, value) !== true) {
              if (address + width > ram.length) return trap("store-access-fault", address);
              const writeRam = { 1: "setUint8", 2: "setUint16", 4: "setUint32" }[width];
              view[writeRam](address, value, true);
            }
            out.memAddress = address;
            out.memSize = width;
            out.memValue = value;
          },
        });
        if (!out.trap) {
          if (out.rd !== null) regs[out.rd] = out.value;
          pc = out.nextPc = target;
        }
      }
    }
    if (out.trap) onTrap?.(out.trap, out);
    return out;
  }

  return {
    step,
    reset(image = new Uint8Array(), entry = 0) {
      ram.fill(0);
      ram.set(image);
      regs.fill(0);
      pc = entry;
    },
    getState() {
      return { pc, registers: regs.slice(), memory: ram.slice() };
    },
    setState(state) {
      regs.set(state.registers);
      regs[0] = 0;
      ram.set(state.memory);
      pc = state.pc;
    },
  };
}
