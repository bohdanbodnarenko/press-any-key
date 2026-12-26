import { parse } from './parser.js';

function binary(op, left, right) {
  switch (op) {
    case '+': return (left + right) | 0;
    case '-': return (left - right) | 0;
    case '*': return Math.imul(left, right);
    case '&': return left & right;
    case '|': return left | right;
    case '^': return left ^ right;
    case '<<': return left << right;
    case '>>': return left >> right;
    case '==': return Number(left === right);
    case '!=': return Number(left !== right);
    case '<': return Number(left < right);
    case '<=': return Number(left <= right);
    case '>': return Number(left > right);
    case '>=': return Number(left >= right);
  }
}

class Interpreter {
  constructor(program, { read = () => 0, write = () => {}, maxSteps = 100_000 }) {
    this.functions = program.functions;
    this.read = read;
    this.write = write;
    this.remaining = maxSteps;
  }

  tick(token) {
    if (--this.remaining < 0) throw new Error(`line ${token.line}: interpreter step limit exceeded`);
  }

  *expression(node, locals) {
    this.tick(node.token);
    switch (node.kind) {
      case 'integer':
        return node.value;
      case 'variable':
        return locals[node.slot];
      case 'unary': {
        const value = yield* this.expression(node.operand, locals);
        return node.token.text === '-' ? -value | 0 : Number(value === 0);
      }
      case 'binary': {
        const left = yield* this.expression(node.left, locals);
        const right = yield* this.expression(node.right, locals);
        return binary(node.token.text, left, right);
      }
      case 'call': {
        const args = [];
        for (const arg of node.args) args.push(yield* this.expression(arg, locals));
        return yield { name: node.token.text, args };
      }
      case 'read': {
        const address = (yield* this.expression(node.address, locals)) >>> 0;
        const value = this.read(address, node.size);
        return node.size === 1 ? value & 255 : value | 0;
      }
    }
  }

  *block(block, locals) {
    for (const node of block.statements) {
      this.tick(node.token);
      switch (node.kind) {
        case 'assign':
          locals[node.slot] = yield* this.expression(node.value, locals);
          break;
        case 'discard':
          yield* this.expression(node.value, locals);
          break;
        case 'return':
          return yield* this.expression(node.value, locals);
        case 'write': {
          const address = (yield* this.expression(node.address, locals)) >>> 0;
          const value = yield* this.expression(node.value, locals);
          this.write(address, node.size, node.size === 1 ? value & 255 : value >>> 0);
          break;
        }
        case 'if': {
          const chosen = (yield* this.expression(node.test, locals)) ? node.body : node.otherwise;
          if (chosen) {
            const result = yield* this.block(chosen, locals);
            if (result !== undefined) return result;
          }
          break;
        }
        case 'while':
          while (yield* this.expression(node.test, locals)) {
            const result = yield* this.block(node.body, locals);
            if (result !== undefined) return result;
          }
          break;
      }
    }
  }

  enter(name, args) {
    const fn = this.functions.get(name);
    const locals = new Int32Array(fn.slots);
    locals.set(args);
    return this.block(fn.body, locals);
  }

  run() {
    // Suspend the caller on a language call. Deep language recursion need not grow the JS stack.
    const stack = [this.enter('main', [])];
    let result;
    while (stack.length) {
      const next = stack.at(-1).next(result);
      if (next.done) {
        stack.pop();
        result = next.value ?? 0;
      } else {
        stack.push(this.enter(next.value.name, next.value.args));
        result = undefined;
      }
    }
    return result;
  }
}

export function interpret(source, options = {}) {
  return new Interpreter(parse(source), options).run();
}
