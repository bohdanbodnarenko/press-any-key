import { assemble } from "../asm.mjs";

const cases = [];
const add = (name, specification, source, options) => cases.push({ name, specification, source, ...options });
const instruction = (source, specification, value, options = {}) =>
  add(source + (options.tag ? " (" + options.tag + ")" : ""), specification, source, {
    ...options, expected: { rd: 3, value: value >>> 0, ...options.expected },
  });
const trap = (source, specification, cause, tval, options = {}) =>
  add(source, specification, source, { ...options, expected: {
    nextPc: options.entry ?? 0, trap: { cause, tval }, ...options.expected,
  } });

const upper = "RV32I Integer Computational Instructions: LUI puts the U-immediate in the upper 20 bits and fills the low 12 bits with zeros.";
const pcUpper = "RV32I Integer Computational Instructions: AUIPC forms a 32-bit offset from the U-immediate, adds it to the address of the AUIPC instruction, and writes the result.";
const signedI = "RV32I Integer Computational Instructions: ADDI adds the sign-extended 12-bit immediate to rs1 and writes the low XLEN bits, ignoring overflow.";
const signedBranch = "RV32I Conditional Branches: The sign-extended B-immediate is added to the address of the branch to form the target.";
const jump = "RV32I Unconditional Jumps: JAL adds the signed J-immediate to the instruction address and writes pc+4 to rd.";
const jumpRegister = "RV32I Unconditional Jumps: JALR adds the sign-extended I-immediate to rs1, sets the least-significant bit to zero, and writes pc+4 to rd.";
const alignBranch = "RV32I Conditional Branches: An instruction-address-misaligned exception occurs for a taken branch to an address that is not four-byte aligned.";
const alignJump = "RV32I Unconditional Jumps: JAL and JALR raise an instruction-address-misaligned exception if the target is not four-byte aligned.";
const widthLoad = "RV32I Load and Store Instructions: LB/LH sign-extend, LBU/LHU zero-extend, and LW transfers 32 bits.";
const widthStore = "RV32I Load and Store Instructions: SB, SH, and SW store the low 8, 16, and 32 bits of rs2 respectively.";
const access = "RV32I Load and Store Instructions: The EEI defines the legal address space and which portions support loads and stores.";
const alignData = "RV32I Load and Store Instructions: The EEI defines the behavior of loads and stores whose effective address is not naturally aligned.";
const x0 = "RV32I Programmers’ Model: Register x0 is hardwired with all bits equal to zero.";
const e = "RV32E: Encodings specifying registers x16 through x31 are reserved.";
const encoding = "RV32I Base Instruction Formats: Behavior on decoding a reserved instruction is unspecified. This oracle reports illegal-instruction.";
const fence = "RV32I Memory Ordering Instructions: FENCE orders predecessor and successor operations as observed by other harts and external devices. This single-hart model needs no additional ordering.";
const fenceReserved = "RV32I Memory Ordering Instructions: Base implementations ignore the reserved rs1 and rd fields and treat reserved mode and set combinations as normal fences.";
const loadZero = "RV32I Load and Store Instructions: Loads with x0 as destination still raise exceptions and have other side effects.";
const here = (entry, text) => ".org " + entry + "\n" + text;

instruction("lui x3, 0x80001", upper, 0x80001000);
instruction(here(4, "auipc x3, 0xfffff"), pcUpper, 0xfffff004, { entry: 4 });
instruction("addi x3, x1, -2048", signedI, 0xfffff800);
instruction("addi x3, x1, 1", signedI, 0, { regs: { 1: 0xffffffff } });
instruction("addi x3, x1, 2047", signedI, 2047);
add("write discarded and x0 reads zero", x0, "addi zero, x1, 99", { regs: { 0: 999, 1: 15 }, expected: {} });
instruction("addi x3, zero, 1", x0, 1, { regs: { 0: 999 } });
instruction("slti x3, x1, 0", "RV32I Integer Computational Instructions: SLTI sets rd to 1 if rs1 is less than the sign-extended immediate in a signed comparison.", 1, { regs: { 1: 0x80000000 } });
instruction("sltiu x3, x1, -1", "RV32I Integer Computational Instructions: SLTIU sign-extends its immediate before comparing both operands as unsigned values.", 1, { regs: { 1: 0xfffffffe } });
instruction("sltiu x3, x1, -1", "RV32I Integer Computational Instructions: SLTIU tests strictly less than after sign-extension and unsigned interpretation.", 0, { tag: "equal", regs: { 1: 0xffffffff } });

for (const [name, immediate, value] of [["xori", -1, 0x76543210], ["ori", -2048, 0xfffffdef], ["andi", -2048, 0x89abc800]]) {
  instruction(name + " x3, x1, " + immediate,
    "RV32I Integer Computational Instructions: ANDI, ORI, and XORI combine rs1 bitwise with the sign-extended 12-bit immediate.",
    value, { regs: { 1: 0x89abcdef } });
}

for (const [name, input, shifted] of [["sll", 0x80000001, 0x80000000], ["srl", 0x80000001, 1], ["sra", 0x80000001, 0xffffffff]]) {
  for (const count of [0, 31]) {
    const fill = name === "sra" ? "right arithmetic fills with the sign bit" : "logical shifts fill with zero";
    instruction(name + "i x3, x1, " + count,
      "RV32I Integer Computational Instructions: Constant shifts encode the amount in the low five bits of the I-immediate, and " + fill + ".",
      count ? shifted : input, { regs: { 1: input } });
    instruction(name + " x3, x1, x2",
      "RV32I Integer Computational Instructions: Register shifts use the low five bits of rs2, and " + fill + ".",
      count ? shifted : input, { tag: "low five bits are " + count, regs: { 1: input, 2: 0xffffffe0 + count } });
  }
}

for (const [name, a, b, value, rule] of [
  ["add", 0xffffffff, 2, 1, "ADD ignores overflow and writes the low XLEN bits of the sum."],
  ["sub", 0, 1, 0xffffffff, "SUB subtracts rs2 from rs1 and writes the low XLEN bits."],
  ["slt", 0x80000000, 0x7fffffff, 1, "SLT uses a signed less-than comparison."],
  ["slt", 0x7fffffff, 0x80000000, 0, "SLT uses a signed less-than comparison."],
  ["sltu", 0xffffffff, 0, 0, "SLTU uses an unsigned less-than comparison."],
  ["sltu", 0, 0xffffffff, 1, "SLTU uses an unsigned less-than comparison."],
  ["xor", 0xf0f0, 0xff00, 0x0ff0, "XOR performs a bitwise exclusive OR."],
  ["or", 0xf0f0, 0xff00, 0xfff0, "OR performs a bitwise inclusive OR."],
  ["and", 0xf0f0, 0xff00, 0xf000, "AND performs a bitwise AND."],
]) {
  instruction(name + " x3, x1, x2", "RV32I Integer Computational Instructions: " + rule, value,
    { tag: a.toString(16) + " and " + b.toString(16), regs: { 1: a, 2: b } });
}

for (const [name, yesA, yesB, noA, noB, rule] of [
  ["beq", 0xffffffff, 0xffffffff, 0xffffffff, 0, "takes the branch if rs1 and rs2 are equal"],
  ["bne", 0, 0xffffffff, 0, 0, "takes the branch if rs1 and rs2 are unequal"],
  ["blt", 0x80000000, 0x7fffffff, 0x7fffffff, 0x80000000, "uses signed less-than"],
  ["bge", 0x80000000, 0x80000000, 0x80000000, 0x7fffffff, "uses signed greater-than or equal"],
  ["bltu", 0, 0xffffffff, 0xffffffff, 0, "uses unsigned less-than"],
  ["bgeu", 0xffffffff, 0, 0, 0xffffffff, "uses unsigned greater-than or equal"],
]) {
  const sentence = "RV32I Conditional Branches: " + name.toUpperCase() + " " + rule + ".";
  add(name + " taken forward", sentence, name + " x1, x2, 8", {
    regs: { 1: yesA, 2: yesB }, expected: { nextPc: 8 },
  });
  add(name + " untaken with misaligned target", sentence + " " + alignBranch, name + " x1, x2, 2", {
    regs: { 1: noA, 2: noB }, expected: {},
  });
}
add("branch offset -4096", signedBranch, here(4096, "beq x0, x0, -4096"), { entry: 4096, expected: { nextPc: 0 } });
add("branch offset +4092", signedBranch, "beq x0, x0, 4092", { expected: { nextPc: 4092 } });
trap("beq x0, x0, 2", alignBranch, "instruction-address-misaligned", 2);
instruction("jal x3, 12", jump, 4, { expected: { nextPc: 12 } });
instruction(here(8, "jal x3, -8"), jump, 12, { entry: 8, expected: { nextPc: 0 } });
instruction("jal x3, -1048576", jump, 4, { expected: { nextPc: 0xfff00000 } });
instruction("jal x3, 1048572", jump, 4, { expected: { nextPc: 1048572 } });
add("jal x0", jump + " " + x0, "jal x0, 8", { expected: { nextPc: 8 } });
trap("jal x3, 2", alignJump, "instruction-address-misaligned", 2);
instruction("jalr x3, x3, -1", jumpRegister, 4, { regs: { 3: 18 }, expected: { nextPc: 16 } });
instruction(here(12, "jalr x3, x1, -2048"), jumpRegister, 16,
  { entry: 12, regs: { 1: 2049 }, expected: { nextPc: 0 } });
instruction("jalr x3, x1, 4", jumpRegister, 4, { regs: { 1: 0xfffffffd }, expected: { nextPc: 0 } });
trap("jalr x3, x1, 0", alignJump, "instruction-address-misaligned", 2, { regs: { 1: 3 } });

for (const [name, width, negative, positive] of [
  ["lb", 1, 0xffffff80, 0x7f], ["lbu", 1, 0x80, 0x7f],
  ["lh", 2, 0xffff8001, 0x7f02], ["lhu", 2, 0x8001, 0x7f02],
  ["lw", 4, 0x80030201, 0x7f060504],
]) {
  const bytes = { 1: [0x80, 0x7f], 2: [1, 0x80, 2, 0x7f], 4: [1, 2, 3, 0x80, 4, 5, 6, 0x7f] }[width];
  const data = "\n.org 16\n.byte " + bytes.join(", ");
  instruction(name + " x3, -2048(x1)" + data, widthLoad, negative, { regs: { 1: 2064 } });
  instruction(name + " x3, 0(x1)" + data, widthLoad, positive, { regs: { 1: 16 + width } });
}

for (const [name, bytes, value] of [
  ["sb", [0x78], 0x78], ["sh", [0x78, 0x56], 0x5678], ["sw", [0x78, 0x56, 0x34, 0x92], 0x92345678],
]) {
  add(name + " little-endian with negative offset", widthStore, name + " x2, -2048(x1)", {
    regs: { 1: 2064, 2: 0x92345678 }, memorySize: 32,
    expected: { memAddress: 16, memSize: bytes.length, memValue: value },
    expectedBytes: [16, ...bytes, ...Array(4 - bytes.length).fill(0)],
  });
}
add("store ignores S-immediate bits in rd position in RV32E", e + " " + widthStore, "sb x2, 31(x0)", {
  rv32e: true, regs: { 2: 0x1234 }, expected: { memAddress: 31, memSize: 1, memValue: 0x34 },
  expectedBytes: [31, 0x34],
});
add("store wraps address", widthStore + " RV32I Load and Store Instructions: The effective address is rs1 plus the sign-extended offset. The execution environment uses 32-bit addresses.", "sb x2, 17(x1)", {
  regs: { 1: 0xffffffff, 2: 0x55 }, expected: { memAddress: 16, memSize: 1, memValue: 0x55 },
  expectedBytes: [16, 0x55],
});
trap("lh x3, 1(x0)", alignData, "load-address-misaligned", 1);
trap("lw x3, 2(x0)", alignData, "load-address-misaligned", 2);
trap("sh x2, 1(x0)", alignData, "store-address-misaligned", 1, { regs: { 2: 0xffffffff } });
trap("sw x2, 2(x0)", alignData, "store-address-misaligned", 2, { regs: { 2: 0xffffffff } });
trap("lw x3, 8(x0)", access, "load-access-fault", 8, { memorySize: 10 });
trap("sw x2, 8(x0)", access, "store-access-fault", 8, { memorySize: 10, regs: { 2: 0xffffffff } });
trap("lb x0, -1(x0)", loadZero + " " + access, "load-access-fault", 0xffffffff);
trap("nop", "RV32I Base Instruction Formats: IALIGN is 32 bits in the base ISA.", "instruction-address-misaligned", 2,
  { entry: 2, expected: { instruction: null } });
trap(".byte 0, 0, 0", "The RISC-V memory model gives each hart a byte-addressable address space and lets the execution environment define the mapped memory.", "instruction-access-fault", 0, { memorySize: 3, expected: { instruction: null } });
add("jump to word-aligned address outside RAM completes", jump, "jal x3, 64", { memorySize: 4, expected: { rd: 3, value: 4, nextPc: 64 } });
instruction("lb x3, 0(x1)", widthLoad, 0xffffff80, {
  regs: { 1: 0x10000 }, hooks: [{ type: "load", args: [0x10000, 1], result: 0x180 }],
});
add("load x0 still calls a device", loadZero, "lw x0, 0(x1)", {
  regs: { 1: 0x10000 }, hooks: [{ type: "load", args: [0x10000, 4], result: 0xffffffff }], expected: {},
});
add("device byte store traces only low byte", widthStore, "sb x2, 0(x1)", {
  regs: { 1: 0x10000, 2: 0x1234 }, hooks: [{ type: "store", args: [0x10000, 1, 0x34], result: true }],
  expected: { memAddress: 0x10000, memSize: 1, memValue: 0x34 },
});
instruction("lw x3, 0(x1)\n.org 16\n.word 0x89abcdef", widthLoad, 0x89abcdef, {
  regs: { 1: 16 }, hooks: [{ type: "load", args: [16, 4] }],
});
add("store hook falls through", widthStore, "sh x2, 16(zero)", {
  regs: { 2: 0xabcd }, hooks: [{ type: "store", args: [16, 2, 0xabcd], result: false }],
  expected: { memAddress: 16, memSize: 2, memValue: 0xabcd }, expectedBytes: [16, 0xcd, 0xab],
});
trap("lh x0, 1(x0)", loadZero + " " + alignData, "load-address-misaligned", 1, { hooks: [] });
trap("sh x2, 1(x0)", alignData, "store-address-misaligned", 1, { hooks: [] });

add("FENCE", fence, "fence ir, ow", { expected: {} });
add("FENCE.TSO", fence, "fence.tso", { expected: {} });
add("FENCE ignores reserved fields", fenceReserved, ".word 0xf00f8f8f", { rv32e: true, expected: {} });
trap("ecall", "RV32I Environment Call and Breakpoints: ECALL requests a service from the execution environment.", "ecall", 0);
trap(here(4, "ebreak"), "RV32I Environment Call and Breakpoints: EBREAK transfers control back to a debugging environment.",
  "breakpoint", 4, { entry: 4 });

for (const word of [0, 0xffffffff, 0x02001013, 0x20005013, 0x02000033, 0x40001033,
  0x00007003, 0x00003023, 0x00002063, 0x00001067, 0x0000100f, 0x00200073, 0x000000f3]) {
  trap(".word 0x" + word.toString(16), encoding, "illegal-instruction", word);
}
for (const [source, word] of [
  ["addi x16, zero, 0", 0x00000813], ["addi x3, x31, 0", 0x000f8193],
  ["add x3, x0, x16", 0x010001b3], ["sw x16, 0(x0)", 0x01002023],
  ["beq x16, x0, 4", 0x00080263], ["lui x31, 1", 0x00001fb7],
  ["jal x16, 4", 0x0040086f], ["jalr x3, 0(x16)", 0x000801e7], ["lw x16, 0(x0)", 0x00002803],
]) {
  trap(source, e, "illegal-instruction", word, { rv32e: true });
}
instruction("slli x3, x15, 31", e + " RV32I encodes the shift amount in the immediate field.", 0x80000000,
  { rv32e: true, regs: { 15: 1 } });
instruction("addi x3, x31, 1", "RV32I Programmers’ Model: There are 32 integer registers x0–x31.", 42,
  { regs: { 31: 41 } });

export function directedPrograms() {
  return cases.map((test) => {
    const { image } = assemble(test.source);
    return {
      entry: 0, memorySize: Math.max(image.length, 64), maxSteps: 1, ...test, image,
    };
  });
}
