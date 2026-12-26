// The keystroke tour: eleven stops that follow one key's bits through the live machine.
//
// createTour({ runtime, scene, options }) -> tour
//   tour.active, index, stops, busy, offer      what the shell shows (SPEC 10 and the header of app.js)
//   start(), next(), prev(), exit(), resume(), recenter(), subscribe(fn)
//   onKey(event), keyPressed(code)              called by main.js; typing is not for the machine here
//   draw(ctx, cam, viewport, frame)             over the scene: the large sheets, the mark on the letter
//   pick(x, y, s)                               the wire of a large sheet at a point of the drawing (main.js asks it
//                                               before the scene); null on the rest of the sheet, undefined beside it
//   textVersion()                               the same tour in plain words, with real numbers
//   finished                                    the last stop has been reached: the next key is the machine's
//   ended                                       and the camera has gone back a little from the letter, and the count of gate
//                                               switchings stands: time for "Send your g". Next, before that, goes there at once
//   dive(at)                                    from the whole machine into the last key's letter, down to one transistor.
//                                               at: { x, y } in the drawing, for a double-click. False: no letter there, or none lit
//   diving, surface()                           null, 'down', 'there' (time for "Come back up") or 'up'; surface() goes back up
//   nearest(view)                               the nearest place the last key has passed, see there
//   amberInto(mask)                             which of the key's wires are drawn amber now
//   verify                                      { stops, read(), next() } for tools/verify
//   clear(ctx, cam, viewport, veil)             clips the wires of the lit part out of the shell's veil, all along (whole-wires.js)
//   paced                                       true: the facts never change more often than they may, so the card can write them in the frame they change
//   options: { calm: () => bool, wait: (fn, ms) => cancel, slice, now: () => ms }; the tests replace them
//
// How a stop is reached. When a key is pressed, scout.js runs it ahead on the fast model and learns at
// which clock cycle each thing will happen. Following winds the machine back to just before the key
// (runtime.rewindToKey) and presses it again. A moment is then a number of gate delays since the key.
// Every stop HOLDS the machine at one moment. The machine always goes there by running: visibly, in
// `legs`, when the reader moves on, or at once when they skip, go back, or prefer less motion. When the
// machine is not where the tour left it (the reader ran it on, or used another speed), it is wound back
// to the key and run again; it is the same machine every time, so the same moment is the same wires.
// A long way at once is run in slices of SLICE ms with the page's own work between them; the tour is busy
// until it is there. A short way is done before the call returns.
import { t, getLang } from '../strings.js';
import { T } from '../ui/tokens.js';
import { gatePort } from '../hdl.js';
import { CLOCK_LENGTHS, CLOCK_PERIOD } from '../gatemachine.js';
import { disasm, REG_NAMES } from '../isa.js';
import { scoutKey, freshKey, samplePlan, carriesOf } from './scout.js';
import { countSize, leastWindow, tourPlaces } from './places.js';
import { createSheets, FIELDS } from './sheet.js';
import { TOUR_TEXT } from './text.js';
import { createGlide, middleOf, near, WHOLE_PAD } from './glide.js';
import { createDive } from './dive.js';
import { createNearest } from './nearest.js';
import { createWholeWires } from './whole-wires.js';
import { busWord, carryGate, gateState, proofAt } from './proof.js';

const SAMPLE_KEY = 97; // a, for the text version before a key was pressed
const SLICE = 16; // ms of running at once before the page gets a turn
const DELAY = 0, SLOW = 1, PHASE = 2, CYCLE = 3, TENTH = 4; // indexes of the runtime's speeds
const TURNS = { ' ': 'next', Enter: 'next', ArrowRight: 'next', PageDown: 'next', ArrowLeft: 'prev', PageUp: 'prev' };
const GATE_MIDDLE = 2; // world units, from a gate's corner
const PULSE = 600; // ms of the arrival at the pixel
const FLIGHT = 700; // ms the camera gets before a slow part begins
const HOLD = 1300; // ms more on the one lit pixel, before the rest of the letter
const LARGE = 1500; // ms the finished letter stays large
const AHEAD = 16; // ms between two slices of the work for the stops to come
const BACK_OUT = 5000; // ms from the large letter to the last picture, while the switchings are counted
const STOOD = 400; // ms a bit written beside a wire stands at least while the machine plays
const COUNTED = 334; // ms between two numbers of the count, three a second: digits that change faster would flash
const WIPED = 0.5; // the share of that way after which the program has wiped its greeting
const LETTER = 30; // cycles a second while the letter's other rows are written
const notYet = () => t('tour.fact.notYet'); // a fact that is not on the wires yet
const READABLE = 2.5; // steps a second up to which every number on the card is written with every step
const SETTLED = 500; // ms a faster number has stood before it is written again; until then the card says that it is changing
const LONG = 1200; // ms: a run between two stops never takes longer than about this
const CYCLES_PER_SECOND = 100;

/** Gate delays from the key to the start of a clock phase (0..4) of a cycle counted from the key. */
const moment = (cycle, phase = 0) => {
  let at = cycle * CLOCK_PERIOD;
  for (let i = 0; i < phase; i++) at += CLOCK_LENGTHS[i];
  return at;
};

const digits = (n, width) => (n >>> 0).toString(2).padStart(width, '0');
const grouped = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '\u2009');
const minus = (n) => (n < 0 ? '\u2212' + -n : String(n));
const address = (n) => '0x' + (n >>> 0).toString(16).padStart(5, '0');
/** Thirty-two digits in fours; a line may only break in the middle. */
const inFields = (n) => digits(n, 32).replace(/^(.{12})(.{5})(.{3})(.{5})(.{7})$/, '$1 $2 $3 $4 $5');
const inFours = (n) => digits(n, 32).replace(/(.{4})(?=.)/g, '$1\u00a0').replace(/^(.{19})./, '$1 ');

function keyName(code) {
  if (code === 32) return t('tour.key.space');
  const c = String.fromCharCode(code);
  return getLang() === 'uk' ? `\u00ab${c}\u00bb` : `\u201c${c}\u201d`;
}

const systemWait = (fn, ms) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};
const systemCalm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createTour({ runtime: rt, scene, options = {} }) {
  const { gm, netlist, transport } = rt, { probes, sim } = gm;
  const wait = options.wait || systemWait, calm = options.calm || systemCalm, slice = options.slice ?? SLICE;
  const places = tourPlaces(netlist, scene && scene.places, () => app && app.camera, scene && scene.home);
  const sheets = createSheets({ runtime: rt, places, camera: () => app && app.camera, from: () => (trace ? Math.max(0, trace.plan.from) : 5) });
  const sheet = (id) => { const { target, all } = sheets.box(id); return { target, focus: all }; };
  const subs = new Set();
  const told = () => subs.forEach((fn) => fn());

  let app = null;
  const home = rt.program; // the program the page opens with: the text version can always tell of it
  let sampled = null;
  let latest = null; // { plan, seat, snapshot, program, again }: the last key that drew something. plan: the same key on a
  // machine just switched on, which is what the tour replays; seat: the reader's own, where the letter stands
  // on their screen; snapshot: their machine before it; again: the reader has more on their screen than the replay
  let trace = null; // the one being followed, with { origin } once the machine was wound back
  let seen = null; // the runtime's key snapshot we know of
  let proofs = {}; // what the wires said at each stop reached
  let playing = null; // { stop, legs } while the machine runs towards a stop
  let cancelWait = null;
  let cancelRest = null; // while the machine is brought to a moment in slices: calls the next one off
  let presses = 0; // of Next, meanwhile: they are not lost
  let rests = null; // { id, at }: the stop whose moment the machine was last brought to
  let followsAt = -1; // the stop at which the tour was taken up again with another key than before
  let hintAt = -1; // the stop at which a letter was pressed for the first time
  let arrived = 0; // when the last pixel came on, for the pulse
  let shot = 'letter'; // what the last stop shows: 'dot', its first one; 'letter'; 'whole', the screen with the count
  let led = true; // at the last stop: the camera is still the tour's
  let ending = null; // the last stop's own end: 'wait', 'count' while the camera goes back, 'done'
  let counting = null; // { t0, f }: how far the count has run
  let cancelEnd = null;
  const glide = createGlide(() => app && app.camera);
  const own = () => (latest && latest.program === rt.program ? latest.seat : null); // of the key that is on the screen
  const dive = createDive({
    runtime: rt, places, glide, wait, calm, told, plan: own, words: (p) => t('tour.mark.holds', vars(p)), shell: () => app, touring: () => tour.active,
    leave() { const on = tour.active; if (on) tour.exit(); return on; },
  });

  const plan = () => trace.plan;
  const val = rt.getVal();
  const word = (nets) => busWord(val, nets);

  // ── counting ──────────────────────────────────────────────────────────────────────────────────
  // How many times a gate's output changed since the key. Each moment counts once, also when the
  // reader goes back and the machine runs through it again.
  const count = { on: false, n: 0, upTo: -1, fresh: false, log: [] }; // log: how many it was at the end of each cycle
  const heard = sim.onChange;
  function listen(net, value) {
    heard(net, value);
    if (!count.on || rt.mode !== 'gate' || netlist.driver[net] < 0) return;
    const at = sim.time - trace.origin;
    if (at > count.upTo && at <= trace.end) {
      count.upTo = at;
      count.fresh = true;
    }
    if (count.fresh && at === count.upTo) count.log[(at / CLOCK_PERIOD) | 0] = ++count.n;
  }

  // ── time ──────────────────────────────────────────────────────────────────────────────────────
  const now = () => gm.time - trace.origin;
  /** Is the machine still in the run this tour started? (A visit to real time starts another.) */
  const ours = () => rt.mode === 'gate' && rt.keySnapshot === trace.own && gm.timeline.origin === trace.origin;

  function rewind() {
    count.on = count.fresh = false;
    rt.keySnapshot = trace.fresh;
    const code = rt.rewindToKey();
    trace.origin = gm.time;
    rt.key(code);
    rt.key(0); // held back by the runtime until the program has read the key
    showPort();
    trace.own = seen = rt.keySnapshot;
    count.on = true;
  }

  /** The reader's own screen back, with their other words on it: their machine before the key, and the key again.
      In real time that is written within a few frames. */
  function giveBack() {
    count.on = false;
    rt.keySnapshot = trace.snapshot;
    const code = rt.rewindToKey();
    rt.key(code);
    rt.key(0);
  }

  /** The drawn cap stays down as long as the machine's port holds the key. And the engine marks the
      port's wires when the program reads them, but the key is on them before that. */
  function showPort() {
    rt.held = word(probes.kbd);
    if (gm.thread && rt.thread.key === null) for (const net of probes.kbd) rt.thread.mark(net, 1);
  }

  /** Bring the machine to a stop's moment without showing the way. False when `ms` were not enough: the
      next call goes on from there. */
  function establish(at, { exact, ms = Infinity } = {}) {
    if (!ours() || now() > at) rewind();
    if (now() < at) {
      const end = performance.now() + ms;
      let steps = 0, spent = false;
      rt.runUntil(() => now() >= at || (spent = steps++ > 0 && performance.now() >= end), 4 * Math.ceil((at - now()) / CLOCK_PERIOD) + 4);
      if (spent) return false;
    }
    if (exact) for (let i = 0; i < CLOCK_LENGTHS[2] && !exact(); i++) rt.stepDelay();
    return true;
  }
  function hold(stop, ms) {
    if (rests && rests.id === stop.id && ours() && now() === rests.at) return true;
    if (!establish(stop.at(plan()), { exact: stop.until, ms })) return false;
    rests = { id: stop.id, at: now() };
    return true;
  }
  /** hold(), then done(). If it is a long way the tour is busy meanwhile, and the page gets a turn between
      two slices. halt() calls it off. Next pressed meanwhile counts: the tour goes on when it is there. */
  function settle(stop, done) {
    if (hold(stop, slice)) {
      done();
      while (presses && !cancelRest && tour.index < stops.length - 1) { presses--; tour.next(); }
      if (!cancelRest) presses = 0; // the last stop is never pressed away before it was seen
      return;
    }
    cancelRest = wait(() => { cancelRest = null; settle(stop, done); }, 0);
    if (!tour.busy) { tour.busy = true; told(); }
  }

  function halt() {
    if (cancelWait) cancelWait();
    if (cancelRest) cancelRest();
    if (cancelEnd) cancelEnd();
    cancelEnd = cancelRest = cancelWait = playing = rt.stopWhen = null;
    // Leaving real time by the transport replays the last frame in the gates. The tour winds the machine
    // back instead, which stops it as well, so that work is left out.
    if (transport.playing && rt.mode !== 'fast') transport.pause();
  }

  /** skipped: the reader did not wait for it. played: it was playing, and the button said Skip. */
  function arrive(stop, { skipped = true, played = true } = {}) {
    halt();
    settle(stop, () => { // nothing visible moves in the last step to the moment itself
      if (transport.playing) transport.pause(); // the reader's hand, between two slices
      showPort();
      for (const c of CLAIMS) if (c.at === stop.id) proofs[c.id] = proofAt(c.id, rt, plan(), proofs);
      tour.busy = false;
      if (stop.id === 'pixel') arrived = -1;
      if (stop.id === 'pixel') {
        if (skipped && shot === 'dot') { glide.stop(); showLetter(); }
        if (!glide.active) stayAWhile();
      }
      told();
    });
  }

  /** Run the next leg visibly; the runtime pauses when its moment has come. */
  function runLeg() {
    const { stop, legs } = playing;
    while (legs.length && !legs[0].until && legs[0].to <= now()) legs.shift();
    if (!legs.length) return arrive(stop, { skipped: false });
    const leg = legs[0];
    if (leg.speed === CYCLE) while (gm.phaseIndex) rt.stepPhase(); // cycles are counted from their start
    const last = moment(Math.ceil(leg.to / CLOCK_PERIOD));
    const rate = leg.fit ? Math.max(CYCLES_PER_SECOND, ((last - now()) / CLOCK_PERIOD / LONG) * 1000) : leg.rate;
    playing.met = false;
    const speed = leg.fit && rate > CYCLES_PER_SECOND ? TENTH : leg.speed;
    rt.playUntil(() => {
      const quietToEnd = !leg.until && rt.quiet() && gm.phaseElapsed > 0 && now() + gm.phaseRemaining >= leg.to;
      return (playing.met = leg.until ? leg.until() : now() >= leg.to || quietToEnd);
    }, speed, rate);
  }
  transport.subscribe(() => {
    if (tour.active && ours()) showPort();
    if (!playing || cancelWait) return;
    // The reader chose real time while a stop was playing: let them. Next takes the tour up again.
    if (rt.mode === 'fast') {
      playing = rt.stopWhen = null;
      tour.busy = false;
      return told();
    }
    if (transport.playing || !playing.met) return;
    playing.met = false;
    const leg = playing.legs.shift();
    if (leg.until && !playing.legs.length) rests = { id: playing.stop.id, at: now() };
    else if (!leg.until) establish(Math.max(now(), leg.to));
    runLeg();
  });

  // A step the reader takes by hand during the tour: the card answers, and its facts follow the wires. The stop is
  // not lost by it: Next, Back and "Watch again" set the machine to their own moments first.
  let hand = null; // { time, switched }: where that step ended, and the gates it switched; null for longer steps
  const stepped = () => !!hand && tour.active && !transport.playing && hand.time === gm.time;
  for (const name of ['step', 'back']) {
    const run = transport[name];
    transport[name] = (kind) => {
      if (!tour.active) return run(kind);
      if (rt.mode === 'fast') transport.pause();
      const before = kind === 'delay' && val.slice();
      run(kind);
      const switched = before && Array.from(before.keys()).filter((net) => before[net] !== val[net] && netlist.driver[net] >= 0).map((net) => netlist.driver[net]);
      hand = { time: gm.time, switched };
      told();
    };
  }
  /** In the words of the time bar outside the tour, and with the same part of the machine: the one where most of them are. */
  const handWords = () => {
    if (!hand.switched) return t('tour.step.long', { now: transport.status().text });
    const n = hand.switched.length, parts = new Map();
    for (const g of hand.switched) {
      const path = places.path(netlist.gX[g] + GATE_MIDDLE, netlist.gY[g] + GATE_MIDDLE), id = path[2] || path[path.length - 1];
      parts.set(id, (parts.get(id) || 0) + 1);
    }
    const [id, most] = [...parts].sort((a, b) => b[1] - a[1])[0] || [];
    return t('tour.step.gate', { went: !n ? t('went.none') : t(most < n ? 'went.most' : n === 1 ? 'went.one' : 'went.many', { n, place: t('block.' + id) }) });
  };

  function go(index, { atOnce = false, asked = false } = {}) {
    halt();
    hand = null;
    dive.end(false);
    glide.stop();
    ending = counting = null;
    led = true;
    marked.fill(0);
    tour.index = index;
    if (!cancelAhead) cancelAhead = wait(lookAhead, AHEAD);
    const stop = stops[index], before = stops[index - 1], p = plan();
    const legs = stop.legs ? stop.legs(p) : [];
    const still = atOnce || (calm() && !asked) || !legs.length;
    shot = still || stop.id !== 'pixel' ? 'letter' : 'dot';
    if (still) return arrive(stop, { played: false });
    // The machine starts from where the stop before left it, wherever the reader has taken it since.
    arrived = 0;
    const play = () => {
      if (transport.playing) transport.pause();
      playing = { stop, legs, met: false };
      tour.busy = true;
      cancelWait = wait(() => { cancelWait = null; if (shot === 'dot') pullBack(p); runLeg(); }, FLIGHT + (shot === 'dot' ? HOLD : 0));
      told();
    };
    if (before) return settle(before, play);
    rewind();
    play();
  }

  // ── the stops ─────────────────────────────────────────────────────────────────────────────────
  const vars = (p) => ({
    key: keyName(p.code), code: p.code, row: p.row + 1, bits: digits(p.code, 8), index: minus(p.sum), from: p.from, to: p.to,
    gates: grouped(netlist.nGates), instr: grouped(p.instr), cycles: grouped(p.cycles),
  });
  const operandsIn = () => word(probes.a) === plan().code && (word(probes.b) | 0) === plan().b;
  /** The carries that have arrived: the unbroken run of the key's ones above the bit where it starts.
      A carry stays marked for as long as it stays 1. (The engine's own mark of a wire can go out for a few
      gate delays when, for that instant, another input would give the same 1. The carry itself does not fall.) */
  const marked = new Uint8Array(probes.carry.length);
  const ripple = (p) => {
    probes.carry.forEach((net, bit) => { marked[bit] = val[net] && (marked[bit] || rt.accent[net]) ? 1 : 0; });
    let end = p.from + 1;
    while (marked[end]) end++;
    return probes.carry.slice(p.from + 1, end);
  };
  /** Of the 32 columns the sheet shows; the carry that leaves the last one is not among them. */
  const upCarries = () => probes.carry.slice(0, 32).reduce((n, net) => n + val[net], 0);
  const sourceLine = (label, { labels, lines }) => {
    const line = lines.find((l) => l.addr === labels[label] && l.size);
    return line ? line.text.replace(/#.*/, '').trim() : '';
  };
  const dots = (byte) => digits(byte, 8).replace(/0/g, '\u00b7').replace(/1/g, '\u25a0');
  const dotsOf = (g) => {
    const nets = [];
    for (let y = g.y; y < g.y + g.h; y++) for (let x = g.x; x < g.x + g.w; x++) nets.push(probes.vram[((y << 4) | (x >> 3)) * 8 + 7 - (x & 7)]);
    return nets;
  };
  let insideAdder = null;
  /** The last bit the carry has reached; the key's own bit where it starts, before that and at every other stop. */
  const reached = () => (tour.active && stops[tour.index].id === 'carry' ? plan().from + Math.min(ripple(plan()).length, 31 - plan().from) : plan().from);
  /** Bits of the sum that are the key's number: the carry has passed them, and both inputs are the key's. */
  const finalSum = () => {
    const p = plan(), edge = reached(), is = (nets, word) => nets.every((net, bit) => (val[net] & 1) === ((word >>> bit) & 1));
    return edge > p.from && is(probes.a, p.code) && is(probes.b, p.b) ? Array.from(probes.sum).filter((net, bit) => bit <= edge && (val[net] & 1) === ((p.sum >>> bit) & 1)) : [];
  };
  /** The wires that gates of the adder drive. */
  const adderNets = () => (insideAdder ??= Array.from(netlist.gOut).filter((net, g) => /^adder/.test(netlist.blockList[netlist.gateBlock[g]].id)));
  const wholeWires = createWholeWires(netlist);
  const gateNow = () => gateState(netlist, val, carryGate(netlist, plan().from));
  const gatePins = (g) => [netlist.gOut[g], ...netlist.gIn.slice(netlist.gInStart[g], netlist.gInStart[g + 1])];
  // For the text version: the same words as the drawing's, and numbers the run ahead has found. The tests
  // compare them with the wires.
  const inSheet = (id, key, p) => t(`tour.sheet.${id}.${key}`, vars(p));
  const lineAt = (label, { labels, bytes }) => {
    const at = labels[label];
    return { at, line: (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0 };
  };
  const operands = (p) => [[inSheet('adder', 'a', p), inFours(p.a)], [inSheet('adder', 'b', p), inFours(p.b)]];
  /** The 32 bits of the line that is fetched. */
  const fetched = () => lineAt('tour_index', trace.program).line;
  const strobe = () => word(probes.wstb) !== 0;
  /** The row of the letter and its address stand on the wires to the screen. */
  const rowIsOut = (p) => word(probes.addr) === p.address && (word(probes.wl) & 255) === p.rows[p.row];
  // The latch of the stop "A bit is remembered": what it keeps, and the two wires that select it.
  const latchOf = (p) => {
    const kept = probes.vram[(p.address - 0x20000) * 8 + p.bit], inputs = (net) => Array.from(gatePins(netlist.driver[net])).slice(1);
    const near = inputs(kept).flatMap((net) => (netlist.driver[net] >= 0 ? inputs(net) : [])), of = (pin) => near.find((net) => netlist.pins[pin].includes(net));
    return { kept, row: of('vram.row'), column: of('vram.column') };
  };
  /** The words for it are those of the moment: it cannot hear yet, it hears, it keeps. */
  const latchWords = (p) => {
    const { kept, row, column } = latchOf(p);
    return val[row] && val[column] ? 'latchOpen' : val[kept] ? 'latch' : 'latchWait';
  };

  // at(plan): the moment the stop holds. until(): a last condition on the wires, inside a phase.
  // legs(plan): how the machine runs there. place(plan): what the camera frames and what stays lit.
  // The key's bits are amber wherever they are. white(plan): but inside the adder only the number itself is, and the sum,
  // and these wires; what the key makes the adder do is white there, or the carry could not be seen.
  // sheet(): the large sheet it is shown on, if any (sheet.js); it gives the place then.
  // text(plan, program): the stop's facts and its sheet for the text version, from the run ahead.
  // live: its facts are read while it plays; elsewhere they stay blank until its moment has come.
  // drawn(): on a small phone the card leaves out the numbers that its words or the sheet show already, until the reader steps by hand.
  const drawn = () => places.tight() && !stepped();
  const stops = [
    {
      id: 'switch', note: 'switch', live: true, place: () => places.switch(),
      at: () => moment(0, 1),
      legs: () => [{ to: moment(0, 1), speed: SLOW }],
      text: (p) => [[t('tour.fact.port'), digits(p.code, 8)]],
      facts: () => (drawn() ? [] : [[t('tour.fact.port'), digits(word(probes.kbd), 8)]]),
    },
    {
      id: 'read', sheet: () => 'line',
      at: (p) => moment(p.read, 3),
      legs: (p) => [{ to: moment(p.read), speed: PHASE, rate: 24 }, { to: moment(p.read, 3), speed: SLOW }],
      text: (p, program) => [[t('tour.fact.source'), sourceLine('tour_read', program)], [t('tour.fact.word'), inFours(lineAt('tour_read', program).line)]],
      facts: () => [], // the sheet shows the line and its bits
    },
    {
      id: 'load', sheet: () => 'load', names: ['x10'],
      at: (p) => moment(p.read + 2, 3),
      legs: (p) => [{ to: moment(p.read + 2), speed: PHASE, rate: 12 }, { to: moment(p.read + 2, 3), speed: SLOW }],
      text: (p) => [[t('tour.fact.a0'), `${digits(p.code, 8)} = ${p.code}`]],
      facts: () => drawn() ? [] : [[t('tour.fact.a0'), `${digits(word(probes.reg[10]), 8)} = ${word(probes.reg[10])}`]],
    },
    {
      // Fetch and decode, played on the wires: the address goes out, the line comes back, the instruction
      // register takes it, and the register it names answers. Held when a0 has answered: the address, the
      // line and the key are all still on their wires then.
      id: 'fetch', note: 'fetch', sheet: () => 'fetch',
      at: (p) => moment(p.index, 3),
      legs: (p) => [
        // The line's address is on the wires at the end of the cycle before; memory answers a few gate delays later.
        { to: moment(p.index - 1, 2), speed: PHASE, rate: 40 }, { to: moment(p.index - 1, 3), speed: DELAY, rate: 6, until: () => word(probes.rdata) === fetched() },
        { to: moment(p.index, 2), speed: SLOW, rate: 120 }, { to: moment(p.index, 3), speed: DELAY, rate: 18 },
      ],
      // The same 32 bits, cut where the fields are: 12, 5, 3, 5, 7. In the drawing they are on the sheet.
      text: (p, program) => {
        const { at, line } = lineAt('tour_index', program), means = { number: minus(line >> 20), read: REG_NAMES[(line >>> 15) & 31], answerTo: REG_NAMES[(line >>> 7) & 31] };
        return [[t('tour.fact.address'), address(at)], [t('tour.fact.answer'), inFours(line)], [t('tour.fact.instr'), disasm(line, at)], ...FIELDS.map(([field, hi, lo]) => [
          t('tour.text.field', { name: inSheet('fetch', field, p), hi, lo }), digits((line >>> lo) & (2 ** (hi - lo + 1) - 1), hi - lo + 1) + (means[field] ? ` = ${means[field]}` : ''),
        ]), [inSheet('fetch', 'a0', p), inFours(p.code)]];
      },
      facts: () => drawn() ? [] : [[t('tour.fact.address'), address(word(probes.addr))], [t('tour.fact.instr'), disasm(gm.ir, gm.pc)]],
    },
    {
      // Held when both numbers have just reached the adder: it has not begun.
      id: 'add', sheet: () => 'adder', names: [], white: () => [],
      at: (p) => moment(p.index + 1), until: operandsIn,
      legs: (p) => [{ to: moment(p.index + 1), speed: SLOW, rate: 120 }, { to: moment(p.index + 1, 1), speed: DELAY, rate: 6, until: operandsIn }],
      text: (p) => [[t('tour.fact.a'), p.a], [t('tour.fact.b'), minus(p.b)], ...operands(p)],
      // Of the sum the card speaks only when the reader steps on by hand: what stands there before is another one's.
      facts: () => drawn() ? [] : [[t('tour.fact.a'), word(probes.a)], [t('tour.fact.b'), minus(word(probes.b) | 0)], ...(stepped() ? [[t('tour.fact.sum'), minus(word(probes.sum) | 0)]] : [])],
    },
    {
      // The same phase goes on, gate by gate. The sum is wrong on the way, and the card shows that.
      id: 'carry', sheet: () => 'adder', names: [], live: true, again: true, words: (p) => (p.travels ? 'carry' : 'carryUp'),
      white: () => [], // the carries are the key's doing, not its bits: they are white
      at: (p) => moment(p.index + 1, 1),
      // Slowly through the columns whose gates are shown, then on along the sum. The gates do not follow it: at that
      // pace every point under them would flash eleven times a second.
      legs: (p) => {
        const seen = sheets.gates();
        return [...(seen ? [{ to: moment(p.index + 1, 1), speed: DELAY, rate: READABLE, until: () => ripple(p).length >= seen.n || now() >= moment(p.index + 1, 1) }] : []), { to: moment(p.index + 1, 1), speed: DELAY, rate: seen ? 15 : 11 }];
      },
      text: (p) => {
        const up = carriesOf(p.a, p.b).slice(0, 32), row = up.reduce((n, one, bit) => n | (one << bit), 0);
        return [[t('tour.fact.sum'), minus(p.sum)], [t('tour.fact.settled'), up.reduce((n, one) => n + one, 0)],
          [inSheet('adder', 'carry', p), inFours(row)], ...operands(p), [t('tour.text.sum'), inFours(p.sum)]];
      },
      facts: () => [[t('tour.fact.sum'), minus(word(probes.sum) | 0)], [t('tour.fact.settled'), String(upCarries())]].slice(0, leastWindow(app && app.camera) && !stepped() ? 0 : cutTo('carry') === 'short' ? 1 : 2), // the sheet has the other
    },
    {
      id: 'gate', names: [], place: (p) => places.gate(carryGate(netlist, p.from)), white: (p) => gatePins(carryGate(netlist, p.from)),
      at: (p) => moment(p.index + 1, 1),
      text: () => [[t('tour.fact.inputs'), '1  1'], [t('tour.fact.output'), 0], [t('tour.fact.gates'), grouped(netlist.nGates)]],
      facts: () => {
        if (cutTo('gate') !== 'body') return []; // the drawing has them at its pins
        const g = gateNow();
        return [[t('tour.fact.inputs'), g.inputs.join('  ')], [t('tour.fact.output'), g.out], [t('tour.fact.gates'), grouped(netlist.nGates)]];
      },
    },
    {
      id: 'transistor', note: 'transistor', place: (p) => places.transistor(carryGate(netlist, p.from)), white: (p) => gatePins(carryGate(netlist, p.from)),
      at: (p) => moment(p.index + 1, 1),
      text: () => [[t('tour.fact.inputs'), '1  1'], [t('tour.fact.output'), 0]],
      facts: () => {
        if (places.tight()) return []; // the drawing has them at its pins, and the legend what the note says: the room is for the drawing
        const g = gateNow();
        return [[t('tour.fact.inputs'), g.inputs.join('  ')], [t('tour.fact.output'), g.out]];
      },
    },
    {
      // Held when the write signal has just risen and the latch has not heard it yet.
      id: 'store', sheet: () => 'store',
      at: (p) => moment(p.store + 2, 2), until: strobe,
      legs: (p) => [
        { to: moment(p.store), speed: CYCLE, fit: true }, { to: moment(p.store + 2), speed: PHASE, rate: 12 },
        { to: moment(p.store + 2, 2), speed: SLOW }, { to: moment(p.store + 2, 3), speed: DELAY, rate: 5, until: strobe },
      ],
      text: (p) => [[t('tour.fact.address'), address(p.address)], [t('tour.text.row', { n: p.row + 1 }), digits(p.rows[p.row], 8)]],
      facts: (p) => drawn() ? [] : [[t('tour.fact.address'), address(word(probes.addr))], [t('tour.fact.row', { n: p.row + 1 }), rowIsOut(p) ? dots(word(probes.wl) & 255) : now() < moment(p.store + 3) ? notYet() : t('tour.fact.written')]],
    },
    {
      id: 'latch', live: true, words: (p, now) => (now ? latchWords(p) : 'latch'), place: (p) => places.latch(p.x, p.y),
      at: (p) => moment(p.store + 3),
      legs: (p) => [{ to: moment(p.store + 3), speed: DELAY, rate: 5 }],
      text: () => [[t('tour.fact.holds'), 1]],
      facts: (p) => drawn() ? [] : [[t('tour.fact.holds'), val[probes.vram[(p.address - 0x20000) * 8 + p.bit]]]],
    },
    {
      id: 'pixel', place: (p) => (shot === 'dot' ? places.dot(p.x, p.y) : shot === 'letter' ? places.letter(p.glyph) : places.last(p.glyph)),
      at: (p) => moment(p.end),
      legs: (p) => [{ to: moment(p.end), speed: CYCLE, rate: LETTER }],
      text: (p) => [[t('tour.fact.instructions'), grouped(p.instr)], [t('tour.fact.cycles'), grouped(p.cycles)], [t('tour.text.letter'), p.rows.map((row) => digits(row, 8)).join(', ')]],
      facts: () => [], // the count stands beside the letter
    },
  ];
  const sheetOf = (stop) => (stop && stop.sheet && stop.sheet()) || null;
  const placeOf = (stop) => (sheetOf(stop) ? sheet(sheetOf(stop)) : stop.place(plan()));
  /** Which words of a stop fit its card: all of them; fewer at the carry in a low window, or on a slim phone; the fewest where the window is lower or narrower still (`short`, and `least` in the least window, places.js). */
  const cutTo = (id) => {
    const cam = app && app.camera, few = leastWindow(cam), tiny = !!cam && (cam.h < 340 || (cam.w < 340 && /^carry/.test(id)) || (cam.w < 500 && (cam.h < 600 || (id === 'transistor' && places.tight())))), cuts = few ? ['least', 'short'] : tiny ? ['short'] : cam && (cam.h < T.size.low || (cam.w < 380 && cam.h >= 720 && cam.h < 820)) ? ['mid'] : []; // from 720 px the time bar stands under it
    return cuts.find((cut) => `tour.${id}.${cut}` in TOUR_TEXT.en) || 'body';
  };
  const wordsOf = (stop, p, part, now = false) => { const id = stop.words && part === 'body' ? stop.words(p, now) : stop.id; return t(`tour.${id}.${now && part === 'body' ? cutTo(id) : part}`, vars(p)); };
  /** The facts as the card may show them: the wires in every step that can be read; and faster than that a number that
      changes says so, and is written when it has stood for a moment. So it is never behind the drawing. */
  const faces = new Map(); // label -> { value, at }
  const clock = options.now || (() => performance.now());
  let changing = false;
  const readable = () => !transport.playing || !!(playing && playing.legs[0] && playing.legs[0].speed === DELAY && playing.legs[0].rate <= READABLE);
  const inPace = (rows) => {
    const all = readable(), now = clock();
    changing = false;
    return rows.map(([label, value, ...more]) => {
      let k = faces.get(label);
      if (!k || all) faces.set(label, (k = { value, at: -Infinity }));
      else if (k.value !== value) Object.assign(k, { value, at: now });
      if (now - k.at >= SETTLED) return [label, value, ...more];
      changing = true;
      return [label, t('tour.fact.changing'), ...more];
    });
  };
  // The shell reads title, body, note, facts, target and focus afresh: they follow language and state.
  const shown = stops.map((stop) => ({
    id: stop.id,
    title: () => wordsOf(stop, plan(), stop.id === 'carry' && cutTo('carry') === 'short' ? 'shortTitle' : 'title'),
    body: () => wordsOf(stop, plan(), 'body', true),
    note: () => [stepped() && handWords(), stop.id === 'switch' && cutTo('switch') === 'body' && t('tour.replay'), stops[followsAt] === stop && t('tour.follows', vars(plan())), stop.note && !(stop.id === 'transistor' && places.tight()) && !(stop.id === 'fetch' && leastWindow(app && app.camera)) && t(`tour.${stop.note}.note`), stops[hintAt] === stop && t('tour.typing')].filter(Boolean).join(' '),
    facts: () => inPace(stop.facts(plan())),
    /** "Watch again": plays the stop once more, also with less motion, because it was asked for. */
    get again() { return stop.again && !tour.busy ? () => go(stops.indexOf(stop), { asked: true }) : null; },
    target: () => placeOf(stop).target,
    focus: () => placeOf(stop).focus,
  }));

  // ── the last key ──────────────────────────────────────────────────────────────────────────────
  rt.on(() => {
    if (latest && latest.program !== rt.program) {
      latest = null;
      dive.end(false);
    }
    if (tour.active && trace.program !== rt.program) {
      tour.index = 0;
      return leave(); // another program is in the machine: this key is gone
    }
    if (tour.active || rt.keySnapshot === seen) return;
    seen = rt.keySnapshot;
    const seat = seen && scoutKey(rt.program, rt.mem, seen);
    if (!seat) return;
    const fresh = freshKey(rt.program, seen.code), plan = scoutKey(rt.program, rt.mem, fresh);
    latest = { plan, seat, snapshot: seen, fresh, program: rt.program, again: !!seen.typed || seen.arch.vram.some((byte, i) => byte !== fresh.arch.vram[i]) };
    told();
  });

  const tour = {
    active: false,
    index: 0,
    stops: shown,
    busy: false,
    get ended() { return tour.finished && ending === 'done'; },
    /** The count as words, once it stands; '' before that. It is only in the drawing: for the shell to say. */
    get counted() { return tour.ended ? t('tour.mark.count', { n: grouped(count.n) }) : ''; },
    /** The letter in its frame and the count on its ground, in window pixels, as they were last painted; null before the end. */
    get picture() { return tour.ended ? painted : null; },
    get finished() { return tour.active && !tour.busy && tour.index === stops.length - 1; },
    get offer() {
      if (tour.active || !latest) return null;
      const v = vars(latest.seat); // the reader's own press, not the replay: the ticks are those of their run
      return { title: t('tour.offer.title', v), body: t('tour.offer.body', v), action: () => tour.start() };
    },
    start() { begin(0); },
    resume() { begin(tour.index); },
    next() {
      if (!tour.active) return;
      if (cancelRest && ending !== 'done') return void presses++; // on its way at full speed already
      if (tour.busy) return arrive(stops[tour.index]);
      if (tour.index === stops.length - 1) return ending === 'done' ? tour.exit() : endNow();
      go(tour.index + 1);
    },
    prev() {
      presses = 0;
      if (tour.active && tour.index > 0) go(tour.index - 1, { atOnce: true });
    },
    exit() {
      if (!tour.active) return;
      if (tour.index === stops.length - 1 && !tour.busy) tour.index = 0; // finished: it starts afresh
      halt();
      if (trace.again) giveBack();
      else rt.keySnapshot = trace.snapshot; // their own press: it may have met the waiting loop a few ticks sooner or later than the tour's
      // A stop is no place to be left at: one bare row, or two gates. The whole machine is, with its names on it.
      const whole = app && app.camera.viewOf(places.home, WHOLE_PAD);
      if (whole && !near(app.camera, whole)) app.flyTo(places.home, { pad: WHOLE_PAD });
      leave();
      transport.setSpeed(transport.speeds.length - 1);
      transport.play();
    },
    recenter() {
      if (app && tour.active) app.flyTo(shot === 'whole' ? lastView : shown[tour.index].target());
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    opened(shell) { app = shell; },
    /** Keys during the tour. True: taken. Letters are not for the machine now; the card says so once. */
    onKey(event) {
      if (!tour.active || event.type === 'keyup' || event.shiftKey && event.key.startsWith('Arrow')) return false;
      const turn = TURNS[event.key];
      if (turn) {
        if (!event.repeat) tour[turn]();
        return true;
      }
      if (event.key.length !== 1 && event.key !== 'Backspace') return false;
      if (event.altKey || event.ctrlKey || event.metaKey) return false;
      if (tour.finished) { // "Press another key": this one is for the machine again
        tour.exit();
        return false;
      }
      if (hintAt < 0) {
        hintAt = tour.index;
        told();
      }
      return true;
    },
    keyPressed() { told(); },
    /** Every stop as { title, body, note, facts: [[label, value], ...] }, all of them plain strings, for the
        key of the tour or the last one that was typed; for the letter a when there is none. */
    textVersion() {
      const own = tour.active ? trace : latest, program = own ? own.program : home;
      const p = own ? own.plan : sampled || (sampled = samplePlan(home, SAMPLE_KEY));
      if (!p) return [];
      return stops.map((stop) => {
        const notes = [];
        if (stop.id === 'switch') notes.push(own ? t('tour.replay') : t('tour.textVersion.sample', vars(p)));
        if (stop.note) notes.push(t(`tour.${stop.note}.note`));
        if (stop.id === 'pixel') notes.push(t('tour.textVersion.count', vars(p)));
        return { title: wordsOf(stop, p, 'title'), body: wordsOf(stop, p, 'body'), note: notes.join(' '), facts: stop.text(p, program).map(([label, value]) => [label, String(value)]) };
      });
    },
    draw,
    paced: true,
    clear: wholeWires.clear,
    get diving() { return dive.state; },
    /** The line at the bottom of the dive, for the live region: '' unless the wires say that this transistor keeps a dot lit. */
    get holding() { return dive.holds() ? t('tour.mark.holds', vars(dive.plan)) : ''; },
    dive: (at) => dive.start(at),
    surface: () => dive.end(true),
    nearest: createNearest({
      netlist, places, plan: () => (tour.active || dive.state ? null : own()), shell: () => app,
      about: (id, p) => { const index = stops.findIndex((stop) => stop.id === id); return { index, title: wordsOf(stops[index], p, 'title'), key: keyName(p.code), go: () => begin(index, { say: false }) }; },
    }),
    pick(x, y, s) {
      const id = tour.active && paper.fade > 0.5 && sheetOf(stops[tour.index]);
      return id && id === paper.id ? sheets.at(id, x, y, s) : undefined;
    },
    amberInto(mask) {
      mask.set(rt.accent);
      const stop = tour.active && stops[tour.index];
      if (!stop || !stop.white) return;
      const mine = new Set([...finalSum(), ...stop.white(plan())]);
      for (const net of adderNets()) if (!mine.has(net)) mask[net] = 0;
    },
  };

  function leave() {
    presses = 0;
    if (cancelAhead) cancelAhead();
    cancelAhead = null;
    if (cancelWait) cancelWait();
    if (cancelRest) cancelRest();
    if (cancelEnd) cancelEnd();
    cancelEnd = cancelRest = cancelWait = playing = ending = counting = null;
    glide.stop();
    tour.active = tour.busy = count.on = false;
    sim.onChange = heard;
    seen = rt.keySnapshot;
    rt.key(0); // the cap comes up, if it was still down
    told();
  }
  /** While the reader is at one stop, the wires of the parts that the next ones light are collected, a slice at a time and in no frame's
      own time, so that no step has to wait for them. The scale: the least on the way there. */
  let cancelAhead = null;
  function lookAhead() {
    cancelAhead = null;
    if (!app) return;
    const scale = (i) => app.camera.viewOf(placeOf(stops[Math.max(0, i)]).target).s;
    for (let i = tour.index; i < stops.length; i++) {
      const { focus } = placeOf(stops[i]);
      if (focus && !wholeWires.ahead([].concat(focus), Math.min(scale(i - 1), scale(i)))) return void (cancelAhead = wait(lookAhead, AHEAD));
    }
  }
  function begin(index, { say = true } = {}) {
    if (!latest) return;
    presses = 0;
    // The same key as before goes on where it was; a new key is followed from the same stop.
    const other = !trace || trace.snapshot !== latest.snapshot;
    followsAt = say && trace && other && index > 0 ? index : -1;
    if (other) {
      trace = { ...latest, origin: -1, own: null, end: moment(latest.plan.end) };
      Object.assign(count, { n: 0, upTo: -1, log: [] });
      proofs = {};
      rests = null;
    }
    tour.active = true;
    sim.onChange = listen;
    if (other) wait(() => places.columns(0, 1), 0); // the adder's cells are measured once: in a task of its own, before they are shown
    go(index, { atOnce: index > 0 });
  }

  // ── the letter, and the way back up ───────────────────────────────────────────────────────────
  // The last stop begins on the one lit dot. While the machine writes the other rows the camera goes slowly
  // back to the letter. The letter stays large for a moment; then the camera goes back a little further, and
  // meanwhile the count of gate switchings under it runs up to what it is. Every number on the way is what the
  // count really was, at the end of one clock cycle after the other. A reader who takes the camera keeps it.
  const lastView = () => places.last(plan().glyph).target; // read afresh whenever the shell needs it: the card grows at the end
  const letterView = () => places.letter(plan().glyph).target;
  function pullBack(p) {
    const cam = app && app.camera, { target, box } = places.dot(p.x, p.y);
    if (!cam || !near(cam, cam.viewOf(target))) { led = false; shot = 'letter'; return; }
    glide.start({
      to: () => cam.viewOf(letterView()), about: middleOf(box), ms: ((p.end - p.store - 3) / LETTER) * 1000,
      done(arrived) {
        led = arrived;
        if (arrived) showLetter(); else shot = 'letter';
        if (!tour.busy) stayAWhile();
      },
    });
  }
  function showLetter() {
    shot = 'letter';
    if (app && led) app.flyTo(letterView);
  }
  /** The number to show now, or -1: not yet. */
  function tally() {
    if (ending === 'done') return count.n;
    if (!counting) return -1;
    let c = Math.floor(counting.f * plan().end);
    while (c > 0 && count.log[c] === undefined) c--;
    return count.log[c] || 0;
  }
  function stayAWhile() {
    if (!tour.active || ending) return;
    ending = 'wait';
    cancelEnd = wait(goOut, LARGE);
  }
  function goOut() {
    cancelEnd = null;
    const cam = app && app.camera, { target, box } = places.letter(plan().glyph);
    // Without the camera (the reader has it, or prefers less motion) the number is simply there.
    const mine = !cam || (led && near(cam, cam.viewOf(target)));
    if (!cam || !mine || calm()) return endNow(mine);
    shot = 'whole';
    ending = 'count';
    // The machine goes on meanwhile: after its first letter the program wipes its greeting, dot by dot.
    const p = plan(), rest = p.quiet - p.end;
    if (rest > 0) rt.playUntil(() => now() >= moment(p.quiet), CYCLE, rest / (BACK_OUT * WIPED / 1000));
    counting = { t0: -1, f: 0 };
    glide.start({ to: () => cam.viewOf(lastView()), about: { x: box.x, y: box.y + box.h }, ms: BACK_OUT, done: (arrived) => endNow(arrived) });
    told();
  }
  /** To where the program waits for the next key, a slice at a time. */
  function runOut() {
    cancelRest = null;
    if (rt.mode === 'fast') return; // the reader has set it running
    if (transport.playing) transport.pause();
    if (!establish(moment(plan().quiet), { ms: slice })) cancelRest = wait(runOut, 0);
  }
  function runCount(now) {
    if (counting.t0 < 0) counting.t0 = now;
    const f = Math.min(1, (Math.floor((now - counting.t0) / COUNTED) * COUNTED) / BACK_OUT);
    counting.f = 1 - (1 - f) ** 2;
  }
  /** The end, at once. mine: the camera goes, or is, there too. */
  function endNow(mine = led) {
    if (cancelEnd) cancelEnd();
    cancelEnd = counting = rt.stopWhen = null;
    glide.stop();
    ending = 'done';
    runOut();
    if (mine) {
      shot = 'whole';
      if (app) app.flyTo(lastView);
    }
    told();
  }

  /** Between the gates and the far view the scene shows gates; there each latch that holds a 1 of the key is a
      lit dot of the tour's. */
  function lamps(ctx, cam, p) {
    const lamp = Math.min(1, Math.max(0, (cam.s - 2.5) / 1.5)) * Math.min(1, Math.max(0, (14 - cam.s) / 6));
    if (lamp <= 0) return;
    ctx.globalAlpha = lamp;
    ctx.fillStyle = T.color.accent;
    const { box: g } = places.letter(p.glyph), unit = g.w / p.glyph.w, inset = unit * 0.16;
    dotsOf(p.glyph).forEach((net, i) => {
      if (!(val[net] & rt.accent[net])) return;
      const o = cam.worldToScreen(g.x + (i % p.glyph.w) * unit + inset, g.y + Math.floor(i / p.glyph.w) * unit + inset), side = (unit - 2 * inset) * cam.s;
      ctx.fillRect(o.x, o.y, side, side);
    });
    ctx.globalAlpha = 1;
  }

  /** The bit that is written beside a wire, and whether it is the key's. While the machine plays, no new one before the last has
      stood for STOOD: digits that go with the wires would flash. When it stands, or is stepped, it is what the wire is, at once. */
  const written = new Map(); // place -> { net, value, key, at }
  function writes(place, net, now) {
    const value = val[net] & 1, key = !!(value && rt.accent[net]), k = written.get(place);
    if (k && k.net === net && transport.playing && (now - k.at < STOOD || (k.value === value && k.key === key))) return k;
    const next = { net, value, key, at: k && k.value === value && k.key === key ? k.at : now };
    written.set(place, next);
    return next;
  }

  /** The two wires that select the latch, by name and with what they are now. */
  let nameAt = null; // { p, row, column }: the longest piece of each inside the lit part, [x, y] where it begins there
  function nameSelect(ctx, cam, now) {
    const p = plan(), { row, column } = latchOf(p), size = T.type.size[1], gap = T.space[1];
    if (!nameAt || nameAt.p !== p) {
      const { x, y, w, h } = places.latch(p.x, p.y).focus, { segs: g, segNet } = netlist, longest = { row: 0, column: 0 };
      nameAt = { p };
      for (let i = 0, j = 0; i < segNet.length; i++, j += 4) {
        const up = segNet[i] === column;
        if (!up && segNet[i] !== row) continue;
        const x1 = Math.max(x, Math.min(g[j], g[j + 2])), x2 = Math.min(x + w, Math.max(g[j], g[j + 2])), y1 = Math.max(y, Math.min(g[j + 1], g[j + 3])), y2 = Math.min(y + h, Math.max(g[j + 1], g[j + 3]));
        const which = up ? 'column' : 'row', far = up ? y2 - y1 + (y1 === y ? h : 0) : x2 - x1; // the column's name stands at the top, where it comes in
        if (x2 < x1 || y2 < y1 || far <= longest[which]) continue;
        longest[which] = far;
        nameAt[which] = [x1, y1];
      }
    }
    ctx.font = `${size}px ${T.type.sans}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const [which, net] of [['row', row], ['column', column]]) {
      if (!nameAt[which]) continue;
      const at = cam.worldToScreen(...nameAt[which]), up = which === 'column', bit = writes(which, net, now).value, words = t(`tour.mark.${which}`, { bit }), y = up ? at.y + size / 2 : at.y - gap;
      ctx.fillStyle = T.color.ground; // the drawing goes on behind the words
      ctx.globalAlpha = 0.85;
      ctx.fillRect(at.x + gap, y - size, ctx.measureText(words).width + gap, size + gap - 1);
      ctx.globalAlpha = 1;
      ctx.fillStyle = bit ? T.color.light : T.color.text2;
      ctx.fillText(words, at.x + gap * 1.5, y);
    }
  }

  /** What is on the wires of the gate, beside its terminals, as the switches have it at the next stop: A 1, B 1, Y 0.
      Each stands clear of its own wire, in the part that stays lit; from far away there is no room for them. */
  function nameWires(ctx, cam, now) {
    const g = carryGate(netlist, plan().from), { gX, gY, gRot, gIn, gInStart, gOut } = netlist, nets = [...gIn.slice(gInStart[g], gInStart[g + 1]), gOut[g]], n = nets.length - 1;
    const size = T.type.size[1], gap = T.space[1], ways = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    if (cam.s <= 14) return;
    ctx.globalAlpha = Math.min(1, (cam.s - 14) / 6);
    ctx.font = `${size}px ${T.type.mono}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    nets.forEach((net, k) => {
      const at = cam.worldToScreen(...gatePort(gX[g], gY[g], gRot[g], k, n)), [ox, oy] = ways[(gRot[g] + (k === n ? 0 : 2)) & 3]; // the way out of the gate
      const name = k === n ? 'Y ' : 'ABCD'[k] + ' ', { value: bit, key } = writes(name, net, now), half = ctx.measureText(name + bit).width / 2;
      const x = at.x + ox * (half + (k === n ? gap : gap / 2)) + Math.abs(oy) * (half + gap), y = at.y + oy * (size / 2 + gap) - (k === n ? Math.abs(ox) * (size / 2 + gap) : 0);
      ctx.fillStyle = T.color.text2;
      ctx.fillText(name, x - half, y);
      ctx.fillStyle = !bit ? T.color.text2 : key ? T.color.accent : T.color.light;
      ctx.fillText(bit, x - half + ctx.measureText(name).width, y);
    });
    ctx.globalAlpha = 1;
  }

  /** A frame and a name on the dot, then on the letter, for as long as the stop is shown. One ring
      opens around the finished letter; not with less motion. At the end the count stands under it, and stands still: large digits
      that travel would flash at every point they pass. */
  let painted = null;
  function markLetter(ctx, cam, viewport, frame) {
    const p = plan(), first = shot === 'dot' && cam.s > cam.viewOf(places.letter(p.glyph).target).s * 1.1;
    const { box } = first ? places.dot(p.x, p.y) : places.letter(p.glyph), at = cam.worldToScreen(box.x, box.y);
    const w = box.w * cam.s, h = box.h * cam.s, pad = T.space[1], size = T.type.size[2];
    const ring = (out) => {
      ctx.beginPath();
      ctx.roundRect(at.x - out, at.y - out, w + 2 * out, h + 2 * out, T.radius[0] + out / 2);
      ctx.stroke();
    };
    lamps(ctx, cam, p);
    ctx.strokeStyle = T.color.accent;
    ctx.lineWidth = T.stroke.bold;
    ring(pad);
    ctx.textBaseline = 'alphabetic';
    const n = tally(), f0 = cam.free, { large } = countSize(cam), fontOf = (i) => (i ? `${large}px ${T.type.mono}` : `${size}px ${T.type.sans}`);
    const lines = [t(first ? 'tour.mark.dot' : n < 0 ? 'tour.mark.letter' : 'tour.mark.switched', vars(p)), ...(n < 0 ? [] : [grouped(n)])];
    // The number in even digits, so that it does not shake while it runs, with a narrow gap between its groups.
    const say = (line, i, put) => { ctx.font = fontOf(i); let far = 0; for (const part of i ? line.split('\u2009') : [line]) { if (put) put(part, far); far += ctx.measureText(part).width + large * 0.25; } return far - large * 0.25; };
    const wide = Math.max(...lines.map((line, i) => say(line, i))), tall = size + pad + (lines.length - 1) * (large + pad);
    const above = at.y - 2 * pad - tall, below = at.y + h + 2 * pad; // the name goes under the letter: the drawing's own names are above
    let y = first ? (above > f0.y ? above : below) : (below + tall < f0.y + f0.h ? below : above);
    // The count never leaves the free view while its letter is there, however little of it is left.
    if (n >= 0 && at.y < f0.y + f0.h && at.y + h > f0.y) y = Math.max(f0.y, Math.min(y, f0.y + f0.h - tall));
    const x = Math.max(f0.x + pad, Math.min(at.x, f0.x + f0.w - wide - pad));
    ctx.fillStyle = T.color.ground;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(x - pad, y, wide + 2 * pad, tall);
    const edge = pad + T.stroke.bold / 2;
    painted = { letter: { x: at.x - edge, y: at.y - edge, w: w + 2 * edge, h: h + 2 * edge }, count: { x: x - pad, y, w: wide + 2 * pad, h: tall } };
    ctx.globalAlpha = 1;
    lines.forEach((line, i) => { ctx.fillStyle = i ? T.color.accent : T.color.text; say(line, i, (part, far) => ctx.fillText(part, x + far, y + size + i * (large * 0.8 + 2 * pad))); }); // digits have no descent
    if (arrived < 0) arrived = frame.reduced ? 0 : frame.now;
    const f = arrived ? (frame.now - arrived) / PULSE : 1;
    if (f >= 1) { arrived = 0; return; }
    ctx.globalAlpha = (1 - f) * (1 - f);
    ring(pad + (1 - (1 - f) ** 3) * T.space[4]);
  }

  // The large sheets come and go with their stops.
  const paper = { id: null, fade: 0 };
  let named = null; // the register names the scene was asked to keep to
  let pinned = true; // does the name of the part stand at the top left? Not over the letter on a phone, at the end, nor under a large sheet, which has a title
  /** Does the machine play whole cycles or more, so that a wire can change more often than anybody can read? */
  const tooFast = () => transport.playing && ['cycle', 'fast'].includes(transport.speeds[transport.speedIndex].unit);
  function draw(ctx, cam, viewport, frame) {
    const stop = tour.active ? stops[tour.index] : null, want = sheetOf(stop);
    const step = frame.reduced ? 1 : (frame.dt * 1000) / T.motion.base;
    if (paper.id !== want && (paper.fade = Math.max(0, paper.fade - step)) === 0) paper.id = want;
    if (paper.id && paper.id === want) paper.fade = Math.min(1, paper.fade + step);
    if (paper.id && trace) {
      const v = vars(plan()), words = (k, more) => t(/^tooFast/.test(k) ? `tour.${k}` : `tour.sheet.${paper.id}.${k}`, more ? { ...v, ...more } : v), fast = tooFast() && !tour.busy;
      const edge = reached();
      ctx.save();
      sheets.draw(paper.id, ctx, cam, plan(), words, {
        fade: paper.fade, program: trace.program, line: fetched(),
        // Gate by gate is slow enough to read: exact in every picture. What a stop plays always has its digits.
        edge, fast, playing: transport.playing && (tour.busy || transport.speedIndex > 0), busy: tour.busy, dt: frame.dt,
      });
      ctx.restore();
    }
    const names = (stop && stop.names) || null;
    if (scene.nameOnly && names !== named) scene.nameOnly((named = names));
    const pin = !paper.id && !want && !(stop && stop.id === 'pixel' && cam.w < 500) && !(stop && stop.id === 'transistor' && places.nameless());
    if (scene.pinName && pin !== pinned) scene.pinName((pinned = pin));
    if (stop && stop.id === 'latch' && cam.s > T.lod.gates) nameSelect(ctx, cam, frame.now);
    if (stop && stop.id === 'gate' && trace) nameWires(ctx, cam, frame.now);
    if (stop && stop.id === 'pixel') {
      markLetter(ctx, cam, viewport, frame);
      if (counting) runCount(frame.now);
    }
    if (dive.state) {
      lamps(ctx, cam, dive.plan);
      dive.draw(ctx, cam, frame);
      dive.step();
    }
    glide.step(frame.now);
    if (glide.active || dive.state === 'down' || counting || arrived || changing || paper.id !== want || (want && paper.fade < 1)) told();
  }

  // ── for tools/verify ──────────────────────────────────────────────────────────────────────────
  // Eleven claims, as the verifier wants them, but not one for each stop. Fetch and decode are both read at
  // the stop that shows them. The sum is read where the carry has arrived: before that it is not there yet.
  const CLAIMS = Object.entries({ switch: 'keyboard', load: 'register', fetch: 'fetch', decode: 'decode', add: 'execute', carry: 'adder', gate: 'gate', transistor: 'transistors', store: 'store', latch: 'latch', pixel: 'pixel' })
    .map(([id, kind]) => ({ id, kind, at: { add: 'carry', decode: 'fetch' }[id] || id }));
  let claim = 0;
  const here = () => tour.active && stops[tour.index].id;
  tour.verify = {
    stops: CLAIMS.map(({ id, kind }) => ({ id, kind })),
    read() {
      if (!tour.active) {
        // The opening: the key is on the port while the finger holds it.
        const code = word(probes.kbd);
        return latest && code ? { id: 'switch', proof: { code } } : null;
      }
      if (CLAIMS[claim].at !== here()) claim = CLAIMS.findIndex((c) => c.at === here());
      if (claim < 0) { // a stop without a claim of its own says where the machine is
        claim = 0;
        return tour.busy ? null : { id: here(), proof: { pc: gm.pc, cycle: gm.cyc } };
      }
      const { id } = CLAIMS[claim];
      return tour.busy || !proofs[id] ? null : { id, proof: proofs[id] };
    },
    /** How many bits the key's carry has gone; 0 at other stops. */
    wave: () => (here() === 'carry' ? ripple(plan()).length : 0),
    /** The way of a reader in a hurry: Next, and Next again while a stop is still playing. */
    async next() {
      if (!tour.active) { tour.start(); claim = 0; }
      if (CLAIMS[claim].at !== here()) claim = Math.max(0, CLAIMS.findIndex((c) => c.at === here()));
      if (claim === CLAIMS.length - 1) return tour.exit();
      claim++;
      while (tour.active && (tour.busy || here() !== CLAIMS[claim].at)) {
        tour.next();
        while (cancelRest) await new Promise((done) => setTimeout(done, 0));
      }
      const frames = globalThis.requestAnimationFrame;
      if (!frames) return;
      do await new Promise((done) => frames(done)); while (app && app.camera.moving);
      await new Promise((done) => frames(done));
    },
  };
  return tour;
}
