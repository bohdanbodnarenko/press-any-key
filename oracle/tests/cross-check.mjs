import { create as createReference } from "../rv32i-ref.mjs";
import { create as createCheck } from "../rv32i-check.mjs";
import { makeRandom } from "../gen-random.mjs";
import { sameTrace, stateDifference } from "../compare.mjs";

// Sample the full word space, fixed opcode/function patterns, and loads and
// stores constructed to reach RAM.
const patterns = [
  [0x7f, 0x37], [0x7f, 0x17], [0x7f, 0x6f], [0x707f, 0x67],
  ...[0, 1, 4, 5, 6, 7].map((f) => [0x707f, 0x63 | (f << 12)]),
  ...[0, 1, 2, 4, 5].map((f) => [0x707f, 0x03 | (f << 12)]),
  ...[0, 1, 2].map((f) => [0x707f, 0x23 | (f << 12)]),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((f) => [f === 1 || f === 5 ? 0xfe00707f : 0x707f, 0x13 | (f << 12)]),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((f) => [0xfe00707f, 0x33 | (f << 12)]),
  [0xfe00707f, 0x40000033], [0xfe00707f, 0x40005033], [0xfe00707f, 0x40005013],
  [0x707f, 0xf], [0xffffffff, 0x73], [0xffffffff, 0x100073],
];

export function crossCheck({ seedCount = 100, perSeed = 10000 } = {}) {
  let words = 0;
  let traps = 0;
  const byProfile = { rv32i: 0, rv32e: 0 };
  const sampled = { uniform: 0, pattern: 0, ram: 0 };
  const memorySize = 64;
  for (let seed = 0; seed < seedCount; seed++) {
    const random = makeRandom(seed + 0x1ced0000);
    const rv32e = seed % 2 === 1;
    const options = { memorySize, rv32e };
    const a = createReference(options);
    const b = createCheck(options);
    const state = a.getState();
    const view = new DataView(state.memory.buffer);
    for (let index = 0; index < perSeed; index++) {
      const mode = index % 10;
      state.pc = (random() % 8) * 4;
      let word = random();
      for (let r = 1; r < state.registers.length; r++) {
        state.registers[r] = random() % 2 ? random() : random() % 64;
      }
      for (let offset = 0; offset < memorySize; offset += 4) view.setUint32(offset, random(), true);
      if (mode < 4) {
        sampled.uniform++;
      } else if (mode < 8) {
        sampled.pattern++;
        const [mask, value] = patterns[random() % patterns.length];
        word = (word & ~mask) | value;
      } else {
        sampled.ram++;
        const store = mode === 8;
        const widths = store ? [0, 1, 2] : [0, 1, 2, 4, 5];
        const f = widths[random() % widths.length];
        const width = 1 << (f & 3);
        const addr = (8 + random() % 8) * 4;
        const imm = (random() % 3 - 1) * width;
        const rd = random() % state.registers.length;
        const rs2 = random() % state.registers.length;
        state.registers[1] = addr - imm;
        word = (f << 12) | (1 << 15);
        word |= store ? 0x23 | ((imm & 31) << 7) | (rs2 << 20) | ((imm & 0xfe0) << 20) :
          0x03 | (rd << 7) | ((imm & 0xfff) << 20);
      }
      view.setUint32(state.pc, word, true);
      a.setState(state);
      b.setState(state);
      const reference = a.step();
      const candidate = b.step();
      const difference = stateDifference(a.getState(), b.getState());
      if (!sameTrace(candidate, reference) || difference) {
        throw new Error(JSON.stringify({
          seed, prngSeed: seed + 0x1ced0000, index, word: word >>> 0, rv32e,
          before: { pc: state.pc, registers: [...state.registers], memory: [...state.memory] },
          reference, candidate, difference,
        }, null, 2));
      }
      words++;
      byProfile[rv32e ? "rv32e" : "rv32i"]++;
      if (reference.trap) traps++;
    }
  }
  return { words, seeds: seedCount, traps, retired: words - traps, byProfile, sampled };
}
