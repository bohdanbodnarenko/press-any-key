import assert from 'node:assert/strict';
import { analyzeDocument, executionHighlight, highlightTokens } from '../editor-model/index.js';

const lanternText = '// demo\r\nfn main() {\r\n  let letter = read8(0x30000);\r\n  return letter - 32;\r\n}\r\n';
const lantern = analyzeDocument(lanternText);
assert.deepEqual(lantern.diagnostics, []);
assert.deepEqual(lantern.tokens.slice(0, 3).map(({ text, kind, line, column }) => [text, kind, line, column]), [
  ['// demo', 'comment', 1, 1], ['fn', 'keyword', 2, 1], ['main', 'identifier', 2, 4],
]);
for (const token of lantern.tokens) assert.equal(lanternText.slice(token.start, token.end), token.text);
assert.equal(lantern.tokens.find(token => token.text === '0x30000').kind, 'number');
assert.equal(lantern.tokens.find(token => token.text === '-').kind, 'operator');

const read = lantern.view.instructions.find(instruction => instruction.mnemonic === 'lbu');
assert.deepEqual(executionHighlight(lantern.view, read.address), {
  address: read.address, sourceLine: 3, assemblyLine: read.assemblyLine,
});
assert.equal(executionHighlight(lantern.view, lantern.view.halt).sourceLine, null);
assert.equal(executionHighlight(lantern.view, 3), null);

const sourceError = analyzeDocument('fn main() {\n  return missing;\n}');
assert.deepEqual(sourceError.diagnostics, [{
  line: 2, column: 10, endColumn: 17, precision: 'token', message: "unknown variable 'missing'",
}]);
assert.equal(sourceError.view, null);
assert.equal(executionHighlight(sourceError.view, 0), null);
const malformed = analyzeDocument('fn main() { return 0xg; }');
assert.equal(malformed.tokens.find(token => token.text === '0xg').kind, 'invalid');
assert.match(malformed.diagnostics[0].message, /invalid integer/);

const asmText = 'entry: LI a0, 0x12345fff # long immediate\r\n1: beq a0, zero, 1b ; comment\n.ascii "a#;\\\"b"\n';
const assembly = analyzeDocument(asmText, { language: 'assembly' });
assert.deepEqual(assembly.diagnostics, []);
assert.deepEqual(assembly.tokens.slice(0, 7).map(({ text, kind }) => [text, kind]), [
  ['entry', 'label'], [':', 'punctuation'], ['LI', 'mnemonic'], ['a0', 'register'],
  [',', 'punctuation'], ['0x12345fff', 'number'], ['# long immediate', 'comment'],
]);
assert.deepEqual(assembly.tokens.filter(token => token.line === 3).map(token => token.kind), ['directive', 'string']);
assert.ok(assembly.tokens.some(token => token.text === '1b' && token.kind === 'identifier'));
for (const token of assembly.tokens) assert.equal(asmText.slice(token.start, token.end), token.text);
assert.deepEqual(executionHighlight(assembly.view, 4), { address: 4, sourceLine: 1, assemblyLine: 1 });
assert.equal(executionHighlight(assembly.view, 12), null);
assert.ok(highlightTokens('.loop:\taddi x1, x1, 1', 'assembly').some(token => token.kind === 'label'));

const assemblyError = analyzeDocument('nop\n  addi a0, zero, bad\n', { language: 'assembly' });
assert.deepEqual(assemblyError.diagnostics, [{
  line: 2, column: 1, endColumn: 21, precision: 'line', message: "undefined symbol 'bad'",
}]);
assert.throws(() => highlightTokens('', 'other'), /Unknown language/);
console.log('Editor model: Lantern and assembly tokens, diagnostic ranges, and PC highlighting checked');
