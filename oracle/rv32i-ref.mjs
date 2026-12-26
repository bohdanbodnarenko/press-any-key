const signed = (bits, width) => (bits << (32 - width)) >> (32 - width);

export function create({ memorySize = 65536, rv32e = false, onLoad, onStore, onTrap } = {}) {
  if (!Number.isInteger(memorySize) || memorySize < 0 || memorySize > 2 ** 32) {
    throw new RangeError("Invalid memory size");
  }
  const memory = new Uint8Array(memorySize);
  const registers = new Uint32Array(rv32e ? 16 : 32);
  let pc = 0;

  function checkImage(image) {
    if (!(image instanceof Uint8Array) || image.length > memory.length) {
      throw new RangeError("Expected a Uint8Array image that fits in memory");
    }
  }

  function checkPc(value) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError("PC must be an unsigned 32-bit integer");
    }
  }

  function reset(image = new Uint8Array(), entry = 0) {
    checkImage(image);
    checkPc(entry);
    registers.fill(0);
    memory.fill(0);
    memory.set(image);
    pc = entry;
  }

  function getState() {
    return { pc, registers: registers.slice(), memory: memory.slice() };
  }

  function setState(state) {
    checkPc(state.pc);
    checkImage(state.memory);
    if (state.memory.length !== memory.length ||
        !(state.registers instanceof Uint32Array) || state.registers.length !== registers.length) {
      throw new RangeError("State dimensions must match this machine");
    }
    memory.set(state.memory);
    registers.set(state.registers);
    registers[0] = 0;
    pc = state.pc;
  }

  function read(address, size) {
    let value = 0;
    for (let i = 0; i < size; i++) value |= memory[address + i] << (8 * i);
    return value >>> 0;
  }

  function step() {
    const record = {
      pc, instruction: null, rd: null, value: null,
      memAddress: null, memSize: null, memValue: null, nextPc: pc, trap: null,
    };
    function trap(cause, tval) {
      record.trap = { cause, tval };
      onTrap?.(record.trap, record);
      return record;
    }
    if (pc & 3) return trap("instruction-address-misaligned", pc);
    if (pc + 4 > memory.length) return trap("instruction-access-fault", pc);

    const word = record.instruction = read(pc, 4);
    const illegal = () => trap("illegal-instruction", word);
    const opcode = word & 0x7f;
    const rd = (word >>> 7) & 31;
    const funct3 = (word >>> 12) & 7;
    const rs1 = (word >>> 15) & 31;
    const rs2 = (word >>> 20) & 31;
    const funct7 = word >>> 25;
    const a = registers[rs1];
    const b = registers[rs2];
    const immI = word >> 20;
    let next = (pc + 4) >>> 0;
    let result;

    switch (opcode) {
      case 0x37: // LUI
      case 0x17: // AUIPC
        if (rd >= registers.length) return illegal();
        result = (word & 0xfffff000) + (opcode === 0x17 ? pc : 0);
        break;
      case 0x6f: { // JAL
        if (rd >= registers.length) return illegal();
        const imm = signed(((word >>> 31) << 20) | (((word >>> 12) & 255) << 12) |
          (((word >>> 20) & 1) << 11) | (((word >>> 21) & 1023) << 1), 21);
        result = next;
        next = (pc + imm) >>> 0;
        break;
      }
      case 0x67: // JALR
        if (funct3 !== 0 || rd >= registers.length || rs1 >= registers.length) return illegal();
        result = next;
        next = ((a + immI) & ~1) >>> 0;
        break;
      case 0x63: { // Conditional branches
        if (rs1 >= registers.length || rs2 >= registers.length) return illegal();
        let taken;
        switch (funct3) {
          case 0: taken = a === b; break;
          case 1: taken = a !== b; break;
          case 4: taken = (a | 0) < (b | 0); break;
          case 5: taken = (a | 0) >= (b | 0); break;
          case 6: taken = a < b; break;
          case 7: taken = a >= b; break;
          default: return illegal();
        }
        if (taken) {
          const imm = signed(((word >>> 31) << 12) | (((word >>> 7) & 1) << 11) |
            (((word >>> 25) & 63) << 5) | (((word >>> 8) & 15) << 1), 13);
          next = (pc + imm) >>> 0;
        }
        break;
      }
      case 0x03: { // Loads
        if (rd >= registers.length || rs1 >= registers.length ||
            (funct3 !== 0 && funct3 !== 1 && funct3 !== 2 && funct3 !== 4 && funct3 !== 5)) {
          return illegal();
        }
        const size = 1 << (funct3 & 3);
        const address = (a + immI) >>> 0;
        if (address % size) return trap("load-address-misaligned", address);
        let raw = onLoad?.(address, size);
        if (raw === undefined) {
          if (address + size > memory.length) return trap("load-access-fault", address);
          raw = read(address, size);
        }
        const bits = size * 8;
        const value = (raw & (0xffffffff >>> (32 - bits))) >>> 0;
        result = funct3 < 2 ? signed(value, bits) : value;
        break;
      }
      case 0x23: { // Stores
        if (rs1 >= registers.length || rs2 >= registers.length || funct3 > 2) return illegal();
        const size = 1 << funct3;
        const imm = signed((funct7 << 5) | rd, 12);
        const address = (a + imm) >>> 0;
        if (address % size) return trap("store-address-misaligned", address);
        const value = (b & (0xffffffff >>> (32 - size * 8))) >>> 0;
        if (onStore?.(address, size, value) !== true) {
          if (address + size > memory.length) return trap("store-access-fault", address);
          for (let i = 0; i < size; i++) memory[address + i] = value >>> (8 * i);
        }
        record.memAddress = address;
        record.memSize = size;
        record.memValue = value;
        break;
      }
      case 0x13: // Register-immediate ALU
        if (rd >= registers.length || rs1 >= registers.length) return illegal();
        switch (funct3) {
          case 0: result = a + immI; break;
          case 1:
            if (funct7 !== 0) return illegal();
            result = a << rs2;
            break;
          case 2: result = Number((a | 0) < immI); break;
          case 3: result = Number(a < (immI >>> 0)); break;
          case 4: result = a ^ immI; break;
          case 5:
            if (funct7 !== 0 && funct7 !== 0x20) return illegal();
            result = funct7 === 0 ? a >>> rs2 : a >> rs2;
            break;
          case 6: result = a | immI; break;
          case 7: result = a & immI; break;
        }
        break;
      case 0x33: // Register-register ALU
        if (rd >= registers.length || rs1 >= registers.length || rs2 >= registers.length ||
            (funct7 !== 0 && !(funct7 === 0x20 && (funct3 === 0 || funct3 === 5)))) return illegal();
        switch (funct3) {
          case 0: result = funct7 === 0 ? a + b : a - b; break;
          case 1: result = a << (b & 31); break;
          case 2: result = Number((a | 0) < (b | 0)); break;
          case 3: result = Number(a < b); break;
          case 4: result = a ^ b; break;
          case 5: result = funct7 === 0 ? a >>> (b & 31) : a >> (b & 31); break;
          case 6: result = a | b; break;
          case 7: result = a & b; break;
        }
        break;
      case 0x0f:
        if (funct3 !== 0) return illegal(); // FENCE is a no-op in this memory model.
        break;
      case 0x73:
        if (word === 0x00000073) return trap("ecall", 0);
        if (word === 0x00100073) return trap("breakpoint", pc);
        return illegal();
      default:
        return illegal();
    }

    if (next & 3) return trap("instruction-address-misaligned", next);
    if (result !== undefined && rd !== 0) {
      registers[rd] = record.value = result >>> 0;
      record.rd = rd;
    }
    pc = record.nextPc = next;
    return record;
  }

  return { reset, step, getState, setState };
}
