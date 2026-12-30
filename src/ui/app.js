// The shell: canvas, frame loop, controls over the drawing, keyboard, and the view in the address bar.
//
// startApp({ page, scene, transport, tour, inspector, onKey, press, machine }) -> app
//   page        what openPage() of intro.js painted before the machine existed
//   press(id, code) a key cap of the drawing was pressed; returns a function that lets it go
//   machine     the runtime: netlist (levels below the blocks), and when it has them pendingKeys (keys
//               waiting because time is stopped) and screenText() (what its screen says, as text)
//
// Beyond SPEC section 10 the shell uses these OPTIONAL members when they exist:
//   scene.maxScale               largest scale (default 140)
//   scene.setSelection(pick|null) told about every selection, to light a wire along its length
//   scene.drawsSelection         true: the scene marks the selection itself, the shell adds no ring
//   scene.keyAt(wx, wy)          code of the drawn key cap there, or 0
//   transport.tick(dt, now)      called once a frame before drawing; keep it within the frame budget
//   tour.stops[i]                title, body, note: strings or functions (they win over titleKey/bodyKey)
//                .facts          () => [[label, value, kind?], ...]: two or three live numbers ('fine': one long line, set smaller)
//                .target         bbox | () => bbox: the shell flies there, clear of the card and bar
//                                ({x,y,s} works too, but is exact: panels may cover part of it)
//                .focus          bbox, array of bboxes, or a function: everything else is dimmed.
//                                An array of block ids goes to scene.setFocus instead
//                .again          () => {}: a second action, such as playing the stop again (label: tour.again)
//   tour.busy                    true while a stop plays; Next then says "Skip" and calls tour.next()
//   tour.offer                   { title, body, action } | null: shown on the opening card after a key.
//                                action: the button's text, or a function to call instead of tour.start()
//   tour.recenter()              back to the stop's place; without it the shell flies to the target
//   tour.draw(ctx, cam, viewport, frame)  right after scene.draw
//   tour.textVersion()           [{ title, body, note }]: the text version
//   inspector.select(pick|null)  the click result from scene.pick(); sets inspector.current
//   pick.ring === false          no white ring (the default for kind 'net', which is not a box)
//   onKey(event)                 sees keys first, keydown and keyup; return true to keep the key from
//                                the shell's shortcuts. Never sees Tab, Cmd/Ctrl/Alt combinations, or
//                                Enter and Space meant for a focused control. If the window loses the
//                                focus, each key still down gets a plain { type: 'keyup', key, code }
//
// Typing is sacred: every printable key, Space, Enter and Backspace go to the machine. The shell's own
// shortcuts are keys nobody types: arrows, Escape, Home, Page Up and Down, and Alt (Option) with Space,
// an arrow, 0 or Enter.
import { T } from './tokens.js';
import { t, setLang, getLang, deviceLang } from '../strings.js';
import { Camera, attachInput } from './camera.js';
import { ICON, h, setText, setAttr, flag, button, valueOf, store, deviceTags } from './dom.js';
import { sizeName, isLow, place, safeArea, openingInset, nameOf, HOME_PAD, chosenLang } from './intro.js';
import { openingView } from '../render/board-places.js';
import { legendBox, legendWords } from '../render/legend.js';
import { readLink, writeLink } from './link.js';
import { typedFor } from './keys.js';
import { createLevels } from './levels.js';
import { createStill } from './still.js';
import { createSteps } from './steps.js';
import { programKeys } from '../panels/programs.js';
import { createPlay, PROGRAMS } from './play.js';

const M = T.motion;
const ARROWS = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
const UNITS = ['instr', 'phase', 'delay'];
const PAN_SPEED = 900; // px/s while an arrow key is held
const WHOLE = 1.05; // the machine may stick out of the view this much and still count as shown whole
const IN_PLACE = 0.6; // share of the view a part must fill to be named in the breadcrumb
const DOUBLE_TAP = 340; // ms after a tap in which a second one may still come
const TAP_HOLD = 80; // ms: the shortest press still moves by a visible step
const FOLLOW_WAITS = 5000; // ms a tour from the address waits for its key to be read
const HASH_EVERY = 500; // ms; Safari refuses more than 100 history updates in 30 s
const LOW = 60; // px of the machine under the time bar that are worth a word
const HINT_FOR = 7000; // ms the gesture hint stays when nobody uses a gesture
const COACH_FOR = 12000; // ms the ring around a control stays when nobody uses that control
const ZOOM_LASTS = 2000; // ms after the reader's own zooming in which a drawing that still grows is that zooming's doing
const PANEL_AFTER = 200; // ms a click waits before the part's panel opens: it may be a double-click
const DESCENT = 1.25; // a double-click goes to the next level that is at least this much closer
const SAY_AFTER = 500; // ms without typing before the screen's words are read out
const LINK_FOR = 1000; // ms after a link was opened in which its program does not change its view
const FINEST = 3; // px of the drawing to one of the page on a phone: at 4 a picture takes 1.4 to 1.7 times as long to paint, and nobody sees the difference. A desk at 200% zoom also says 4 and keeps it
const TURNED = 1000; // ms after the window changed its size: so long the card may still find its own
const VISIBLE = { phase: 1 / 4, cycle: 1, delay: 1 / 60 }; // clock ticks in one step of a speed; a tick has about 60 delays in which something switches
const TOO_SLOW = 8, TRIP_STAYS = 8000, REPLAY_RESTS = 1000; // ticks a second below which a letter takes too long to wait for; ms the last words stay; ms a letter shown in slow time stands before real time comes back
const GOES_ON_FOR = 5000; // ms the words stay that a program whose card was closed still runs; a key for the program ends them
const SENT_FOR = 2000, SAID_FOR = 9000; // ms the button says that the link was copied; ms the words about a link that works here only stay
const BEAT = 400; // ms: no live number of the page is rewritten sooner while the machine runs, so that nothing flashes over three times a second
const TELL_EVERY = 600, TELL_TRIES = 12; // ms between two readings of a new program's screen; readings after which it is told as it stands
const OUT_RESTS = 200; // ms after the last step of a zoom out before the whole machine takes its place
const BESIDE = 200; // px: the narrowest margin left of the machine in which notes can stand
const SMALLEST = T.space[1]; // px: a part smaller than this is not picked by itself
const LOOK = 96; // world units: the narrowest view of what a step switched
const RAY = 5; // px between the points at which the ring looks for the next part
const NOT_OFFERED = ['delay', 'tenth']; // speeds too close to their neighbours; a gate at a time is the Gate step
const KEY_FOR = 120; // ms a tap on a drawn key cap holds the key down
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const ALT = MAC ? '⌥ ' : 'Alt ';
const ZOOM_STEP = 1.6;
const SETTLED = 10; // s: the time step of the first picture, so that whatever the scene eases is there at once
const WORK_KEPT = 1024; // frame timings kept for tools/verify

const hex = (n) => (typeof n === 'number' ? '0x' + (n >>> 0).toString(16).padStart(4, '0') : String(n));
const grouped = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '\u2009');
// The clock's four steps, from the sign the transport reports.
const PHASES = ['\u03c61', '\u2192\u03c62', '\u03c62', '\u2192\u03c61'];

// offerWords() -> the second line of the offer after a key, or null for the tour's own.
/** Put text on the clipboard; false where the browser does not allow it. */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* a page opened from a disk may have no clipboard: the old way below */ }
  const field = h('textarea', { readonly: true, class: 'sr' }), had = document.activeElement;
  field.value = text;
  document.body.append(field);
  field.select();
  let done = false;
  try { done = document.execCommand('copy'); } catch { /* not here either */ }
  field.remove();
  if (had) had.focus({ preventScroll: true });
  return done;
}

export function startApp({ page, scene, transport, tour, inspector, onKey, press, machine, offerWords, letterTime }) {
  const { main, dock, intro, corner, first } = page;
  const root = document.documentElement;
  const touch = matchMedia('(pointer: coarse)');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  // ── the drawing surface ───────────────────────────────────────────────────────────────────────
  const canvas = h('canvas', { id: 'scene', role: 'application', 'aria-describedby': 'scene-screen scene-help scene-legend', 'data-verify-surface': true });
  const veil = h('canvas', { id: 'veil', 'aria-hidden': 'true' }); // holds the old picture in a reduced-motion cross-fade
  const help = h('p', { id: 'scene-help', class: 'sr' });
  const screenWords = h('p', { id: 'scene-screen', class: 'sr' });
  const legendSaid = h('p', { id: 'scene-legend', class: 'sr' }); // the legend painted beside the transistors, to be read there and not called out
  const focusFrame = h('div', { class: 'focus-frame', 'aria-hidden': 'true' }); // the drawing has the keyboard
  const live = h('p', { class: 'sr', 'aria-live': 'polite' });
  let sayNext = '', saidAt = -BEAT, voiceTimer = 0;
  /** Everything that is called out goes through here: no sooner than a beat after the last words, always the newest, and the last one never lost. */
  function say(text) {
    sayNext = text;
    if (voiceTimer) return;
    const wait = saidAt + BEAT - performance.now();
    if (wait > 0) voiceTimer = setTimeout(sayNow, wait); else sayNow();
  }
  function sayNow() {
    voiceTimer = 0;
    if (live.textContent === sayNext) return;
    saidAt = performance.now();
    setText(live, sayNext);
  }
  // The cards have a voice of their own: a line about the view must not take the words of a card away.
  const spoken = h('p', { class: 'sr', id: 'card-words', 'aria-live': 'polite' });
  const toldEnd = h('p', { class: 'sr', id: 'end-words', 'aria-live': 'polite' }); // what the tour draws at its end and at the bottom of the dive
  const sayCard = (...words) => setText(spoken, words.filter(Boolean).join('. ').replace(/([.?!:])\. /g, '$1 '));
  const ctx = canvas.getContext('2d', { alpha: false });
  const levels = createLevels({ netlist: machine.netlist, scene });
  const cam = new Camera({ bounds: scene.bounds, max: scene.maxScale || 140 });
  cam.sees = scene.sees || null;

  let dirty = true; // the picture must be drawn again
  let hudDirty = true; // the controls must be compared with the model again
  let pin = null; // { target, pad }: what the view shows until the reader moves it; refitted on resize
  let away = false; // the reader has left the tour stop's place, see setAway
  let selected = null; // { pick, a }
  const dims = []; // { boxes, sign, a, on }
  const pointer = { x: 0, y: 0, over: false };
  const viewport = { w: 0, h: 0, dpr: 1, free: cam.free };

  const invalidate = () => { dirty = true; };
  const still = createStill();
  /** What the drawing is made from and nobody calls out when it changes; the rest sets `dirty`. */
  const pictureOf = () => [cam.x, cam.y, cam.s, cam.free.x, cam.free.y, cam.free.w, cam.free.h, cam.moving, cam.held, cam.reduced, viewport.w, viewport.h, viewport.dpr,
    machine.version(), transport.speedIndex, machine.pendingKeys, tour.active, tour.index, tour.busy, getLang(), selected, went && went.marked, went, ringOn && cursor];

  // ── tooltips ──────────────────────────────────────────────────────────────────────────────────
  const tipText = h('span'), tipKey = h('kbd');
  const tip = h('div', { class: 'tip panel', 'aria-hidden': 'true' }, tipText, tipKey);
  let tipTimer = 0;
  const hideTip = () => { clearTimeout(tipTimer); flag(tip, 'on', false); };
  /** describe() -> { text, key } */
  const withTip = (el, describe) => {
    const show = () => {
      const { text, key } = describe();
      setText(tipText, text);
      setText(tipKey, key || '');
      tipKey.hidden = !key;
      flag(tip, 'held', false);
      const r = el.getBoundingClientRect(), w = tip.offsetWidth, tall = tip.offsetHeight, gap = T.space[1];
      let x = Math.min(innerWidth - w - gap, Math.max(gap, r.left + r.width / 2 - w / 2));
      let y = r.top > innerHeight / 2 ? r.top - tall - gap : r.bottom + gap;
      // A button of the tour's card: beside the card, for above the button stand the words the reader reads.
      const right = card.contains(el) ? card.getBoundingClientRect().right + gap : Infinity;
      if (right + w + gap <= innerWidth) { x = right; y = r.top + (r.height - tall) / 2; }
      else if (right < Infinity) return hideTip(); // no room there: the button says enough
      tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      flag(tip, 'on', true);
    };
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(tipTimer);
      tipTimer = setTimeout(show, 400);
    });
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('pointerdown', hideTip);
    el.addEventListener('focus', () => { if (el.matches(':focus-visible')) show(); });
    el.addEventListener('blur', hideTip);
    return el;
  };
  // A finger has no hover: held for half a second, a button that shows only a sign says its name, and lifting the finger does not press it.
  let heldTimer = 0, finger = null, told = null; // finger: where it came down; told: it has said its name in this press
  const signOnly = (b) => !!b.querySelector('svg')?.getBoundingClientRect().width && ![...b.childNodes].some((n) => (n.nodeType === 3 ? n.data.trim() : n.localName === 'span' && n.offsetWidth > 1));
  const letGo = () => { clearTimeout(heldTimer); finger = null; if (told) hideTip(); };
  function sayName(b) {
    const text = b.getAttribute('aria-label') || b.textContent.trim();
    if (!text || !b.isConnected) return;
    setText(tipText, text);
    tipKey.hidden = true;
    flag(tip, 'held', true); // it lies on its neighbours: a ground of its own says that it is a label, not a torn panel
    const r = b.getBoundingClientRect(), w = tip.offsetWidth, tall = tip.offsetHeight, gap = T.space[1], over = r.top - gap - tall >= safeArea().t + T.space[0];
    const left = r.left - gap - w >= gap, right = r.right + gap + w <= innerWidth - gap; // the hand lies below: over the button, else beside it
    const x = over || !(left || right) ? Math.min(innerWidth - w - gap, Math.max(gap, r.left + r.width / 2 - w / 2)) : left ? r.left - gap - w : r.right + gap;
    const y = over ? r.top - gap - tall : left || right ? r.top + (r.height - tall) / 2 : r.bottom + gap;
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    flag(tip, 'on', true);
    told = b;
  }
  addEventListener('pointerdown', (e) => {
    letGo();
    told = null;
    const b = e.pointerType === 'touch' && e.isPrimary && e.target.closest && e.target.closest('button');
    if (!b || b.closest('dialog') || !signOnly(b)) return;
    finger = { x: e.clientX, y: e.clientY };
    heldTimer = setTimeout(sayName, 500, b);
  }, true);
  addEventListener('pointermove', (e) => { if (finger && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) > T.space[2]) letGo(); }, true);
  for (const kind of ['pointerup', 'pointercancel', 'blur']) addEventListener(kind, letGo, true); // a finger that scrolls cancels; the listing scrolls by itself and must not
  for (const kind of ['pointerup', 'pointercancel']) addEventListener(kind, () => { const was = told; setTimeout(() => { if (told === was) told = null; }, 400); }, true); // the click of this press has come by then: a later one without a pointer (a key, a screen reader) is the reader's
  addEventListener('contextmenu', (e) => { if (finger) e.preventDefault(); }, true);
  addEventListener('click', (e) => { if (told && told.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); } told = null; }, true);

  // ── breadcrumb ────────────────────────────────────────────────────────────────────────────────
  const crumbs = h('ol');
  const nav = h('nav', { class: 'where panel enter' }, crumbs);
  let crumbPath = [], crumbSign = '';
  const freeCentre = () => ({ x: cam.free.x + cam.free.w / 2, y: cam.free.y + cam.free.h / 2 });
  const pathHere = () => {
    const c = freeCentre(), p = cam.screenToWorld(c.x, c.y);
    // A place you are "in" fills a fair share of the view; the scene may name deeper parts than that.
    const share = (b) => Math.max((b.w * cam.s) / cam.free.w, (b.h * cam.s) / cam.free.h);
    const chain = levels.path(p.x, p.y, cam.s);
    if (chain.length && share(chain[0].bbox) <= WHOLE) return chain.slice(0, 1); // all of it is in view
    // Close up the scene offers the nearest block where the middle lies between blocks: that is a neighbour,
    // not the place the reader is in.
    const holds = ({ x, y, w, h: hgt }) => p.x >= x && p.y >= y && p.x <= x + w && p.y <= y + hgt;
    return chain.filter((c, i) => i === 0 || ((c.least || holds(c.bbox)) && share(c.bbox) >= (c.least || IN_PLACE)));
  };
  function syncCrumbs() {
    crumbPath = pathHere();
    const small = root.dataset.size === 'narrow';
    const sign = getLang() + small + crumbPath.map((c) => c.id + c.label).join('|');
    if (sign === crumbSign) return;
    crumbSign = sign;
    const had = [...crumbs.querySelectorAll('button')].indexOf(document.activeElement);
    const last = crumbPath.length - 1;
    const visit = (i) => () => go(crumbPath[i].bbox);
    const items = crumbPath.map((c, i) => {
      // A phone has room for the way home and the current place; the levels between are one tap away.
      if (small && i > 1 && i < last) return null;
      if (small && i === 1 && i < last) {
        const levels = crumbPath.slice(1, last);
        const more = button('icon', ICON.more, () => toggleMenu(more, () => levels.map((l) => ({ label: l.label, run: () => go(l.bbox) }))));
        more.setAttribute('aria-label', t('nav.levels'));
        more.setAttribute('aria-haspopup', 'menu');
        return h('li', {}, more);
      }
      const iconOnly = small && i === 0 && last > 0;
      const b = button(iconOnly ? 'icon' : '', iconOnly ? ICON.home : '', i === 0 ? goHome : visit(i));
      if (iconOnly) b.setAttribute('aria-label', c.label);
      else b.append(h('span', {}, c.label));
      if (i === last) b.setAttribute('aria-current', 'location');
      return h('li', {}, b);
    });
    crumbs.replaceChildren(...items.filter(Boolean));
    if (had >= 0) {
      const now = crumbs.querySelectorAll('button');
      now[Math.min(had, now.length - 1)].focus();
    }
  }

  // ── top right: language and text version ──────────────────────────────────────────────────────
  const langs = h('div', { class: 'panel enter', role: 'group' });
  const langButtons = [['en', 'EN', 'English'], ['uk', 'UK', 'Українська']].map(([id, short, name]) => {
    const b = button('', '', () => setLanguage(id));
    b.textContent = short;
    b.setAttribute('aria-label', `${short} ${name}`); // the letters on the button come first, for a reader who speaks them
    b.setAttribute('lang', id);
    withTip(b, () => ({ text: name }));
    langs.append(b);
    return [id, b];
  });
  const moreButton = withTip(button('icon', ICON.text, () => toggleMenu(moreButton, () => [...programItems(), ...Object.keys(PAPERS).map((id, i) => ({ label: t('menu.' + id), run: () => openPaper(id), rule: !i })), { label: t('steps.title') + ' · ' + stepsOf(), run: () => openSteps(), rule: true }])), () => ({ text: t('menu.open') }));
  moreButton.setAttribute('aria-haspopup', 'menu');
  corner.replaceChildren(langs, h('div', { class: 'panel enter' }, moreButton));

  // ── the three papers: the tour as text, keys and gestures, what is simulated ──────────────────
  const paperTitle = h('h2', { id: 'paper-title', tabindex: -1, autofocus: true });
  const paperClose = button('icon', ICON.close, () => dialog.close());
  const words = h('div', { class: 'words' });
  // A phone's page cannot be enlarged by a pinch (the drawing takes every pinch): the text pages offer larger type instead.
  const paperLarger = button('icon larger', 'A+', () => { flag(words, 'large', words.dataset.large === undefined); paperLarger.setAttribute('aria-pressed', String(words.dataset.large !== undefined)); });
  paperLarger.setAttribute('aria-pressed', 'false');
  let ownWords = null, paper = 'text';
  const dialog = h('dialog', { 'aria-labelledby': 'paper-title', onclick: (e) => { if (e.target === dialog) dialog.close(); } },
    h('header', {}, paperTitle, h('div', { class: 'tools' }, paperLarger, paperClose)), words);
  const PAPERS = {
    /** The tour in plain words, from the tour itself, numbered like its stops. */
    text() {
      if (ownWords || !tour.textVersion) return [ownWords || ''];
      return [h('p', { class: 'lead' }, t('tour.textVersion.lead')), h('ol', {}, ...tour.textVersion().map((s) => {
        const numbers = valueOf(s.facts) || [], note = valueOf(s.note);
        return h('li', {}, h('h3', {}, valueOf(s.title)), h('p', {}, valueOf(s.body)), note && h('p', { class: 'small' }, note),
          numbers.length > 0 && h('dl', { class: 'facts' }, ...numbers.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', { class: 'mono' }, String(v))))));
      }))];
    },
    /** Every shortcut, from the table the handlers run. Keys that do the same share a line. */
    keys() {
      const lines = new Map([['keys.move', [Object.keys(ARROWS).map((k) => ({ ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' })[k]).join(' ')]]]);
      for (const k of KEYS) lines.set(k.does, [...(lines.get(k.does) || []), (k.alt ? ALT : '') + k.show()]);
      const table = (rows) => h('dl', { class: 'ways' }, ...rows.flatMap(([how, does]) => [h('dt', {}, ...(Array.isArray(how) ? how.map((x) => h('kbd', {}, x)) : [how])), h('dd', {}, does)]));
      const { matches: finger } = touch, gestures = [h('h3', {}, t('keys.gestures')), table(['drag', 'zoom', 'double', 'tap'].map((id) => [t('gesture.' + id + (finger && id !== 'drag' ? '.touch' : '')), id === 'drag' ? t('keys.move') : t(`gesture.${id}.does`)]))];
      const keys = [h('h3', {}, t(finger ? 'keys.keys.touch' : 'keys.keys')), table([[t('keys.type.how'), t('keys.type')], ...[...lines].map(([does, how]) => [how, t(does)])]),
        h('h3', {}, t('keys.ring')), h('p', {}, t('keys.ring.words')), table([['← → ↑ ↓', 'keys.ring.move'], [t('key.enter') + ', ' + t('key.space'), 'keys.ring.open'], ['+ −', 'keys.ring.zoom'], ['Shift ← → ↑ ↓', 'keys.move']].map(([how, does]) => [[how], t(does)]))];
      return finger ? [...gestures, ...keys] : [...keys, ...gestures]; // for a finger its own ways come first
    },
    real: () => [h('ul', {}, ...['gates', 'memory', 'keyboard', 'transistor'].map((id) => {
      const [head, ...rest] = t('real.' + id).split(': ');
      return h('li', {}, h('h3', {}, head), h('p', {}, rest.join(': ').replace(/^./, (c) => c.toUpperCase())));
    }))],
  };
  function fillPaper() {
    setText(paperTitle, t('menu.' + paper));
    words.replaceChildren(...PAPERS[paper]());
  }
  function openPaper(id) {
    hideCoach();
    paper = id;
    fillPaper();
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  let printed = null;
  addEventListener('beforeprint', () => {
    if (!dialog.open || printed) return;
    printed = h('article', { class: 'print' }, ...[...dialog.children].map((e) => e.cloneNode(true)));
    for (const e of printed.querySelectorAll('[id]')) e.removeAttribute('id');
    document.body.append(printed);
  });
  addEventListener('afterprint', () => { if (printed) printed.remove(); printed = null; });

  // ── zoom buttons ──────────────────────────────────────────────────────────────────────────────
  let outAt = 0; // when the reader zoomed out as far as it goes
  const zoomAround = (x, y, factor) => {
    touched();
    cam.zoomAt(x, y, factor);
    outAt = factor < 1 && cam.outmost ? performance.now() : 0;
  };
  const zoomBy = (factor, c = freeCentre()) => {
    touched();
    if (factor > 1) zoomedIn();
    cam.zoomToSight(c.x, c.y, factor);
    outAt = factor < 1 && cam.outmost ? performance.now() : 0;
  };
  /** Zooming out ends at the whole machine, in its place: past it there is nothing to see. */
  function syncOut() {
    if (!outAt || cam.moving || cam.held || performance.now() - outAt < OUT_RESTS) return;
    outAt = 0;
    if (!pin) goHome();
  }
  const zoomButtons = [
    ['nav.zoomIn', ALT + '↑', ICON.plus, () => zoomBy(ZOOM_STEP)],
    ['nav.zoomOut', ALT + '↓', ICON.minus, () => zoomBy(1 / ZOOM_STEP)],
    ['nav.home', 'Home', ICON.home, () => goHome()],
  ].map(([key, short, svg, run]) => [key, withTip(button('icon', svg, run), () => ({ text: t(key), key: short }))]);
  const zoom = h('div', { class: 'zoom panel enter', role: 'group' }, ...zoomButtons.map(([, b]) => b));

  // ── time bar ──────────────────────────────────────────────────────────────────────────────────
  let unit = store.get('unit') || 'instr';
  if (!UNITS.includes(unit)) unit = 'instr';
  let stepped = ''; // the length of the last step taken
  const toggle = () => {
    stepped = '';
    if (transport.playing) transport.pause(); else transport.play();
    sayTime = !transport.playing;
  };
  const step = (dir) => {
    if (dir < 0 && !transport.canBack) return;
    stepped = unit;
    did('time');
    went = null;
    let before = null;
    if (unit === 'delay') {
      if (transport.status().mode === 'fast') transport.pause(); // first to a moment of the gates, then one step from there
      before = machine.getVal().slice();
    }
    if (dir > 0) transport.step(unit); else transport.back(unit);
    if (dir < 0 && before) before = remade();
    if (before) went = whatSwitched(before);
    sayTime = true;
  };
  /** Back at an earlier moment: the step that led to it is made once more, so that its gates are the same, counted and marked, as the
      first time. Gives the wires before it, or null where there is no such step to make. */
  function remade() {
    const { time } = transport.status();
    if (!transport.canBack || !transport.status().elapsed || machine.pendingKeys) return null; // a key that waits would go in now; at the start of a part of the clock there is no step inside it to make again
    transport.back('delay');
    const val = machine.getVal().slice();
    transport.step('delay');
    if (transport.status().time <= time) return val;
    transport.back('delay'); // nothing had switched there, and the step went on to the next that does
    return null;
  }
  // After a step by gate: how many gates switched, and where most of them are.
  let went = null; // { n, all, label, box }; box: around those that switched there
  function whatSwitched(before) {
    const { driver, gX, gY } = machine.netlist, val = machine.getVal(), places = new Map();
    let n = 0;
    const inBlock = new Map(); // block id -> its gates that switched
    for (let net = 0; net < before.length; net++) {
      const g = driver[net];
      if (before[net] === val[net] || g < 0) continue;
      n++;
      // The block a reader knows by name: a part of the processor, or of the machine outside it.
      const path = scene.path(gX[g] + 2, gY[g] + 2, Infinity).filter((c) => !c.kind || c.kind === 'block');
      const block = path[2] || path[path.length - 1];
      const at = places.get(block.id) || { block, n: 0, x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
      places.set(block.id, at);
      if (!inBlock.has(block.id)) inBlock.set(block.id, []);
      inBlock.get(block.id).push(g);
      at.n++;
      at.x1 = Math.min(at.x1, gX[g]); at.x2 = Math.max(at.x2, gX[g] + 4);
      at.y1 = Math.min(at.y1, gY[g]); at.y2 = Math.max(at.y2, gY[g] + 4);
    }
    const most = [...places.values()].sort((a, b) => b.n - a.n)[0];
    if (!most) return { n: 0 };
    const w = Math.max(LOOK, most.x2 - most.x1), hgt = Math.max(LOOK / 2, most.y2 - most.y1);
    const box = { x: (most.x1 + most.x2 - w) / 2, y: (most.y1 + most.y2 - hgt) / 2, w, h: hgt };
    // Where many of them stand far apart, the scene knows where the most stand together.
    const b = most.block.bbox, far = scene.lastSwitched && scene.lastSwitched();
    const spot = far && far.blocks.map((p) => p.at).find((a) => { const x = a.x + a.w / 2, y = a.y + a.h / 2; return x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h; });
    return { n, all: most.n === n, block: most.block, gates: inBlock.get(most.block.id), box: spot || box, marked: false };
  }
  /** To the gates the last step switched. They stay marked until the next step; one alone opens its card. */
  function goWent() {
    if (!went || !went.box) return;
    went.marked = true;
    const { gX, gY } = machine.netlist, [g] = went.gates;
    const one = went.gates.length === 1 && [[2, 2], [1, 2], [2, 1], [3, 2], [2, 3], [1, 1], [3, 3]]
      .map(([x, y]) => scene.pick(gX[g] + x, gY[g] + y, T.lod.gates * 2)).find((p) => p && p.kind === 'gate' && p.id === g);
    if (selected || one) select(one || null);
    zoomedIn(); // to single gates by the reader's own press: theirs as much as a zoom
    go(went.box);
  }
  const wentWords = () => (!went.n ? t('went.none') : t(!went.all ? 'went.most' : went.n === 1 ? 'went.one' : 'went.many', { n: went.n, place: went.block.label }));
  const wentButton = button('', '', goWent);
  const wentNone = h('p');
  const wentBox = h('div', { class: 'went', hidden: true }, wentButton, wentNone); // a line of the time bar
  function syncWent(playing) {
    if (playing || tour.active || stepped !== 'delay') went = null;
    wentBox.hidden = !went;
    read.note.hidden = !!went; // the same line: the bar never grows, and the drawing keeps its size
    if (!went) return;
    wentButton.hidden = !went.n;
    wentNone.hidden = !!went.n;
    setText(went.n ? wentButton : wentNone, wentWords());
  }
  const setUnit = (next) => { unit = next; store.set('unit', next); hudDirty = true; };
  const unitTip = (id) => t(`time.unit.${id}.tip`);
  let sayTime = false; // the live region owes the reader the machine's state

  const playButton = withTip(button('play solid', ICON.play + ICON.pause, toggle), () => ({ text: t(transport.playing ? 'time.pause' : 'time.play'), key: ALT + t('key.space') }));
  const backButton = withTip(button('icon', ICON.back, () => step(-1)), () => (transport.canBack ? { text: t('time.back'), key: ALT + '←' } : { text: backReason() }));
  const backReason = () => t(transport.status().mode === 'fast' ? 'time.back.fast' : 'time.back.none');
  const forwardButton = withTip(button('icon', ICON.forward, () => step(1)), () => ({ text: t('time.forward'), key: ALT + '→' }));
  playButton.setAttribute('aria-keyshortcuts', 'Alt+Space');
  backButton.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft');
  forwardButton.setAttribute('aria-keyshortcuts', 'Alt+ArrowRight');
  const unitButtons = UNITS.map((id) => [id, withTip(button('', '', () => setUnit(id)), () => ({ text: unitTip(id) }))]);
  const units = h('div', { class: 'group units', role: 'group' }, ...unitButtons.map(([, b]) => b));
  const menuButton = (cls, tipText, items) => {
    const b = withTip(button('pick ' + cls, '', () => toggleMenu(b, items)), () => ({ text: tipText() }));
    const names = h('span', { class: 'stack' });
    b.append(names);
    b.insertAdjacentHTML('beforeend', ICON.chevron);
    b.setAttribute('aria-haspopup', 'menu');
    return [b, names];
  };
  // A phone has no room for three unit buttons in a row: there the units are a menu.
  const [unitButton, unitNames] = menuButton('unit', () => t('time.unit'), () => UNITS.map((id) => ({ label: t('time.unit.' + id), on: id === unit, run: () => setUnit(id) })));
  const [speedButton, speedNames] = menuButton('speed', () => t('time.speed'),
    () => transport.speeds.map((s, i) => ({ id: s.id, label: t(s.labelKey), on: i === transport.speedIndex, run: () => transport.setSpeed(i) })).filter((s) => !NOT_OFFERED.includes(s.id)));
  const clockParts = h('span', { class: 'phases', role: 'img' }, ...PHASES.map((p, i) => h('i', { class: i % 2 ? 'gap' : '' })));
  const countPart = h('span'), countOf = h('span');
  const read = { cycle: h('b', { class: 'cycle' }), count: h('b', { class: 'count' }, countPart, countOf), phase: h('b', { class: 'phase' }), state: h('b', { class: 'state' }), pc: h('b', { class: 'pc' }), note: h('div', { class: 'note' }) };
  const readTag = { cycle: h('i'), pc: h('i') };
  // Beside the clock's parts: the part and the address, or, in gate time, how far into the part it is.
  const plainClock = h('span', {}, read.phase, readTag.pc, read.pc), clockWords = h('span', { class: 'stack' }, plainClock, read.count);
  const clock = withTip(h('span', { class: 'gate clock' }, clockParts, clockWords), () => ({ text: t('time.phases') }));
  const readout = h('div', { class: 'read mono', role: 'group' }, h('div', { class: 'vals' },
    h('span', {}, readTag.cycle, read.cycle), h('span', { class: 'gate' }, read.state), clock), read.note, wentBox);
  const bar = h('div', { class: 'bar panel enter', role: 'group' },
    h('div', { class: 'group' }, backButton, playButton, forwardButton),
    h('span', { class: 'rule' }), units, unitButton, h('span', { class: 'rule' }), speedButton, h('span', { class: 'rule last' }), readout);

  // ── one menu for speeds, units and breadcrumb levels ──────────────────────────────────────────
  const menu = h('div', { class: 'menu panel', role: 'menu', hidden: true });
  let menuFor = null;
  let menuByMouse = false; // the menu of programs was opened with a pointer: Escape gives the keys back to the machine
  /** items() -> [{ label, on?, run }]; `on` makes it a choice among several */
  function toggleMenu(anchor, items) {
    if (!menu.hidden && menuFor === anchor) return closeMenu(true);
    hideTip();
    // A menu of the control the ring shows is part of doing that step: ring and words step out of its way, and are back when it closes.
    if (coachAt && coachAt.some((el) => el.contains(anchor))) restCoach(true); else hideCoach();
    closeSteps(false);
    const list = items();
    menu.replaceChildren(...list.map(({ label, on, run, rule }) => {
      const b = button((on === undefined ? 'plain' : '') + (rule ? ' ruled' : ''), '', () => { closeMenu(true); run(); });
      b.textContent = label;
      b.setAttribute('role', on === undefined ? 'menuitem' : 'menuitemradio');
      if (on !== undefined) b.setAttribute('aria-checked', String(on));
      return b;
    }));
    menu.hidden = false;
    menuFor = anchor;
    menu.setAttribute('aria-label', anchor.getAttribute('aria-label') || '');
    anchor.setAttribute('aria-expanded', 'true');
    const r = anchor.getBoundingClientRect(), gap = T.space[1], below = r.top < innerHeight / 2, safe = safeArea();
    menu.style.left = Math.max(gap + safe.l, Math.min(innerWidth - menu.offsetWidth - gap - safe.r, r.left)) + 'px';
    // All of it is in the window; one higher than the window scrolls.
    menu.style.top = Math.max(gap + safe.t, Math.min(innerHeight - menu.offsetHeight - gap - safe.b, below ? r.bottom + gap * 2 : r.top - menu.offsetHeight - gap * 2)) + 'px';
    (menu.children[Math.max(0, list.findIndex((i) => i.on))]).focus();
  }
  function closeMenu(back) {
    if (menu.hidden) return;
    menu.hidden = true;
    restCoach(false);
    menuFor.setAttribute('aria-expanded', 'false');
    if (back && menuFor.isConnected) menuFor.focus({ preventScroll: true });
  }
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.children], i = items.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) items[(to + items.length) % items.length].focus();
    else if (e.key === 'Escape') {
      const away = menuByMouse && menuFor === programs;
      closeMenu(!away);
      if (away) toDrawing();
    }
    else if (e.key === 'Tab') return closeMenu(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !menu.contains(e.target) && !menuFor.contains(e.target)) closeMenu(false);
  }, true);

  // ── the opening card ──────────────────────────────────────────────────────────────────────────
  // Until the reader takes a control, or leaves the opening, the controls stay out of sight ("quiet"):
  // the screen's words and the card are the only things on the page.
  let quiet = root.hasAttribute('data-quiet');
  let introOpen = true;
  let keyed = 0; // the last key the reader pressed
  let keyedAs = ''; // what their own layout typed with it, when the machine got another character
  let asking = false; // the reader wants the tour, and it needs a key
  const canTour = () => tour.stops.length > 1;
  /** Is the program in the machine the one the tour is about? */
  const canFollow = () => { const { labels } = machine.program; return !labels || labels.tour_read !== undefined; };
  /** Is the last letter gone from the machine? Another program came after it, and wiped the screen. */
  let gone = null; // the snapshot of the key before the present program
  const letterGone = () => !canFollow() || (!!machine.keySnapshot && machine.keySnapshot === gone);
  const hasShape = (code) => code >= 32 && code < 127;
  function speakUp() {
    if (!quiet) return;
    quiet = false;
    flag(root, 'quiet', false);
    layout();
    if (pin && drawn) fly(pin.target, { pad: pin.pad });
  }
  function setIntro(open) {
    if (introOpen === open) return;
    introOpen = open;
    if (!open && pin && pin.target === opening) { // the card goes, the view it stood over stays to the pixel
      const { x, y, s } = cam.goal;
      stood = { x, y, s, w: innerWidth, h: innerHeight, floor: cam.inset.b };
      // On a phone held sideways that view is the whole machine already, and the buttons that come would stand on it: it steps aside.
      pin = isLow(innerWidth, innerHeight) ? { target: home, pad: HOME_PAD } : { target: stay };
    }
    if (open) canvas.removeAttribute('tabindex'); else canvas.tabIndex = 0; // under the opening card the drawing has no ring to show: not a stop for Tab
    const had = intro.el.contains(document.activeElement);
    intro.el.hidden = !open;
    if (had) toDrawing();
    hudDirty = true;
    layout();
  }
  /** The view the opening card stood over, for the reader who goes on alone: nothing moves unasked. */
  let stood = null;
  const stay = () => (stood.w === innerWidth && stood.h === innerHeight ? { x: stood.x, y: stood.y, s: stood.s } : openingAt(stood.floor));
  const explore = () => {
    setIntro(false);
    showHint();
    speakUp();
    layout(); // the hint has its own place in the view
    if (pin && !tour.active) fly(pin.target, { pad: pin.pad });
  };
  /** The opening card asks for a key, on the program the page is about: for the tour, which has none to follow yet, or as on a fresh page. */
  function askKey(forTour = true) {
    for (const d of docked) d.hide();
    hideAfter();
    hideHint();
    play.hide();
    if (selected) select(null);
    if (!canFollow() && ways.boot) ways.boot();
    transport.setSpeed(transport.speeds.length - 1); // a machine that stands still reads no key
    transport.play();
    keyed = 0;
    keyedAs = '';
    asking = forTour;
    tourSeen = false;
    setIntro(true);
    syncIntro();
    go(opening);
  }
  const follow = () => {
    const { offer } = tour;
    if (!offer) return askKey();
    setIntro(false);
    if (offer && typeof offer.action === 'function') offer.action();
    else tour.start();
    speakUp();
  };
  const keyName = nameOf;
  intro.onExplore = explore;
  intro.onFollow = follow;
  function syncIntro() {
    if (!introOpen) return;
    if (!keyed) return intro.setOffer(asking ? { ask: true, title: t('intro.ask.title'), body: t(touch.matches ? 'intro.ask.body.touch' : 'intro.ask.body'), action: null } : null);
    if (!canFollow()) { // another program has the machine, and its keys are its own
      setIntro(false);
      return speakUp();
    }
    const o = tour.offer, key = keyName(keyed), typed = keyedAs && t('intro.typed', { typed: keyedAs, key });
    // Enter, Backspace and the like reach the machine, but there is nothing to follow to the screen.
    // As the first key it brings a "?" to the screen. Later Enter begins a line and Backspace takes a letter away: then there is none.
    const before = machine.keySnapshot, drew = !hasShape(keyed) && !!before && before.code === keyed && !before.typed && machine.screenText().endsWith('?');
    if (!hasShape(keyed)) return intro.setOffer({ ask: true, title: t('intro.noShape.title', { key }), body: t(drew ? 'intro.noShape.drew' : 'intro.noShape.body'), action: null, typed });
    if (o) return intro.setOffer({ title: valueOf(o.title), body: (offerWords && offerWords()) || valueOf(o.body), action: typeof o.action === 'string' ? o.action : t('intro.follow'), code: keyed, typed });
    intro.setOffer({ title: t('intro.offer.title', { key }), body: t('intro.offer.body'), action: canTour() ? t('intro.follow') : null, code: keyed, typed });
  }

  // ── tour card ─────────────────────────────────────────────────────────────────────────────────
  const tourAt = h('span'), dots = h('span', { class: 'dots', 'aria-hidden': 'true' });
  const tourTitle = h('h2'), tourBody = h('p'), tourNote = h('p', { class: 'small' });
  const said = h('div', { class: 'said' }, tourTitle, tourBody, tourNote);
  const facts = h('dl', { class: 'facts' });
  const prevButton = withTip(button('', '', () => tour.prev()), () => ({ text: t('tour.back'), key: t('key.pageUp') }));
  const nextText = h('span');
  const nextButton = withTip(button('solid next', '', () => tourNext()), () => ({ text: nextLabel(), key: t('key.pageDown') }));
  nextButton.append(nextText);
  // A stop may offer one more thing to do, such as playing its moment again.
  const againButton = button('again', '', () => { const s = tour.stops[tour.index]; if (s && s.again) s.again(); });
  const leaveButton = button('leave', '', () => tour.exit());
  const card = h('section', { class: 'card panel enter', hidden: true },
    h('div', { class: 'at' }, tourAt, dots), said, facts, h('div', { class: 'go' }, prevButton, againButton, nextButton, leaveButton));
  const takeTour = () => {
    if (!tour.offer) askKey(); // the tour begins with a key it can follow
    else if (tourSeen) tour.resume();
    else follow();
  };
  const pillButton = button('', '', takeTour);
  // The other programs of the machine: from here in one step, wherever the reader is.
  const programs = button('programs', '', (e) => { menuByMouse = e.detail > 0; toggleMenu(programs, programItems); });
  const programsLong = h('span', { class: 'long' }), programsShort = h('span', { class: 'short' });
  programs.append(programsLong, programsShort);
  programs.insertAdjacentHTML('beforeend', ICON.chevron);
  programs.setAttribute('aria-haspopup', 'menu');
  const diveButton = button('dive', '', () => dive());
  const passText = h('span'), passButton = button('pass', ICON.send, () => send(passButton, machine.keySnapshot.code));
  passButton.append(passText);
  // A phone has no keys of its own, and the drawn ones are too small to read from here: the way to them has a name.
  const keysButton = button('another', '', () => goKeys());
  keysButton.hidden = true;
  const pill = h('div', { class: 'pill panel enter', hidden: true }, pillButton, diveButton, passButton, programs);
  const keysRoom = h('span', { class: 'room', 'aria-hidden': 'true' }); // keeps its width while it is away: the others stay where they are
  zoom.prepend(keysRoom, keysButton); // over the zoom, beside the dive
  function syncKeys() {
    const no = !phone() || !scene.keyAt || !canFollow() || tour.active || introOpen || !hint.hidden || shownIn(after) || !(atHome() || atStay());
    setText(keysButton, t(machine.keySnapshot ? 'keys.another' : 'keys.first'));
    setText(keysRoom, keysButton.textContent);
    if (keysButton.hidden === no) return;
    const focused = keysButton === document.activeElement;
    keysButton.hidden = no;
    if (focused) toDrawing();
    if (shownIn(zoom)) resized = true;
  }
  /** The dive is on offer as long as there is a letter to dive into, not only after the tour. */
  function syncDive() {
    const snapshot = machine.keySnapshot, letter = !!snapshot && !letterGone() && hasShape(snapshot.code) && snapshot.code !== 32 && !!letterTime && !!letterTime();
    if (letter) {
      const key = keyName(snapshot.code), words = t(sendWords(), { key });
      setPaced(diveButton, t('after.dive', { key }));
      if (performance.now() >= sentUntil) setPaced(passText, words);
      setAttr(passButton, 'aria-label', passText.textContent); // the narrowest window shows the sign alone
    }
    const offered = !letter || shownIn(after), noDive = offered || !tour.dive;
    if (diveButton.hidden === noDive && passButton.hidden === offered) return;
    if ((noDive && diveButton === document.activeElement) || (offered && passButton === document.activeElement)) toDrawing();
    diveButton.hidden = noDive;
    passButton.hidden = offered;
    if (shownIn(pill)) layout();
  }
  /** A letter that came with a link is passed on; the reader's own is sent. */
  const sendWords = () => (cameWithLink && machine.keySnapshot === cameWithLink ? 'after.sendOn' : 'after.send');
  let cameWithLink = null; // its snapshot
  const play = createPlay({ press, onclose: () => {
    play.hide();
    goesOn = performance.now() + GOES_ON_FOR; // the card is away, the program is not
    goesFrom = machine.keySnapshot;
    setTimeout(() => { hudDirty = true; }, GOES_ON_FOR + 50);
    hudDirty = true;
    layout();
    // On a wide window the buttons at the left take no room from a view of the screen alone: larger, it would go under them.
    if (root.dataset.size !== 'wide' || !pin || pin.target !== screenView) refit();
    toDrawing();
  } });
  let goesOn = 0, goesFrom = null;
  function programItems() {
    const now = machine.program.name;
    return [...PROGRAMS.map((id) => ({ label: t('play.' + id), on: now === id, run: () => startProgram(id) })), { label: t('play.write'), run: () => ways.write && ways.write() }];
  }
  function startProgram(id) {
    if (tour.active) tour.exit();
    brought = null; // asked for by the reader, also the one a link had brought
    keepUntil = 0;
    played = null; // also when it runs already: from its beginning, its screen and its keys in sight again
    machine.load(id);
    transport.setSpeed(transport.speeds.length - 1);
    transport.play();
    toDrawing(); // the next key is the program's
    syncHud();
  }
  let played = machine.program, keepUntil = 0; // until when a new program leaves the view as it is: a link set it
  const screenView = () => { const a = machine.netlist.arrays.find((e) => e.id === 'vram'); return { x: a.x, y: a.y, w: a.cols * a.cw, h: a.rows * a.ch }; };
  const refit = () => { if (pin) fly(pin.target, { pad: pin.pad }); };
  /** Another program is in the machine, whoever started it: show its screen large and its keys. */
  function syncProgram() {
    if (machine.program === played) return;
    played = machine.program;
    gone = machine.keyInfo ? null : machine.keySnapshot;
    if (played.name === 'boot') {
      play.hide();
      layout();
      return pin && pin.target === screenView ? void goHome() : undefined;
    }
    tellScreen(played, machine.keySnapshot);
    if (!transport.playing) return; // a link to one moment of it
    if (played !== brought) did('program'); // the reader started it: a game from the menu, their own from its editor
    setIntro(false);
    hideHint();
    hideAfter();
    if (selected) select(null);
    // On a phone a sheet would lie over the game; but the reader's own program is run from its sheet.
    if (root.dataset.size === 'narrow' && played.name !== 'own') for (const d of docked) d.hide();
    // Nothing need be said about the reader's own program; only a phone lacks the keys it reads.
    const keys = played.name === 'own' ? programKeys('own') : null, silent = played.name === 'own' && !(keys && (phone() || touch.matches));
    if (silent) play.hide(); else play.show(played.name, keys);
    speakUp();
    layout();
    // Beside an open panel the whole machine is shown: the screen alone would push the processor under the bar.
    const beside = !phone() && !(root.dataset.low !== undefined && touch.matches) && docked.some((d) => d.visible);
    if (performance.now() > keepUntil) { if (beside) goHome(); else go(screenView, { pad: HOME_PAD }); }
    if (!silent) sayCard(play.el.querySelector('h2').textContent, play.el.querySelector('p').textContent);
  }
  const recenterButton = button('', ICON.recenter, () => recenter());
  const recenterText = h('span');
  recenterButton.append(recenterText);
  const back = h('div', { class: 'panel enter', hidden: true }, recenterButton);
  const notice = h('div', { class: 'notice panel enter', hidden: true });
  // After the last step: what to do next. main.js says how to open the game and the editor.
  const ways = { dive: () => dive(), game: () => startProgram('game'), slow: () => replay() };
  const afterButtons = ['dive', 'slow', 'game', 'write'].map((id) => [id, button(id === 'dive' ? 'solid' : '', '', () => { hideAfter(); if (tour.active && id !== 'dive') tour.exit(); if (ways[id]) ways[id](); })]);
  // "Send your g": a link that opens the page with that letter arriving by itself.
  const sendButton = button('', '', () => send(sendButton, afterKey));
  async function send(by, code) {
    const url = location.href.split('#')[0] + writeLink(null, { p: 'boot', k: code }), copied = await copyText(url);
    // A page shown inside another page has an address that may open for nobody else, and one opened from a disk works on no other computer: say so.
    const here = window.parent !== window ? t('send.framed') : location.protocol === 'file:' ? t('send.local') : '';
    clearTimeout(sentTimer);
    if (copied) {
      sentUntil = performance.now() + SENT_FOR;
      by.style.width = by.offsetWidth + 'px'; // the buttons keep their places under the finger
      setText(by === passButton ? passText : by, t('send.copied'));
      flag(by, 'said', true); // in two lines where it needs them
      setTimeout(() => { by.style.width = ''; flag(by, 'said', false); sayAfter(); hudDirty = true; }, SENT_FOR + 20);
    }
    // Where the button has no room for words, or goes away while this note stands (on a phone), the note says it itself.
    const signOnly = copied && (by === passButton ? !passText.offsetWidth : phone() && !!here && !offering);
    if (copied && (here || signOnly)) sentTimer = setTimeout(hideSent, here ? SAID_FOR : SENT_FOR);
    setText(sentWords, t(signOnly ? 'send.copied' : 'send.copy')); // the colon of the second points at the field
    sentWords.hidden = copied && !signOnly;
    setText(sentNote, here);
    sentNote.hidden = !here;
    say(copied ? `${t('send.copied')}. ${here}` : `${here} ${t('send.copy')} ${url}`);
    sentBox.hidden = copied && !here && !signOnly;
    if (offering) choices.after(sentBox); // on the tour's last card, not over the machine
    sentField.hidden = copied;
    sentField.value = url;
    if (!copied) { sentField.focus({ preventScroll: true }); sentField.select(); }
    layout();
    if (offering && !away) refit();
  }
  let sentUntil = 0, sentTimer = 0;
  // Where the browser gives no clipboard the link stands here to be copied by hand.
  const sentWords = h('p'), sentNote = h('p'), sentField = h('input', { class: 'mono', readonly: true, hidden: true });
  const sentClose = button('icon', ICON.close, () => { hideSent(); toDrawing(); });
  function hideSent() {
    sentBox.hidden = true;
    if (offering && !away) { layout(); refit(); } // the card is smaller again
  }
  const sentBox = h('div', { class: 'sent panel enter', hidden: true }, h('div', {}, sentWords, sentField, sentNote), sentClose);
  afterButtons.splice(2, 0, ['send', sendButton]);
  // From the whole machine into the reader's letter, down to one transistor, and back up.
  const upButton = button('solid', '', () => { tour.surface(); toDrawing(); });
  const upBox = h('div', { class: 'up panel enter', hidden: true }, upButton);
  let dived = false; // the reader is in the dive, or on the way back
  function dive(at) {
    if (!tour.dive || letterGone() || !tour.dive(at)) return false;
    if (selected) select(null);
    hideAfter();
    hideHint();
    toDrawing();
    return true;
  }
  // On their own the reader can lose the way: one press shows their key on the machine's screen, and the
  // machine runs. It opens no stop of the tour: they are here because they look around alone.
  const nearButton = button('', ICON.arrow, () => {
    toDrawing();
    if (selected) select(null);
    if (!transport.playing) transport.play();
    go(scene.places.screen);
  }), nearText = h('span');
  nearButton.append(nearText);
  const nearBox = h('div', { class: 'near panel enter', hidden: true }, nearButton);
  /** At the edge of the free view on the side where the machine's screen is, with an arrow that way. */
  function placeNear() {
    // Close up the legend says what is simulated and what is only drawn: the button stands below those words.
    const all = cam.free, words = cam.s > 30 ? legendBox(all) : null, cut = words ? words.y + words.h - all.y : 0, f = { x: all.x, y: all.y + cut, w: all.w, h: all.h - cut };
    const { screen } = scene.places, to = cam.worldToScreen(screen.x + screen.w / 2, screen.y + screen.h / 2), gap = T.space[1];
    const side = shownIn(notes) && notes.offsetHeight && root.dataset.beside !== undefined ? Math.max(0, T.space[3] + notes.offsetWidth - f.x) : 0;
    const l = f.x + side + gap, w = nearBox.offsetWidth, hgt = nearBox.offsetHeight, rw = Math.max(0, f.w - side - 2 * gap - w) / 2, rh = Math.max(0, f.h - 2 * gap - hgt) / 2;
    if (phone() && f.h < hgt + 2 * gap) return tuckNear(all.y, f.y, w, hgt, gap);
    const x = l + w / 2 + rw, y = f.y + gap + hgt / 2 + rh, dx = to.x - x, dy = to.y - y, k = Math.min(1, rw / Math.abs(dx || 1), rh / Math.abs(dy || 1));
    const left = Math.round(x + dx * k - w / 2);
    let at = Math.round(y + dy * k - hgt / 2);
    if (phone() && shownIn(pill)) { const p = place(pill); if (left < p.r + gap && at + hgt > p.y - gap) at = Math.max(Math.round(f.y + gap), Math.round(p.y - gap - hgt)); } // over the pill in the corner, which is higher than the zoom buttons
    nearBox.style.left = left + 'px';
    nearBox.style.top = at + 'px';
    nearButton.firstElementChild.style.rotate = Math.round((Math.atan2(dy, dx) * 180) / Math.PI) + 'deg';
  }
  /** A panel on a phone leaves the drawing less height than the button needs: it stands left of the zoom buttons then, between the
      top row and the panel, and where that is too low as well it waits until the panel closes. */
  function tuckNear(top, under, w, hgt, gap) {
    const floor = Math.min(...[bar, part, play.el, ...docked.map((d) => d.element)].filter(shownIn).map((el) => place(el).y));
    const from = floor - under >= hgt ? under : top, y = from + Math.min(gap, (floor - from - hgt) / 2), z = shownIn(zoom) ? place(zoom) : null;
    const right = (z && y + hgt + gap / 2 > z.y ? z.x : innerWidth) - gap; // higher than the zoom buttons it has the whole width
    if (floor - from < hgt || right - gap < w) return void (nearBox.hidden = true);
    const { screen } = scene.places, to = cam.worldToScreen(screen.x + screen.w / 2, screen.y + screen.h / 2);
    // The name of the block we are in waits in that corner (scene.pinnedBox): the button stands right of it where there is room for both.
    const name = scene.pinnedBox, past = name && name.a > 0 && name.y < y + hgt && name.y + name.h > y ? name.x + name.w + gap : gap;
    const x = Math.min(right - w, Math.max(past <= right - w ? past : gap, to.x - w / 2));
    nearBox.style.left = Math.round(x) + 'px';
    nearBox.style.top = Math.round(y) + 'px';
    nearButton.firstElementChild.style.rotate = Math.round((Math.atan2(to.y - y - hgt / 2, to.x - x - w / 2) * 180) / Math.PI) + 'deg';
  }
  let nearAt = '', laid = 0; // laid: how many times the layout was measured
  function syncWay() {
    const up = tour.diving !== 'there', off = tour.active || !!tour.diving || introOpen || atHome() || !tour.nearest || letterGone();
    flag(root, 'afar', !atHome());
    if (upBox.hidden !== up) upBox.hidden = up;
    if (tour.diving) setAttr(root, 'data-diving', tour.diving); // on the way nothing but the drawing; at its end the way back
    else if (root.dataset.diving !== undefined) {
      flag(root, 'diving', false);
      resized = true; // what came while the view was on its way up needs its room now
    }
    const end = tour.diving === 'there' ? tour.holding : tour.counted; // '' while the wires do not say it
    if (end || (tour.diving !== 'there' && !tour.ended)) setText(toldEnd, end || '');
    if (tour.diving) dived = true;
    else if (dived && !cam.moving) { // back up: what else there is to do, the dive among it
      dived = false;
      if (!tour.active && !introOpen) {
        showAfter();
        if (Math.abs(cam.s / cam.viewOf(home(), HOME_PAD).s - 1) < 0.1) goHome(); // on a phone the offers need some of its room
      }
    }
    if (off) nearBox.hidden = true;
    const named = phone() && scene.pinnedBox, at = [cam.x, cam.y, cam.s, off, machine.keySnapshot && machine.keySnapshot.code, machine.program.name, phone() && laid, named && named.a > 0 && Math.round(named.x + named.w)].join(); // on a phone a panel that opens takes its place
    if (off || cam.moving || at === nearAt) return void (off && (nearAt = ''));
    nearAt = at;
    const near = tour.nearest();
    nearBox.hidden = !near || near.inView;
    if (!nearBox.hidden && !setPaced(nearText, t('near.go', { key: machine.keySnapshot ? keyName(machine.keySnapshot.code) : near.key }))) nearAt = '';
    if (!nearBox.hidden) placeNear();
  }
  const afterWords = h('p');
  const choices = h('div', { class: 'choices', role: 'group' }, ...afterButtons.map(([, b]) => b));
  // Where the words ask for another key a phone offers the way to the keys: none is in sight there.
  const anotherButton = button('another', '', () => {
    if (offering) { tour.exit(); syncTour(); }
    hideAfter();
    goKeys();
    toDrawing();
  });
  choices.append(anotherButton);
  const after = h('div', { class: 'after panel enter', hidden: true }, afterWords, choices);
  function hideAfter() {
    if (after.contains(document.activeElement)) toDrawing();
    after.hidden = true;
  }
  let afterKey = 0, received = false; // the key the finished tour was about, or the one that came with the link
  let afterFirst = ''; // what the words begin with, for the letter they are about
  const sayAfter = () => {
    const key = keyName(afterKey);
    setPaced(afterWords, afterFirst || t(received ? 'after.received' : 'after.words', { key }));
    setAttr(choices, 'aria-label', t('after.label'));
    const quoted = hasShape(afterKey) && afterKey !== 32 ? t('after.key', { key }) : key; // as the cards write it; the pill has no room for the marks
    for (const [id, b] of afterButtons) if (b !== sendButton || performance.now() >= sentUntil) setPaced(b, t(b === sendButton ? sendWords() : 'after.' + id, { key: quoted }));
    sendButton.hidden = !letterTime || !letterTime();
    afterButtons[0][1].hidden = !tour.dive;
    anotherButton.hidden = !(phone() || isLow(innerWidth, innerHeight)) || !scene.keyAt;
    setText(anotherButton, t('keys.another'));
  };
  /** The offers in sight, to be told. */
  const offersSaid = () => `${t('after.label')}: ${[...choices.children].filter((b) => !b.hidden).map((b) => b.textContent).join(', ')}`;
  /** The offers. They stay: until one is taken, the tour begins or another program comes. */
  function showAfter(fromLink = false, first = '') {
    received = fromLink;
    afterFirst = first;
    afterKey = machine.keySnapshot ? machine.keySnapshot.code : keyed;
    sayAfter();
    after.hidden = false;
    say(`${afterWords.textContent} ${offersSaid()}`);
    layout();
  }
  // A key in slow time: how far it has come, from the moment the machine took it to its whole letter.
  let arriving = 0; // the key that came with the link, until the machine has taken it
  let again = false; // the next key is a replay the reader asked for
  let trip = null, tripOf = null, lift = null; // { sent, code, total, ms, from, doneAt }; the snapshot it began with; lets go of the replayed key
  const tripWords = h('p'), tripPace = h('p'), tripBar = h('i'), tripRun = button('', '', () => runOn());
  const tripWay = h('div', { class: 'way', 'aria-hidden': 'true' }, tripBar);
  const tripBox = h('div', { class: 'trip panel enter', hidden: true }, tripWords, tripPace, tripWay, tripRun);
  const isRead = () => !machine.pendingKeys && !!machine.keyInfo && machine.keyInfo.readCycle >= 0;
  const tripAt = () => machine.gm.cyc - trip.from;
  /** The reader's last key once more, across the whole machine, at four instructions a second. */
  function replay(sent = 0) {
    const code = sent || (machine.keySnapshot ? machine.rewindToKey() : afterKey);
    transport.setSpeed(transport.speeds.findIndex((s) => s.id === 'instr'));
    transport.play();
    goHome();
    again = !sent;
    if (code) { // held until the program has read it
      pagePress = true;
      lift = press('again', code);
      pagePress = false;
    }
  }
  /** To the next moment of the key: it is read, its first dot is stored, the letter is whole. */
  function runOn() {
    const { from, total } = trip || {};
    if (!isRead()) machine.runUntil(isRead, 40000);
    else if (trip && machine.keyInfo.pixelCycle < 0) machine.runUntil(() => machine.keyInfo.pixelCycle >= 0, 4 * total);
    else if (trip) machine.runUntil(() => machine.gm.cyc - from >= total, 4 * total);
    toDrawing();
    hudDirty = true;
  }
  let tripSign = '', tripAtMs = -BEAT; // the state the line shows, and when it was written
  function syncTrip(playing) {
    const snapshot = machine.keySnapshot, info = machine.keyInfo, slow = machine.mode === 'gate' && !tour.active;
    if (lift && isRead()) { lift(); lift = null; }
    if (tour.active) tripOf = snapshot; // the tour follows its key itself
    if (!slow || introOpen || (trip && snapshot !== tripOf)) trip = null;
    if (slow && !introOpen && snapshot && snapshot !== tripOf && info && info.mode === 'gate') {
      tripOf = snapshot;
      const time = letterTime && letterTime();
      if (arriving === info.code || (again && cameWithLink)) cameWithLink = snapshot;
      trip = { sent: arriving === info.code, again, code: info.code, total: time ? time.n : 0, ms: time ? time.ms : 0, from: info.appliedCycle, doneAt: 0 };
      // The key is on its eight wires from now on: amber leaves the keyboard at once.
      arriving = 0;
      again = false;
      const thread = machine.thread;
      if (machine.gm.thread && thread.key === null) for (const net of machine.probes.kbd) thread.mark(net, 1);
      say(trip.total ? t('trip.on', { key: keyName(trip.code), n: 0, total: trip.total }) : t('trip.waits', { key: keyName(trip.code) }));
    }
    const waits = slow && playing && !introOpen && machine.pendingKeys > 0;
    let words = '', pace = '', run = '', share = -1;
    const unit = transport.speeds[transport.speedIndex], ticks = unit.rate * (VISIBLE[unit.unit] || 1);
    if (waits) {
      words = t('trip.waits', { key: keyName(keyed) });
      run = ticks < TOO_SLOW ? 'trip.toRead' : '';
    } else if (trip) {
      const key = keyName(trip.code), n = Math.max(0, tripAt()), over = trip.total ? n >= trip.total : isRead();
      if (over && !trip.doneAt) {
        trip.doneAt = performance.now();
        say(trip.total ? t('trip.done', { n: trip.total, ms: trip.ms }) : t('trip.read', { key }));
        setTimeout(() => { hudDirty = true; }, (trip.sent || trip.again ? REPLAY_RESTS : TRIP_STAYS) + 50);
      }
      if (trip.doneAt) {
        const took = trip.total ? t('trip.done', { n: trip.total, ms: trip.ms }) : '';
        if (performance.now() - trip.doneAt < (trip.sent || trip.again ? REPLAY_RESTS : TRIP_STAYS)) words = trip.total ? t('trip.done', { n: trip.total, ms: trip.ms }) : t('trip.read', { key });
        else {
          if (trip.sent || trip.again) { // it has been shown; from here on the machine is the reader's, at its own speed
            transport.setSpeed(transport.speeds.length - 1);
            showAfter(trip.sent, trip.sent ? '' : took);
          }
          trip = null;
        }
      } else if (trip.total) {
        words = t(trip.sent ? 'trip.sent' : 'trip.on', { key, n, total: trip.total });
        share = n / trip.total;
      } else words = t('trip.waits', { key });
      if (trip && !trip.doneAt && ticks < TOO_SLOW) {
        const left = (trip.total - n) / ticks;
        if (trip.total) pace = left < 90 ? t('trip.seconds', { n: Math.max(1, Math.round(left)) }) : t('trip.minutes', { n: Math.round(left / 60) });
        run = !isRead() ? 'trip.toRead' : info.pixelCycle < 0 ? 'trip.toDot' : 'trip.toEnd';
      }
    }
    // While the machine runs, no sooner than a beat after the last words. Where it is so slow that a new state can only come from what
    // the reader did, a key or the button here, the new state is written at once: neither may look lost.
    const sign = [waits, trip && trip.code, trip && trip.doneAt, run].join(), now = performance.now();
    const due = !(transport.playing || tour.busy) || now - tripAtMs >= BEAT || (ticks < TOO_SLOW && sign !== tripSign);
    if (words && due && (beat || sign !== tripSign)) {
      if (tripWords.textContent !== words || tripPace.textContent !== pace) tripAtMs = now;
      setText(tripWords, words);
      setText(tripPace, pace);
      tripPace.hidden = !pace;
      tripSign = sign;
    } else if (words && sign !== tripSign) owe(BEAT - (now - tripAtMs));
    if (run) setText(tripRun, t(run));
    const tall = tripBox.offsetHeight;
    tripRun.hidden = !run;
    tripWay.hidden = share < 0;
    if (share >= 0) tripBar.style.transform = `scaleX(${Math.min(1, share)})`;
    tripBox.hidden = !words || (tripBox.hidden && sign !== tripSign); // old words do not come back while the new ones wait
    if (tripBox.offsetHeight !== tall) {
      layout();
      if (atHome() && !tour.diving && root.dataset.beside === undefined) refit();
    }
  }
  const notes = h('div', { class: 'notes' }, notice, back, upBox, sentBox, tripBox, after);
  /** The notes stand on the line `foot` px from the window's top: do they reach the buttons of the top row, or the window's edge? */
  function tripOver(foot) {
    const top = foot - notes.offsetHeight, half = notes.offsetWidth / 2, x = cam.free.x + cam.free.w / 2, gap = T.space[0];
    return top < safeArea().t + gap || [nav, corner].some((el) => { if (!shownIn(el)) return false; const r = place(el); return top < r.b + gap && x - half < r.r + gap && x + half > r.x - gap; });
  }
  let typingSaid = false; // the note about a letter typed during this tour has been told
  let answered = false; // the last stop asks for another key, and it was pressed: the tour ends on it
  let tourDone = false, tourOf = null; // finished once; the program it was about
  let tourSeen = false, tourWas = { active: false, index: -1 }, factSign = '', busySince = 0, busyShown = false;
  const isLast = () => tour.index >= tour.stops.length - 1;
  const nextLabel = () => t(busyShown || isLast() ? 'tour.skip' : 'tour.next'); // the last stop has an end of its own: the count
  /** The last stop has come to its end (tour.ended): its card offers what to do next, in place of the way on. */
  // linkedEnd: the tour stands at its last stop and the reader did not walk there for this step (a link opened it there, or the
  // steps were begun anew at it): so until they leave that stop.
  let offering = false, linkedEnd = false;
  function syncEnd() {
    const ended = tour.active && !!tour.ended;
    if (!tour.active || !isLast()) linkedEnd = false;
    if (offering === ended) return;
    const focused = document.activeElement === nextButton;
    offering = ended;
    if (ended) {
      if (!linkedEnd) did('tour'); // the reader came to its end
      tourDone = true;
      received = false;
      afterKey = machine.keySnapshot ? machine.keySnapshot.code : keyed;
      sayAfter();
      facts.after(choices);
      if (focused) afterButtons[0][1].focus({ preventScroll: true }); else say(offersSaid());
    } else {
      after.append(choices);
      if (card.contains(sentBox)) notes.insertBefore(sentBox, tripBox);
    }
    flag(card, 'ended', ended);
    layout();
    if (ended && !away) refit(); // the card has grown
  }
  const wordsOf = (stop, name, key) => (stop[name] !== undefined ? String(valueOf(stop[name]) ?? '') : key ? t(key) : '');
  function tourNext() {
    tour.next(); // at the last stop: to its end at once, and then out of the tour
  }
  function recenter() {
    const stop = tour.stops[tour.index];
    setAway(false); // first: on a phone the zoom buttons leave, and their room is the drawing's again
    if (tour.recenter) tour.recenter();
    else if (stop && stop.target) fly(valueOf(stop.target));
    hudDirty = true;
    toDrawing();
  }
  // Every number that follows the machine is written on one common beat, each with its true value at that moment.
  // When the machine stands, when it is stepped by hand and after anything the reader does they are exact at once.
  let beat = true, beatAt = -BEAT, beatOf = '', beatOwed = false;
  function takeBeat() {
    const now = performance.now(), of = [transport.speedIndex, unit, machine.mode, machine.program.name, tour.active, tour.index, selected && selected.pick.id, getLang()].join();
    beat = !(transport.playing || tour.busy) || of !== beatOf || now - beatAt >= BEAT;
    if (beat) {
      beatAt = now;
      beatOf = of;
    } else owe(BEAT - (now - beatAt));
  }
  /** The last change before a silence must not be lost: look again after so many ms. */
  function owe(ms) {
    if (beatOwed) return;
    beatOwed = true;
    setTimeout(() => { beatOwed = false; hudDirty = true; }, ms + 1);
  }
  const written = new WeakMap(); // element -> when setPaced last wrote it
  /** For words that name the last key: at once, but for a fast typist no sooner than a beat after the last time. False: not yet. */
  function setPaced(el, text) {
    if (el.textContent === text) return true;
    const now = performance.now(), wait = (written.get(el) || -BEAT) + BEAT - now;
    if (wait > 0) return void owe(wait);
    written.set(el, now);
    setText(el, text);
    return true;
  }
  function syncTourTexts() {
    setText(pillButton, t(tourSeen ? 'tour.resume' : tourDone ? 'tour.restart' : 'tour.start'));
    setText(recenterText, t('tour.recenter'));
    setText(programsLong, t('play.open'));
    setText(programsShort, t('play.open.short'));
    const stop = tour.stops[tour.index];
    if (!stop || !tour.active) return;
    setText(tourAt, t('tour.step', { n: tour.index + 1, total: tour.stops.length }));
    setText(tourTitle, wordsOf(stop, 'title', stop.titleKey));
    setText(tourBody, wordsOf(stop, 'body', stop.bodyKey));
    const note = wordsOf(stop, 'note');
    setText(tourNote, note);
    tourNote.hidden = !note;
    // A wait shorter than a glance is not worth a change of label.
    const busy = !!tour.busy, now = performance.now();
    if (!busy) busySince = 0;
    else if (!busySince) busySince = now;
    busyShown = busy && now - busySince > M.base;
    if (busy && !busyShown) hudDirty = true;
    flag(nextButton, 'busy', busyShown || isLast());
    againButton.hidden = !stop.again || busy;
    flag(card, 'again', !againButton.hidden);
    if (!againButton.hidden) setText(againButton, wordsOf(stop, 'againLabel', 'tour.again'));
    setText(nextText, nextLabel());
    const rows = (stop.facts && valueOf(stop.facts)) || [], sign = rows.map((r) => r[0]).join('|');
    facts.hidden = !rows.length;
    const other = sign !== factSign;
    if (other) {
      factSign = sign;
      facts.replaceChildren(...rows.slice(0, 3).map(([k, , kind]) => h('div', kind ? { class: kind } : {}, h('dt', {}, k), h('dd', { class: 'mono' }))));
    }
    if (beat || other || tour.paced) rows.slice(0, 3).forEach(([, v], i) => setText(facts.children[i].lastChild, String(v)));
  }
  let focusIds = '';
  function syncFocus() {
    const stop = tour.active && tour.stops[tour.index];
    let focus = (stop && valueOf(stop.focus)) || null;
    if (focus && !Array.isArray(focus)) focus = [focus];
    const ids = focus && focus.length && typeof focus[0] === 'string' ? focus : null;
    if (ids) focus = null;
    if (String(ids || '') !== focusIds) {
      focusIds = String(ids || '');
      if (scene.setFocus) scene.setFocus(ids);
    }
    const sign = focus && focus.length ? focus.map((b) => [b.x, b.y, b.w, b.h].join()).join('|') : '';
    for (const d of dims) d.on = d.sign === sign;
    if (sign && !dims.some((d) => d.on)) dims.push({ boxes: focus, sign, a: 0, on: true });
  }
  function syncTour() {
    const { active, index } = tour, entered = active && !tourWas.active, left = !active && tourWas.active;
    const moved = active !== tourWas.active || index !== tourWas.index;
    const finished = left && index === 0 && tourWas.index > 0 && machine.program === tourOf; // only a finished tour goes back to its first stop
    const focused = document.activeElement, focusInside = moved && (card.contains(focused) || pill.contains(focused));
    if (moved) {
      tourWas = { active, index };
      setAway(false);
      if (active) {
        tourSeen = true;
        setIntro(false);
        speakUp();
        hideHint();
        hideAfter();
        tourOf = machine.program;
        // The tour's card always wins: a new stop closes the part the reader looked at, and any panel.
        if (selected) select(null);
        for (const d of docked) d.hide();
      }
      card.hidden = !active;
      card.scrollTop = 0; // a new stop is read from its first word
      flag(card, 'again', false);
      if (left) tourSeen = index > 0; // a finished tour is back at its first stop: it starts afresh
      flag(root, 'tour', active);
      setAttr(root, 'data-stop', active ? tour.stops[index].id || '' : ''); // the time bar shows on a phone at the carry only
      if (finished) {
        if (!linkedEnd) did('tour'); // gone on before the count had run, as the last card says: followed all the same
        tourDone = true;
        if (!docked.some((d) => d.visible) && !answered && !offering) showAfter(); // the card has offered it all already
      }
      while (dots.children.length < tour.stops.length) dots.append(h('i'));
      [...dots.children].forEach((d, i) => { d.hidden = i >= tour.stops.length; flag(d, 'on', i === index); });
      prevButton.hidden = index === 0;
    }
    const noPill = active || introOpen;
    if (pill.hidden !== noPill) {
      pill.hidden = noPill;
      layout();
      if (pin && !moved && !noPill) fly(pin.target, { pad: pin.pad }); // the button takes room from the view
    }
    syncTourTexts();
    syncEnd();
    syncFocus();
    const lost = active && away && !!tour.stops[index].target;
    if (back.hidden === lost) back.hidden = !lost;
    if (entered) typingSaid = false;
    if (active && !moved && !typingSaid && tourNote.textContent.endsWith(t('tour.typing'))) {
      typingSaid = true;
      say(t('tour.typing'));
    }
    if (!moved) return;
    answered = false;
    if (active) sayCard(tourAt.textContent, tourTitle.textContent, tourBody.textContent, tourNote.textContent);
    if (active) {
      said.style.animation = 'none'; // restart the fade for the new words
      void said.offsetWidth;
      said.style.animation = '';
    }
    // Hiding the focused control must not drop the keyboard back to the top of the page.
    if (entered && focused === canvas && root.dataset.tabbed !== undefined) nextButton.focus({ preventScroll: true }); // begun by keyboard: the arrows are the tour's, not the ring's
    else if (focusInside && !focused.offsetWidth) (active ? nextButton : pillButton).focus({ preventScroll: true });
    layout();
    const stop = tour.stops[index];
    if (active && stop.target) { fly(index === tour.stops.length - 1 ? stop.target : valueOf(stop.target)); pin.live = stop.target; } // some stops have several views: a phone that is turned needs the one of now
    else if (finished) goHome();
    else if ((entered || left) && pin) fly(pin.target, { pad: pin.pad });
    invalidate();
  }

  // ── selected part ─────────────────────────────────────────────────────────────────────────────
  const partSentence = h('p', { class: 'sentence' });
  const partNow = h('p', { class: 'sentence doing' }); // what it is doing at this moment
  const partTitle = h('h2'), partKind = h('div', { class: 'kind' }), partValue = h('div', { class: 'value mono' });
  const partClose = withTip(button('icon', ICON.close, () => { select(null); toDrawing(); }), () => ({ text: t('close') }));
  const strip = h('div', { html: '<svg preserveAspectRatio="none" aria-hidden="true"><path/></svg>' }).firstChild;
  const older = h('span'), latest = h('span');
  const figure = h('figure', {}, strip, h('figcaption', {}, older, latest));
  const partRows = h('dl');
  const part = h('aside', { class: 'part panel enter', hidden: true },
    h('header', {}, h('div', {}, partSentence, partNow), partClose), h('div', { class: 'now' }, partValue, figure));
  // The names the engine uses are for those who ask.
  const moreWords = h('span'), partMore = h('details', {}, h('summary', {}, moreWords), partTitle, partKind, partRows);
  let offered = null;
  const partAll = button('more', '', () => { flag(part, 'full', true); layout(); part.focus({ preventScroll: true }); }); // on a phone: the rest of the card
  part.tabIndex = -1;
  const partOffer = button('', '', () => { if (offered) ways[offered.action](offered); });
  partOffer.classList.add('offer');
  let rowSign = '', stripSeen = null, partFrom = 0;
  function syncPart() {
    let now = inspector.current;
    if (now && part.hidden && performance.now() < partFrom) {
      hudDirty = true;
      now = null;
    }
    if (part.hidden !== !now) {
      part.hidden = !now;
      flag(root, 'part', now); // the reader asked for this part: a docked panel steps aside meanwhile
      if (now) {
        flag(part, 'fresh', true);
        setTimeout(() => flag(part, 'fresh', false), DOUBLE_TAP);
      }
      layout();
      if (!inspector.current && selected) {
        selected = null;
        if (scene.setSelection) scene.setSelection(null);
        invalidate();
      }
    }
    if (!now) return;
    setText(partSentence, now.sentence || '');
    partSentence.hidden = !now.sentence;
    if (partMore.parentNode !== part) part.append(partAll, partOffer, partMore);
    const fresh = beat || partShown !== selected;
    partShown = selected;
    if (fresh) setText(partNow, now.now || '');
    partNow.hidden = !now.now;
    setText(partTitle, now.title);
    setText(partKind, now.kind);
    if (fresh) setText(partValue, now.valueText);
    if (selected && !selected.said) { // once per part: what it is doing changes with every step
      selected.said = true;
      sayCard(now.sentence || now.title, now.now);
    }
    flag(partValue, 'long', String(now.valueText).length > 4);
    figure.hidden = !now.history || !now.history.length;
    if (fresh && !figure.hidden && now.history !== stripSeen) {
      stripSeen = now.history;
      const top = Math.max(1, ...now.history);
      let d = '';
      now.history.forEach((v, i) => { d += `${i ? 'V' : 'M0 '}${1 - v / top}H${i + 1}`; });
      strip.setAttribute('viewBox', `0 0 ${now.history.length} 1`);
      strip.firstChild.setAttribute('d', d);
    }
    // An action the page cannot do (yet) has no button.
    offered = now.offer && ways[now.offer.action] ? now.offer : null;
    partOffer.hidden = !offered;
    if (offered) setText(partOffer, offered.label);
    // The technical name first, then the numbers. What is said once is not said again.
    const known = now.details || [], said = new Set(known.map((r) => String(r[1])));
    partTitle.hidden = said.has(String(now.title));
    const rows = [...known, ...(now.rows || []).filter((r) => !said.has(String(r[1])))], sign = rows.map((r) => r[0]).join('|');
    partRows.hidden = !rows.length;
    if (sign !== rowSign) {
      rowSign = sign;
      partShown = null;
      partRows.replaceChildren(...rows.flatMap(([k]) => [h('dt', {}, k), h('dd')]));
    }
    if (fresh || !partShown) rows.forEach(([, v], i) => setText(partRows.children[i * 2 + 1], String(v)));
  }
  let partShown = null; // whose numbers the card holds
  function select(pick) {
    if (pick && (tour.active || introOpen) && root.dataset.size === 'narrow') return; // a phone has room for one card: the opening's or the tour's
    selected = pick ? { pick, a: calm.matches ? 1 : 0 } : null;
    flag(part, 'full', false);
    partFrom = performance.now() + PANEL_AFTER;
    if (inspector.select) inspector.select(pick);
    syncPart();
    if (selected && !inspector.current) selected = null;
    if (scene.setSelection) scene.setSelection(selected && selected.pick);
    invalidate();
    // Bring the part out from under a panel, but leave time for the second tap of a double tap.
    if (selected) setTimeout(() => uncover(pick), DOUBLE_TAP);
  }
  function uncover(pick) {
    if (selected && selected.pick === pick) intoView(pick.bbox);
  }
  /** Move the drawing just enough to bring a part out from under the panels. */
  function intoView(b) {
    if (cam.moving || cam.held) return;
    const f = cam.free, p = cam.worldToScreen(b.x, b.y), w = b.w * cam.s, hgt = b.h * cam.s, pad = T.space[4];
    if (w > f.w || hgt > f.h) return;
    const off = (at, size, lo, room) => {
      const gap = Math.min(pad, (room - size) / 2);
      return at < lo + gap ? lo + gap - at : Math.min(0, lo + room - gap - at - size);
    };
    const dx = off(p.x, w, f.x, f.w), dy = off(p.y, hgt, f.y, f.h);
    if (!dx && !dy) return;
    touched();
    cam.flyTo({ x: cam.x - dx / cam.s, y: cam.y - dy / cam.s, s: cam.s });
  }

  // ── docked panels (the program, the editor) ───────────────────────────────────────────────────
  const docked = [];
  /**
   * Mounts a panel beside the drawing; on a phone it is a sheet at the bottom. The shell styles it as a
   * panel, keeps the drawing clear of it, and hides it while the inspector is open.
   * Returns { show(), hide(), toggle(), visible, onchange }.
   */
  function dockPanel(element, side = 'right') {
    element.classList.add('panel', 'side', 'enter');
    element.dataset.side = side;
    if (!element.hasAttribute('tabindex')) element.tabIndex = -1;
    element.hidden = true;
    dock.insertBefore(element, bar);
    const handle = {
      onchange: null,
      get visible() { return !element.hidden; },
      show() { set(true); },
      hide() { set(false); },
      toggle() { set(element.hidden); },
    };
    const set = (on) => {
      if (on !== element.hidden) return;
      if (on) {
        // Below desktop width there is room for one of them: the tour waits, and can be resumed.
        if (tour.active && root.dataset.size !== 'wide') tour.exit();
        hideAfter();
        hideHint();
        speakUp();
        setIntro(false);
        if (inspector.current) select(null);
        for (const d of docked) if (d !== handle) d.hide(); // one at a time
      } else if (element.contains(document.activeElement)) toDrawing();
      element.hidden = !on;
      flag(root, 'side', docked.some((d) => d.visible));
      layout();
      if (pin) fly(pin.target, { pad: pin.pad }); // what was framed is framed again, clear of the panel
      if (handle.onchange) handle.onchange(on);
    };
    handle.element = element;
    docked.push(handle);
    relayout.observe(element);
    return handle;
  }

  // ── gesture hints ─────────────────────────────────────────────────────────────────────────────
  const hintZoom = h('span'), hintPan = h('span'), hintMark = h('span');
  const hint = h('div', { class: 'hint panel', hidden: true },
    h('span', { html: ICON.zoom }, hintZoom), h('span', {}, hintMark, hintPan));
  let hintBelow = null;
  /** Where the machine runs on under the time bar the hint says so, with an arrow that way. */
  function syncHint() {
    const v = cam.goal, all = home(), floor = shownIn(bar) ? place(bar).y : innerHeight;
    const below = atStay() && (all.y + all.h - v.y) * v.s + innerHeight / 2 > floor + LOW, beyond = atStay() && all.w * v.s > innerWidth * 1.05;
    setText(hintZoom, t(touch.matches ? 'hint.zoom.touch' : 'hint.zoom'));
    setText(hintPan, t(below ? 'hint.below' : beyond ? 'hint.beyond' : 'hint.pan'));
    if (below === hintBelow) return;
    hintBelow = below;
    hintMark.innerHTML = below ? ICON.down : ICON.pan;
  }
  // Once in a lifetime, when the reader sets out alone; gone with the first gesture.
  let hintLeft = !store.get('hinted'), hintTimer = 0;
  function showHint() {
    if (!hintLeft) return;
    syncHint();
    hint.hidden = false;
    void hint.offsetWidth;
    flag(hint, 'on', true);
    hintTimer = setTimeout(usedGesture, HINT_FOR);
  }
  // The page took two fingers for a wheel until they showed themselves. What they do has just changed: say it once.
  const turnText = h('span'), turn = h('div', { class: 'turn panel', hidden: true }, h('span', { html: ICON.pan }, turnText));
  function sayFingers() {
    setText(turnText, t('hint.fingers'));
    turn.hidden = false;
    void turn.offsetWidth;
    flag(turn, 'on', true);
    say(t('hint.fingers'));
    setTimeout(() => {
      flag(turn, 'on', false);
      setTimeout(() => { turn.hidden = true; }, M.base);
    }, HINT_FOR);
  }
  function hideHint() {
    clearTimeout(hintTimer);
    flag(hint, 'on', false);
    setTimeout(() => { hint.hidden = !hint.hasAttribute('data-on'); hudDirty = true; }, M.base);
  }
  function usedGesture() {
    if (!hintLeft || hint.hidden) return;
    hintLeft = false;
    store.set('hinted', '1');
    hideHint();
  }

  // ── first steps: five things a new reader can do here, ticked off by doing them ───────────────
  // A button in the corner counts them and opens their list; "Show me" starts a step, or puts a ring around the control it
  // is done with. Nothing here opens or speaks by itself: a step done unasked is a quiet tick on the button.
  const steps = createSteps(store);
  const ARC = 2 * Math.PI * 7; // the button's ring is a circle of radius 7
  const TICK = '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 10.5l3 3 6-6.5"/></svg>';
  const stepsArc = h('span', { class: 'ring', html: '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7"/><circle class="arc" cx="10" cy="10" r="7" transform="rotate(-90 10 10)"/><path class="tick" d="M6.9 10.3l2.2 2.2 4-4.4"/></svg>' });
  const stepsWords = h('span', { class: 'words' }), stepsCount = h('span', { class: 'count' });
  const stepsOf = () => t('steps.count', { n: steps.count, total: steps.total });
  const stepsName = () => t('steps.name', { n: steps.count, total: steps.total });
  const stepsButton = withTip(button('', '', () => (cardOpen ? closeSteps(true) : openSteps())), () => ({ text: stepsName() }));
  stepsButton.append(stepsArc, stepsWords, stepsCount);
  stepsButton.setAttribute('aria-haspopup', 'dialog');
  stepsButton.setAttribute('aria-controls', 'first-steps');
  stepsButton.setAttribute('aria-expanded', 'false');
  const stepsBox = h('div', { class: 'panel enter stepper', hidden: steps.hidden }, stepsButton); // not there during the opening: see its styles
  corner.prepend(stepsBox);
  // A phone's top row has no room for that button: there the menu's own button wears the ring (see the styles). The ring is
  // not a span: that button still shows only a sign, and says its name when it is held.
  const MORE_ARC = 2 * Math.PI * 15;
  const moreRing = h('i', { class: 'ring', 'aria-hidden': 'true', html: '<svg viewBox="0 0 34 34" fill="none" stroke-width="2" stroke-linecap="round"><circle cx="17" cy="17" r="15"/><circle class="arc" cx="17" cy="17" r="15" transform="rotate(-90 17 17)"/></svg>' });
  moreButton.classList.add('wears');
  moreButton.append(moreRing);
  const wearers = [stepsBox, moreButton];
  const stepsTitle = h('h2', { id: 'steps-title', tabindex: -1 }), stepsSaid = h('span', { class: 'of' });
  const stepsClose = button('icon', ICON.close, () => closeSteps(true));
  const stepsWay = h('i'), stepsList = h('ol'), stepsEnd = h('p', { class: 'end', hidden: true });
  const stepsHide = button('', '', () => hideSteps());
  const stepsAgain = button('', '', () => {
    ledTo = '';
    linkedEnd = tour.active && isLast(); // an end reached before is not reached again by standing at it
    steps.reset();
    steps.see(); // the reader is looking at them
    syncSteps();
    stepsTitle.focus({ preventScroll: true });
  });
  const stepsCard = h('section', { id: 'first-steps', class: 'firsts panel', role: 'dialog', 'aria-labelledby': 'steps-title', tabindex: -1, hidden: true },
    h('header', {}, stepsTitle, stepsSaid, stepsClose), h('div', { class: 'way', 'aria-hidden': 'true' }, stepsWay), stepsList, stepsEnd, h('footer', {}, stepsHide, stepsAgain));
  let cardOpen = false, nudging = false, nudged = '', tickTimer = 0;
  function syncSteps() {
    const { count, total, complete, next } = steps, had = stepsCard.contains(document.activeElement);
    stepsBox.hidden = steps.hidden;
    setText(stepsWords, t('steps.title'));
    setText(stepsCount, count + '/' + total);
    setAttr(stepsButton, 'aria-label', stepsName());
    flag(root, 'steps', !steps.hidden);
    for (const el of wearers) flag(el, 'all', complete);
    stepsArc.querySelector('.arc').style.strokeDasharray = (ARC * count) / total + ' ' + ARC;
    moreRing.querySelector('.arc').style.strokeDasharray = (MORE_ARC * count) / total + ' ' + MORE_ARC;
    setText(stepsTitle, t(complete ? 'steps.all.title' : 'steps.title'));
    setText(stepsSaid, stepsOf());
    stepsClose.setAttribute('aria-label', t('close'));
    stepsWay.style.transform = 'scaleX(' + count / total + ')';
    stepsList.replaceChildren(...steps.list().map(({ id, done }) => {
      const name = t('steps.' + id), show = done ? null : button(id === next ? 'solid' : '', '', () => showStep(id));
      if (show) {
        show.textContent = t('steps.show');
        show.setAttribute('aria-label', t('steps.show') + ': ' + name);
      }
      return h('li', { 'data-done': done, 'aria-current': id === next && 'step' },
        h('span', { class: 'mark', 'aria-hidden': 'true', html: done ? TICK : '' }),
        h('div', {}, h('b', {}, name), done && h('span', { class: 'sr' }, ', ' + t('steps.done')), id === next && h('p', {}, t('steps.' + id + '.more'))), show);
    }));
    setText(stepsEnd, t('steps.all'));
    stepsEnd.hidden = !complete;
    setText(stepsHide, t('steps.hide'));
    setText(stepsAgain, t('steps.again'));
    stepsAgain.hidden = !complete;
    if (had && !stepsCard.contains(document.activeElement)) stepsTitle.focus({ preventScroll: true }); // its button went with its step
    placeSteps();
  }
  /** Under the button that opens it; under the corner where that button is away. */
  function placeSteps() {
    if (!cardOpen) return;
    const gap = T.space[1], safe = safeArea(), r = (shownIn(stepsBox) ? stepsBox : corner).getBoundingClientRect(), { style } = stepsCard;
    style.top = r.bottom + gap + 'px';
    style.right = Math.max(gap + safe.r, innerWidth - r.right) + 'px';
    style.maxHeight = Math.max(3 * T.size.hit, innerHeight - r.bottom - 2 * gap - safe.b) + 'px';
  }
  function openSteps() {
    if (cardOpen) return;
    hideTip();
    closeMenu(false);
    hideCoach();
    hideHint();
    speakUp();
    setIntro(false);
    const back = steps.show(); // asked for from the menu: the button is in its corner again
    steps.see();
    steps.tell();
    cardOpen = true;
    stepsCard.hidden = false;
    stepsButton.setAttribute('aria-expanded', 'true');
    syncSteps();
    if (back) {
      layout();
      placeSteps();
    }
    (stepsCard.querySelector('.btn.solid') || stepsTitle).focus({ preventScroll: true });
  }
  /** back: true, to the button it belongs to; false, to the drawing; 'pointer', wherever the reader's press goes. */
  function closeSteps(back) {
    if (!cardOpen) return;
    const had = stepsCard.contains(document.activeElement) || document.activeElement === document.body; // nowhere: as good as in it
    cardOpen = false;
    stepsCard.hidden = true;
    stepsButton.setAttribute('aria-expanded', 'false');
    if (!had || back === 'pointer') return;
    if (back) (shownIn(stepsBox) ? stepsButton : moreButton).focus({ preventScroll: true }); else toDrawing(); // on a phone the menu's button stands for it
  }
  function hideSteps() {
    closeSteps(false);
    ledTo = '';
    steps.hide();
    syncSteps();
    layout();
    say(t('steps.hidden', { menu: t('menu.open') }));
  }
  for (const el of [stepsCard, stepsBox]) el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !cardOpen) return;
    e.preventDefault(); // not a key for the machine
    e.stopPropagation();
    closeSteps(true);
  });
  stepsCard.addEventListener('focusout', (e) => { if (e.relatedTarget && !stepsCard.contains(e.relatedTarget) && !stepsBox.contains(e.relatedTarget)) closeSteps('pointer'); });

  // "Show me": a ring around the control a step is done with, and a line beside it. The ring takes no press and follows its
  // control. It goes with the step, with a press elsewhere, with Escape, with its control, or by itself after a while.
  const coachRing = h('div', { class: 'coach-ring', 'aria-hidden': 'true', hidden: true });
  const coachWords = h('p'), coach = h('div', { class: 'coach panel', 'aria-hidden': 'true', hidden: true }, coachWords);
  let coachFor = '', coachAt = null, coachStood = '', coachTimer = 0, coachWait = 0;
  let coachStop = -1, coachOff = false; // the tour's stop it was put up at; a menu of its control is open, and it is out of the way
  let ledTo = ''; // the step the reader asked to be shown: its end is called out, however long it takes
  const stepDone = (id) => steps.list().some((s) => s.id === id && s.done);
  /** What the ring stands around. A phone's zoom buttons share their panel with the way to the keys, which is none of them. */
  const controlsOf = (id) => (id === 'tour' ? [nextButton] : id === 'gates' ? (shownIn(keysButton) ? [zoomButtons[0][1], zoomButtons[1][1]] : [zoom]) : id === 'time' ? [bar] : [shownIn(programs) ? programs : moreButton]);
  /** The line beside the ring, for the control as it stands there. The tour's way on needs none: its card has the words. */
  const howOf = (id, at) => (id === 'tour' ? '' : id === 'gates' ? t(touch.matches ? 'steps.gates.how.touch' : 'steps.gates.how')
    : id === 'time' ? t('steps.time.how', { pause: t('time.pause'), forward: t('time.forward'), unit: t('time.unit.delay') })
      : t('steps.program.how', { menu: t(at[0] === moreButton ? 'menu.open' : phone() ? 'play.open.short' : 'play.open') }));
  const around = (els, pad) => els.map((el) => el.getBoundingClientRect()).reduce((b, r) => ({ l: Math.min(b.l, r.left - pad), t: Math.min(b.t, r.top - pad), r: Math.max(b.r, r.right + pad), b: Math.max(b.b, r.bottom + pad) }), { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity });
  const standing = (els) => Object.values(around(els, 0)).map(Math.round).join();
  function showStep(id) {
    const onTour = tour.active;
    closeSteps(false);
    ledTo = id;
    if (id === 'tour' && onTour && !tour.finished) return point(id); // the reader is on it: the ring goes around its way on
    if (onTour) { // it waits, and can be resumed. One that stood at its end is over: the page takes that in before anything else comes
      tour.exit();
      syncTour();
    }
    if (stepDone(id)) return; // leaving the tour at its end was the step
    if (id === 'key') return askKey(false); // the page as it first was: it asks for one
    if (id === 'tour') return takeTour();
    const sheet = phone() && docked.some((d) => d.visible), pad = shownIn(play.el) && !controlsOf(id).every(shownIn);
    if (sheet) for (const d of docked) d.hide(); // it would lie over the control
    if (pad) { // a program's keys stand where the control would
      play.hide();
      layout();
    }
    if (onTour || sheet || pad) coachWait = setTimeout(() => point(id), M.base + 60); // the controls that come back have taken their places by then
    else point(id);
  }
  function point(id) {
    hideCoach();
    if (stepDone(id)) return; // done on the way here
    const at = controlsOf(id), there = at.every(shownIn), words = howOf(id, at);
    if (!there && !words) return; // nothing to point at and nothing to say
    coachFor = id;
    coachAt = there ? at : null;
    coachStop = tour.index;
    setText(coachWords, words);
    showCoach();
    // The keyboard's way of pointing: the focus is on the control.
    const first = coachAt && (coachAt[0].matches('button') ? coachAt[0] : coachAt[0].querySelector('button:not([hidden], [aria-disabled="true"])'));
    if (first) first.focus({ preventScroll: true });
    if (words) say(words);
    keepCoach();
  }
  const showCoach = () => {
    coach.hidden = !coachWords.textContent;
    placeCoach();
  };
  /** A menu of the ringed control opens or closes: while it is open, ring and words are out of its way. */
  function restCoach(on) {
    if (!coachFor || coachOff === on) return;
    coachOff = on;
    clearTimeout(coachTimer);
    if (on) coach.hidden = coachRing.hidden = true;
    else {
      showCoach();
      keepCoach();
    }
  }
  /** The ring around its control as that stands now, and the words where they cover neither. */
  function placeCoach() {
    const gap = T.space[1], pad = T.space[0], safe = safeArea(), within = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    coach.style.left = coach.style.top = '0px'; // measured where it has room for its words
    const w = coach.offsetWidth, tall = coach.offsetHeight, c = freeCentre();
    const minX = gap + safe.l, maxX = innerWidth - w - gap - safe.r, minY = gap + safe.t, maxY = innerHeight - tall - gap - safe.b;
    let x = within(c.x - w / 2, minX, maxX), y = within(c.y - tall / 2, minY, maxY); // no control to show: the words alone, over the drawing
    coachRing.hidden = !coachAt;
    if (coachAt) {
      const box = around(coachAt, pad);
      coachStood = standing(coachAt);
      Object.assign(coachRing.style, { left: box.l + 'px', top: box.t + 'px', width: box.r - box.l + 'px', height: box.b - box.t + 'px' });
      const mx = within((box.l + box.r) / 2 - w / 2, minX, maxX), my = within((box.t + box.b) / 2 - tall / 2, minY, maxY);
      // Over a control at the lower edge the words clear the other controls there too, and the rest of a panel the ring stands in:
      // a phone has them in rows.
      let over = box.t - gap - tall;
      for (let pass = 0; pass < 3; pass++) for (const el of [pill, zoom, bar]) {
        const o = el.getBoundingClientRect();
        if (!coachAt.includes(el) && shownIn(el) && mx < o.right && o.left < mx + w && over < o.bottom && o.top < over + tall) over = o.top - gap - tall;
      }
      // Above what stands low, below what stands high; beside it where the window is too low for either.
      const above = [mx, over], below = [mx, box.b + gap], room = ([px, py]) => px >= minX - 0.5 && px <= maxX + 0.5 && py >= minY - 0.5 && py <= maxY + 0.5;
      [x, y] = [...(box.t > innerHeight / 2 ? [above, below] : [below, above]), [box.l - gap - w, my], [box.r + gap, my]].find(room) || [mx, within(over, minY, maxY)];
    }
    coach.style.left = x + 'px';
    coach.style.top = y + 'px';
  }
  const keepCoach = () => { clearTimeout(coachTimer); coachTimer = setTimeout(hideCoach, COACH_FOR); };
  function hideCoach() {
    clearTimeout(coachWait); // one that was still on its way
    coachWait = 0;
    if (!coachFor) return;
    clearTimeout(coachTimer);
    coach.hidden = coachRing.hidden = true;
    coachFor = '';
    coachAt = null;
    coachOff = false;
  }
  addEventListener('pointerdown', (e) => {
    if (cardOpen && !stepsCard.contains(e.target) && !stepsBox.contains(e.target)) closeSteps('pointer');
    if (!coachFor || coachOff) return; // while a menu of its control is open, a press is that menu's
    // A press on the control it shows is the reader doing the step: the ring stays for the next press. So it does under fingers
    // on the machine, where its words ask for them. A press anywhere else ends it.
    if (coachAt && coachAt.some((el) => el.contains(e.target))) keepCoach();
    else if (!(coachFor === 'gates' && e.target === canvas)) hideCoach();
  }, true);
  addEventListener('keydown', (e) => {
    if (!coachFor || coachOff) return; // and so are the keys
    if (e.key !== 'Escape') return void (coachAt && coachAt.some((el) => el.contains(document.activeElement)) && keepCoach()); // at the control, by keyboard
    hideCoach();
    e.preventDefault(); // not a key for the machine
    e.stopImmediatePropagation();
  }, true);
  /** The reader did one of the steps, in whatever way. */
  function did(id) {
    if (!steps.done(id)) return;
    const led = !steps.hidden && (ledTo === id || coachFor === id || cardOpen);
    if (ledTo === id) ledTo = '';
    if (coachFor === id) hideCoach();
    if (cardOpen && steps.complete) steps.tell(); // the last words stand before the reader
    syncSteps();
    clearTimeout(tickTimer);
    for (const el of wearers) flag(el, 'tick', true);
    tickTimer = setTimeout(() => { for (const el of wearers) flag(el, 'tick', false); }, 600);
    // Called out only to a reader who is at the steps just now: everybody else hears what the machine does.
    if (led) say(t('steps.done.say', { step: t('steps.' + id), n: steps.count, total: steps.total }) + (steps.complete ? ' ' + t('steps.all.title') + '.' : ''));
  }
  // A step is the reader's own doing. A key that came with a link or is played again by the page is not a key pressed; a program
  // or a place that a link opened was not started or reached; nor are the gates at a stop of the tour or at the bottom of a dive.
  let pagePress = false; // the page itself is pressing a key of the machine
  let brought = machine.program; // the program a link brought, known when the first picture is made
  let zoomedAt = -Infinity, scaleWas = 0; // when the reader last zoomed by hand; how large the drawing stood a frame ago
  function zoomedIn() {
    zoomedAt = performance.now();
    if (coachFor === 'gates') keepCoach();
  }
  /** Each frame: the opening and a dive have the page to themselves; the ring keeps to its control; and the one step that is done with the camera alone. */
  function watchSteps() {
    const away = introOpen || !!tour.diving, grows = cam.s > scaleWas * 1.0005;
    scaleWas = cam.s;
    // The drawing is the reader's also while the opening card stands beside it; on the tour and in a dive the page holds the view.
    if (grows && cam.s >= T.lod.gates && !quiet && !tour.active && !tour.diving && performance.now() - zoomedAt < ZOOM_LASTS) did('gates');
    if (away) {
      closeSteps(false);
      hideCoach();
    } else if (coachAt && !coachAt.every(shownIn)) hideCoach(); // its control has gone
    else if (coachFor === 'tour' && tour.index !== coachStop) hideCoach(); // the reader has gone on
    else if (coachAt && !coachOff && standing(coachAt) !== coachStood) placeCoach(); // or it stands elsewhere, or has grown
    const why = steps.complete ? 'all' : 'new';
    const nudge = !away && !quiet && !steps.hidden && nudged !== why && (steps.complete ? !steps.told : !steps.seen);
    if (nudge === nudging) return;
    nudging = nudge;
    for (const el of wearers) flag(el, 'new', nudge);
  }
  // The ring beats three times for what is new, once in a visit: a reader who saw it and went on is not asked again.
  for (const el of wearers) el.addEventListener('animationend', (e) => { if (e.animationName.startsWith('nudge')) nudged = steps.complete ? 'all' : 'new'; });

  // ── page ──────────────────────────────────────────────────────────────────────────────────────
  // Order in the document is the Tab order: drawing, tour, time, part, then the corners.
  notes.prepend(turn, hint);
  main.prepend(canvas, veil, screenWords, help, legendSaid, live, spoken, toldEnd);
  dock.prepend(pill);
  dock.append(card, part, play.el, bar);
  main.append(nav, corner, stepsCard, zoom, notes, nearBox, focusFrame, coachRing, coach, tip, menu, dialog);

  function syncTexts() {
    root.lang = getLang();
    document.title = t('app.title');
    intro.sync();
    canvas.setAttribute('aria-label', t('canvas.label'));
    setText(help, t('canvas.help', { alt: MAC ? 'Option' : 'Alt' }));
    setText(legendSaid, legendWords(cam.s));
    if (machine.screenText) setText(screenWords, screenSays());
    nav.setAttribute('aria-label', t('nav.label'));
    langs.setAttribute('aria-label', t('lang.label'));
    for (const [id, b] of langButtons) b.setAttribute('aria-pressed', String(id === getLang()));
    moreButton.setAttribute('aria-label', t('menu.open'));
    paperClose.setAttribute('aria-label', t('close'));
    paperLarger.setAttribute('aria-label', t('paper.larger'));
    if (dialog.open) fillPaper();
    after.setAttribute('aria-label', t('after.label'));
    sayAfter();
    clockParts.setAttribute('aria-label', t('time.phases'));
    zoom.setAttribute('aria-label', t('nav.zoomIn') + ' / ' + t('nav.zoomOut'));
    for (const [key, b] of zoomButtons) b.setAttribute('aria-label', t(key));
    bar.setAttribute('aria-label', t('time.label'));
    backButton.setAttribute('aria-label', t('time.back'));
    forwardButton.setAttribute('aria-label', t('time.forward'));
    units.setAttribute('aria-label', t('time.unit'));
    setAttr(readout, 'aria-label', t('time.readout'));
    for (const [id, b] of unitButtons) setText(b, t('time.unit.' + id));
    unitNames.replaceChildren(...UNITS.map((id) => h('span', {}, t('time.unit.' + id))));
    // All names share one cell, so the button is as wide as the longest and never jumps. The menu has the full names.
    speedNames.replaceChildren(...transport.speeds.map((s) => h('span', {}, shortName(s.labelKey))));
    for (const k in readTag) setText(readTag[k], t('time.' + k));
    card.setAttribute('aria-label', t('tour.label'));
    back.setAttribute('aria-label', t('tour.label'));
    programs.setAttribute('aria-label', t('play.open.name')); // holds the word on the button at every size, and is not the name of the time control
    play.texts();
    setText(prevButton, t('tour.back'));
    setText(upButton, t('dive.up'));
    nearAt = '';
    setText(leaveButton, t('tour.leave'));
    syncTourTexts();
    part.setAttribute('aria-label', t('inspector.label'));
    partClose.setAttribute('aria-label', t('close'));
    strip.parentNode.setAttribute('aria-label', t('inspector.history'));
    setText(older, t('inspector.older'));
    setText(moreWords, t('inspector.details'));
    setText(partAll, t('inspector.more'));
    setText(latest, t('inspector.now'));
    syncSteps();
    syncHint();
    crumbSign = '';
    hudDirty = true;
    invalidate();
  }
  function useLanguage(id) {
    setLang(id);
    if (selected && inspector.select) inspector.select(selected.pick); // its words follow the language
    for (const fn of langListeners) fn(getLang());
    syncTexts();
    layout();
  }
  /** The reader's own choice. Kept only while it differs from the device's language: pressing that one hands the choice back to the device (see chosenLang). */
  function setLanguage(id) {
    useLanguage(id);
    if (getLang() === deviceLang(deviceTags())) store.drop('lang'); else store.set('lang', getLang());
  }
  // The device's language was changed while the page is open: the page follows, unless the reader chose the other one here.
  addEventListener('languagechange', () => { const next = chosenLang(); if (next !== getLang()) useLanguage(next); });
  const shortName = (key) => { const name = t(key + '.short'); return name === key + '.short' ? t(key) : name; };
  const langListeners = new Set();

  let sayTimer = 0;
  /** The machine's screen in words. */
  function screenSays() {
    const text = machine.screenText();
    if (machine.program.name === 'automaton') return t('prog.screen.automaton'); // it draws a pattern: the keys are not on the screen
    return t(text ? 'screen.shows' : 'screen.empty', { text });
  }
  /** For a reader who cannot see the drawing: the key went in, and this is what the screen says now. */
  function sayScreen() {
    if (transport.playing && (machine.pendingKeys > 0 || (trip && !trip.doneAt))) return void (sayTimer = setTimeout(sayScreen, BEAT / 2)); // read, and drawn: not before
    const text = machine.screenText ? screenSays() : null;
    if (text !== null) setText(screenWords, text);
    if (!transport.playing) return;
    say(t('screen.key', { key: keyName(keyed) }) + (text !== null ? ' ' + text : ''));
  }

  let tellTimer = 0;
  /** A program that has just begun: its screen in words, once two readings agree. A key has an answer of its own, see sayScreen. */
  function tellScreen(program, key, before = '', left = TELL_TRIES) {
    clearTimeout(tellTimer);
    if (!machine.screenText) return;
    tellTimer = setTimeout(() => {
      if (machine.program !== program || machine.keySnapshot !== key || tour.active) return;
      const now = screenSays();
      setText(screenWords, now);
      if (now !== before && left) tellScreen(program, key, now, left - 1); else say(now);
    }, TELL_EVERY);
  }

  let unread = false; // a key pressed while time stood still, which the program has not read yet
  /**
   * The number of the cycle. In φ2 the counter's second latch opens and its bits change one after another; the first latch
   * stands still then and holds the finished number. The drawing shows the wires as they are, the page never a half-changed count.
   */
  function cycleOf(s) {
    const { gm } = machine;
    if (s.mode !== 'gate' || !gm || gm.phaseIndex !== 2 || !gm.phaseElapsed) return s.cycle;
    return machine.probes.cyca.reduce((n, net, bit) => n + (gm.sim.val[net] ? 2 ** bit : 0), 0);
  }
  /** Compare the controls with the models; writes to the page only what changed. */
  function syncHud() {
    syncProgram();
    takeBeat();
    syncTour();
    syncWay();
    syncDive();
    syncKeys();
    if (!after.hidden) sayAfter(); // "Send your g" waits until the machine has drawn it
    syncIntro();
    // On a phone the card covers half the drawing: it goes when its part has left the window.
    if (selected && root.dataset.size === 'narrow' && !cam.moving && !cam.held) {
      const b = selected.pick.bbox, p = cam.worldToScreen(b.x, b.y);
      if (p.x > innerWidth || p.y > innerHeight || p.x + b.w * cam.s < 0 || p.y + b.h * cam.s < 0) select(null);
    }
    syncPart();
    const s = transport.status(), playing = transport.playing, fast = s.mode === 'fast';
    // Time stands still and the machine cannot read: say so instead of losing the key in silence.
    const info = machine.keyInfo;
    if (playing || (info && info.readCycle >= 0 && !machine.pendingKeys)) unread = false;
    const waits = !playing && (unread || machine.pendingKeys > 0) && !tour.active;
    syncTrip(playing);
    syncWent(playing);
    const on = playing && !tour.active && performance.now() < goesOn && machine.keySnapshot === goesFrom && machine.program.name !== 'boot';
    const says = waits ? t('time.waiting') : on ? t('play.goesOn', { menu: t(root.dataset.size === 'narrow' ? 'play.open.short' : 'play.open') }) : '';
    if (notice.hidden === !!says || (says && notice.textContent !== says)) {
      if (says) setText(notice, says);
      notice.hidden = !says;
      if (says) say(says);
    }
    flag(playButton, 'on', playing);
    setAttr(playButton, 'aria-label', t(playing ? 'time.pause' : 'time.play'));
    setAttr(backButton, 'aria-disabled', String(!transport.canBack));
    setAttr(backButton, 'aria-label', transport.canBack ? t('time.back') : `${t('time.back')}. ${backReason()}`);
    for (const [id, b] of unitButtons) setAttr(b, 'aria-pressed', String(id === unit));
    [...unitNames.children].forEach((n, i) => flag(n, 'on', UNITS[i] === unit));
    [...speedNames.children].forEach((n, i) => flag(n, 'on', i === transport.speedIndex));
    const speed = transport.speeds[transport.speedIndex];
    setAttr(unitButton, 'aria-label', `${t('time.unit')}: ${t('time.unit.' + unit)}`);
    setAttr(speedButton, 'aria-label', `${t('time.speed')}: ${speed ? shortName(speed.labelKey) : ''}`); // the words on the button, for a reader who speaks them
    // At real time single steps go by too fast to read, so the readout does not pretend otherwise.
    if (!beat) return;
    flag(readout, 'fast', fast);
    setText(read.cycle, grouped(cycleOf(s)));
    if (fast) {
      setText(read.note, t('time.rate', { n: grouped(machine.realHz || speed.rate) }));
      return;
    }
    const at = PHASES.indexOf(s.phase);
    [...clockParts.children].forEach((p, i) => flag(p, 'on', i === at));
    const partName = t(at % 2 ? 'time.gap' : at ? 'time.half2' : 'time.half1');
    setText(read.phase, partName);
    // A gate delay is far too short to move the cycle or the phase: count the delays, so that it shows.
    const counts = s.length > 0 && (speed.unit === 'delay' || (!playing && (unit === 'delay' || stepped === 'delay')));
    flag(plainClock, 'on', !counts);
    flag(read.count, 'on', counts);
    if (counts) {
      setText(countPart, partName + ' · ');
      setText(countOf, t('time.gates', { n: s.elapsed, m: s.length }));
    }
    setText(read.state, t('state.' + s.state));
    setText(read.pc, hex(s.pc));
    // The instruction is the one the machine holds. While it fetches, the drawing still names the last one, and this line the next.
    const arrives = s.state === 'F' && (!playing || speed.unit !== 'cycle'), instr = s.instr && arrives ? t('time.next', { instr: s.instr }) : s.instr || '';
    setText(read.note, instr || s.text || '');
    if (sayTime && !playing) {
      sayTime = false;
      say((went ? wentWords() + '. ' : '') + t('time.now', { cycle: cycleOf(s), state: t('state.' + s.state), instr }));
    }
  }

  // ── layout: which part of the drawing do the panels leave free ────────────────────────────────
  const shownIn = (el) => !el.hidden && el.offsetWidth > 0;
  let pillWidth = 0;
  /** Where panels lie: the drawing keeps a name out of sight only where one of them would cut it. */
  function seePanels() {
    viewport.panels = [...root.querySelectorAll(quiet ? '.intro, .corner > .panel:not(.extra, .stepper)' : '.panel')].filter((el) => shownIn(el) && el !== tip && el !== menu && el !== coach && el !== stepsCard).map(place);
    dirty = true;
  }
  function layout() {
    cam.min = 1e-6;
    const pads = () => root.style.getPropertyValue('--pad-l') + root.style.getPropertyValue('--pad-r'), had = pads();
    measure();
    // Held sideways a program's keys are as high as their room is narrow: once that room has changed, so has their height.
    if (root.dataset.low !== undefined && shownIn(play.el) && pads() !== had) measure();
    cam.setWhole(home(), HOME_PAD);
  }
  function measure() {
    if (root.dataset.keyboard !== undefined) return; // over a phone's keyboard the panel fills the window: the room for the drawing is as it was
    const w = innerWidth, hgt = innerHeight, size = sizeName(w, hgt), low = isLow(w, hgt), safe = safeArea(), { style } = root;
    laid++;
    if (root.dataset.size !== size) root.dataset.size = size;
    flag(root, 'low', low);
    const panels = docked.map((d) => d.element).filter(shownIn);
    // On a wide window the corner buttons stand beside the time bar while there is room, else above it.
    if (shownIn(pill)) pillWidth = pill.offsetWidth;
    const tight = size === 'wide' && bar.offsetWidth + 2 * (Math.max(pillWidth, zoom.offsetWidth) + T.space[3] + T.space[1]) > w - safe.l - safe.r;
    flag(root, 'tight', tight);
    // The opening's share is worked out in one place: the first picture was framed by it too.
    const opening = quiet ? openingInset(page) : null;
    const inset = opening ? opening.inset : { l: safe.l, r: safe.r, t: place(corner).b, b: safe.b };
    const under = (el) => { if (shownIn(el)) inset.b = Math.max(inset.b, hgt - place(el).y); };
    if (!quiet) under(bar);
    under(intro.el);
    under(play.el);
    if (size === 'narrow') {
      for (const el of [card, part, ...panels]) under(el);
    } else {
      if (!quiet && size === 'compact' && !low) under(pill); // too narrow to stand beside the machine
      if (shownIn(card)) inset.l = place(card).r;
      else if (!quiet && (low || size === 'medium' || tight || (size === 'wide' && panels.length)) && shownIn(pill)) inset.l = place(pill).r;
      if (!quiet) inset.r = w - Math.min(w - safe.r, ...[zoom, part, ...panels].filter(shownIn).map((el) => place(el).x));
      // The pill takes room from the machine only where the machine would reach under it: two browsers, whose
      // time bars differ by a few px, put the machine in the same place.
      if (inset.l > safe.l && !shownIn(card)) {
        cam.inset = { ...inset, l: safe.l };
        const all = valueOf(scene.home), v = cam.viewOf(all, HOME_PAD);
        if ((all.x - v.x) * v.s + w / 2 >= inset.l + T.space[3]) inset.l = safe.l;
      }
    }
    const floor = opening ? opening.floor : inset.b; // where the controls that float over the drawing stand
    if (size === 'narrow' && !quiet && shownIn(zoom)) inset.b += zoom.offsetHeight + T.space[1];
    // A hint or a suggestion stands over the drawing's lower edge. What is framed moves up only if it
    // would be covered.
    const tail = size === 'narrow' ? Math.max(T.size.hit, ...[pill, zoom].filter(shownIn).map((el) => el.offsetHeight)) + T.space[2] : 0, stand = floor + T.space[1] + tail;
    // Where the margin left of the machine is wide enough they stand in it, over the pill, and the machine
    // keeps its size and its place whatever comes and goes.
    cam.inset = inset;
    const all = valueOf(scene.home), whole = cam.viewOf(all, HOME_PAD), past = (px) => Math.max(0, px - T.space[3]), side = (all.x - whole.x) * whole.s + w / 2 - T.space[3] - T.space[1] - past(safe.l);
    const beside = size !== 'narrow' && !quiet && shownIn(pill) && !tour.active && !tour.diving && !atStay() && side >= BESIDE; // where the drawing fills the window there is no margin
    flag(root, 'beside', beside);
    style.setProperty('--margin', Math.floor(Math.min(side, T.size.card || 320)) + 'px');
    if (beside) style.setProperty('--pill-top', hgt - place(pill).y + T.space[1] + 'px');
    const high = beside ? 0 : notes.offsetHeight;
    if (high && pin && !tour.active && !('s' in valueOf(pin.target))) {
      cam.inset = inset;
      const b = valueOf(pin.target), v = cam.viewOf(b, pin.pad), low = (b.y + b.h - v.y) * v.s + hgt / 2;
      if (low > hgt - stand - high - T.space[1]) inset.b = stand + high;
    }
    cam.inset = inset;
    viewport.free = cam.free;
    seePanels();
    style.setProperty('--free-x', cam.free.x + cam.free.w / 2 + 'px');
    style.setProperty('--free-b', floor + T.space[1] + 'px');
    style.setProperty('--notes-b', stand + 'px');
    style.setProperty('--free-w', cam.free.w + 'px');
    // A panel on a small phone can leave the note of the key's way no room under the top row: it would stand on that row's buttons or
    // over the window's edge. It waits then, as the button back to the key does, until the panel closes; its words are told all the same.
    flag(tripBox, 'off', !beside && !tripBox.hidden && tripOver(hgt - stand));
    style.setProperty('--corner', w - place(corner).x + 'px');
    style.setProperty('--bar-h', bar.offsetHeight + past(safe.b) + 'px'); // how high what stands over the bar has to be
    // A program's keys stand in the middle of what is left between the corner controls and the panels.
    const crowded = size !== 'wide' || tight || panels.length > 0 || shownIn(part);
    style.setProperty('--pad-l', Math.max(inset.l, crowded && shownIn(pill) ? place(pill).r : 0) + 'px');
    style.setProperty('--pad-r', (crowded ? inset.r : 0) + 'px');
  }
  let turnedAt = -Infinity; // when the window last changed its size
  /** A phone was turned: what a stop shows may be another box in this window, with the card this size. */
  const ofNow = () => { if (touch.matches && tour.active && pin && pin.live) pin.target = valueOf(pin.live); };
  const middleOfFree = () => { const f = cam.free; return cam.screenToWorld(f.x + f.w / 2, f.y + f.h / 2); };
  function fitCanvas() {
    const w = innerWidth, hgt = innerHeight, dpr = Math.min(devicePixelRatio || 1, touch.matches ? FINEST : Infinity);
    if (viewport.w === w && viewport.h === hgt && viewport.dpr === dpr) return;
    viewport.w = w;
    viewport.h = hgt;
    viewport.dpr = dpr;
    for (const c of [canvas, veil]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hgt * dpr);
    }
    veil.style.transition = 'none';
    veil.style.opacity = 0;
    closeMenu(false);
    hideCoach();
    const eye = middleOfFree();
    cam.setViewport(w, hgt);
    layout();
    placeSteps();
    turnedAt = performance.now();
    ofNow();
    if (pin) cam.set(valueOf(pin.target), pin.pad); // what was framed stays framed
    else if (touch.matches || navigator.maxTouchPoints > 0) { // a phone was turned: what stood in the middle of the free part stands there again
      const now = middleOfFree();
      cam.x += eye.x - now.x;
      cam.y += eye.y - now.y;
    }
    crumbSign = '';
    dirty = hudDirty = true; // the tour's card says less in a small window
  }

  // ── moving about ──────────────────────────────────────────────────────────────────────────────
  let drawn = false;
  function setAway(on) {
    if (away === on) return;
    away = on;
    flag(root, 'away', on);
    if (root.dataset.size === 'narrow') layout();
  }
  const touched = () => {
    pin = null;
    setAway(true);
    if (tour.active) hudDirty = true;
  };
  /** Fly and keep the target framed until the reader moves. */
  let paced = null; // { target, until }: a flight with a time of its own
  function fly(target, { pad, duration } = {}) {
    // The controls that come out meanwhile frame the same thing again: the flight goes on in the time it was given.
    const left = paced && paced.target === target ? paced.until - performance.now() : 0;
    if (duration) paced = { target, until: performance.now() + duration };
    else if (left > 0 && cam.moving) duration = Math.max(left, M.camMin);
    else paced = null;
    const box = valueOf(target), all = home();
    if (box.w === all.w && box.h === all.h && box.x === all.x && box.y === all.y) target = home; // whoever asked, it is the whole machine
    pin = { target, pad };
    if (!drawn) {
      cam.set(box, pad);
      return Promise.resolve(true);
    }
    const flight = cam.flyTo(box, { pad, duration });
    syncHint();
    return flight;
  }
  /** The same, asked for by the reader: during the tour it leaves the stop's place. */
  function go(target, options) {
    setAway(true);
    if (tour.active) hudDirty = true;
    speakUp();
    return fly(target, options);
  }
  const home = () => valueOf(scene.home);
  const atHome = () => !!pin && pin.target === home;
  /** What the page opens on: the screen and what stands beside it. The whole machine is one step out. */
  const openingAt = (floor) => openingView({ machine: home(), vram: scene.places.screen, screen: scene.places.pixel(0, 0) }, { w: innerWidth, h: innerHeight, floor, safe: safeArea() });
  const opening = () => openingAt(cam.inset.b);
  const atStay = () => !!pin && pin.target === stay;
  const goHome = () => go(home, { pad: HOME_PAD });
  /** Up one level, by the same steps as down: the closest view here that is wider than the present one. */
  function goUp() {
    const c = freeCentre(), p = cam.screenToWorld(c.x, c.y), f = cam.free;
    const wider = levels.below(p.x, p.y, Math.min(f.w, f.h)).slice(1).filter((l) => cam.fitScale(l.view) < cam.s * 0.9).pop();
    return wider ? go(wider.view) : goHome();
  }
  /**
   * One level down at a screen point: block, bit, gate, transistors. The selection is let go, so that
   * the breadcrumb and the panel never name different things.
   */
  function zoomInto(px, py) {
    if (selected) select(null);
    zoomedIn();
    const p = cam.screenToWorld(px, py), f = cam.free;
    const next = levels.below(p.x, p.y, Math.min(f.w, f.h)).find((c) => cam.fitScale(c.view) > cam.s * DESCENT);
    if (next) return next.id === 'kbd' ? goKeys() : go(next.view);
    touched();
    speakUp();
    if (cam.s < cam.max) cam.zoomToSight(px, py, 2);
  }
  /** Alt+Enter: the card's main action, or one level down to what is selected or under the pointer. */
  function primary() {
    if (introOpen && !intro.follow.hidden) return follow();
    if (tour.active) return tourNext();
    const b = selected ? selected.pick.bbox : ringOn && cursor ? cursor.bbox : null, c = b ? cam.worldToScreen(b.x + b.w / 2, b.y + b.h / 2) : pointer.over ? pointer : freeCentre();
    zoomInto(c.x, c.y);
  }

  cam.onInput = touched;
  cam.onCut = () => {
    // Reduced motion: keep the old picture on top and let it fade while the new one is drawn below.
    veil.getContext('2d').drawImage(canvas, 0, 0);
    veil.style.transition = 'none';
    veil.style.opacity = 1;
    void veil.offsetWidth;
    veil.style.transition = `opacity ${M.reduced}ms linear`;
    veil.style.opacity = 0;
  };
  const heed = () => { cam.reduced = calm.matches; };
  heed();
  calm.addEventListener('change', heed);

  /** What a tap picks. From the middle distance the scene gives the block a bit belongs to. A bit of the key
      that is lit there answers for itself; so does any part of a block whose card is open already: a tap that
      changes nothing looks broken. */
  function pickHere(x, y) {
    const hit = scene.pick(x, y, cam.s), part = hit && hit.kind === 'block' && scene.pick(x, y, T.lod.cells);
    if (!part || hit.named || part.id === hit.id || part.bbox.h * cam.s < (part.kind === 'cell' ? SMALLEST / 2 : SMALLEST) || part.bbox.w * cam.s < SMALLEST) return hit;
    const lit = part.kind === 'cell' && machine.accent[part.net];
    return lit || (selected && selected.pick.id === hit.id) ? part : hit;
  }
  /** What a finger picks. It covers more than it points at: on bare ground among gates and wires the nearest of them answers. */
  function pickNear(x, y) {
    const hit = pickHere(x, y), ground = () => { const all = scene.path(x, y); return hit.kind === 'block' && !!all.length && hit.id === all[all.length - 1].id; };
    if (cam.s < T.lod.gates * (1 - T.lod.fade) || (hit && !ground())) return hit;
    for (const reach of [T.size.hit / 8, T.size.hit / 4, (T.size.hit * 3) / 8]) for (let k = 0; k < 8; k++) {
      const near = pickHere(x + (Math.cos((k * Math.PI) / 4) * reach) / cam.s, y + (Math.sin((k * Math.PI) / 4) * reach) / cam.s);
      if (near && near.kind !== 'block') return near;
    }
    return hit;
  }
  attachInput(cam, canvas, {
    tap(px, py, finger) {
      const code = keyUnder(px, py);
      if (opensKeys(px, py)) {
        openedKeys = performance.now();
        if (offering) { tour.exit(); syncTour(); }
        return void goKeys();
      }
      if (code) return void strike(code);
      const p = cam.screenToWorld(px, py);
      select((finger ? pickNear : pickHere)(p.x, p.y));
    },
    doubleTap(px, py) {
      if (performance.now() - openedKeys < DOUBLE_TAP) goKeys(); // the first tap is already on its way there
      else if (tour.active || introOpen || cam.s >= T.lod.gates || !dive(cam.screenToWorld(px, py))) zoomInto(px, py); // on a letter just typed: into it
    },
    use(what) {
      // A finger that stays a moment longer than the other at the end of a pinch is not a drag yet.
      if (what === 'zoom') outAt = cam.outmost ? performance.now() : 0;
      else if (performance.now() - outAt > OUT_RESTS) outAt = 0;
      if (what === 'zoom') zoomedIn();
      usedGesture();
      speakUp();
    },
    fingers: () => sayFingers(),
    press(px, py) {
      // A drawn cap large enough to read is a key. It types when it is let go on the same cap; a drag that
      // starts on it moves the drawing and types nothing.
      const code = keyUnder(px, py), p = cam.screenToWorld(px, py), hit = code && scene.pick(p.x, p.y, cam.s);
      if (!hit || !String(hit.id).startsWith('key:')) return null;
      return (x, y) => { if (keyUnder(x, y) === code) strike(code); };
    },
  });
  let endStrike = null;
  /** One short press of a drawn cap. The one before it ends first, so that two quick ones are two letters. */
  function strike(code) {
    if (endStrike) endStrike();
    const up = press('cap ' + code, code), end = () => {
      clearTimeout(timer);
      if (endStrike === end) endStrike = null;
      up();
    };
    const timer = setTimeout(end, KEY_FOR);
    endStrike = end;
  }
  // The drawn keyboard. While its letters cannot be read a tap opens it and types nothing.
  let openedKeys = -1e9, capsBox = null;
  // ── the drawing without a mouse ───────────────────────────────────────────────────────────────
  // Tab reaches the drawing, and a ring stands around one part. While the ring is out the arrows take it
  // from part to part, Enter and Space open the part's card, + and - zoom there. Any other key is still
  // the machine's, and puts the ring away: from then on Enter and Space are typed again.
  let cursor = null, ringOn = false, lostWindow = false;
  const boxOnScreen = (b) => { const p = cam.worldToScreen(b.x, b.y); return { x: p.x, y: p.y, w: b.w * cam.s, h: b.h * cam.s }; };
  const partAt = (px, py) => {
    const p = cam.screenToWorld(px, py), hit = scene.pick(p.x, p.y, cam.s);
    return hit && hit.bbox && hit.kind !== 'net' ? hit : null; // a wire has no box to stand on
  };
  function setRing(on) {
    if (ringOn === on) return;
    ringOn = on;
    invalidate();
  }
  function setCursor(pick) {
    cursor = pick;
    setRing(true);
    invalidate();
    const b = pick.bbox, x = b.x + b.w / 2, y = b.y + b.h / 2, own = pick.kind === 'cell' && levels.path(x, y, cam.s).pop();
    say(t('cursor.at', { name: (own && own.label) || pick.label }));
  }
  /** The part nearest to the middle of the free view. */
  function middlePart() {
    const c = freeCentre(), f = cam.free;
    for (let r = 0; r < Math.max(f.w, f.h) / 2; r += RAY) for (let k = 0; k < (r ? 16 : 1); k++) {
      const x = c.x + Math.cos((k * Math.PI) / 8) * r, y = c.y + Math.sin((k * Math.PI) / 8) * r;
      const hit = x > f.x && y > f.y && x < f.x + f.w && y < f.y + f.h && partAt(x, y);
      if (hit) return hit;
    }
    return null;
  }
  /** The next part in a direction: a widening beam from the edge of the present one, by the pointer's own picks. */
  function nextPart(dx, dy) {
    const b = boxOnScreen(cursor.bbox), f = cam.free, had = cursor.bbox;
    const cx = Math.min(f.x + f.w, Math.max(f.x, b.x + b.w / 2)), cy = Math.min(f.y + f.h, Math.max(f.y, b.y + b.h / 2));
    const from = dx ? (dx > 0 ? b.x + b.w : b.x) : dy > 0 ? b.y + b.h : b.y;
    for (let d = 2; d < Math.max(f.w, f.h); d += RAY) for (let o = 0; o <= RAY + d * 0.8; o += RAY) for (const side of o ? [-1, 1] : [1]) {
      const x = dx ? from + dx * d : cx + side * o, y = dy ? from + dy * d : cy + side * o;
      if (x < f.x || y < f.y || x > f.x + f.w || y > f.y + f.h) continue;
      const hit = partAt(x, y), h2 = hit && hit.bbox;
      if (!hit || hit.id === cursor.id) continue;
      if (h2.x <= had.x && h2.y <= had.y && h2.x + h2.w >= had.x + had.w && h2.y + h2.h >= had.y + had.h) continue; // the block around it
      return hit;
    }
    return null;
  }
  function moveCursor([panX, panY]) {
    const dx = -panX, dy = -panY; // ARROWS says how the drawing moves; the ring goes the other way
    const f = cam.free, b = cursor && boxOnScreen(cursor.bbox);
    const lost = !b || b.x > f.x + f.w || b.y > f.y + f.h || b.x + b.w < f.x || b.y + b.h < f.y || (b.w > f.w && b.h > f.h);
    const next = lost ? middlePart() : nextPart(dx, dy);
    if (next) {
      setCursor(next);
      if (selected) select(next); // an open card follows the ring
      else intoView(next.bbox);
      return;
    }
    // Nothing more that way in this view: the drawing moves on, as long as there is some.
    const edge = cam.screenToWorld(dx ? (dx > 0 ? f.x + f.w : f.x) : f.x + f.w / 2, dy ? (dy > 0 ? f.y + f.h : f.y) : f.y + f.h / 2), m = scene.home;
    if (edge.x <= m.x || edge.y <= m.y || edge.x >= m.x + m.w || edge.y >= m.y + m.h) return;
    setAway(true);
    fly(cam.opened({ x: cam.x + (dx * f.w * 0.4) / cam.s, y: cam.y + (dy * f.h * 0.4) / cam.s, s: cam.s })); // with something in it
  }
  /** Keys of the ring; true when the key was its own. */
  function cursorKey(e) {
    if (document.activeElement !== canvas || introOpen || e.altKey) return false;
    const arrow = ARROWS[e.key];
    if (arrow && !e.shiftKey && (ringOn || root.dataset.tabbed !== undefined)) {
      speakUp();
      moveCursor(arrow);
      return true;
    }
    if (!ringOn || !cursor) return false;
    if (e.key === 'Enter' || e.key === ' ') {
      if (!e.repeat) select(cursor);
      return true;
    }
    if ('+=-'.includes(e.key)) {
      const b = boxOnScreen(cursor.bbox);
      zoomBy(e.key === '-' ? 1 / ZOOM_STEP : ZOOM_STEP, { x: b.x + b.w / 2, y: b.y + b.h / 2 }); // as the zoom button: on towards what is still to be seen, not to a stop over bare board
      return true;
    }
    if (e.key.length === 1 || e.key === 'Backspace') setRing(false);
    return false;
  }
  let ownFocus = false;
  /** The page itself gives the drawing the focus: the reader did not ask for the ring. */
  function toDrawing() {
    ownFocus = true;
    canvas.focus({ preventScroll: true });
    ownFocus = false;
  }
  canvas.addEventListener('focus', () => {
    const back = lostWindow; // the window came back, not the reader's Tab
    lostWindow = false;
    if (!ownFocus && !back && root.dataset.tabbed !== undefined) ringHere();
  });
  /** The ring comes out where it was, or on the part nearest to the middle; false when there is nothing to stand on. */
  function ringHere() {
    if (introOpen) return false;
    const part = cursor && cam.free && partAt(boxOnScreen(cursor.bbox).x + (cursor.bbox.w * cam.s) / 2, boxOnScreen(cursor.bbox).y + (cursor.bbox.h * cam.s) / 2);
    const first = (selected && selected.pick) || (part && part.id === cursor.id ? cursor : middlePart());
    if (first) setCursor(first);
    return !!first;
  }
  canvas.addEventListener('blur', () => { lostWindow = !document.hasFocus(); setRing(false); });
  addEventListener('pointerdown', () => setRing(false), true);
  const keyboardView = () => scene.places && scene.places.kbd;
  /** Where the caps are: on a phone they get the whole width, and the block's own margins go. */
  function capsView(b) {
    if (capsBox) return capsBox;
    let x1 = b.x + b.w, x2 = b.x;
    for (let y = b.y; y < b.y + b.h; y += 7) {
      let l = b.x, r = b.x + b.w;
      while (l < r && !scene.keyAt(l, y)) l++;
      while (r > l && !scene.keyAt(r, y)) r--;
      if (l < r) { x1 = Math.min(x1, l); x2 = Math.max(x2, r); }
    }
    return (capsBox = { x: x1, y: b.y, w: x2 - x1, h: b.h });
  }
  const phone = () => root.dataset.size === 'narrow';
  const goKeys = () => (phone() ? go(capsView(keyboardView()), { pad: T.space[0] }) : go(keyboardView()));
  function opensKeys(px, py) {
    const b = (!tour.active || offering) && scene.keyAt && keyboardView(); // at its end the tour itself asks for a key
    if (!b) return false;
    const p = cam.worldToScreen(b.x, b.y), near = phone() ? T.space[1] : 0; // a finger needs some room beside it
    if (px < p.x - near || py < p.y - near || px > p.x + b.w * cam.s + near || py > p.y + b.h * cam.s + near) return false;
    if (phone() && cam.fitScale(capsView(b), T.space[0]) > cam.s * DESCENT) return true;
    const x = b.x + b.w / 2, y = b.y + b.h / 2;
    if (!scene.keyAt(x, y) || scene.keyAt(x, y, cam.s)) return false; // there is a cap in the middle: large enough?
    const at = cam.screenToWorld(px, py), hit = scene.pick(at.x, at.y, cam.s);
    return !hit || hit.kind === 'block'; // one of its eight wires, where they are drawn, can still be picked
  }
  function keyUnder(px, py) {
    if (!scene.keyAt) return 0;
    const p = cam.screenToWorld(px, py), hit = scene.keyAt(p.x, p.y, cam.s);
    return (typeof hit === 'object' && hit ? hit.code : hit) || 0;
  }
  canvas.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.over = e.pointerType === 'mouse';
    flag(canvas, 'key', pointer.over && !cam.held && (keyUnder(e.clientX, e.clientY) || opensKeys(e.clientX, e.clientY)));
  });
  canvas.addEventListener('pointerleave', () => { pointer.over = false; });
  // Over a panel, a pinch would zoom the whole page.
  addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  addEventListener('gesturestart', (e) => e.preventDefault());

  // ── keyboard ──────────────────────────────────────────────────────────────────────────────────
  // A button focused by a click must not capture Space and Enter; one reached with Tab must.
  // (:focus-visible cannot tell: WebKit turns it on with the first key press after the click.)
  // The ring keeps to the same rule: a letter typed after a click brings none.
  let byPointer = false;
  const setByPointer = (on) => { byPointer = on; flag(root, 'pointer', on); };
  // A tap can bring a control out under the finger, and on a slow phone the click the browser sends after
  // the tap comes when it is there. A click is for the control the finger went down on, and for no other.
  let wentDown = null;
  addEventListener('pointerdown', (e) => { wentDown = (e.target.closest && e.target.closest('button, a, summary, label, input, textarea')) || e.target; }, true);
  addEventListener('click', (e) => {
    const on = e.detail && e.target.closest('button, a, summary'), down = wentDown;
    if (!on || !down || on === down || !down.isConnected || on.contains(down) || down.contains(on)) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
  addEventListener('pointerdown', () => { setByPointer(true); flag(root, 'tabbed', false); }, true);
  addEventListener('keydown', (e) => {
    if (e.key === 'Tab') flag(root, 'tabbed', true);
    if (e.key === 'Tab' || !menu.hidden) setByPointer(false);
    if (e.key === 'Enter' && !e.repeat) enterOn = (e.target.closest && e.target.closest('button, a, input, textarea, select, summary')) || null;
  }, true);
  let spaceTaken = false; // this press of Space was ours, not a button's
  let enterOn = null; // the control on which this press of Enter began
  const lent = new Map(); // keys the machine was told are down: code -> key
  const held = new Map(); // arrow key -> time pressed
  const steer = () => {
    let x = 0, y = 0;
    for (const k of held.keys()) { x += ARROWS[k][0]; y += ARROWS[k][1]; }
    const n = PAN_SPEED / Math.max(1, Math.hypot(x, y));
    cam.drive(x * n, y * n);
  };
  // Every shortcut: what the handler below runs, and what "Keys and gestures" lists. With Alt (Option)
  // the key's place counts, because Option types other characters on a Mac. Arrows alone move the
  // drawing, see ARROWS; every other key without Alt is the machine's.
  const KEYS = [
    { alt: true, keys: ['ArrowUp'], show: () => '↑', does: 'keys.zoom', run: () => zoomBy(ZOOM_STEP) },
    { alt: true, keys: ['ArrowDown'], show: () => '↓', does: 'keys.zoom', run: () => zoomBy(1 / ZOOM_STEP) },
    { alt: true, keys: ['Enter', 'NumpadEnter'], show: () => t('key.enter'), does: 'keys.in', run: primary },
    { keys: ['Escape'], show: () => 'Esc', does: 'keys.up', run: () => closeOne() || goUp() },
    { keys: ['Home'], show: () => 'Home', does: 'keys.home', run: goHome },
    { alt: true, keys: ['Digit0', 'Numpad0'], show: () => '0', does: 'keys.home', run: goHome },
    { alt: true, keys: ['Space'], show: () => t('key.space'), does: 'keys.play', run: () => { hideTip(); speakUp(); toggle(); } },
    { alt: true, keys: ['ArrowLeft'], show: () => '←', does: 'keys.step', run: () => { speakUp(); step(-1); } },
    { alt: true, keys: ['ArrowRight'], show: () => '→', does: 'keys.step', run: () => { speakUp(); step(1); } },
    { keys: ['PageDown'], show: () => t('key.pageDown'), does: 'keys.tour', run: () => (tour.active ? tourNext() : introOpen && !intro.follow.hidden && follow()) },
    { keys: ['PageUp'], show: () => t('key.pageUp'), does: 'keys.tour', run: () => tour.active && tour.index > 0 && tour.prev() },
  ];
  /** Escape closes what is open, the newest kind first, before it moves the drawing. */
  function closeOne() {
    const panel = docked.find((d) => d.visible);
    if (cardOpen) closeSteps(true); // wherever the keyboard is
    else if (tour.diving) tour.surface();
    else if (selected) select(null);
    else if (panel) panel.hide();
    else if (tour.active) tour.exit(); // it can be resumed at the same step
    else if (!sentBox.hidden) hideSent();
    else if (!after.hidden) hideAfter();
    else if (!play.el.hidden) play.el.querySelector('header button').click();
    else return false;
    return true;
  }
  const shortcut = (e) => KEYS.find((k) => !!k.alt === e.altKey && (k.keys.includes(e.key) || (k.alt && k.keys.includes(e.code))));
  // Hidden controls must not take the focus unseen.
  addEventListener('keydown', (e) => { if (e.key === 'Tab') speakUp(); }, true);
  dock.addEventListener('focusin', (e) => { if (!intro.el.contains(e.target)) speakUp(); });
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || dialog.open || !menu.hidden) return;
    const control = e.target.closest && e.target.closest('button, a, input, textarea, select, summary');
    const onControl = control && !byPointer;
    // The page put the focus on the drawing without a ring: the first Tab brings the ring, the next one goes on.
    if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !ringOn && !tour.active && !tour.diving && document.activeElement === canvas && ringHere()) e.preventDefault();
    if (e.key === 'Tab' || e.metaKey || e.ctrlKey) return;
    if (e.altKey) {
      const found = shortcut(e);
      if (!found) return;
      e.preventDefault();
      if (e.code === 'Space') spaceTaken = true;
      if (!e.repeat || /^Arrow/.test(e.key)) found.run();
      return;
    }
    if (cursorKey(e)) return e.preventDefault();
    // A focused control keeps its own Enter and Space; every other key is still for the machine.
    // An Enter that is held presses a button of the tour's card once, and never the button the focus went to meanwhile.
    if (onControl && e.key === 'Enter' && e.repeat && (control !== enterOn || card.contains(control))) return e.preventDefault();
    if (onControl && (e.key === 'Enter' || e.key === ' ')) return;
    if (onKey) {
      lent.set(e.code, e.key);
      if (onKey(e)) return e.preventDefault();
    }
    if (ARROWS[e.key]) {
      e.preventDefault();
      speakUp();
      if (cam.reduced) {
        touched();
        cam.panBy(ARROWS[e.key][0] * TAP_HOLD, ARROWS[e.key][1] * TAP_HOLD);
      } else if (!e.repeat) {
        touched();
        held.set(e.key, performance.now());
        steer();
      }
      usedGesture();
      return;
    }
    const found = shortcut(e);
    if (!found) return;
    e.preventDefault();
    if (!e.repeat) found.run();
  });
  addEventListener('keyup', (e) => {
    if (lent.delete(e.code) && onKey) onKey(e);
    // Safari clicks a mouse-focused button when Space comes up, even if its keydown was prevented.
    if (e.code === 'Space' && spaceTaken) {
      spaceTaken = false;
      e.preventDefault();
    }
    if (!held.has(e.key)) return;
    const since = held.get(e.key), left = TAP_HOLD - (performance.now() - since);
    const drop = () => { if (held.get(e.key) === since) { held.delete(e.key); steer(); } };
    if (left > 0) setTimeout(drop, left); else drop();
  });
  addEventListener('blur', () => {
    if (held.size) { held.clear(); steer(); }
    for (const [code, key] of lent) if (onKey) onKey({ type: 'keyup', key, code });
    lent.clear();
  });

  // ── address bar ───────────────────────────────────────────────────────────────────────────────
  let extraOut = {}, extraIn = {}, extraFn = null, wrote = -1e9, sent = location.hash;
  function syncHash(now) {
    if (cam.moving || cam.held || now - wrote < HASH_EVERY) return;
    // The opening or the whole machine, running the boot program, is the page itself: its address stays clean, and
    // opening it again gives the opening again.
    const whole = atHome() || atStay() || (!!pin && pin.target === opening), plain = whole && Object.keys(extraOut).every((k) => extraOut[k] == null || (k === 'p' && extraOut.p === 'boot'));
    // During the tour the address holds the stop and the key: the stop knows its own place and moment.
    const key = tour.active && extraOut.p && machine.keySnapshot ? machine.keySnapshot.code : 0;
    const next = key ? writeLink(null, { p: extraOut.p, k: key, t: tour.index + 1 }) : plain ? '' : writeLink(whole ? null : cam, extraOut);
    if (next === sent) return;
    wrote = now;
    sent = next;
    try { history.replaceState(history.state, '', next || location.href.split('#')[0]); } catch { /* refused: the link is just older */ }
  }
  addEventListener('hashchange', () => {
    if (location.hash === sent) return;
    const { view, extra } = readLink(location.hash);
    // A link with a letter, a program or a moment, opened in a page already in use: it is opened as a new page opens it,
    // from the start. The page never puts such a link into its own address by a way that comes here.
    if (Object.keys(extra).length) return void location.reload();
    sent = location.hash;
    if (view) go(view); else goHome();
    if (view) keepUntil = performance.now() + LINK_FOR;
    extraIn = extra;
    if (extraFn) extraFn(extra);
  });

  // ── the frame loop ────────────────────────────────────────────────────────────────────────────
  function drawFrame(now, step, n) {
    const dt = n ? step : SETTLED;
    ctx.setTransform(viewport.dpr, 0, 0, viewport.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = T.color.ground;
    ctx.fillRect(0, 0, viewport.w, viewport.h);
    ctx.save();
    scene.draw(ctx, cam, viewport, { now, dt, n, moving: cam.moving, reduced: cam.reduced });
    ctx.restore();
    if (tour.draw) {
      ctx.save();
      tour.draw(ctx, cam, viewport, { now, dt, n, moving: cam.moving, reduced: cam.reduced });
      ctx.restore();
    }

    let easing = false;
    for (let i = dims.length - 1; i >= 0; i--) {
      const d = dims[i], to = d.on ? 1 : 0, k = cam.reduced ? 1 : (dt * 1000) / M.base;
      d.a = Math.min(1, Math.max(0, d.a + (d.on ? k : -k)));
      if (!d.on && d.a === 0) { dims.splice(i, 1); continue; }
      if (d.a !== to) easing = true;
      // One clip per box, so that boxes which overlap stay lit where they do.
      const pad = T.space[1];
      ctx.save();
      for (const b of d.boxes) {
        const p = cam.worldToScreen(b.x, b.y);
        ctx.beginPath();
        ctx.rect(0, 0, viewport.w, viewport.h);
        ctx.roundRect(p.x - pad, p.y - pad, b.w * cam.s + 2 * pad, b.h * cam.s + 2 * pad, T.radius[1]);
        ctx.clip('evenodd');
      }
      if (tour.clear && !tour.clear(ctx, cam, viewport, d)) easing = true; // a wire keeps one brightness: those seen in the lit part are cut out all along
      ctx.globalAlpha = d.a * T.dim;
      ctx.fillStyle = T.color.ground;
      // The name of the part we are in waits at the corner on a ground of its own and says where the lit part is: the veil
      // leaves it out, and thins over it as the name comes, so that no bright box stands there before its word.
      const name = scene.pinnedBox;
      ctx.beginPath();
      ctx.rect(0, 0, viewport.w, viewport.h);
      if (name) {
        const x = Math.floor(name.x), y = Math.floor(name.y), box = [x, y, Math.ceil(name.x + name.w) - x, Math.ceil(name.y + name.h) - y];
        ctx.rect(...box);
        ctx.fill('evenodd');
        ctx.globalAlpha *= 1 - (name.a ?? 1);
        ctx.fillRect(...box);
      } else ctx.fill();
      ctx.restore();
    }
    if (selected) {
      selected.a = cam.reduced ? 1 : Math.min(1, selected.a + (dt * 1000) / M.fast);
      if (selected.a < 1) easing = true;
      const { bbox: b, ring, kind } = selected.pick;
      if (ring !== false && kind !== 'net' && !scene.drawsSelection) {
        const p = cam.worldToScreen(b.x, b.y), pad = T.space[0];
        const w = Math.max(T.space[2], b.w * cam.s + 2 * pad), hgt = Math.max(T.space[2], b.h * cam.s + 2 * pad);
        ctx.beginPath();
        ctx.roundRect(p.x + (b.w * cam.s - w) / 2, p.y + (b.h * cam.s - hgt) / 2, w, hgt, T.radius[0]);
        ctx.globalAlpha = selected.a;
        ctx.strokeStyle = T.color.ground;
        ctx.lineWidth = T.stroke.bold * 2;
        ctx.stroke();
        ctx.strokeStyle = T.color.select;
        ctx.lineWidth = T.stroke.bold;
        ctx.stroke();
      }
    }
    if (went && went.marked) {
      const { gX, gY } = machine.netlist, pad = T.space[0], side = Math.max(T.space[2], 4 * cam.s + 2 * pad);
      ctx.beginPath();
      for (const g of went.gates) {
        const p = cam.worldToScreen(gX[g] + 2, gY[g] + 2);
        if (p.x < -side || p.y < -side || p.x > viewport.w + side || p.y > viewport.h + side) continue;
        ctx.roundRect(p.x - side / 2, p.y - side / 2, side, side, T.radius[0]);
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = T.color.ground;
      ctx.lineWidth = T.stroke.bold * 2;
      ctx.stroke();
      ctx.strokeStyle = T.color.select;
      ctx.lineWidth = T.stroke.bold;
      ctx.stroke();
    }
    if (ringOn && cursor) {
      const b = boxOnScreen(cursor.bbox), pad = T.space[1], w = Math.max(T.space[3], b.w + 2 * pad), hgt = Math.max(T.space[3], b.h + 2 * pad);
      ctx.beginPath();
      ctx.roundRect(b.x + (b.w - w) / 2, b.y + (b.h - hgt) / 2, w, hgt, T.radius[0]);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = T.color.ground;
      ctx.lineWidth = T.stroke.bold * 2;
      ctx.stroke();
      ctx.strokeStyle = T.color.select;
      ctx.lineWidth = T.stroke.bold;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return easing;
  }

  let last = performance.now(), n = 0, wasMoving = false, whereSaid = '';
  const work = []; // ms of each frame's whole callback, for tools/verify
  function frame(now) {
    requestAnimationFrame(frame);
    const from = performance.now();
    render(now);
    work.push(performance.now() - from);
    if (work.length > WORK_KEPT) work.shift();
  }
  let wasCovered = false;
  function render(now) {
    const dt = Math.min(Math.max(0, now - last), 100) / 1000;
    last = now;
    if (transport.tick) transport.tick(dt, now);
    fitCanvas(); // first: what follows may lay out, and the free part of a new window says nothing about the camera of the old one
    if (hudDirty) {
      hudDirty = false;
      syncHud();
      dirty = true; // what the controls say and what is lit go together
    }
    watchSteps();
    const covered = root.dataset.keyboard !== undefined;
    if (resized && !covered) syncSizes(); // over a phone's keyboard the drawing is out of sight and waits
    if (wasCovered && !covered) { layout(); if (pin && drawn && !tour.active) fly(pin.target, { pad: pin.pad }); } // what was framed meanwhile gets the room there is now
    wasCovered = covered;
    if (cam.update(dt)) {
      dirty = true;
      if (first) first.remove(); // it stands where the drawing no longer is
    }
    // While the machine runs, or the scene still makes what it draws from, every picture is another one.
    const step = still.due(now, dt, dirty || transport.playing || scene.preparing, pictureOf());
    if (step !== false) {
      dirty = false;
      if (drawFrame(now, step, n++)) dirty = true;
    }
    syncCrumbs();
    setText(legendSaid, legendWords(cam.s));
    if (wasMoving && !cam.moving && !tour.active && !ringOn) {
      const where = t('canvas.where', { path: crumbPath.map((c) => c.label).join(', ') });
      if (where !== whereSaid) say(where); // the machine that makes room for a card is where it was: no news
      whereSaid = where;
    }
    if (wasMoving !== cam.moving) hudDirty = true;
    wasMoving = cam.moving;
    syncOut();
    syncHash(now);
  }

  const modelChanged = () => { hudDirty = true; dirty = true; };
  transport.subscribe(modelChanged);
  tour.subscribe(modelChanged);
  inspector.subscribe(() => { hudDirty = true; });
  // In the next frame: laying out here would change what is being observed.
  const relayout = new ResizeObserver(() => { resized = true; });
  let resized = false;
  new ResizeObserver(seePanels).observe(nav); // the path grows and shrinks without a new layout
  /** How far, in px, the whole machine is going to stand from where it belongs in the free part of the window. */
  function offHome() {
    const v = cam.viewOf(valueOf(pin.target), HOME_PAD), g = cam.goal;
    return Math.max(Math.hypot(v.x - g.x, v.y - g.y) * v.s, Math.abs(v.s / g.s - 1) * cam.free.w);
  }
  function syncSizes() {
    resized = false;
    layout();
    // A phone was turned during the tour: the card has its new size only now, and what the stop shows stands in what is left.
    if (drawn && touch.matches && tour.active && pin && !cam.held && !cam.moving && performance.now() - turnedAt < TURNED) { // a flight begun meanwhile ("Next") is not cut
      ofNow();
      cam.set(valueOf(pin.target), pin.pad);
      dirty = true;
    }
    // The whole machine stays above the card when the card grows: nothing of it is ever covered.
    // (Asked of the flight's end: a flight begun again with every changing word would never arrive.)
    if (drawn && (atHome() || touch.matches && pin && pin.target === screenView) && !tour.diving && !cam.held && offHome() > 1) fly(pin.target, { pad: HOME_PAD });
  }
  for (const el of [card, intro.el, bar, part, notes, play.el]) relayout.observe(el);
  // The opening card rises when the time bar comes: only then does it stand where the view has to stay clear of it.
  intro.el.addEventListener('transitionend', (e) => { if (e.target === intro.el) resized = true; });
  addEventListener('resize', invalidate);
  // Whatever the reader does is answered in the next frame: a part is outlined under the mouse, a key goes down.
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'pointerleave', 'wheel', 'click', 'keydown', 'keyup']) addEventListener(type, invalidate, { capture: true, passive: true });

  const start = readLink(location.hash);
  extraIn = start.extra;
  if (start.view) {
    keepUntil = performance.now() + LINK_FOR;
    setIntro(false);
    quiet = false;
    flag(root, 'quiet', false);
  }
  pin = start.view ? { target: start.view } : { target: opening };
  syncTexts();
  fitCanvas();
  render(performance.now()); // the first picture does not wait for the first animation frame
  if (first) first.leave(cam, calm.matches);
  const ready = new Promise((done) => {
    requestAnimationFrame((now) => {
      // main.js has run by now, so a tour started there is part of the opening picture.
      brought = machine.program;
      frame(now);
      drawn = true;
      performance.mark('pak:ready');
      done(); // drawn, and keys are heard; fades may still run
    });
  });

  const app = {
    camera: cam,
    fromLink: !!start.view,
    ready,
    flyTo: fly,
    goHome,
    goUp,
    select,
    invalidate,
    setLanguage,
    explore,
    onLanguage(fn) { langListeners.add(fn); },
    /** The reader pressed (code) or let go of (0) a key of the machine: answer in this very frame. */
    keyPressed(code) {
      if (code) {
        if (first) first.remove(); // the answer to a key is never behind a fade
        keyed = code;
        keyedAs = typedFor(code);
        if (hasShape(code) && !pagePress && !tour.active) did('key'); // the reader's own: the tour presses its key again by itself, and lets no other through
        answered = tourWas.active && !tour.active;
        if (!after.hidden && hasShape(code)) { // it asked for another key, and here it is: the offers are about this one now
          received = false;
          afterFirst = '';
          afterKey = code;
          sayAfter();
        }
        unread = !transport.playing;
        intro.down(code);
        play.down(code);
        clearTimeout(sayTimer);
        sayTimer = setTimeout(sayScreen, SAY_AFTER);
      } else {
        intro.up();
        play.down(0);
      }
      hudDirty = true;
      invalidate();
    },
    /** The cycle the machine is in, never a half-changed count: for the link to this moment. */
    cycle: () => cycleOf(transport.status()),
    /** Durations of the recent frames, and a fresh start. */
    takeFrameWork: () => work.splice(0),
    /** Which frames paint the drawing, and how many did: see still.js. */
    still,
    /** Where other parts may put a control of their own. */
    askAgain: () => askKey(false), // the page as it first was
    startProgram, // (id): from its beginning, also the one that is running; its screen large, its keys under it
    slots: { topRight: corner, notes },
    /** A button in a panel of its own, as in the top right corner: app.slots.topRight.prepend(app.button(...)). */
    button(label, onClick, tooltip) {
      const b = button('', '', onClick);
      b.append(h('span', {}, label));
      if (tooltip) withTip(b, () => ({ text: valueOf(tooltip) }));
      const box = h('div', { class: 'panel enter extra' }, b); // not there during the opening
      box.button = b;
      box.setLabel = (text) => setText(b.firstChild, text);
      return box;
    },
    dock: dockPanel,
    /** What the suggestions after the tour do: { game(), write() }. */
    setWays(more) { Object.assign(ways, more); },
    /** Same as the onKey option, for a machine that is wired up after the shell. */
    setKeyHandler(fn) { onKey = fn; },
    /** A key that came with the link: it crosses the machine by itself, slowly. */
    receive(code) {
      setIntro(false);
      speakUp();
      arriving = code;
      replay(code);
    },
    /** The tour of a key, opened at a stop (from 0), as the address had it. The key is pressed again; the tour begins when it can. */
    follow(code, index) {
      if (tour.active) tour.exit();
      setIntro(false);
      speakUp();
      if (!hasShape(code)) return;
      pagePress = true;
      const lift = press('link', code), since = performance.now(), program = machine.program;
      pagePress = false;
      const look = () => {
        if (tour.active || machine.program !== program || keyed !== code) return lift(); // the reader was quicker
        if (tour.offer) {
          tour.index = Math.min(Math.max(0, index), tour.stops.length - 1);
          linkedEnd = isLast(); // opened at its last stop: nobody has followed anything
          tour.resume();
          return lift();
        }
        if (performance.now() - since < FOLLOW_WAITS) setTimeout(look, 30); else lift(); // the whole machine, with this key on its screen
      };
      look();
    },
    /** Extra fields for the link, e.g. { p: 'boot', c: 1204 }. Values become strings. */
    setHashExtra(extra) { extraOut = { ...extra }; },
    /** fn(extra) is called now with the fields of the opened link, and again when the link changes. */
    onHashExtra(fn) {
      extraFn = fn;
      if (Object.keys(extraIn).length) fn(extraIn);
    },
    /** Fill the text version with a node or a plain string. */
    setTextVersion(content) { ownWords = content; },
  };
  globalThis.pressAnyKey = app; // for the tests in test/ and for the curious
  return app;
}
