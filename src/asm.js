// A small RV32I assembler. Source text in, bytes and a line table out.
//
// Conventions, where assemblers differ:
// - A number given as a branch or jump target is an absolute address, like a label.
// - `.align n` aligns to 2^n bytes. Padding is zero. `.org` takes an absolute address.
// - Expressions use C precedence on exact integers; >> keeps the sign; / and % round toward zero.
// - Values may be written signed or as unsigned 32-bit patterns: 0xffffffff is accepted for -1.
// - `la`, `call` and `tail` are always two PC-relative instructions (auipc + addi/jalr).
// - `li` takes one or two instructions. During layout it may grow when a symbol resolves.

import { encode, INSTRUCTIONS, regNumber } from './isa.js';

const MAX_BYTES = 0x1000000;
const TWO_32 = 0x100000000n;
const TWO_31 = 0x80000000n;

function fail(message) { throw new Error(message); }

function hex(n) { return '0x' + n.toString(16); }

// ---- tokens: { t, v } with t one of id, num, loc (1b, 1f), str, op ----

const ID = /[A-Za-z_.$][\w.$]*/y;
const LOCAL_REF = /(\d+)([bf])(?![\w.$])/y;
const NUMBER = /0[xX][0-9a-fA-F]+(?![\w.$])|0[bB][01]+(?![\w.$])|\d+(?![\w.$])/y;
const ESCAPES = { n: 10, t: 9, r: 13, b: 8, f: 12, v: 11, a: 7, e: 27, '\\': 92, '"': 34, "'": 39 };

function matchAt(re, text, at) {
  re.lastIndex = at;
  return re.exec(text);
}

// One character of a quoted literal starting at `at`. Returns [byte, next position].
function readChar(text, at) {
  const c = text[at];
  if (c !== '\\') {
    const code = text.charCodeAt(at);
    if (code > 126) fail(`'${String.fromCodePoint(text.codePointAt(at))}' is not ASCII; write its bytes as \\x..`);
    return [code, at + 1];
  }
  const rest = text.slice(at + 1);
  const hexEscape = /^x([0-9a-fA-F]{1,2})/.exec(rest);
  if (hexEscape) return [parseInt(hexEscape[1], 16), at + 1 + hexEscape[0].length];
  const octal = /^[0-7]{1,3}/.exec(rest);
  if (octal) {
    const code = parseInt(octal[0], 8);
    if (code > 255) fail(`escape \\${octal[0]} does not fit in a byte`);
    return [code, at + 1 + octal[0].length];
  }
  if (rest !== '' && Object.hasOwn(ESCAPES, rest[0])) return [ESCAPES[rest[0]], at + 2];
  return fail(`unknown escape '\\${rest.slice(0, 1)}'`);
}

function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    let m;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '#' || c === ';' || (c === '/' && text[i + 1] === '/')) break;
    if (c === '"') {
      const bytes = [];
      i++;
      while (text[i] !== '"') {
        if (i >= text.length) fail('string is not closed');
        const [code, next] = readChar(text, i);
        bytes.push(code);
        i = next;
      }
      tokens.push({ t: 'str', v: bytes });
      i++;
    } else if (c === "'") {
      if (i + 1 >= text.length || text[i + 1] === "'") fail('empty character literal');
      const [code, next] = readChar(text, i + 1);
      if (text[next] !== "'") fail('character literal is not closed');
      tokens.push({ t: 'num', v: BigInt(code), raw: text.slice(i, next + 1) });
      i = next + 1;
    } else if ((m = matchAt(LOCAL_REF, text, i))) {
      tokens.push({ t: 'loc', v: String(BigInt(m[1])), back: m[2] === 'b', raw: m[0] });
      i += m[0].length;
    } else if (/\d/.test(c)) {
      m = matchAt(NUMBER, text, i);
      const raw = m ? m[0] : /^[\w.$]+/.exec(text.slice(i))[0];
      if (!m) fail(`bad number '${raw}'`);
      if (/^0\d/.test(raw)) fail(`'${raw}' has a leading zero; octal is not supported`);
      tokens.push({ t: 'num', v: BigInt(raw), raw });
      i += raw.length;
    } else if ((m = matchAt(ID, text, i))) {
      tokens.push({ t: 'id', v: m[0] });
      i += m[0].length;
    } else {
      const two = text.slice(i, i + 2);
      const v = two === '<<' || two === '>>' ? two : c;
      if (v.length === 1 && !'+-*/%&|^~(),:'.includes(v)) {
        fail(`unexpected character '${String.fromCodePoint(text.codePointAt(i))}'`);
      }
      tokens.push({ t: 'op', v });
      i += v.length;
    }
  }
  return tokens;
}

function show(token) {
  if (!token) return 'end of line';
  if (token.t === 'str') return 'a string';
  return `'${token.raw || token.v}'`;
}

function isOp(token, v) { return token !== undefined && token.t === 'op' && token.v === v; }

function isReg(token) { return token !== undefined && token.t === 'id' && regNumber(token.v) >= 0; }

// ---- expressions: parsed once into closures env -> BigInt, or null while a symbol has no value yet ----

const PRECEDENCE = { '|': 1, '^': 2, '&': 3, '<<': 4, '>>': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

function apply(op, a, b) {
  switch (op) {
    case '|': return a | b;
    case '^': return a ^ b;
    case '&': return a & b;
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/':
    case '%':
      if (b === 0n) fail('division by zero');
      return op === '/' ? a / b : a % b;
    default:
      if (b < 0n || b > 63n) fail(`shift by ${b} is out of range (0..63)`);
      return op === '<<' ? a << b : a >> b;
  }
}

// Any value written as signed or unsigned 32 bits -> the signed number with the same bits.
function toInt32(v) {
  if (v < -TWO_31 || v >= TWO_32) fail(`value ${v} does not fit in 32 bits`);
  return Number(BigInt.asIntN(32, v));
}

function hi20(v) { return ((v + 0x800) >>> 12) & 0xfffff; }
function lo12(v) { return (v << 20) >> 20; }

function parseExpr(tokens, resolveLocal) {
  let at = 0;

  function unary(f) {
    const inner = primary();
    return (env) => {
      const v = inner(env);
      return v === null ? null : f(v);
    };
  }

  function group() {
    const inner = binary(1);
    if (!isOp(tokens[at], ')')) fail(`expected ')' but found ${show(tokens[at])}`);
    at++;
    return inner;
  }

  function primary() {
    const token = tokens[at++];
    if (!token) return fail('expression expected');
    if (token.t === 'num') return () => token.v;
    if (token.t === 'loc') {
      const name = resolveLocal(token);
      return (env) => env.lookup(name);
    }
    if (token.t === 'id') {
      if (token.v === '.') return (env) => BigInt(env.pc);
      if (isReg(token)) fail(`register '${token.v}' cannot be used as a value`);
      return (env) => env.lookup(token.v);
    }
    if (isOp(token, '(')) return group();
    if (isOp(token, '-')) return unary((v) => -v);
    if (isOp(token, '+')) return unary((v) => v);
    if (isOp(token, '~')) return unary((v) => ~v);
    if (isOp(token, '%')) {
      const which = tokens[at++];
      const part = which && which.t === 'id' ? which.v : '';
      if ((part !== 'hi' && part !== 'lo') || !isOp(tokens[at], '(')) fail('expected %hi(...) or %lo(...)');
      at++;
      const inner = group();
      const f = part === 'hi' ? hi20 : lo12;
      return (env) => {
        const v = inner(env);
        return v === null ? null : BigInt(f(toInt32(v)));
      };
    }
    return fail(`expression expected but found ${show(token)}`);
  }

  function binary(minimum) {
    let left = primary();
    for (;;) {
      const token = tokens[at];
      const level = token && token.t === 'op' ? PRECEDENCE[token.v] : undefined;
      if (level === undefined || level < minimum) return left;
      at++;
      const a = left;
      const b = binary(level + 1);
      left = (env) => {
        const va = a(env);
        const vb = b(env);
        return va === null || vb === null ? null : apply(token.v, va, vb);
      };
    }
  }

  const result = binary(1);
  if (at < tokens.length) fail(`unexpected ${show(tokens[at])}`);
  return result;
}

// ---- instructions: compiled to { words, gen(env) -> machine words }, `li` also has fit(env) ----

const RS_ZERO_BRANCHES = {
  beqz: ['beq', false], bnez: ['bne', false], bltz: ['blt', false], bgez: ['bge', false],
  bgtz: ['blt', true], blez: ['bge', true],
};
const SWAPPED_BRANCHES = { bgt: 'blt', ble: 'bge', bgtu: 'bltu', bleu: 'bgeu' };
const TWO_REG_PSEUDOS = {
  mv: (rd, rs) => encode('addi', { rd, rs1: rs, imm: 0 }),
  not: (rd, rs) => encode('xori', { rd, rs1: rs, imm: -1 }),
  neg: (rd, rs) => encode('sub', { rd, rs1: 0, rs2: rs }),
  seqz: (rd, rs) => encode('sltiu', { rd, rs1: rs, imm: 1 }),
  snez: (rd, rs) => encode('sltu', { rd, rs1: 0, rs2: rs }),
  sltz: (rd, rs) => encode('slt', { rd, rs1: rs, rs2: 0 }),
  sgtz: (rd, rs) => encode('slt', { rd, rs1: 0, rs2: rs }),
};
// The value, which must be known by the time words are generated, as an exact number.
function exact(expr, env) {
  const v = expr(env);
  if (v === null) fail('value cannot be determined');
  if (v < -TWO_31 || v >= TWO_32) fail(`value ${v} does not fit in 32 bits`);
  return Number(v);
}

function int32(expr, env) { return exact(expr, env) | 0; }

// Byte distance from this instruction, wrapping at 32 bits as the program counter does.
function distance(expr, env) { return (exact(expr, env) - env.pc) | 0; }

function liWords(v) { return (v >= -2048 && v <= 2047) || (v & 0xfff) === 0 ? 1 : 2; }

function compileInstruction(name, ops, resolveLocal) {
  const count = (...allowed) => {
    if (!allowed.includes(ops.length)) {
      fail(`'${name}' takes ${allowed.join(' or ')} operand${allowed.at(-1) === 1 ? '' : 's'}, got ${ops.length}`);
    }
  };
  const reg = (i) => {
    if (ops[i].length !== 1 || !isReg(ops[i][0])) fail(`register expected but found ${show(ops[i][0])}`);
    return regNumber(ops[i][0].v);
  };
  const expr = (i) => parseExpr(ops[i], resolveLocal);
  const isMem = (i) => {
    const n = ops[i].length;
    return n >= 3 && isOp(ops[i][n - 3], '(') && isReg(ops[i][n - 2]) && isOp(ops[i][n - 1], ')');
  };
  const mem = (i) => {
    if (!isMem(i)) fail(`'${name}' needs an address of the form offset(register)`);
    const n = ops[i].length;
    return {
      rs1: regNumber(ops[i][n - 2].v),
      offset: n === 3 ? () => 0n : parseExpr(ops[i].slice(0, n - 3), resolveLocal),
    };
  };
  const one = (gen) => ({ words: 1, gen: (env) => [gen(env)] });
  const branch = (real, rs1, rs2, target) =>
    one((env) => encode(real, { rs1, rs2, imm: distance(target, env) }));
  const jump = (rd, target) => one((env) => encode('jal', { rd, imm: distance(target, env) }));
  const jumpReg = (rd, i) => {
    const { rs1, offset } = isMem(i) ? mem(i) : { rs1: reg(i), offset: () => 0n };
    return one((env) => encode('jalr', { rd, rs1, imm: int32(offset, env) }));
  };
  // auipc into `via`, then a second instruction that adds the low part.
  const relative = (via, target, second, rd) => ({
    words: 2,
    gen: (env) => {
      const d = distance(target, env);
      return [encode('auipc', { rd: via, imm: hi20(d) }), encode(second, { rd, rs1: via, imm: lo12(d) })];
    },
  });

  switch (Object.hasOwn(INSTRUCTIONS, name) ? INSTRUCTIONS[name].fmt : null) {
    case 'R': {
      count(3);
      const word = encode(name, { rd: reg(0), rs1: reg(1), rs2: reg(2) });
      return one(() => word);
    }
    case 'I': {
      count(3);
      const rd = reg(0);
      const rs1 = reg(1);
      const imm = expr(2);
      return one((env) => encode(name, { rd, rs1, imm: int32(imm, env) }));
    }
    case 'H': {
      count(3);
      const rd = reg(0);
      const rs1 = reg(1);
      const imm = expr(2);
      return one((env) => encode(name, { rd, rs1, imm: exact(imm, env) }));
    }
    case 'L': {
      count(2);
      const rd = reg(0);
      const { rs1, offset } = mem(1);
      return one((env) => encode(name, { rd, rs1, imm: int32(offset, env) }));
    }
    case 'S': {
      count(2);
      const rs2 = reg(0);
      const { rs1, offset } = mem(1);
      return one((env) => encode(name, { rs1, rs2, imm: int32(offset, env) }));
    }
    case 'B':
      count(3);
      return branch(name, reg(0), reg(1), expr(2));
    case 'U': {
      count(2);
      const rd = reg(0);
      const imm = expr(1);
      return one((env) => encode(name, { rd, imm: exact(imm, env) }));
    }
    default:
  }

  if (Object.hasOwn(TWO_REG_PSEUDOS, name)) {
    count(2);
    const word = TWO_REG_PSEUDOS[name](reg(0), reg(1));
    return one(() => word);
  }
  if (Object.hasOwn(RS_ZERO_BRANCHES, name)) {
    count(2);
    const [real, zeroFirst] = RS_ZERO_BRANCHES[name];
    const rs = reg(0);
    return branch(real, zeroFirst ? 0 : rs, zeroFirst ? rs : 0, expr(1));
  }
  if (Object.hasOwn(SWAPPED_BRANCHES, name)) {
    count(3);
    return branch(SWAPPED_BRANCHES[name], reg(1), reg(0), expr(2));
  }

  switch (name) {
    case 'jal':
      count(1, 2);
      return ops.length === 1 ? jump(1, expr(0)) : jump(reg(0), expr(1));
    case 'j':
      count(1);
      return jump(0, expr(0));
    case 'jalr': { // jalr rs | jalr rd, offset(rs) | jalr rd, rs | jalr rd, rs, offset
      count(1, 2, 3);
      if (ops.length === 1) return jumpReg(1, 0);
      const rd = reg(0);
      if (ops.length === 2) return jumpReg(rd, 1);
      const rs1 = reg(1);
      const imm = expr(2);
      return one((env) => encode('jalr', { rd, rs1, imm: int32(imm, env) }));
    }
    case 'jr':
      count(1);
      return jumpReg(0, 0);
    case 'ret': {
      count(0);
      return one(() => encode('jalr', { rd: 0, rs1: 1, imm: 0 }));
    }
    case 'nop':
      count(0);
      return one(() => encode('addi', { rd: 0, rs1: 0, imm: 0 }));
    case 'call':
      count(1);
      return relative(1, expr(0), 'jalr', 1);
    case 'tail':
      count(1);
      return relative(6, expr(0), 'jalr', 0);
    case 'la': {
      count(2);
      const rd = reg(0);
      return relative(rd, expr(1), 'addi', rd);
    }
    case 'li': {
      count(2);
      const rd = reg(0);
      const value = expr(1);
      return {
        words: 1,
        fit: (env) => {
          const v = value(env);
          return v === null ? 1 : liWords(toInt32(v));
        },
        gen(env) {
          const v = int32(value, env);
          if (this.words === 1) {
            return [v >= -2048 && v <= 2047
              ? encode('addi', { rd, rs1: 0, imm: v })
              : encode('lui', { rd, imm: v >>> 12 })];
          }
          return [encode('lui', { rd, imm: hi20(v) }), encode('addi', { rd, rs1: rd, imm: lo12(v) })];
        },
      };
    }
    case 'fence': {
      count(0, 2);
      if (ops.length === 0) return one(() => encode('fence'));
      const set = (i) => {
        const token = ops[i][0];
        if (ops[i].length === 1 && token.t === 'id') {
          const letters = token.v.toLowerCase();
          if (/^[iorw]+$/.test(letters) && new Set(letters).size === letters.length) {
            return [...letters].reduce((bits, c) => bits | { i: 8, o: 4, r: 2, w: 1 }[c], 0);
          }
        }
        if (ops[i].length === 1 && token.t === 'num' && token.v === 0n) return 0;
        return fail(`fence set expected (distinct letters from 'iorw', or 0) but found ${show(token)}`);
      };
      const word = encode('fence', { pred: set(0), succ: set(1) });
      return one(() => word);
    }
    case 'ecall':
    case 'ebreak':
      count(0);
      return one(() => encode(name));
    default:
      return fail(`unknown instruction '${name}'`);
  }
}

// ---- directives ----

const DATA = {
  '.byte': { width: 1, min: -128, max: 0xff },
  '.half': { width: 2, min: -0x8000, max: 0xffff },
  '.word': { width: 4, min: -0x80000000, max: 0xffffffff },
};
const IGNORED = new Set(['.text', '.data', '.globl']);

// Returns an item for the layout, or null when there is nothing to lay out.
function compileDirective(name, ops, resolveLocal) {
  const count = (min, max) => {
    if (ops.length < min || ops.length > max) fail(`wrong number of operands for '${name}'`);
  };
  const expr = (i) => parseExpr(ops[i], resolveLocal);

  if (IGNORED.has(name)) return null;
  if (Object.hasOwn(DATA, name)) {
    count(1, Infinity);
    return { kind: 'data', name, ...DATA[name], values: ops.map((_, i) => expr(i)) };
  }
  switch (name) {
    case '.ascii':
    case '.asciz':
    case '.string': {
      count(1, Infinity);
      const strings = ops.map((op) => {
        if (op.length !== 1 || op[0].t !== 'str') fail(`'${name}' needs a string in double quotes`);
        return name === '.ascii' ? op[0].v : [...op[0].v, 0];
      });
      return { kind: 'strings', strings };
    }
    case '.org':
      count(1, 1);
      return { kind: 'org', to: expr(0) };
    case '.align':
      count(1, 1);
      return { kind: 'align', power: expr(0) };
    case '.space':
    case '.zero':
      count(1, name === '.space' ? 2 : 1);
      return { kind: 'space', length: expr(0), fill: ops.length === 2 ? expr(1) : () => 0n };
    case '.equ':
    case '.set': {
      count(2, 2);
      const token = ops[0][0];
      if (ops[0].length !== 1 || token.t !== 'id') fail(`'${name}' needs a name, then a value`);
      checkName(token.v);
      return { kind: 'equ', name: token.v, value: expr(1) };
    }
    default:
      return fail(`unknown directive '${name}'`);
  }
}

function checkName(name) {
  if (name === '.') fail("'.' cannot be defined");
  if (regNumber(name) >= 0) fail(`'${name}' is a register name`);
}

// ---- source -> items ----

function atLine(lineNo, f) {
  try {
    return f();
  } catch (e) {
    throw new Error(`line ${lineNo}: ${e.message}`);
  }
}

// First reading: labels and raw operands. Numeric labels get private names ("1#0", "1#1", ...).
function readStatements(source) {
  const statements = [];
  const locals = new Map(); // "1" -> how many definitions so far
  source.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const lineNo = index + 1;
    const text = raw.trim();
    atLine(lineNo, () => {
      const tokens = tokenize(raw);
      let at = 0;
      while (isOp(tokens[at + 1], ':')) {
        const token = tokens[at];
        let label = token.v;
        if (token.t === 'num' && /^\d+$/.test(token.raw)) {
          const seen = locals.get(token.raw) || 0;
          locals.set(token.raw, seen + 1);
          label = `${token.raw}#${seen}`;
        } else if (token.t === 'id') {
          checkName(label);
        } else {
          fail(`${show(token)} cannot be a label`);
        }
        statements.push({ lineNo, text, label });
        at += 2;
      }
      if (at === tokens.length) return;
      const head = tokens[at];
      if (head.t !== 'id') fail(`instruction expected but found ${show(head)}`);
      const operands = [];
      if (at + 1 < tokens.length) {
        operands.push([]);
        for (const token of tokens.slice(at + 1)) {
          if (isOp(token, ',')) operands.push([]);
          else operands.at(-1).push(token);
        }
        if (operands.some((op) => op.length === 0)) fail('operand missing next to a comma');
      }
      statements.push({ lineNo, text, name: head.v.toLowerCase(), operands, locals: new Map(locals) });
    });
  });
  return { statements, totals: locals };
}

// Second reading: every statement becomes an item that can be sized and emitted.
function compile(source) {
  const { statements, totals } = readStatements(source);
  const items = [];
  for (const { lineNo, text, label, name, operands, locals } of statements) {
    if (label !== undefined) {
      items.push({ kind: 'label', name: label, lineNo, text });
      continue;
    }
    const resolveLocal = (token) => {
      const before = locals.get(token.v) || 0;
      const index = token.back ? before - 1 : before;
      if (index < 0 || index >= (totals.get(token.v) || 0)) fail(`no label '${token.v}:' for '${token.raw}'`);
      return `${token.v}#${index}`;
    };
    const item = atLine(lineNo, () => (name[0] === '.'
      ? compileDirective(name, operands, resolveLocal)
      : { kind: 'code', ...compileInstruction(name, operands, resolveLocal) }));
    if (item) items.push(Object.assign(item, { lineNo, text }));
  }
  return items;
}

// ---- layout and output ----

// Walks the items once. `previous` holds the symbols of the walk before, for references forward.
// Without `out` it only measures: `li` items may grow, never shrink. With `out` it writes.
function walk(items, base, declared, previous, out) {
  const symbols = new Map(); // name -> { value, forward, kind, lineNo }
  let pc = base;
  let grew = false;
  let forward = false; // did the expression just evaluated look at anything not defined yet?
  let strict = false;

  const env = {
    pc,
    lookup(name) {
      const known = symbols.get(name);
      if (known && !known.forward) return known.value;
      if (!declared.has(name)) fail(`undefined symbol '${name}'`);
      if (strict) fail(`'${name.replace(/#.*/, '')}' must be defined before this line`);
      forward = true;
      const found = known || previous.get(name);
      return found ? found.value : null;
    },
  };
  const fixed = (expr) => {
    strict = true;
    try {
      return exact(expr, env);
    } finally {
      strict = false;
    }
  };
  const advance = (to) => {
    if (to - base > MAX_BYTES) fail(`output is larger than ${MAX_BYTES} bytes`);
    if (to > 0x100000000) fail('address does not fit in 32 bits');
    pc = to;
    env.pc = pc;
  };
  // Emits `size` bytes of `value`, little end first, with an entry in the line table.
  const put = (item, size, value, isCode) => {
    if (out) {
      for (let i = 0; i < size; i++) out.bytes[pc - base + i] = value >>> (8 * i);
      const line = { addr: pc, size, lineNo: item.lineNo, text: item.text };
      if (isCode) line.word = value;
      out.lines.push(line);
    }
    advance(pc + size);
  };

  const step = (item) => {
    switch (item.kind) {
      case 'label':
      case 'equ': {
        const old = symbols.get(item.name);
        if (old && (old.kind === 'label' || item.kind === 'label')) {
          fail(`'${item.name}' is already defined on line ${old.lineNo}`);
        }
        forward = false;
        const value = item.kind === 'label' ? BigInt(pc) : item.value(env);
        symbols.set(item.name, { value, forward, kind: item.kind, lineNo: item.lineNo });
        break;
      }
      case 'code':
        if (pc & 3) fail(`instruction at ${hex(pc)}, which is not a multiple of 4 (use .align 2)`);
        if (out) {
          for (const word of item.gen(env)) put(item, 4, word, true);
        } else {
          if (item.fit) {
            const words = item.fit(env);
            if (words > item.words) {
              item.words = words;
              grew = true;
            }
          }
          advance(pc + 4 * item.words);
        }
        break;
      case 'data':
        for (const expr of item.values) {
          const v = out ? exact(expr, env) : 0;
          if (v < item.min || v > item.max) fail(`value ${v} does not fit in ${item.name}`);
          put(item, item.width, v, false);
        }
        break;
      case 'strings':
        for (const bytes of item.strings) {
          if (out && bytes.length > 0) {
            out.bytes.set(bytes, pc - base);
            out.lines.push({ addr: pc, size: bytes.length, lineNo: item.lineNo, text: item.text });
          }
          advance(pc + bytes.length);
        }
        break;
      case 'org': {
        const to = fixed(item.to);
        if (to < pc) fail(`.org ${hex(to)} is behind the current address ${hex(pc)}`);
        advance(to);
        break;
      }
      case 'align': {
        const power = fixed(item.power);
        if (power < 0 || power > 16) fail(`.align ${power} is out of range (0..16)`);
        const unit = 2 ** power;
        advance(Math.ceil(pc / unit) * unit);
        break;
      }
      default: { // space
        const length = fixed(item.length);
        if (length < 0) fail(`negative length ${length}`);
        if (out) {
          const fill = exact(item.fill, env);
          if (fill < -128 || fill > 255) fail(`fill value ${fill} does not fit in a byte`);
          out.bytes.fill(fill, pc - base, pc - base + length);
          if (length > 0) out.lines.push({ addr: pc, size: length, lineNo: item.lineNo, text: item.text });
        }
        advance(pc + length);
      }
    }
  };
  for (const item of items) atLine(item.lineNo, () => step(item));
  return { symbols, grew, end: pc };
}

export function assemble(source, { base = 0 } = {}) {
  if (!Number.isInteger(base) || base < 0 || base > 0xffffffff) throw new Error(`bad base address ${base}`);
  const items = compile(source);
  const declared = new Set(items.filter((i) => i.kind === 'label' || i.kind === 'equ').map((i) => i.name));
  const equs = items.filter((i) => i.kind === 'equ');

  // Measure until nothing moves. Every `li` can grow once; after that, symbols defined through other
  // symbols need at most one more walk each, unless they are defined in a circle.
  let previous = new Map();
  let end = base;
  for (let quiet = 0; ;) {
    const result = walk(items, base, declared, previous, null);
    const unsettled = [...result.symbols].find(([name, s]) => {
      const before = previous.get(name);
      return s.value === null || !before || before.value !== s.value;
    });
    previous = result.symbols;
    end = result.end;
    if (result.grew) quiet = 0;
    else if (!unsettled) break;
    else if (++quiet > equs.length + 2) {
      throw new Error(`line ${unsettled[1].lineNo}: '${unsettled[0]}' is defined in terms of itself`);
    }
  }

  const out = { bytes: new Uint8Array(end - base), lines: [] };
  walk(items, base, declared, previous, out);
  const labels = Object.fromEntries([...previous]
    .filter(([name, s]) => s.kind === 'label' && !name.includes('#'))
    .map(([name, s]) => [name, Number(s.value)]));
  return { bytes: out.bytes, labels, lines: out.lines };
}
