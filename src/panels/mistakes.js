// What the parser, the compiler and the assembler say, in plain words and both languages.
//
// Their messages are English and technical; each is matched here to a text in text.js. The test
// (mistakes.test.mjs) reads every message out of their sources and fails if one is not matched.
import { READY } from './wick.js';

const READY_NAMES = new Set(READY.map((w) => w.name));
const WICK = [
  [/^invalid integer '(.*)'$/s, 'number'],
  [/^expected ';'$/, 'semicolon'],
  [/^expected '}'$/, 'open'],
  [/^expected 'fn'$/, 'outside'],
  [/^expected '(.*)'$/s, 'expected'],
  [/^expected a name$/, 'name'],
  [/^'(.*)' is already declared here$/s, 'twice'],
  [/^unknown variable '(.*)'$/s, 'unknown'],
  [/^duplicate function '(.*)'$/s, 'twoFunctions'],
  [/^functions take at most eight parameters$/, 'eight'],
  [/^expected a function named main$/, 'main'],
  [/^main takes no parameters$/, 'mainEmpty'],
  [/^unknown function '(.*)'$/s, 'noWord'],
  [/^'(.*)' takes (.*) argument\(s\)$/s, 'values'],
  [/^expected a statement or function call$/, 'alone'],
  [/^integer literal exceeds 32 bits$/, 'big'],
  [/^compiled code exceeds /, 'room'],
  [/^'(.*)' exceeds 506 variable slots$/s, 'names'],
];
const ASSEMBLY = [
  [/^unknown instruction '(.*)'$/s, 'noInstruction'],
  [/^unknown directive '(.*)'$/s, 'noDirective'],
  [/^wrong number of operands for '(.*)'$/s, 'parts'],
  [/^'(.*)' takes .* operands?.*, got/s, 'parts'],
  [/^operand missing next to a comma$/, 'comma'],
  [/^register expected but found (.*)$/s, 'register'],
  [/^register '(.*)' cannot be used as a value$/s, 'registerValue'],
  [/^'(.*)' needs an address of the form/s, 'address'],
  [/^'(.*)' needs a (?:string|name)/s, 'parts'],
  [/^undefined symbol '(.*)'$/s, 'noLabel'],
  [/^no label '(.*):' for/s, 'noLabel'],
  [/^'(.*)' must be defined before this line$/s, 'later'],
  [/^'(.*)' is defined in terms of itself$/s, 'itself'],
  [/^'(.*)' is already defined on line/s, 'labelTwice'],
  [/^'(.*)' is a register name$/s, 'labelName'],
  [/^(.*) cannot be a label$/s, 'labelName'],
  [/^'(\.)' cannot be defined$/, 'labelName'],
  [/^value (.*) does not fit in /s, 'fit'],
  [/^\S.* (-?\d+) is out of range \(/, 'fit'],
  [/^fill value (.*) does not fit in a byte$/s, 'fit'],
  [/^escape (.*) does not fit in a byte$/s, 'fit'],
  [/^bad number '(.*)'$/s, 'number'],
  [/^'(.*)' has a leading zero/s, 'zero'],
  [/^division by zero$/, 'byZero'],
  [/^shift by (.*) is out of range/s, 'fit'],
  [/^string is not closed$/, 'quote'],
  [/^character literal is not closed$/, 'quote'],
  [/^empty character literal$/, 'one'],
  [/^'(.*)' is not ASCII/s, 'letterPlain'],
  [/^unknown escape '(.*)'$/s, 'read'],
  [/^unexpected character '(.*)'$/s, 'read'],
  [/^unexpected (.*)$/s, 'read'],
  [/^expected '\)' but found (.*)$/s, 'read'],
  [/^expression expected but found (.*)$/s, 'read'],
  [/^instruction expected but found (.*)$/s, 'read'],
  [/^fence set expected .* but found (.*)$/s, 'read'],
  [/^expected %hi/, 'incomplete'],
  [/^expression expected$/, 'incomplete'],
  [/^value cannot be determined$/, 'incomplete'],
  [/^instruction at .*, which is not a multiple of 4/s, 'four'],
  [/^output is larger than /, 'place'],
  [/^address does not fit in 32 bits$/, 'place'],
  [/^\.org .* is behind /s, 'place'],
  [/^\.align .* is out of range/s, 'place'],
  [/^negative length /, 'place'],
  [/^bad base address /, 'place'],
];

/** explainMistake("line 3, column 5: expected ';'", language) -> { line, column, key, vars, raw } */
export function explainMistake(message, language) {
  const at = /^line (\d+)(?:, column (\d+))?: (.*)$/s.exec(message), raw = at ? at[3] : message;
  const line = at ? +at[1] : 0, column = at && at[2] ? +at[2] : 0;
  for (const [pattern, id] of language === 'lantern' ? WICK : ASSEMBLY) {
    const m = pattern.exec(raw);
    if (!m) continue;
    const what = (m[1] || '').replace(/^'(.*)'$/s, '$1');
    // Where a value should stand the parser asks for a number, whatever it finds instead.
    if (language === 'lantern' && id === 'number' && !/^[0-9]/.test(what)) return { line, column, key: 'prog.err.incomplete', vars: {}, raw };
    if (id === 'values' && READY_NAMES.has(what)) return { line, column, key: 'prog.err.use.' + what, vars: {}, raw };
    // The text about unclosed quotes names the quote: ' for one character, " for a text.
    return { line, column, key: 'prog.err.' + id, vars: { what, n: m[2] || '', quote: /character/.test(raw) ? "'" : '"' }, raw };
  }
  return { line, column, key: 'prog.err.other', vars: { what: raw }, raw };
}
