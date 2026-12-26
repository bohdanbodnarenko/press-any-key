import { assemble } from "../asm.mjs";
import { create } from "../rv32i-ref.mjs";
import { directedPrograms } from "./directed.mjs";
import { prepare, sameTrace, stateDifference } from "../compare.mjs";

function equal(actual, expected, name) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(name + "\nExpected " + JSON.stringify(expected) + "\nReceived " + JSON.stringify(actual));
  }
}

export function checkDirected() {
  const programs = directedPrograms();
  for (const program of programs) {
    const { machine, requests, traps } = prepare(program, create);
    const before = machine.getState();
    const actual = machine.step();
    const expected = {
      pc: program.entry,
      instruction: program.entry % 4 || program.entry + 4 > program.memorySize ? null :
        new DataView(program.image.buffer).getUint32(program.entry, true),
      rd: null, value: null, memAddress: null, memSize: null, memValue: null,
      nextPc: program.entry + 4, trap: null, ...program.expected,
    };
    const name = program.name + "\n" + program.specification;
    if (!sameTrace(actual, expected)) equal(actual, expected, name);
    const callbacks = (program.hooks ?? []).map(({ type, args }) => ({ type, args }));
    equal(requests, callbacks, name + " (load/store callbacks)");
    const expectedTraps = expected.trap ? [{ trap: expected.trap, trace: expected }] : [];
    equal(traps, expectedTraps, name + " (trap callbacks)");

    before.pc = expected.nextPc;
    if (expected.rd !== null) before.registers[expected.rd] = expected.value;
    if (program.expectedBytes) {
      const [address, ...bytes] = program.expectedBytes;
      before.memory.set(bytes, address);
    }
    equal(stateDifference(before, machine.getState()), null, name + " (architectural state)");
  }
  return programs.length;
}

export function checkAssembler() {
  const words = (source) => {
    const { image } = assemble(source);
    const view = new DataView(image.buffer);
    return Array.from({ length: image.length / 4 }, (_, i) => view.getUint32(4 * i, true));
  };
  const encodings = [
    ["lui a0, 0x80000", [0x80000537], "U-immediate occupies bits 31–12"],
    ["auipc t0, 1", [0x00001297], "AUIPC uses the U format with opcode 0x17"],
    ["jal x1, -4", [0xffdff0ef], "J-immediate order is imm[20|10:1|11|19:12]"],
    ["beq x1, x2, -4", [0xfe208ee3], "B-immediate order is imm[12|10:5|4:1|11]"],
    ["sw x2, -2048(x1)", [0x8020a023], "S-immediate splits between bits 31–25 and 11–7"],
    ["lw gp, -2048(ra)", [0x8000a183], "I-immediate occupies bits 31–20"],
    ["srai a0, a0, 31", [0x41f55513], "SRAI function high bits are 0100000"],
    ["sub gp, ra, sp", [0x402081b3], "SUB encodes funct7=0100000 and funct3=000"],
    ["fence ir, ow", [0x0a50000f], "FENCE positions I/O/R/W in predecessor and successor fields"],
    ["fence.tso", [0x8330000f], "FENCE.TSO encodes fm=1000 and pred=succ=RW"],
    ["ecall\nebreak", [0x00000073, 0x00100073], "SYSTEM immediate distinguishes ECALL from EBREAK"],
    ["li a0, 0xfffff800", [0x80000513], "Signed 12-bit LI uses ADDI from x0"],
    ["li a0, 0x12345800", [0x12346537, 0x80050513], "LUI upper part rounds up for negative ADDI low part"],
    ["zeroes: nop\nla fp, zeroes", [0x00000013, 0x00000417, 0xffc40413], "LA adds the PC-relative delta to the AUIPC PC"],
    ["call later\nnop\nlater: ret", [0x00000097, 0x00c080e7, 0x00000013, 0x00008067], "CALL's AUIPC/JALR writes the return address to ra"],
    ["tail 8\nmv a0,a1\nnot a0,a0\nneg a0,a0\njr a0", [0x00000317, 0x00830067, 0x00058513, 0xfff54513, 0x40a00533, 0x00050067],
      "Tail calls discard the link; MV, NOT, NEG, and JR expand to ordinary integer instructions"],
    ["target: j target\nbeqz a0,target\nbnez a0,target", [0x0000006f, 0xfe050ee3, 0xfe051ce3], "Zero-register pseudo operands and relative labels"],
    ["jalr a0, 4(sp)", [0x00410567], "JALR uses an I-immediate and a base register"],
    ["li a0, 0x80000000", [0x80000537, 0x00050513], "LI handles the minimum signed XLEN value"],
  ];
  for (const [source, expected, intent] of encodings) equal(words(source), expected, source + "\n" + intent);

  const data = assemble(".byte 'A', '\\n', -1\n.ascii \"B,#;\", \"\\x43\"\n.align 2\n.org 12\n.word end + 1, -1\nend:");
  equal([...data.image], [65, 10, 255, 66, 44, 35, 59, 67, 0, 0, 0, 0, 21, 0, 0, 0, 255, 255, 255, 255],
    "Directives, string escapes, holes, label expressions, and little-endian data");
  equal(data.labels, { end: 20 }, "Labels record byte addresses");
  const errors = [
    ["nop\naddi x3, x1, 2048", /^Line 2: Immediate/],
    ["nop\nx: x: nop", /^Line 2: Duplicate label/],
    ["nop\nj missing", /^Line 2: Unknown label/],
    ["nop\n.ascii \"missing", /^Line 2: Unterminated/],
    ["nop\n.org 1", /^Line 2: .org address/],
    [".byte 1\naddi x0, x0, 0", /^Line 2: Instruction address/],
    ["nop\nslli x0, x0, 32", /^Line 2: Shift amount/],
    ["nop\nbeq x0, x0, 3", /^Line 2: Control-flow offset/],
    ["nop\nadd x32, x0, x0", /^Line 2: Unknown register/],
    ["nop\nadd x0, x0, ", /^Line 2: Missing operand/],
    ["nop\nfence ww,r", /^Line 2: Invalid fence set/],
  ];
  for (const [source, expected] of errors) {
    let error;
    try {
      assemble(source);
    } catch (caught) {
      error = caught;
    }
    if (!error || !expected.test(error.message)) throw new Error("Wrong diagnostic for " + source + ": " + error);
  }
  return encodings.length + errors.length + 2;
}

export function checkMachineInterface() {
  const a = create({ memorySize: 8, rv32e: true });
  const b = create({ memorySize: 8, rv32e: true });
  const { image } = assemble("addi a0, zero, 1\necall");
  a.reset(image);
  image.fill(0);
  equal(a.step().value, 1, "Reset copies the caller's image");
  equal(b.getState().pc, 0, "Machines have independent state");
  equal([...b.getState().memory], Array(8).fill(0), "Machines have independent RAM");

  const saved = a.getState();
  a.reset();
  equal(a.getState().registers[10], 0, "Reset clears registers");
  equal([...a.getState().memory], Array(8).fill(0), "Reset clears all RAM");
  b.setState(saved);
  saved.registers[10] = 0;
  saved.memory.fill(0);
  equal(b.getState().registers[10], 1, "SetState copies the caller's registers");
  equal(b.step().trap, { cause: "ecall", tval: 0 }, "SetState restores PC and copies RAM");
  equal(b.step().trap, { cause: "ecall", tval: 0 }, "A trap leaves the PC at the faulting instruction");
  const snapshot = b.getState();
  snapshot.registers[10] = 0;
  equal(b.getState().registers[10], 1, "GetState returns a detached copy");
  return 9;
}
