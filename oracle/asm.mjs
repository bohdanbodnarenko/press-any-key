const abi = "zero ra sp gp tp t0 t1 t2 s0 s1 a0 a1 a2 a3 a4 a5 a6 a7 s2 s3 s4 s5 s6 s7 s8 s9 s10 s11 t3 t4 t5 t6".split(" ");
const registers = new Map(abi.map((name, index) => [name, index]));
for (let i = 0; i < 32; i++) registers.set("x" + i, i);
registers.set("fp", 8);

const alu = "add sll slt sltu xor srl or and".split(" ");
const immediate = "addi slli slti sltiu xori srli ori andi".split(" ");
const loads = { lb: 0, lh: 1, lw: 2, lbu: 4, lhu: 5 };
const stores = { sb: 0, sh: 1, sw: 2 };
const branches = { beq: 0, bne: 1, blt: 4, bge: 5, bltu: 6, bgeu: 7 };
const labelPattern = "[A-Za-z_.$][A-Za-z0-9_.$]*";
const labelExpression = new RegExp("^(" + labelPattern + ")(?:\\s*([+-])\\s*(.+))?$");
const labelDefinition = new RegExp("^(" + labelPattern + "):");

function fail(message) {
  throw new Error(message);
}

function arity(args, count) {
  if (args.length !== count) fail("Expected " + count + " operand(s), found " + args.length);
}

function reg(name) {
  const number = registers.get(name.toLowerCase());
  if (number === undefined) fail("Unknown register " + name);
  return number;
}

function quoted(token) {
  const body = token.slice(1, -1);
  const quote = token[0];
  if ((quote !== '"' && quote !== "'") || token.length < 2 || token.at(-1) !== quote) {
    fail("Expected a quoted literal");
  }
  const bytes = [];
  const escapes = { n: 10, r: 13, t: 9, "0": 0, "\\": 92, "'": 39, '"': 34 };
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (char === quote) fail("Unescaped quote");
    if (char !== "\\") {
      bytes.push(range(char.charCodeAt(0), 0, 255, "Character"));
    } else {
      const escape = body[++i];
      if (escape === "x" && /^[0-9a-f]{2}$/i.test(body.slice(i + 1, i + 3))) {
        bytes.push(parseInt(body.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        if (!Object.hasOwn(escapes, escape)) fail("Invalid escape sequence");
        bytes.push(escapes[escape]);
      }
    }
  }
  return bytes;
}

function literal(token) {
  if (token.startsWith("'")) {
    const bytes = quoted(token);
    if (bytes.length !== 1) fail("Character literal must contain one byte");
    return bytes[0];
  }
  if (!/^[+-]?(?:0x[0-9a-f]+|0b[01]+|[0-9]+)$/i.test(token)) return undefined;
  const number = (token[0] === "-" ? -1 : 1) * Number(token.replace(/^[+-]/, ""));
  if (!Number.isSafeInteger(number)) fail("Integer literal is too large");
  return number;
}

function expression(token, labels, relativeTo = 0) {
  const number = literal(token);
  if (number !== undefined) return number;
  const match = labelExpression.exec(token);
  if (!match) fail("Invalid expression " + token);
  const [, name, operator, addend] = match;
  if (!labels.has(name)) fail("Unknown label " + name);
  const delta = addend === undefined ? 0 : literal(addend);
  if (delta === undefined) fail("Expected a literal label addend");
  return labels.get(name) + (operator === "-" ? -delta : delta) - relativeTo;
}

function range(value, low, high, name) {
  if (!Number.isSafeInteger(value) || value < low || value > high) {
    fail(name + " must be in [" + low + ", " + high + "], got " + value);
  }
  return value;
}

function offset(value, bits) {
  range(value, -(2 ** (bits - 1)), 2 ** (bits - 1) - 2, "Control-flow offset");
  if (value % 2) fail("Control-flow offset must be even");
  return value;
}

const iword = (op, f, rd, rs1, imm) => op | rd << 7 | f << 12 | rs1 << 15 | (imm & 4095) << 20;
const uword = (op, rd, imm) => op | rd << 7 | imm << 12;
const rword = (f, rd, rs1, rs2, high = 0) => 0x33 | rd << 7 | f << 12 | rs1 << 15 | rs2 << 20 | high << 25;

function memoryOperand(token) {
  const match = /^(.*?)\(\s*([\w]+)\s*\)$/.exec(token);
  if (!match) fail("Expected offset(register), got " + token);
  return [match[1].trim() || "0", match[2]];
}

function splitLine(line) {
  let quote;
  let rest = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (!quote && (char === "#" || char === ";" || line.slice(i, i + 2) === "//")) break;
    rest += char;
    if (quote && char === "\\") rest += line[++i] ?? "";
    else if (quote === char) quote = undefined;
    else if (!quote && (char === "'" || char === '"')) quote = char;
  }
  if (quote) fail("Unterminated quoted literal");
  return rest.trim();
}

function splitArgs(rest) {
  if (!rest.trim()) return [];
  const args = rest.match(/(?:[^,'"]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')+|,/g) ?? [];
  const result = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i].trim();
    if (i % 2) {
      if (token !== ",") fail("Expected a comma");
    } else {
      if (!token || token === ",") fail("Missing operand");
      result.push(token);
    }
  }
  if (args.length % 2 === 0) fail("Missing operand");
  return result;
}

const pseudos = {
  nop: [0, "addi", () => ["zero", "zero", "0"]],
  mv: [2, "addi", (d, s) => [d, s, "0"]],
  not: [2, "xori", (d, s) => [d, s, "-1"]],
  neg: [2, "sub", (d, s) => [d, "zero", s]],
  seqz: [2, "sltiu", (d, s) => [d, s, "1"]],
  snez: [2, "sltu", (d, s) => [d, "zero", s]],
  sltz: [2, "slt", (d, s) => [d, s, "zero"]],
  sgtz: [2, "slt", (d, s) => [d, "zero", s]],
  j: [1, "jal", (target) => ["zero", target]],
  jr: [1, "jalr", (s) => ["zero", s, "0"]],
  ret: [0, "jalr", () => ["zero", "ra", "0"]],
  beqz: [2, "beq", (s, target) => [s, "zero", target]],
  bnez: [2, "bne", (s, target) => [s, "zero", target]],
  bltz: [2, "blt", (s, target) => [s, "zero", target]],
  bgez: [2, "bge", (s, target) => [s, "zero", target]],
  bgtz: [2, "blt", (s, target) => ["zero", s, target]],
  blez: [2, "bge", (s, target) => ["zero", s, target]],
  bgt: [3, "blt", (a, b, target) => [b, a, target]],
  ble: [3, "bge", (a, b, target) => [b, a, target]],
  bgtu: [3, "bltu", (a, b, target) => [b, a, target]],
  bleu: [3, "bgeu", (a, b, target) => [b, a, target]],
};

function literalFitsAddi(args) {
  arity(args, 2);
  const value = literal(args[1]);
  return value !== undefined && ((value >= -2048 && value <= 2047) || (value >= 0xfffff800 && value <= 0xffffffff));
}

function instruction(name, args, pc, labels) {
  if (Object.hasOwn(pseudos, name)) {
    const [count, base, expand] = pseudos[name];
    arity(args, count);
    return instruction(base, expand(...args), pc, labels);
  }
  const expr = (token) => expression(token, labels);
  const imm12 = (token) => range(expr(token), -2048, 2047, "Immediate");
  const displacement = (token, bits) => offset(expression(token, labels, pc), bits);
  const r = alu.indexOf(name);
  const i = immediate.indexOf(name);
  if (r >= 0 || name === "sub" || name === "sra") {
    arity(args, 3);
    const f = name === "sub" ? 0 : name === "sra" ? 5 : r;
    return [rword(f, reg(args[0]), reg(args[1]), reg(args[2]), r < 0 ? 32 : 0)];
  }
  if (i >= 0 || name === "srai") {
    arity(args, 3);
    const f = name === "srai" ? 5 : i;
    const imm = f === 1 || f === 5
      ? range(expr(args[2]), 0, 31, "Shift amount") + (name === "srai" ? 1024 : 0)
      : imm12(args[2]);
    return [iword(0x13, f, reg(args[0]), reg(args[1]), imm)];
  }
  if (Object.hasOwn(loads, name) || Object.hasOwn(stores, name)) {
    arity(args, 2);
    const [imm, base] = memoryOperand(args[1]);
    if (Object.hasOwn(loads, name)) return [iword(3, loads[name], reg(args[0]), reg(base), imm12(imm))];
    const v = imm12(imm);
    return [0x23 | (v & 31) << 7 | stores[name] << 12 | reg(base) << 15 |
      reg(args[0]) << 20 | (v & 0xfe0) << 20];
  }
  if (Object.hasOwn(branches, name)) {
    arity(args, 3);
    const v = displacement(args[2], 13);
    return [0x63 | (v & 0x800) >>> 4 | (v & 0x1e) << 7 | branches[name] << 12 |
      reg(args[0]) << 15 | reg(args[1]) << 20 | (v & 0x7e0) << 20 | (v & 0x1000) << 19];
  }
  switch (name) {
    case "lui":
    case "auipc":
      arity(args, 2);
      return [uword(name === "lui" ? 0x37 : 0x17, reg(args[0]), range(expr(args[1]), -0x80000, 0xfffff, "Upper immediate"))];
    case "jal": {
      if (args.length === 1) args = ["ra", ...args];
      arity(args, 2);
      const v = displacement(args[1], 21);
      return [0x6f | reg(args[0]) << 7 | (v & 0xff000) | (v & 0x800) << 9 |
        (v & 0x7fe) << 20 | (v & 0x100000) << 11];
    }
    case "jalr": {
      if (args.length === 1) args = ["ra", args[0], "0"];
      if (args.length === 2) {
        const [imm, base] = args[1].includes("(") ? memoryOperand(args[1]) : ["0", args[1]];
        args = [args[0], base, imm];
      }
      arity(args, 3);
      return [iword(0x67, 0, reg(args[0]), reg(args[1]), imm12(args[2]))];
    }
    case "fence": {
      if (args.length === 0) args = ["iorw", "iorw"];
      arity(args, 2);
      const mask = (set) => {
        if (set === "0") return 0;
        let bits = 0;
        for (const char of set.toLowerCase()) {
          const index = "wroi".indexOf(char);
          if (index === -1 || (bits & (1 << index))) fail("Invalid fence set " + set);
          bits |= 1 << index;
        }
        return bits;
      };
      return [0x0f | mask(args[0]) << 24 | mask(args[1]) << 20];
    }
    case "fence.tso":
      arity(args, 0);
      return [0x8330000f];
    case "ecall":
    case "ebreak":
      arity(args, 0);
      return [name === "ecall" ? 0x73 : 0x100073];
    case "li": {
      arity(args, 2);
      const rd = reg(args[0]);
      const value = range(expr(args[1]), -0x80000000, 0xffffffff, "Word") | 0;
      if (literalFitsAddi(args)) return [iword(0x13, 0, rd, 0, value)];
      const high = Math.floor((value + 2048) / 4096);
      return [uword(0x37, rd, high), iword(0x13, 0, rd, rd, value - high * 4096)];
    }
    case "la":
    case "call":
    case "tail": {
      if (name === "call" && args.length === 1) args = ["ra", args[0]];
      if (name === "tail") arity(args, 1);
      else arity(args, 2);
      const base = name === "tail" ? 6 : reg(args[0]);
      const dest = name === "tail" ? 0 : base;
      const value = range(expression(args.at(-1), labels, pc), -0x80000000, 0x7fffffff, "PC-relative offset");
      const high = Math.floor((value + 2048) / 4096);
      return [uword(0x17, base, high), iword(name === "la" ? 0x13 : 0x67, 0, dest, base, value - high * 4096)];
    }
    default:
      fail("Unknown instruction " + name);
  }
}

function layoutValue(token, labels, low, high, field) {
  return range(expression(token, labels), low, high, field);
}

export function assemble(source) {
  const labels = new Map();
  const entries = [];
  let pc = 0;
  const lines = source.split(/\r?\n/);
  const atLine = (line, action) => {
    try {
      return action();
    } catch (error) {
      throw new Error("Line " + line + ": " + error.message, { cause: error });
    }
  };

  for (const [index, line] of lines.entries()) {
    atLine(index + 1, () => {
      let rest = splitLine(line);
      let match;
      while ((match = labelDefinition.exec(rest))) {
        if (labels.has(match[1])) fail("Duplicate label " + match[1]);
        labels.set(match[1], pc);
        rest = rest.slice(match[0].length).trim();
      }
      if (!rest) return;
      const [, mnemonic, operands] = /^(\S+)(.*)$/.exec(rest);
      const name = mnemonic.toLowerCase();
      const args = splitArgs(operands);
      if (name === ".org" || name === ".align") {
        arity(args, 1);
        if (name === ".org") {
          pc = layoutValue(args[0], labels, pc, 0xffffffff, ".org address");
        } else {
          const alignment = 2 ** layoutValue(args[0], labels, 0, 31, ".align exponent");
          pc = Math.ceil(pc / alignment) * alignment;
        }
        return;
      }
      let bytes;
      let size;
      switch (name) {
        case ".ascii":
          if (!args.length || args.some((arg) => !arg.startsWith('"'))) fail("Expected one or more string literals");
          bytes = args.flatMap(quoted);
          size = bytes.length;
          break;
        case ".word":
        case ".byte":
          if (args.length === 0) fail("Expected one or more values");
          size = args.length * (name === ".word" ? 4 : 1);
          break;
        default:
          if (pc % 4) fail("Instruction address must be word-aligned");
          size = name === "la" || name === "call" || name === "tail" ||
             (name === "li" && !literalFitsAddi(args)) ? 8 : 4;
      }
      entries.push({ line: index + 1, name, args, pc, size, bytes });
      pc = range(pc + size, 0, 2 ** 32, "Image size");
    });
  }

  const image = atLine(lines.length, () => new Uint8Array(pc));
  const view = new DataView(image.buffer);
  for (const entry of entries) {
    atLine(entry.line, () => {
      if (entry.bytes) {
        image.set(entry.bytes, entry.pc);
      } else if (entry.name === ".byte" || entry.name === ".word") {
        const word = entry.name === ".word";
        for (const [index, token] of entry.args.entries()) {
          const value = range(expression(token, labels), word ? -0x80000000 : -128,
            word ? 0xffffffff : 255, entry.name + " value");
          if (word) view.setUint32(entry.pc + 4 * index, value, true);
          else image[entry.pc + index] = value;
        }
      } else {
        const words = instruction(entry.name, entry.args, entry.pc, labels);
        if (words.length * 4 !== entry.size) fail("Instruction size changed between passes");
        words.forEach((word, index) => view.setUint32(entry.pc + 4 * index, word, true));
      }
    });
  }
  return { image, labels: Object.fromEntries(labels) };
}
