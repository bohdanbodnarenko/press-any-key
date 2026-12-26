// Every message of the parser, the compiler and the assembler has plain words in both languages.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { explainMistake } from '../../src/panels/mistakes.js';
import { PANEL_TEXT } from '../../src/panels/text.js';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
function messages(path) {
  const out = [];
  for (const [, raw] of read(path).matchAll(/(?:\bfail\(|\bError\()(?:[^\n]*?,\s*)??(`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\)/g)) {
    let text = raw.slice(1, -1).replace(/\\(['"`])/g, '$1');
    if (text === '${e.message}' || /^line \$\{\w*[.\w]*\}(, column [^:]*)?: \$\{/.test(text)) { if (!/'\$\{unsettled/.test(text)) continue; }
    while (/\$\{[^{}]*\}/.test(text)) text = text.replace(/\$\{[^{}]*\}/, 'q7'); // any value
    out.push(text.replace(/^line q7: /, ''));
  }
  return out;
}
let count = 0;
for (const [path, language] of [['lang/parser.js', 'lantern'], ['lang/compiler.js', 'lantern'], ['src/asm.js', 'assembly']]) {
  const list = messages(path), calls = (read(path).match(/\bfail\((?!message|token, message)|new (?:Syntax)?Error\((?!message)/g) || []).length;
  console.log(`${path}: ${list.length} messages read, ${calls} places`);
  assert.ok(list.length >= calls - 2, 'messages were missed');
  for (const text of list) {
    const found = explainMistake('line 3: ' + text, language);
    assert.notEqual(found.key, 'prog.err.other', `${path}: no plain words for "${text}"`);
    assert.equal(found.line, 3);
    for (const lang of ['en', 'uk']) {
      const words = PANEL_TEXT[lang][found.key];
      assert.ok(words, `${lang}: ${found.key}`);
      for (const [, name] of words.matchAll(/\{(\w+)\}/g)) assert.ok(found.vars[name] !== undefined || found.key.endsWith('quote'), `${found.key} {${name}}`);
    }
    count++;
  }
}
console.log(`MISTAKES OK: ${count} messages, two languages`);
