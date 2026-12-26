// From a key on the reader's keyboard to the code the machine receives: ASCII 32..126, Enter 13,
// Backspace 8, 0 = not a key for the machine.
//
// The machine knows ASCII only. On a layout that types other letters (Ukrainian, Greek, ...) and for
// dead keys, the place of the key on the keyboard decides: "any key" has to mean any key.
const PLACES = {
  Backquote: '`~', Minus: '-_', Equal: '=+', BracketLeft: '[{', BracketRight: ']}', Backslash: '\\|',
  Semicolon: ';:', Quote: '\'"', Comma: ',<', Period: '.>', Slash: '/?', IntlBackslash: '\\|', Space: '  ',
};
const DIGITS = [')', '!', '@', '#', '$', '%', '^', '&', '*', '('];
const CONTROLS = { Enter: 13, Backspace: 8 };
const NAMELESS = new Set(['Dead', 'Process', 'Unidentified']);

export function keyCode(event) {
  const code = codeFor(event), { key = '', type, repeat } = event;
  // What the reader's own layout typed, when the machine gets another character for it.
  if (type === 'keydown' && !repeat) sent = code && key.length === 1 && key !== String.fromCharCode(code) ? { code, char: key } : null;
  return code;
}

let sent = null; // { code, char } of the last real key, until it is asked for
/** The character the reader's keyboard sent where the machine got `code`, or '' when they are the same. Asked once a key. */
export function typedFor(code) {
  if (!sent || sent.code !== code) return '';
  const { char } = sent;
  sent = null;
  return char;
}

function codeFor(event) {
  const { key, code = '' } = event;
  if (!key) return 0;
  if (key in CONTROLS) return CONTROLS[key];
  if (key.length === 1) {
    const n = key.charCodeAt(0);
    if (n >= 32 && n < 127) return n;
  } else if (!NAMELESS.has(key)) return 0; // Shift, F5, arrows
  const shift = !!event.shiftKey;
  const letter = /^Key([A-Z])$/.exec(code), digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (letter) {
    const caps = !!(event.getModifierState && event.getModifierState('CapsLock'));
    return shift !== caps ? letter[1].charCodeAt(0) : letter[1].toLowerCase().charCodeAt(0);
  }
  if (digit) return (shift ? DIGITS[digit[1]] : digit[1]).charCodeAt(0);
  return code in PLACES ? PLACES[code].charCodeAt(shift ? 1 : 0) : 0;
}
