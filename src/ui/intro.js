// The opening: the page paints this before the machine is built, so that the invitation is there at
// once. The card has two states: "ask" (press any key) and "offer" (that was your key, follow it?).
//
// openPage({ press, release }) -> { main, dock, intro }
//   press(id, code), release(id): the on-screen letters for readers without a keyboard
import { T } from './tokens.js';
import { t, setLang, hasLang, deviceLang } from '../strings.js';
import { h, setText, setAttr, flag, button, store, deviceTags, ICON, onSlideOff } from './dom.js';

const LETTERS = ['a', 'k', 'w', '7', '&', '?']; // six different shapes; any other key is as good
const TAP = T.motion.fast; // how long a key stays down when a screen reader presses it
const SIGNS = { 8: '\u232b', 9: '\u21e5', 27: '\u238b', 13: '\u21b5', 32: '\u2423' };
/** What a key is called in the page's words. */
export const nameOf = (code) => ({ 8: t('key.backspace'), 9: 'Tab', 13: t('key.enter'), 27: 'Esc', 32: t('key.space') }[code] || String.fromCharCode(code));
const ALT = /Mac|iPhone|iPad/.test(navigator.platform) ? '\u2325 ' : 'Alt ';

/** A phone held sideways. */
export const isLow = (w, h) => h < T.size.low && w > h;
/** The layout. A tablet held upright has its room above the card, not beside it: it is laid out as a phone. An upright window of a
    computer is not: it would get the phone's keys to tap, and has keys of its own. */
export const sizeName = (w, h) => (isLow(w, h) ? (w < T.size.medium ? 'compact' : 'wide') : w < T.size.narrow || (h > w && w < T.size.medium && navigator.maxTouchPoints > 0) ? 'narrow' : w < T.size.compact ? 'compact' : w < T.size.medium ? 'medium' : 'wide');

export const HOME_PAD = T.space[3]; // px around the whole machine

/** Position in the page without the entry animation's transform. */
export function place(el) {
  let x = 0, y = 0;
  for (let e = el; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
  return { x, y, r: x + el.offsetWidth, b: y + el.offsetHeight };
}

/** What a phone covers of the window itself, in px from each edge: the notch, the home indicator. 0 on a desk. */
export function safeArea() {
  const css = getComputedStyle(document.documentElement), px = (side) => parseFloat(css.getPropertyValue('--safe-' + side)) || 0;
  return { l: px('l'), r: px('r'), t: px('t'), b: px('b') };
}

/**
 * What the opening covers of the drawing, in px from each edge. `floor` is where controls that float
 * over the drawing stand.
 */
export function openingInset({ intro, corner }) {
  const size = sizeName(innerWidth, innerHeight), safe = safeArea();
  const floor = intro.el.hidden ? safe.b : innerHeight - place(intro.el).y;
  // On a small board the lowest name stands below it.
  const low = size === 'medium' || size === 'compact' ? T.space[4] : 0;
  return { floor, safe, inset: { l: safe.l, r: safe.r, t: size === 'wide' ? T.space[3] + safe.t : place(corner).b, b: floor + low } };
}

export function createIntro({ press, release }) {
  const face = h('b');
  let last = 0; // the last key pressed
  let asked = false; // the reader has asked for keys to press
  // Keys to press are there at once for a finger or a small window, and after a click on "any" for a mouse.
  const small = matchMedia(`(pointer: coarse), (max-width: ${T.size.narrow - 1}px)`);
  const finger = matchMedia('(pointer: coarse)'); // its words point at those keys
  const keysShown = () => asked || small.matches || document.documentElement.hasAttribute('data-touch');
  // The big cap is a key: it brings out the keys that can be pressed here; once they are out it is one of them.
  const cap = h('button', { type: 'button', class: 'cap mono', tabindex: 0, onclick: (e) => {
    if (e.detail) cap.blur(); // after a mouse the next real key is the machine's, and no ring is due
    if (keysShown() || (intro.offer && intro.offer.ask)) {
      press('cap', last || LETTERS[0].charCodeAt(0));
      setTimeout(() => release('cap'), TAP);
      return;
    }
    asked = true;
    sync();
    if (!e.detail) letters.firstChild.focus({ preventScroll: true }); // asked for from the keyboard
  } }, face);
  small.addEventListener('change', () => sync());
  const title = h('h2'), body = h('p');
  const typed = h('span', { class: 'typed', hidden: true }); // the reader's layout has another character on this key
  // The key as the machine has it: its number, and that number's eight bits, the highest first.
  const numberWords = h('span'), boxes = Array.from({ length: 8 }, () => h('i')), number = h('div', { class: 'bits', role: 'img', hidden: true }, h('div', { class: 'row mono' }, ...boxes), numberWords);
  const letters = h('div', { class: 'letters', role: 'group' }, ...LETTERS.map((ch) => {
    const id = 'letter ' + ch, code = ch.charCodeAt(0);
    let on = false;
    const up = () => { if (on) release(id); on = false; };
    const b = button('mono solid', '', (e) => {
      if (e.detail) return; // a real pointer was handled below; this is a key or a screen reader
      press(id, code);
      on = true;
      setTimeout(up, TAP);
    });
    b.textContent = ch;
    b.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      try { b.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      press(id, code);
      on = true;
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(type, up);
    onSlideOff(b, up);
    return b;
  }));
  const followLabel = h('span'), enterKey = h('kbd', { 'aria-hidden': 'true' });
  const follow = button('solid', '', () => intro.onFollow && intro.onFollow());
  follow.append(followLabel, enterKey);
  const explore = button('', '', () => intro.onExplore && intro.onExplore());
  const go = h('div', { class: 'go' }, explore, follow);
  const el = h('section', { class: 'intro panel enter' }, cap,
    h('div', { class: 'said', 'aria-live': 'polite' }, title, typed, number, body), letters, go);

  const intro = {
    el, follow, explore,
    offer: null, // { title, body, action, ask, code, typed } once a key was pressed; ask: it needs another one, so letters are there to press
    onFollow: null,
    onExplore: null,
    /** The cap shows the key the reader holds, at once. */
    down(code) {
      last = code;
      setText(face, SIGNS[code] || String.fromCharCode(code));
      flag(cap, 'word', false);
      flag(cap, 'key', true);
      flag(cap, 'down', true);
    },
    up() { flag(cap, 'down', false); },
    /** offer: null, or { title, body, action } with ready text. */
    setOffer(offer) {
      intro.offer = offer;
      sync();
    },
    sync,
  };
  function sync() {
    const { offer } = intro;
    setAttr(el, 'data-state', offer ? 'offer' : 'ask');
    setAttr(el, 'aria-label', t('app.title'));
    const out = keysShown() || !!(offer && offer.ask);
    flag(el, 'letters', out);
    setAttr(cap, 'aria-label', out ? t(last ? 'intro.letter' : 'intro.capPress', { key: nameOf(last || LETTERS[0].charCodeAt(0)) }) : t('intro.cap'));
    setAttr(letters, 'aria-label', t('intro.letters'));
    [...letters.children].forEach((b, i) => setAttr(b, 'aria-label', t('intro.letter', { key: LETTERS[i] })));
    if (!cap.hasAttribute('data-key')) {
      setText(face, t('intro.any'));
      flag(cap, 'word', true);
    }
    setText(title, offer ? offer.title : t('tour.intro.title'));
    setText(body, offer ? offer.body : t(finger.matches ? 'tour.intro.body.touch' : 'tour.intro.body'));
    setText(typed, (offer && offer.typed) || '');
    typed.hidden = !(offer && offer.typed);
    const code = offer ? offer.code || 0 : 0;
    if (code) {
      const words = t('intro.number', { key: nameOf(code), n: code });
      setText(numberWords, words);
      boxes.forEach((b, i) => { const bit = (code >> (7 - i)) & 1; setText(b, String(bit)); flag(b, 'one', !!bit); });
      setAttr(number, 'aria-label', `${words}. ${boxes.map((b) => b.textContent).join(' ')}`);
    }
    number.hidden = !code;
    setText(followLabel, (offer && offer.action) || t('intro.follow'));
    setText(enterKey, ALT + t('key.enter'));
    setText(explore, t('tour.leave'));
    follow.hidden = !offer || offer.action === null;
  }
  sync();
  return intro;
}

/**
 * The language to speak: the device's (see deviceLang), unless the reader chose the other one here with a language button.
 * That choice is kept only while it differs from the device's language. Once the two agree there is nothing to remember:
 * the kept choice is dropped, and from then on the page follows the device again.
 */
export function chosenLang() {
  const device = deviceLang(deviceTags()), kept = store.get('lang');
  if (kept !== null && (kept === device || !hasLang(kept))) store.drop('lang');
  return hasLang(kept) ? kept : device;
}

export function openPage({ press, release }) {
  const lang = setLang(chosenLang());
  const root = document.documentElement;
  root.lang = lang;
  root.dataset.size = sizeName(innerWidth, innerHeight);
  flag(root, 'low', isLow(innerWidth, innerHeight));
  flag(root, 'quiet', true);
  document.title = t('app.title');
  // A reader without a keyboard gets letters to press.
  flag(root, 'touch', navigator.maxTouchPoints > 0);
  const intro = createIntro({ press, release });
  const dock = h('div', { class: 'dock' }, intro.el);
  // The corner is as high as its buttons, which come with the machine. Until then an unseen one holds
  // the place, so that the first picture can be put exactly where the drawing will be.
  const corner = h('div', { class: 'corner' }, h('div', { class: 'panel', style: 'visibility: hidden' }, button('icon', ICON.text)));
  const main = h('main', {}, dock, corner);
  document.body.append(main);
  return { main, dock, intro, corner };
}
