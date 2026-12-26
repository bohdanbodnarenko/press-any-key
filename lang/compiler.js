import { parse } from './parser.js';

const binaryInstructions = {
  '+': ['add a0, t0, a0'],
  '-': ['sub a0, t0, a0'],
  '&': ['and a0, t0, a0'],
  '|': ['or a0, t0, a0'],
  '^': ['xor a0, t0, a0'],
  '<<': ['sll a0, t0, a0'],
  '>>': ['sra a0, t0, a0'],
  '==': ['sub a0, t0, a0', 'sltiu a0, a0, 1'],
  '!=': ['sub a0, t0, a0', 'sltu a0, zero, a0'],
  '<': ['slt a0, t0, a0'],
  '>': ['slt a0, a0, t0'],
  '<=': ['slt a0, a0, t0', 'xori a0, a0, 1'],
  '>=': ['slt a0, t0, a0', 'xori a0, a0, 1'],
};

class Compiler {
  constructor(program) {
    this.program = program;
    this.assembly = [];
    this.instructions = [];
    this.sourceMap = {
      lineToAddresses: Array.from({ length: program.lineCount + 1 }, () => []),
      addressToLine: {},
    };
    this.labelIndex = 0;
  }

  emit(text, token) {
    const address = 4 * this.instructions.length;
    const sourceLine = token?.line ?? null;
    if (address >= 0x10000) {
      throw new Error('compiled code exceeds Lantern’s 64 KiB ROM');
    }
    this.assembly.push(`    ${text}`);
    this.instructions.push({ address, sourceLine, assemblyLine: this.assembly.length });
    this.sourceMap.addressToLine[address] = sourceLine;
    if (sourceLine !== null) this.sourceMap.lineToAddresses[sourceLine].push(address);
  }

  label(name) {
    this.assembly.push(`${name}:`);
  }

  newLabel(name) {
    return `lang_${name}_${this.labelIndex++}`;
  }

  push(token) {
    this.emit('addi sp, sp, -4', token);
    this.emit('sw a0, 0(sp)', token);
  }

  pop(register, token) {
    this.emit(`lw ${register}, 0(sp)`, token);
    this.emit('addi sp, sp, 4', token);
  }

  literal(value, token) {
    const low = (value << 20) >> 20;
    if (low !== value) {
      const upper = ((value - low) / 0x1000) & 0xfffff;
      this.emit(`lui a0, 0x${upper.toString(16)}`, token);
      if (low !== 0) this.emit(`addi a0, a0, ${low}`, token);
    } else {
      this.emit(`addi a0, zero, ${low}`, token);
    }
  }

  multiply(token) {
    const loop = this.newLabel('multiply');
    const skip = this.newLabel('skip_add');
    const done = this.newLabel('product');
    this.emit('addi t1, zero, 0  # product', token);
    this.label(loop);
    this.emit(`beq a0, zero, ${done}`, token);
    this.emit('andi t2, a0, 1  # lowest multiplier bit', token);
    this.emit(`beq t2, zero, ${skip}`, token);
    this.emit('add t1, t1, t0', token);
    this.label(skip);
    this.emit('slli t0, t0, 1', token);
    this.emit('srli a0, a0, 1', token);
    this.emit(`jal zero, ${loop}`, token);
    this.label(done);
    this.emit('addi a0, t1, 0', token);
  }

  binary(node) {
    const { token, left, right } = node;
    this.expression(left);
    const op = token.text;
    if (right.kind === 'integer' && right.token.line === token.line && (op === '+' || op === '-')) {
      const immediate = op === '+' ? right.value : -right.value;
      if (immediate >= -2048 && immediate <= 2047) {
        this.emit(`addi a0, a0, ${immediate}`, token);
        return;
      }
    }
    this.push(token);
    this.expression(right);
    this.pop('t0', token);
    if (op === '*') {
      this.multiply(token);
    } else {
      for (const instruction of binaryInstructions[op]) this.emit(instruction, token);
    }
  }

  expression(node) {
    const { token } = node;
    switch (node.kind) {
      case 'integer':
        this.literal(node.value, token);
        break;
      case 'variable':
        this.emit(`lw a0, ${node.slot * 4}(s0)  # ${token.text}`, token);
        break;
      case 'unary':
        this.expression(node.operand);
        this.emit(token.text === '-' ? 'sub a0, zero, a0' : 'sltiu a0, a0, 1', token);
        break;
      case 'binary':
        this.binary(node);
        break;
      case 'call':
        for (const arg of node.args) {
          this.expression(arg);
          this.push(arg.token);
        }
        for (let i = node.args.length - 1; i >= 0; i--) this.pop(`a${i}`, token);
        this.emit(`jal ra, fn_${token.text}`, token);
        break;
      case 'read':
        this.expression(node.address);
        this.emit(`${node.size === 1 ? 'lbu' : 'lw'} a0, 0(a0)`, token);
        break;
    }
  }

  // The nearby branch skips the jump, so a large body can still fit in ROM.
  jumpIfZero(target, token) {
    const fallThrough = this.newLabel('nonzero');
    this.emit(`bne a0, zero, ${fallThrough}`, token);
    this.emit(`jal zero, ${target}`, token);
    this.label(fallThrough);
  }

  block(block, epilogue) {
    for (const node of block.statements) {
      const { token } = node;
      switch (node.kind) {
        case 'assign':
          this.expression(node.value);
          this.emit(`sw a0, ${node.slot * 4}(s0)  # ${node.name.text}`, token);
          break;
        case 'discard':
          this.expression(node.value);
          break;
        case 'return':
          this.expression(node.value);
          this.emit(`jal zero, ${epilogue}`, token);
          break;
        case 'write':
          this.expression(node.address);
          this.push(token);
          this.expression(node.value);
          this.pop('t0', token);
          this.emit(`${node.size === 1 ? 'sb' : 'sw'} a0, 0(t0)`, token);
          break;
        case 'if': {
          const end = this.newLabel('end_if');
          const otherwise = node.otherwise ? this.newLabel('else') : end;
          this.expression(node.test);
          this.jumpIfZero(otherwise, token);
          this.block(node.body, epilogue);
          if (node.otherwise) {
            this.emit(`jal zero, ${end}`, token);
            this.label(otherwise);
            this.block(node.otherwise, epilogue);
          }
          this.label(end);
          break;
        }
        case 'while': {
          const start = this.newLabel('while');
          const end = this.newLabel('end_while');
          this.label(start);
          this.expression(node.test);
          this.jumpIfZero(end, token);
          this.block(node.body, epilogue);
          this.emit(`jal zero, ${start}`, token);
          this.label(end);
          break;
        }
      }
    }
  }

  function(fn) {
    const { token, name, params, body, slots } = fn;
    const frameSize = Math.ceil((slots * 4 + 8) / 16) * 16;
    if (frameSize > 2032) {
      throw new Error(`line ${token.line}: '${name.text}' exceeds 506 variable slots`);
    }

    const epilogue = this.newLabel('return');
    this.assembly.push('');
    this.label(`fn_${name.text}`);
    this.emit(`addi sp, sp, -${frameSize}  # reserve frame`, token);
    this.emit(`sw ra, ${frameSize - 4}(sp)  # return address`, token);
    this.emit(`sw s0, ${frameSize - 8}(sp)  # caller\'s frame pointer`, token);
    this.emit('addi s0, sp, 0', token);
    params.forEach(({ token: param, slot }, i) => {
      this.emit(`sw a${i}, ${slot * 4}(s0)  # parameter ${param.text}`, param);
    });
    this.block(body, epilogue);
    if (body.statements.at(-1)?.kind !== 'return') this.literal(0, body.end);
    this.label(epilogue);
    this.emit(`lw ra, ${frameSize - 4}(sp)`, body.end);
    this.emit(`lw s0, ${frameSize - 8}(sp)`, body.end);
    this.emit(`addi sp, sp, ${frameSize}`, body.end);
    this.emit('jalr zero, ra, 0', body.end);
  }

  compile() {
    this.emit('lui sp, 0x20  # top of RAM');
    this.emit('jal ra, fn_main');
    const halt = this.instructions.length * 4;
    this.label('lang_halt');
    this.emit('jal zero, lang_halt  # main has returned');
    for (const fn of this.program.functions.values()) this.function(fn);
    return {
      assembly: this.assembly.join('\n') + '\n',
      entry: 0,
      halt,
      instructions: this.instructions,
      sourceMap: this.sourceMap,
    };
  }
}

export function compile(source) {
  return new Compiler(parse(source)).compile();
}
