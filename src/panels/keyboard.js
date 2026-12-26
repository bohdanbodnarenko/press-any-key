// A phone's own keyboard lies over the page: the window keeps its height and only the part in sight shrinks
// (visualViewport). While one types, the Program panel fills exactly that part; after it, all is as it was.
import { flag } from '../ui/dom.js';

const KEYBOARD = 120; // px; whatever takes less of the height is a browser's bar
const AFTER = 400; // ms after the field was left: a tap on "Run" must still find the button where it stood

/** watchKeyboard(field, seen): seen() is called after every change of the room there is to write in. */
export function watchKeyboard(field, seen) {
  const view = window.visualViewport, finger = matchMedia('(pointer: coarse)'), root = document.documentElement, { style } = root;
  if (!view) return;
  let tall = 0, wide = 0, up = false, timer = 0;
  function look() {
    const typing = document.activeElement === field;
    // Some browsers shrink the window itself: its height is remembered from before the field was entered.
    if (!typing || innerWidth !== wide) { wide = innerWidth; tall = root.clientHeight; }
    const now = typing && finger.matches && Math.max(tall, root.clientHeight) - view.height * view.scale > KEYBOARD;
    if (now) {
      style.setProperty('--seen-top', view.offsetTop + 'px');
      style.setProperty('--seen-h', view.height + 'px');
    }
    if (now !== up) {
      up = now;
      flag(root, 'keyboard', up);
      if (!up) { scrollTo(0, 0); document.body.scrollTop = 0; } // the browser had moved the page to show the field
    }
    if (up) seen();
  }
  view.addEventListener('resize', () => { if (document.activeElement === field || up) look(); });
  view.addEventListener('scroll', () => { if (up) look(); });
  field.addEventListener('focus', () => { clearTimeout(timer); look(); });
  field.addEventListener('blur', () => { clearTimeout(timer); timer = setTimeout(look, AFTER); });
  look();
}
