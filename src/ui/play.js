// The programs a reader can play with, and the keys to do it for a reader without a keyboard.
//
// createPlay({ press, onclose }) -> play
//   play.el             a panel with how to play and the program's keys; the shell places it
//   play.show(name, keys)  for a program by name; without keys of its own, or given here, it is one to type into
//   play.hide()
//   play.down(code)     a key of the machine is down, whoever pressed it; 0 when it is up
//   play.texts()        after a change of language
// A key here is the same press as on the reader's own keyboard: the machine cannot tell them apart.
import { t } from '../strings.js';
import { T } from './tokens.js';
import { h, setText, setAttr, flag, button, ICON, onSlideOff } from './dom.js';
import { nameOf } from './intro.js';

/** Programs in the order they are offered. */
export const PROGRAMS = ['game', 'monitor', 'automaton'];

const TAP = T.motion.fast;
const code = (ch) => ch.charCodeAt(0);
const ENTER = 13, BACK = 8, SPACE = 32;
const TYPING = [[...'qwertyuiop'].map(code), [...'asdfghjkl'].map(code), [...'zxcvbnm'].map(code).concat(BACK), [SPACE, ENTER]];
const KEYS = { game: [[code('a'), code('d'), ENTER]], automaton: [[code('r'), code('s'), code('n'), SPACE]] };

export function createPlay({ press, onclose }) {
  const title = h('h2'), about = h('p'), rows = h('div', { class: 'rows', role: 'group' });
  const close = button('icon', ICON.close, () => onclose());
  const el = h('section', { class: 'pad panel enter', hidden: true }, h('header', {}, h('div', {}, title, about), close), rows);
  let name = '';

  function cap(c, typing) {
    let end = null;
    const up = () => { if (end) end(); end = null; };
    const b = button('mono solid', '', (e) => {
      if (e.detail) return; // a real pointer was handled below; this is a key or a screen reader
      end = press('pad ' + c, c);
      setTimeout(up, TAP);
    });
    b.dataset.code = c;
    b.textContent = c === BACK ? '\u232b' : c < 33 ? nameOf(c) : typing ? String.fromCharCode(c) : String.fromCharCode(c).toUpperCase();
    b.setAttribute('aria-label', t('intro.letter', { key: c < 33 ? nameOf(c) : b.textContent }));
    b.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      flag(el, 'played', true); // how to play has been read: a small phone gives its lines to the drawing
      try { b.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      up();
      end = press('pad ' + c, c);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(type, up);
    onSlideOff(b, up);
    return b;
  }

  const play = {
    el,
    get name() { return name; },
    show(program, keys) {
      name = program;
      const own = keys ? [keys] : KEYS[program], typing = !own;
      flag(el, 'typing', typing);
      flag(el, 'played', false);
      rows.replaceChildren(...(own || TYPING).map((row) => h('div', {}, ...row.map((c) => cap(c, typing)))));
      play.texts();
      el.hidden = false;
    },
    hide() { el.hidden = true; },
    down(c) {
      // The machine's keyboard has no lower case: a and A are one key.
      const same = (x) => (x === c || (c > 64 && c < 91 && x === c + 32) ? 1 : 0);
      for (const b of rows.querySelectorAll('button')) flag(b, 'down', c && same(+b.dataset.code));
    },
    texts() {
      if (!name) return;
      const known = PROGRAMS.includes(name);
      setText(title, t(known ? 'prog.pick.' + name : 'play.own'));
      setText(about, t(known ? 'prog.about.' + name : 'prog.about.own'));
      setAttr(el, 'aria-label', title.textContent);
      setAttr(rows, 'aria-label', t('intro.letters'));
      setAttr(close, 'aria-label', t('close'));
    },
  };
  return play;
}
