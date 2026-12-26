// The page: the real machine, its drawing, and the shell around them.
import { openPage } from './ui/intro.js';
import { startApp } from './ui/app.js';
import { keyCode } from './ui/keys.js';
import { paintFirst } from './ui/first.js';
import { readLink } from './ui/link.js';
import { T } from './ui/tokens.js';
import { STR, t } from './strings.js';
import { ASSETS } from './assets.js';
import { createRuntime, REAL_HZ, TICK_BUDGET_MS } from './runtime.js';
import { scoutKey } from './tour/scout.js';
import { createScene } from './render/scene.js';
import { createBoard } from './render/board.js';
import { createHover } from './render/board-hover.js';
import { BOARD_TEXT } from './render/board-text.js';
import { drawTransistorLevel } from './render/cmos/draw.js';
import { TOUR_TEXT } from './tour/text.js';
import { EXPLAIN_TEXT } from './explain.js';
import { createTour } from './tour/tour.js';
import { PANEL_TEXT } from './panels/text.js';
import { createPanels } from './panels/panels.js';
import { installVerifyHooks } from './verify-hooks.js';

Object.assign(STR.en, TOUR_TEXT.en);
Object.assign(STR.uk, TOUR_TEXT.uk);
Object.assign(STR.en, EXPLAIN_TEXT.en);
Object.assign(STR.uk, EXPLAIN_TEXT.uk);
Object.assign(STR.en, BOARD_TEXT.en);
Object.assign(STR.uk, BOARD_TEXT.uk);
Object.assign(STR.en, PANEL_TEXT.en);
Object.assign(STR.uk, PANEL_TEXT.uk);

let runtime, scene, tour, app; // built after the opening has been painted, see start()

// Which key the machine sees: the ASCII code of a printable key, held while the key is down.
// Typing is the machine's: every printable key, Space, Enter (13) and Backspace (8) goes to it, and
// nothing else in the page uses those keys without a modifier. (Tab and Esc stay with the browser
// and the page; the drawn keyboard has caps for them.)
let typed = 0;
const down = new Set();
let last = ''; // the key pressed last: its code is on the wires, and leaves them with this key
const letGo = (id) => { if (down.delete(id) && (id === last || !down.size) && !tour.active) runtime.key(0); };
function onKey(event) {
  if (tour.onKey && tour.onKey(event)) return true;
  if (event.type === 'keyup') {
    const id = event.code || event.key, ours = down.has(id);
    letGo(id);
    return ours;
  }
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  const code = event.key === 'Enter' ? 13 : event.key === 'Backspace' ? 8 : keyCode(event);
  if (!code) return false;
  if (event.repeat) return true;
  typed++;
  down.add((last = event.code || event.key));
  runtime.key(code);
  if (tour.keyPressed) tour.keyPressed(code);
  return true;
}

// A key cap of the drawing, or a letter on the opening card: the same press by another finger.
function press(id, code) {
  if (!app) early.push(code); else {
    typed++;
    down.add((last = id));
    if (tour.finished) tour.exit(); // its last words are "press another key"
    if (!tour.active) runtime.key(code); // the tour follows one key: no other may disturb it
    if (tour.keyPressed) tour.keyPressed(code);
  }
  page.intro.down(code);
  return () => release(id);
}
function release(id) {
  page.intro.up();
  if (!app) early.push(0);
  else letGo(id);
}

// ── start ───────────────────────────────────────────────────────────────────────────────────────
// The opening is painted first, then the machine is built. A key pressed in between counts.
const early = [];
const mark = (name) => performance.mark('pak:' + name); // test/perf.mjs prints where the start goes
const connectVerify = installVerifyHooks();
const page = openPage({ press, release });
// The card speaks of words on the machine's screen, so they are there from the first frame. A link to
// another place, program or moment opens on that, not on the boot program's screen.
const { view: linked, extra: asked } = readLink(location.hash);
if (!linked && !asked.c && (asked.p || 'boot') === 'boot') page.first = paintFirst({ page, source: ASSETS.programs.boot.source, t });
mark('first');
const firstKeys = (event) => {
  const code = event.metaKey || event.ctrlKey || event.altKey || event.repeat ? 0 : keyCode(event);
  // A button keeps its own Enter and Space.
  if (!code || (event.target.closest?.('button') && (code === 13 || code === 32))) return;
  event.preventDefault();
  if (event.type === 'keydown') press(event.code, code); else release(event.code);
};
const LISTEN = ['keydown', 'keyup'];
LISTEN.forEach((type) => addEventListener(type, firstKeys));

/** After the next paint, or soon if this tab is hidden and never paints. */
function afterPaint(fn) {
  let ran = false;
  const run = () => { if (!ran) { ran = true; fn(); } };
  // Two frames, then a task: the first frame has been handed over for showing before heavy work starts.
  // (With one frame and a 250 ms stop, a cold start in Chrome built the machine before the first picture was shown.)
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(run, 0)));
  // A hidden tab never paints: there, soon. A visible one waits for its picture; the long stop is for a page no frame ever comes to.
  setTimeout(run, document.visibilityState === 'hidden' ? 250 : 3000);
}

function start() {
  mark('start');
  // What is drawn amber: every wire of the key, or during the tour only those its stop is about.
  const amber = new Uint8Array(runtime.accent.length);
  const board = createBoard({ netlist: runtime.netlist, runtime: Object.create(runtime, { accent: { value: amber } }), T, t });
  scene = createScene({
    netlist: runtime.netlist,
    getVal: runtime.getVal,
    T,
    t: (key) => t('block.' + key),
    drawTransistorLevel,
    accent: amber,
    board,
    transport: runtime.transport,
    sim: runtime.gm.sim,
    lit: () => { const stop = tour && tour.active && tour.stops[tour.index], focus = stop && stop.focus; return typeof focus === 'function' ? focus() : focus; },
  });
  mark('scene');
  scene.keyAt = scene.keyAt || board.keyAt;
  scene.partsInView = (cam, viewport) => board.partsInView(cam, viewport, (x, y, s) => scene.pick(x, y, s));
  tour = createTour({ runtime, scene });
  const drawScene = scene.draw;
  scene.draw = (...args) => { tour.amberInto(amber); return drawScene(...args); };
  // A digit of one of the tour's large sheets is a wire of the machine: a click there opens that wire's card.
  const pickScene = scene.pick;
  scene.pick = (x, y, s) => { const own = tour.pick(x, y, s); return own === undefined ? pickScene(x, y, s) : own; };
  mark('tour');
  // The shell hears of every key the machine is given, whoever pressed it.
  const key = runtime.key;
  runtime.key = (code) => { key(code); if (app) app.keyPressed(code); };
  app = startApp({ page, scene, transport: runtime.transport, tour, inspector: runtime.inspector, onKey, press, machine: runtime, offerWords, letterTime });
  // Under a mouse, the part a click would select is outlined; the tour's stops keep their own picture.
  const hover = createHover({ canvas: document.getElementById('scene'), scene, netlist: runtime.netlist, quiet: () => tour.active });
  const drawAll = scene.draw;
  scene.draw = (...args) => { drawAll(...args); hover.draw(...args); };
  mark('shell');
  LISTEN.forEach((type) => removeEventListener(type, firstKeys));
  openLinks();
  panels = createPanels({ runtime, scene, app, t, tour });
  if (sentProgram) panels.receive(sentProgram);
  mark('panels');
  connectVerify({ app, runtime, scene, tour });
  if (window.pressAnyKeyApp) window.pressAnyKeyApp.panels = panels;
  if (tour.opened) tour.opened(app);
  app.setWays({
    boot: () => runtime.load('boot'), // the program the tour is about
    write: () => panels.show('editor'),
    // An instruction in program memory: the listing, at its line. Without that call the card has no button.
    program: panels.inside && (({ address }) => { panels.show('source'); panels.inside(address); }),
  });
  for (const code of early.splice(0)) if (code) press('early', code); else release('early');
}

// How long the machine took to answer the key, from the same count of clock ticks as the tour.
let timed = { snapshot: null, cycles: 0 };
/** { n, ms }: clock ticks from the last key to its whole letter, and thousandths of a second at real time; or null. */
function letterTime() {
  const snapshot = runtime.keySnapshot;
  if (!snapshot) return null;
  if (timed.snapshot !== snapshot) timed = { snapshot, cycles: scoutKey(runtime.program, runtime.mem, snapshot)?.cycles || 0 };
  return timed.cycles ? { n: timed.cycles, ms: Math.round((timed.cycles / REAL_HZ) * 1000) } : null;
}
function offerWords() {
  const time = letterTime();
  return time && t(document.documentElement.dataset.size === 'narrow' ? 'intro.offer.when.phone' : 'intro.offer.when', time); // a phone shows the screen alone: only its amber is in sight
}

// ── the link's program and moment ───────────────────────────────────────────────────────────────
// Until a key has been pressed the machine's whole future is fixed, so a paused moment can be named by
// its cycle and reached again exactly. After a key it cannot, and the link leaves the moment out.
const FARTHEST = 20e6; // cycles; about a third of a second of work
let panels = null, sentProgram = ''; // a program in the link waits until there is an editor to compile it
function openLinks() {
  const share = () => {
    // A program the reader wrote lives only in this page: a link can name neither it nor a moment in it. One that came
    // with a link stays in the address while it runs, so the page can be opened again.
    const builtIn = runtime.programNames().includes(runtime.program.name);
    const still = builtIn && !runtime.transport.playing && !runtime.keySnapshot && !runtime.held;
    const w = panels && panels.received();
    app.setHashExtra({ p: builtIn ? runtime.program.name : w ? 'own' : null, w, c: still ? app.cycle() : null });
  };
  app.onHashExtra(({ p, c, k, w, t: stop }) => {
    if (w) return panels ? panels.receive(w) : void (sentProgram = w);
    const known = p && runtime.programNames().includes(p), cycle = Number(c);
    if (known && p !== runtime.program.name) runtime.load(p);
    if (p && !known) return; // a moment in a program this page does not have
    // "Send your g": the page opens with that letter on its way. It is a fresh run, not the sender's.
    const code = Number(k);
    if (Number.isInteger(code) && code > 32 && code < 127) {
      if (runtime.keySnapshot) runtime.load(runtime.program.name);
      return Number(stop) >= 1 ? app.follow(code, Math.floor(Number(stop)) - 1) : app.receive(code);
    }
    if (!c || !Number.isInteger(cycle) || cycle < 0 || cycle > FARTHEST) return;
    runtime.reset();
    while (runtime.emu.cyc + 3 <= cycle) runtime.emu.step();
    runtime.transport.pause();
    while (runtime.gm.cyc < cycle) runtime.stepPhase();
  });
  runtime.on(share);
  share();
}

afterPaint(() => {
  mark('machine from');
  runtime = createRuntime({ programs: ASSETS.programs, start: 'boot' });
  // A frame of the page never spends longer than this stepping gates: on a slow computer the paced
  // speeds run slower than their labels instead of making frames late. The state stays exact.
  runtime.tickBudgetMs = TICK_BUDGET_MS;
  mark('machine');
  afterPaint(start);
});
