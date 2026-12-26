import { decode } from '../../src/decode.js';
import { disasm, INSTRUCTIONS, REG_NAMES } from '../../src/isa.js';
import { controlPhases } from './control-phases.js';

const hardwareFormats = {
  OP: 'R', LUI: 'U', AUIPC: 'U', JAL: 'J', JALR: 'K',
  BRANCH: 'B', LOAD: 'L', STORE: 'S',
};

// For each immediate, map instruction bits to their position in the decoded value.
const immediateLayouts = {
  I: { width: 12, parts: [[31, 20, 11, 0]] },
  H: { width: 5, parts: [[24, 20, 4, 0]], unsigned: true },
  S: { width: 12, parts: [[31, 25, 11, 5], [11, 7, 4, 0]] },
  B: { width: 13, parts: [[31, 31, 12, 12], [30, 25, 10, 5], [11, 8, 4, 1], [7, 7, 11, 11]], lowZeros: 1 },
  U: { width: 32, parts: [[31, 12, 31, 12]], lowZeros: 12 },
  J: { width: 21, parts: [[31, 31, 20, 20], [30, 21, 10, 1], [20, 20, 11, 11], [19, 12, 19, 12]], lowZeros: 1 },
};

const meanings = {
  opcode: 'Selects the instruction class',
  rd: 'Destination register',
  rs1: 'First source register',
  rs2: 'Second source register',
  funct3: 'Selects a variant within the instruction class',
  funct7: 'Distinguishes operations with the same opcode and funct3',
  shamt: 'Number of bit positions to shift',
  fm: 'Fence ordering mode',
  pred: 'Operations before the fence',
  succ: 'Operations after the fence',
  funct12: 'System operation selector',
  reserved: 'Reserved bits',
  raw: 'Bits outside the opcode',
};

function binary(value, width) {
  return (value >>> 0).toString(2).padStart(width, '0');
}

function field(word, name, hi, lo, options = {}) {
  const { id = name, meaning = meanings[name], valueRange = null } = options;
  const width = hi - lo + 1;
  const value = (word >>> lo) & (2 ** width - 1);
  const register = name === 'rd' || name === 'rs1' || name === 'rs2' ? REG_NAMES[value] : null;
  return { id, name, hi, lo, bits: binary(value, width), value, register, meaning, valueRange };
}

function operands(word, format, controls) {
  const fields = [field(word, 'opcode', 6, 0)];
  const add = (name, hi, lo, options) => fields.push(field(word, name, hi, lo, options));
  if ('RIHLKUJ'.includes(format)) add('rd', 11, 7);
  if ('RIHLKSB'.includes(format)) {
    add('funct3', 14, 12);
    add('rs1', 19, 15);
  }
  if (format === 'R' || format === 'B' || format === 'S') add('rs2', 24, 20);
  if (format === 'R' || format === 'H') add('funct7', 31, 25);
  if (format === 'F' || format === 'N') {
    add('reserved', 11, 7, { id: 'reserved.rd' });
    add('funct3', 14, 12);
    add('reserved', 19, 15, { id: 'reserved.rs1' });
  }
  if (format === 'F') {
    add('succ', 23, 20);
    add('pred', 27, 24);
    add('fm', 31, 28);
  }
  if (format === 'N') add('funct12', 31, 20);
  if (format === '?') add('raw', 31, 7);

  const immediateFormat = format === 'L' || format === 'K' ? 'I' : format;
  const layout = immediateLayouts[immediateFormat];
  let immediate = null;
  if (layout) {
    const { width, parts, lowZeros = 0 } = layout;
    const shift = immediateFormat === 'H';
    const partIds = [];
    for (const [hi, lo, valueHi, valueLo] of parts) {
      const id = shift ? 'shamt' : `imm.${valueHi}:${valueLo}`;
      const name = shift ? 'shamt' : 'immediate';
      const meaning = shift ? meanings.shamt : `Bits ${valueHi}:${valueLo} of the immediate`;
      add(name, hi, lo, { id, meaning, valueRange: { hi: valueHi, lo: valueLo } });
      partIds.push(id);
    }
    const value = shift ? controls.rs2 : controls.imm;
    const extendedBits = binary(value, 32);
    const signBit = layout.unsigned ? null : Number(extendedBits[32 - width]);
    const extensionWidth = shift ? 0 : 32 - width;
    immediate = {
      kind: shift ? 'shift' : immediateFormat === 'U' ? 'upper' : 'signed',
      value, width, bits: extendedBits.slice(-width), extendedBits, signBit,
      signExtension: extendedBits.slice(0, extensionWidth),
      implicitLowZeros: lowZeros, fieldIds: partIds,
    };
  }
  fields.sort((a, b) => b.hi - a.hi);
  return { fields, immediate };
}

function plainOperation(controls, mnemonic, immediate, address) {
  const { kind, rd, rs1, rs2, imm, width, unsignedLoad, branchTest, branchInvert, aluF3, sub, arith } = controls;
  const a = REG_NAMES[rs1];
  const b = REG_NAMES[rs2];
  const d = REG_NAMES[rd];
  const at = `${a} plus ${imm}`;
  const align = width > 1 ? ` (address rounded down to a multiple of ${width})` : '';
  const byteCount = width === 1 ? '1 byte' : `${width} bytes`;
  const target = `0x${((address + imm) >>> 0).toString(16).padStart(8, '0')}`;
  const write = rd === 0 ? 'Discard the result because the destination is zero.' : `Put the result in ${d}.`;
  switch (kind) {
    case 'LUI': return `Form the value ${imm} from the upper immediate. ${write}`;
    case 'AUIPC': return `Add ${imm} to this instruction’s address. ${write}`;
    case 'JAL':
    case 'JALR': {
      const destination = kind === 'JAL' ? target : at;
      const link = rd === 0 ? '' : `Save the following instruction’s address in ${d}. `;
      return `${link}Jump to ${destination}, rounded down to a multiple of four.`;
    }
    case 'BRANCH': {
      const condition = branchTest === 'eq'
        ? (branchInvert ? 'is different from' : 'equals')
        : (branchInvert ? 'is at least' : 'is less than');
      const mode = branchTest === 'eq' ? '' : branchTest === 'lt' ? ', comparing signed values' : ', comparing unsigned values';
      return `If ${a} ${condition} ${b}${mode}, jump to ${target}, rounded down to a multiple of four.`;
    }
    case 'LOAD': {
      const extension = width === 4 ? '' : unsignedLoad ? ' and extend with zeros' : ' and extend the sign';
      return `Read ${byteCount} at ${at}${align}${extension}. ${write}`;
    }
    case 'STORE':
      return `Write the low ${byteCount} of ${b} at ${at}${align}.`;
    case 'OP':
    case 'OPIMM': {
      const rhs = kind === 'OP' ? b : String(immediate.value);
      const action = [
        sub ? `Subtract ${rhs} from ${a}` : `Add ${a} and ${rhs}`,
        `Shift ${a} left by the low five bits of ${rhs}`,
        `Produce 1 if ${a} is less than ${rhs} as signed values, otherwise 0`,
        `Produce 1 if ${a} is less than ${rhs} as unsigned values, otherwise 0`,
        `Combine ${a} and ${rhs} with bitwise XOR`,
        `Shift ${a} right by the low five bits of ${rhs}, filling with ${arith ? 'the sign bit' : 'zeros'}`,
        `Combine ${a} and ${rhs} with bitwise OR`,
        `Combine ${a} and ${rhs} with bitwise AND`,
      ][aluF3];
      return `${action}. ${write}`;
    }
    default:
      return mnemonic ? `Lantern advances to the next instruction for ${mnemonic.toUpperCase()}.`
        : 'Lantern advances to the next instruction for this unrecognized opcode.';
  }
}

export function explainInstruction(word, address = 0) {
  word >>>= 0;
  const assembly = disasm(word, address);
  const name = assembly.split(' ', 1)[0];
  const mnemonic = Object.hasOwn(INSTRUCTIONS, name) ? name : null;
  const controls = decode(word);
  const hardwareFormat = controls.kind === 'OPIMM'
    ? (controls.aluF3 === 1 || controls.aluF3 === 5 ? 'H' : 'I')
    : hardwareFormats[controls.kind];
  const format = mnemonic ? INSTRUCTIONS[mnemonic].fmt : hardwareFormat ?? '?';
  const { fields, immediate } = operands(word, format, controls);
  const { immediate: decoderFunction, ...decoded } = controls;
  return {
    word, address, bits: binary(word, 32), assembly, mnemonic, format, fields, immediate, decoded,
    operation: plainOperation(controls, mnemonic, immediate, address),
    cycles: controlPhases(word),
  };
}
