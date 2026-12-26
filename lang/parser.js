// Shared syntax and name resolution. Each variable reference carries its resolved frame slot.
const reserved = new Set([
  'fn', 'let', 'if', 'else', 'while', 'return', 'read8', 'read32', 'write8', 'write32',
]);

const precedence = new Map([
  ['|', 1], ['^', 2], ['&', 3], ['==', 4], ['!=', 4],
  ['<', 5], ['<=', 5], ['>', 5], ['>=', 5], ['<<', 6], ['>>', 6],
  ['+', 7], ['-', 7], ['*', 8],
]);

function fail(token, message) {
  throw new SyntaxError(`line ${token.line}, column ${token.column}: ${message}`);
}

export function scanLantern(source) {
  const pattern = /\/\/[^\r\n]*|\r\n?|\n|[^\S\r\n]+|[A-Za-z_][A-Za-z_0-9]*|[0-9][A-Za-z_0-9]*|==|!=|<=|>=|<<|>>|[{}();,=+*<>!&|^-]|./gy;
  const tokens = [];
  let line = 1;
  let lineStart = 0;
  for (const match of source.matchAll(pattern)) {
    const [text] = match;
    const start = match.index;
    const end = start + text.length;
    if (text === '\r' || text === '\n' || text === '\r\n') {
      line++;
      lineStart = end;
    } else if (text.trim() !== '') {
      let kind = 'invalid';
      if (text.startsWith('//')) kind = 'comment';
      else if (reserved.has(text)) kind = 'keyword';
      else if (/^[A-Za-z_]/.test(text)) kind = 'identifier';
      else if (/^(?:[0-9]+|0[xX][0-9a-fA-F]+)$/.test(text)) kind = 'number';
      else if (/^[{}();,]$/.test(text)) kind = 'punctuation';
      else if (/^[=+*<>!&|^-]+$/.test(text)) kind = 'operator';
      tokens.push({ text, kind, line, column: start - lineStart + 1, start, end });
    }
  }
  tokens.push({ text: '', kind: 'end', line, column: source.length - lineStart + 1,
    start: source.length, end: source.length });
  return tokens;
}

function tokenize(source) {
  return scanLantern(source).filter(token => {
    if (token.kind === 'invalid' && /^[0-9]/.test(token.text)) {
      fail(token, `invalid integer '${token.text}'`);
    }
    return token.kind !== 'comment';
  });
}

class Parser {
  constructor(source) {
    this.tokens = tokenize(source);
    this.index = 0;
    this.calls = [];
    this.scope = [];
  }

  peek() {
    return this.tokens[this.index];
  }

  take(text) {
    if (this.peek().text === text) return this.tokens[this.index++];
  }

  expect(text) {
    return this.take(text) ?? fail(this.peek(), `expected '${text}'`);
  }

  name() {
    const token = this.peek();
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(token.text) || reserved.has(token.text)) {
      fail(token, 'expected a name');
    }
    this.index++;
    return token;
  }

  declare(token) {
    const scope = this.scope.at(-1);
    if (scope.has(token.text)) fail(token, `'${token.text}' is already declared here`);
    const slot = this.slots++;
    scope.set(token.text, slot);
    return slot;
  }

  resolve(token) {
    for (let i = this.scope.length - 1; i >= 0; i--) {
      const slot = this.scope[i].get(token.text);
      if (slot !== undefined) return slot;
    }
    fail(token, `unknown variable '${token.text}'`);
  }

  list(end, parseItem) {
    const items = [];
    if (!this.take(end)) {
      do {
        items.push(parseItem());
      } while (this.take(','));
      this.expect(end);
    }
    return items;
  }

  program() {
    const functions = new Map();
    while (this.peek().text !== '') {
      const token = this.expect('fn');
      const name = this.name();
      if (functions.has(name.text)) fail(name, `duplicate function '${name.text}'`);
      this.scope = [new Map()];
      this.slots = 0;
      this.expect('(');
      const params = this.list(')', () => {
        const param = this.name();
        if (this.slots === 8) fail(param, 'functions take at most eight parameters');
        return { token: param, slot: this.declare(param) };
      });
      const body = this.block(false);
      functions.set(name.text, { token, name, params, body, slots: this.slots });
    }
    const main = functions.get('main');
    if (!main) fail(this.peek(), 'expected a function named main');
    if (main.params.length) fail(main.name, 'main takes no parameters');
    for (const call of this.calls) {
      const target = functions.get(call.token.text);
      if (!target) fail(call.token, `unknown function '${call.token.text}'`);
      if (target.params.length !== call.args.length) {
        fail(call.token, `'${call.token.text}' takes ${target.params.length} argument(s)`);
      }
    }
    return { functions, lineCount: this.tokens.at(-1).line };
  }

  block(nested = true) {
    this.expect('{');
    if (nested) this.scope.push(new Map());
    const statements = [];
    let end;
    while (!(end = this.take('}'))) {
      if (this.peek().text === '') fail(this.peek(), "expected '}'");
      statements.push(this.statement());
    }
    if (nested) this.scope.pop();
    return { statements, end };
  }

  statement() {
    const token = this.peek();
    const kind = token.text;
    if (this.take('let')) {
      const name = this.name();
      this.expect('=');
      const value = this.expression();
      this.expect(';');
      return { kind: 'assign', token, name, slot: this.declare(name), value };
    }
    if (this.take('if') || this.take('while')) {
      this.expect('(');
      const test = this.expression();
      this.expect(')');
      const body = this.block();
      const otherwise = kind === 'if' && this.take('else') ? this.block() : null;
      return { kind, token, test, body, otherwise };
    }
    if (this.take('return')) {
      const value = this.expression();
      this.expect(';');
      return { kind, token, value };
    }
    if (this.take('write8') || this.take('write32')) {
      this.expect('(');
      const address = this.expression();
      this.expect(',');
      const value = this.expression();
      this.expect(')');
      this.expect(';');
      return { kind: 'write', token, size: kind === 'write8' ? 1 : 4, address, value };
    }
    if (this.tokens[this.index + 1]?.text === '=') {
      const name = this.name();
      const slot = this.resolve(name);
      this.expect('=');
      const value = this.expression();
      this.expect(';');
      return { kind: 'assign', token, name, slot, value };
    }
    const value = this.expression();
    if (value.kind !== 'call') fail(token, 'expected a statement or function call');
    this.expect(';');
    return { kind: 'discard', token, value };
  }

  expression(minimum = 1) {
    let left = this.prefix();
    for (;;) {
      const token = this.peek();
      const rank = precedence.get(token.text);
      if (rank === undefined || rank < minimum) return left;
      this.index++;
      const right = this.expression(rank + 1);
      left = { kind: 'binary', token, left, right };
    }
  }

  prefix() {
    const token = this.peek();
    if (this.take('-') || this.take('!')) {
      return { kind: 'unary', token, operand: this.prefix() };
    }
    if (this.take('(')) {
      const value = this.expression();
      this.expect(')');
      return value;
    }
    if (/^[0-9]/.test(token.text)) {
      this.index++;
      const value = Number(token.text);
      if (value > 0xffffffff) fail(token, 'integer literal exceeds 32 bits');
      return { kind: 'integer', token, value: value | 0 };
    }
    if (this.take('read8') || this.take('read32')) {
      this.expect('(');
      const address = this.expression();
      this.expect(')');
      return { kind: 'read', token, size: token.text === 'read8' ? 1 : 4, address };
    }
    this.name();
    if (this.take('(')) {
      const call = { kind: 'call', token, args: this.list(')', () => this.expression()) };
      this.calls.push(call);
      return call;
    }
    return { kind: 'variable', token, slot: this.resolve(token) };
  }
}

export function parse(source) {
  return new Parser(source).program();
}
