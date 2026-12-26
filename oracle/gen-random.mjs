import { assemble } from "./asm.mjs";
import { create } from "./rv32i-ref.mjs";

export function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (value ^ (value >>> 14)) >>> 0;
  };
}

export function generate(seed, { rv32e = false } = {}) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError("Expected an unsigned 32-bit seed");
  }
  const random = makeRandom(seed);
  const pick = (limit) => random() % limit;
  const reg = () => "x" + (4 + pick(rv32e ? 12 : 28));
  const regOps = ["add", "sub", "sll", "slt", "sltu", "xor", "srl", "sra", "or", "and"];
  const immOps = ["addi", "slli", "slti", "sltiu", "xori", "srli", "srai", "ori", "andi"];
  const loadOps = [["lb", 1], ["lh", 2], ["lw", 4], ["lbu", 1], ["lhu", 2]];
  const storeOps = [["sb", 1], ["sh", 2], ["sw", 4]];
  const branchOps = ["beq", "bne", "blt", "bge", "bltu", "bgeu"];
  const memorySize = 1216;
  const lines = ["addi x1, x0, 1024", "auipc x4, 0", "lui x5, " + pick(0x100000), "fence rw, rw"];
  for (let i = 4; i < (rv32e ? 16 : 32); i++) lines.push("li x" + i + ", " + random());

  const emitReg = (name) => lines.push(name + " " + [reg(), reg(), reg()].join(", "));
  const emitImm = (name) => {
    const immediate = ["slli", "srli", "srai"].includes(name) ? pick(32) : pick(4096) - 2048;
    lines.push(name + " " + [reg(), reg(), immediate].join(", "));
  };
  const emitMemory = ([name, width]) => lines.push(name + " " + reg() + ", " + (pick(192 / width) * width) + "(x1)");
  regOps.forEach(emitReg);
  immOps.forEach(emitImm);
  storeOps.forEach(emitMemory);
  loadOps.forEach(emitMemory);
  // Each branch skips at most one ALU instruction and always rejoins the next block.
  branchOps.forEach((name, index) => {
    const a = reg();
    const b = pick(2) ? a : reg();
    lines.push(name + " " + [a, b, "join" + index].join(", "));
    emitReg(regOps[pick(regOps.length)]);
    lines.push("join" + index + ":");
  });
  for (let i = 0; i < 24; i++) {
    const group = pick(4);
    if (group === 0) emitReg(regOps[pick(regOps.length)]);
    if (group === 1) emitImm(immOps[pick(immOps.length)]);
    if (group === 2) emitMemory(loadOps[pick(loadOps.length)]);
    if (group === 3) emitMemory(storeOps[pick(storeOps.length)]);
  }

  lines.push(
    "addi x2, zero, " + (pick(4) + 1),
    "loop: addi x2, x2, -1",
    "bnez x2, loop",
    "jal x3, subroutine",
    "j " + (seed % 2 ? "system_break" : "system_call"),
    "system_call: ecall",
    "system_break: ebreak",
    "subroutine: addi x3, x3, 1",
    "jalr zero, x3, 0",
    ".org 1024",
    ".word " + Array.from({ length: 48 }, () => random()).join(", "),
  );

  const source = lines.join("\n") + "\n";
  const { image, labels } = assemble(source);
  const maxSteps = labels.subroutine / 4 + 2 + 6;
  return { seed, source, image, entry: 0, memorySize, rv32e, maxSteps };
}

export function withExpectedTrace(program) {
  const reference = create({ memorySize: program.memorySize, rv32e: program.rv32e });
  reference.reset(program.image, program.entry);
  const trace = [];
  for (let i = 0; i < program.maxSteps; i++) {
    const item = reference.step();
    trace.push(item);
    if (item.trap) {
      const expected = program.seed % 2 ? "breakpoint" : "ecall";
      if (item.trap.cause !== expected) throw new Error("Unexpected random-program trap " + JSON.stringify(item));
      return { ...program, trace };
    }
  }
  throw new Error("Random program exceeded its step bound");
}

if (import.meta.main) {
  const [seed = "1", ...flags] = process.argv.slice(2);
  if (flags.some((flag) => flag !== "--rv32e")) throw new Error("Usage: node gen-random.mjs [seed] [--rv32e]");
  const result = withExpectedTrace(generate(Number(seed), { rv32e: flags.includes("--rv32e") }));
  process.stdout.write(JSON.stringify({ ...result, image: [...result.image] }, null, 2) + "\n");
}
