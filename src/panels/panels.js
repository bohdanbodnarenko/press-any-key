// The software side of the machine on screen: the program it runs, and a place to write another.
//
// createPanels({ runtime, scene, app, t, tour }) -> panels
//   panels.show(part)   'programs' | 'source' | 'fields' | 'cycles' | 'editor'; on a phone one part at a time
//   panels.hide() / panels.toggle() / panels.visible / panels.element
//   panels.receive(packed)   a program that came with a link: run it from its first instruction
//   panels.received()   that program's text for the address while it is the one in the machine, else null
//   panels.takeWork()   milliseconds each update took since the last call (for the measurements)
//
// Everything shown is read from the runtime after it changed, in the same frame as the drawing
// (model.js says how). While the machine plays, the panel changes at most 2.5 times a second and then shows that
// moment truly; paused or stepped by hand it is exact at once.
import { h, button, ICON, setText, setAttr, flag, store } from '../ui/dom.js';
import { ASSETS } from '../assets.js';
import { assemble } from '../asm.js';
import { PANEL_CSS } from './style.js';
import { createWatch, rove } from './watch.js';
import { createPlaces } from './places.js';
import { createEditor } from './editor.js';
import { setOwnKeys } from './programs.js';
import { unpack, isCut } from './send.js';

const PROGRAMS = ['boot', 'monitor', 'game', 'automaton'];
const PARTS = ['source', 'fields', 'cycles'];
const CALM = 400; // ms between two changes while the machine plays: nothing on the page may change brightness more than three times a second
const THINK_EVERY = 95; // ms between two looks ahead of the editor, which show nothing
const OWN = 'own';
const COMES_FOR = 900; // ms for the view to come to the screen before a sent program begins
const TABS = ['programs', 'watch', 'write'];

export function createPanels({ runtime, scene, app, t, tour = null }) {
  document.head.append(h('style', { html: PANEL_CSS }));
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const busy = () => !!(tour && tour.active);

  // Light one wire in the drawing while the reader points at what it means.
  const highlight = (net) => {
    if (!scene.setSelection) return;
    scene.setSelection(net == null ? null : { kind: 'net', id: net, net, label: '', ring: false, bbox: { x: 0, y: 0, w: 0, h: 0 } });
    app.invalidate();
  };
  const places = createPlaces({ runtime, scene, app, t });
  const watch = createWatch({ runtime, t, calm, highlight, places, busy });
  // The machine's own letters, out of the program it starts with. Read when the editor first needs them.
  let letters = null;
  const font = () => {
    if (!letters) { const { bytes, labels } = assemble(ASSETS.programs.boot.source); letters = bytes.slice(labels.font, labels.font + 96 * 8); }
    return letters;
  };
  const editor = createEditor({ t, store, busy, run, font, runtime, speed: setSpeed, inside });

  // ── programs ──────────────────────────────────────────────────────────────────────────────────
  const tile = (id, onclick) => {
    const title = h('b'), state = h('i'), text = h('p');
    return { id, title, state, text, el: h('button', { type: 'button', class: 'tile', tabindex: 0, 'data-id': id, onclick }, title, state, text) };
  };
  const tiles = [...PROGRAMS.map((id) => tile(id, () => choose(id))), tile(OWN, () => { turnTo('write', true); editor.invite(); })];
  let playing = null, touring = false;

  function setSpeed(id) {
    if (busy()) return;
    const { transport } = runtime;
    transport.setSpeed(transport.speeds.findIndex((s) => s.id === id));
    if (!transport.playing) transport.play();
  }
  const toMachine = () => document.getElementById('scene').focus({ preventScroll: true }); // the next key is for the program
  function choose(id) {
    if (busy()) return;
    panels.hide(); // now it is the machine's turn: its screen large, and the program's keys under it
    app.startProgram(id); // the one that is running starts again
  }
  function run({ assembly, made }) {
    setOwnKeys(made && made.keys);
    runtime.loadSource(OWN, assembly);
    setSpeed('real');
    toMachine();
  }
  function inside(address) {
    runtime.transport.pause();
    turnTo('watch');
    showPart('source');
    watch.update();
    watch.point(address);
  }
  // ── a program from a link ─────────────────────────────────────────────────────────────────────
  let came = null, cut = false, begins = 0; // { packed, program }
  const cameWords = h('p'), cameKey = button('', '', () => { leave(); if (app.askAgain) return app.askAgain(); runtime.load('boot'); setSpeed('real'); toMachine(); });
  const cameRead = button('', '', () => { leave(); panels.show('editor'); });
  const cameShut = button('icon', ICON.close, () => { leave(); if (moved) app.flyTo(screenBox(), { pad: 16 }); toMachine(); });
  const screenBox = () => runtime.netlist.blockList.find((b) => b.id === 'vram');
  let moved = false; // the screen stands to the right of the card
  /** The machine's screen in the room right of the card: the card must not cover what the program draws. */
  function besideCard() {
    const cam = app.camera, { x: l, y: t, w, h: high } = cam.free, b = screenBox();
    const from = Math.max(l, cameBox.getBoundingClientRect().right + 16), wide = l + w - from - 8, s = Math.min(wide / b.w, (high - 16) / b.h);
    return { x: b.x + b.w / 2 - (from + wide / 2 - cam.w / 2) / s, y: b.y + b.h / 2 - (t + high / 2 - cam.h / 2) / s, s };
  }
  const cameBox = h('div', { class: 'came panel enter', role: 'status', hidden: true }, h('header', {}, cameWords, cameShut), h('div', {}, cameKey, cameRead));
  (app.slots.notes || document.querySelector('.notes')).append(cameBox);
  for (const b of [cameKey, cameRead, cameShut]) b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  function leave() { cameBox.hidden = true; }
  function cameTexts() {
    setText(cameWords, t(came ? 'prog.came' : cut ? 'prog.came.cut' : 'prog.came.not'));
    setText(cameKey, t('prog.came.key'));
    setText(cameRead, t('prog.came.read'));
    setAttr(cameShut, 'aria-label', t('close'));
    cameKey.hidden = !came; // the opening card, still there, asks for a key itself
    cameRead.hidden = !came;
  }
  function receive(packed) {
    if (busy()) tour.exit();
    panels.hide();
    const got = unpack(packed);
    cut = !got && isCut(packed);
    came = got && editor.receive(got.language, got.source) ? { packed, program: runtime.program } : null;
    cameTexts();
    cameBox.hidden = false;
    if (!came) return;
    // The shell turns to the screen when it sees the new program run. Then the program starts again from nothing,
    // in front of the reader. (A hidden tab draws no frames, so there it waits to be looked at.)
    const { program } = came, frame = (n, then) => requestAnimationFrame(() => (n ? frame(n - 1, then) : then()));
    clearTimeout(begins);
    frame(2, () => {
      if (runtime.program !== program || busy()) return;
      runtime.transport.pause();
      runtime.reset();
      moved = document.documentElement.dataset.beside !== undefined; // the shell's notes stand left of the machine, not under it
      if (moved) app.flyTo(besideCard());
      begins = setTimeout(() => { if (runtime.program === program && !runtime.transport.playing && !busy()) runtime.transport.play(); }, COMES_FOR);
    });
  }
  runtime.on(() => { if (came && runtime.program !== came.program) { came = null; leave(); } });

  function showProgram() {
    playing = runtime.program;
    touring = busy();
    for (const { id, el, title, state, text } of tiles) {
      const own = id === OWN, on = playing.name === id;
      if (on) setAttr(el, 'aria-current', 'true'); else el.removeAttribute('aria-current');
      setAttr(el, 'aria-disabled', String(busy()));
      setText(title, t(own ? 'prog.card.own' : 'prog.pick.' + id));
      setText(state, on ? t('prog.card.now') : t(own ? 'prog.tab.write' : 'prog.card.start'));
      setText(text, t(own ? 'prog.card.own.text' : 'prog.about.' + id));
    }
  }

  // ── the panel ─────────────────────────────────────────────────────────────────────────────────
  const tabs = TABS.map((id) => ({ id, el: h('button', { type: 'button', class: 'chip', role: 'tab', id: 'prog-tab-' + id, 'aria-controls': 'prog-' + id, onclick: (e) => { turnTo(id); if (id === 'write' && e.detail) editor.invite(); } }) }));
  const tabBox = h('div', { class: 'tabs', role: 'tablist' }, ...tabs.map((x) => x.el));
  rove(tabBox, (el) => el.click());
  let byKeys = false; // the panel is being closed from inside it by the keyboard: the focus goes back to its button
  const shut = button('icon shut', ICON.close, (e) => { byKeys = !e.detail; panels.hide(); byKeys = false; });
  const name = h('h3', { class: 'name' });
  const parts = PARTS.map((id) => ({ id, el: h('button', { type: 'button', class: 'chip', 'data-to': id, tabindex: 0, onclick: () => showPart(id) }) }));
  const partsBox = h('div', { class: 'parts', role: 'group' }, ...parts.map((p) => p.el));
  const view = (id, ...children) => h('div', { class: 'view', id: 'prog-' + id, role: 'tabpanel', 'aria-labelledby': 'prog-tab-' + id, hidden: true }, ...children);
  const views = {
    programs: view('programs', h('div', { class: 'deck' }, ...tiles.map((x) => x.el))),
    watch: view('watch', h('div', { class: 'body' }, partsBox, ...watch.parts), watch.strip),
    write: view('write', editor.element),
  };
  const element = h('section', { class: 'prog' }, h('div', { class: 'head' }, name, tabBox, shut), ...TABS.map((id) => views[id]));
  let tab = '';

  function turnTo(id, moveFocus = false) {
    if (tab === 'write' && id !== tab) editor.reset();
    if (tab === 'watch' && id !== tab) watch.reset();
    tab = id;
    for (const x of tabs) {
      const on = x.id === id;
      views[x.id].hidden = !on;
      setAttr(x.el, 'aria-selected', String(on));
      x.el.tabIndex = on ? 0 : -1;
      if (on && moveFocus) x.el.focus({ preventScroll: true });
    }
    setAttr(element, 'data-tab', id);
    if (id === 'write' && panels.visible) editor.shown();
    wake(true);
  }
  function showPart(id) {
    setAttr(element, 'data-show', id);
    for (const p of parts) setAttr(p.el, 'aria-pressed', String(p.id === id));
    wake(true);
  }

  // ── keeping up with the machine ───────────────────────────────────────────────────────────────
  // The runtime changes inside the shell's frame callback; a microtask runs right after it, so the
  // panel and the drawing show the same instant.
  let due = false, updatedAt = -1e9, thoughtAt = -1e9, late = 0;
  const work = [], changes = new MutationObserver(() => {}); // asked by refresh() whether anything was changed
  changes.observe(element, { subtree: true, childList: true, characterData: true, attributes: true });
  function wake(now = false) {
    if (now) updatedAt = -1e9;
    if (due || !panels.visible) return;
    due = true;
    queueMicrotask(refresh);
  }
  function refresh() {
    due = false;
    if (!panels.visible) return;
    const started = performance.now();
    if (tab === 'write' && started - thoughtAt >= THINK_EVERY) { thoughtAt = started; if (editor.think()) updatedAt = -1e9; }
    const other = runtime.program !== playing || busy() !== touring; // the reader did something: shown at once
    if (runtime.transport.playing && !other && started - updatedAt < CALM) {
      // The last change before time stops must not be lost.
      if (!late) late = setTimeout(() => { late = 0; wake(); }, updatedAt + CALM - started);
      return;
    }
    changes.takeRecords();
    if (other) {
      if (busy() && !touring) places.clear(); // the tour does its own pointing
      if (busy() && !touring && tab !== 'watch') turnTo('watch'); // the tour has begun: it is about the program
      showProgram();
    }
    if (tab === 'watch') watch.update(); else if (tab === 'write') editor.follow();
    // The wait begins with a change one can see: where time is slow, the next one is then shown at once.
    if (changes.takeRecords().length) updatedAt = started + Math.random() * 60; // not in step with the program: a loop of just this length would seem to stand on one line
    work.push(performance.now() - started);
    if (work.length > 1024) work.shift();
  }

  function texts() {
    setAttr(element, 'aria-label', t('prog.label'));
    setText(name, t('prog.label'));
    setAttr(shut, 'aria-label', t('close'));
    setAttr(tabBox, 'aria-label', t('prog.tabs'));
    for (const x of tabs) setText(x.el, t('prog.tab.' + x.id));
    setAttr(partsBox, 'aria-label', t('prog.parts'));
    for (const p of parts) setText(p.el, t('prog.part.' + p.id));
    opener.setLabel(t('prog.open'));
    if (playing) showProgram();
    cameTexts();
    watch.texts();
    editor.texts();
  }

  const opener = app.button(t('prog.open'), (e) => panels.toggle(!e.detail), () => t('prog.open.tip'));
  opener.button.setAttribute('aria-expanded', 'false');
  app.slots.topRight.prepend(opener);
  const handle = app.dock(element, 'right');
  // Escape goes on to the shell, which closes the panel within the same event.
  element.addEventListener('keydown', (e) => { if (e.key === 'Escape') { byKeys = true; setTimeout(() => { byKeys = false; }); } });
  handle.onchange = (on) => {
    setAttr(opener.button, 'aria-expanded', String(on));
    setAttr(opener.button, 'aria-pressed', String(on));
    if (on) { showProgram(); if (tab === 'write') editor.shown(); wake(true); } else { watch.reset(); editor.reset(); if (byKeys && !busy()) opener.button.focus({ preventScroll: true }); }
  };

  const panels = {
    element,
    get visible() { return handle.visible; },
    show(part = 'source') {
      turnTo(part === 'editor' ? 'write' : part === 'programs' ? 'programs' : 'watch');
      if (PARTS.includes(part)) showPart(part);
      handle.show();
      if (part === 'editor') editor.invite();
      wake(true);
      const at = PARTS.indexOf(part);
      if (at >= 0) watch.parts[at].scrollIntoView({ block: 'nearest' });
    },
    hide() { handle.hide(); },
    receive,
    received: () => (came ? came.packed : null),
    inside, // (address): pause, open "Look inside" and point at that instruction (the part card's offer)
    /** Opens it as it was left. With a key, the focus goes to the tab that is open: on the first time the first one. */
    toggle(byKey = false) {
      if (handle.visible) { handle.hide(); return; }
      if (busy()) panels.show('source'); else { handle.show(); wake(true); }
      if (byKey) turnTo(tab, true);
    },
    takeWork: () => work.splice(0),
    update: () => (tab === 'write' ? editor.follow() : watch.update()), // at once, for the measurements
    editor,
    places, // for the tests
  };
  runtime.on(() => wake());
  app.onLanguage(() => { texts(); wake(true); });
  turnTo('programs');
  showPart('source');
  texts();
  return panels;
}
