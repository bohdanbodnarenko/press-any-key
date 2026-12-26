// The tour against the machine: at every stop, what the card says is read again from the wires.
//   node test/tour/tour.test.mjs [group]     groups: claims, moves, slices, waits, words, text, sheets, whole, camera (all by default)
import { strict as assert } from 'node:assert';
import { scoutKey } from '../../src/tour/scout.js';
import { machine, wires, BOOT, CARRIES_UP } from './kit.mjs';
import { getLang, setLang, STR } from '../../src/strings.js';
import { EXPLAIN_TEXT, explain } from '../../src/explain.js';
import { CLOCK_PERIOD } from '../../src/gatemachine.js';
import { Camera } from '../../src/ui/camera.js';
import { T } from '../../src/ui/tokens.js';

Object.assign(STR.en, EXPLAIN_TEXT.en);
Object.assign(STR.uk, EXPLAIN_TEXT.uk);
const SHEETS = ['read', 'load', 'fetch', 'add', 'carry', 'store']; // the stops written out large
const IDS = machine().tour.stops.map((stop) => stop.id), LAST = IDS.length - 1, AT = Object.fromEntries(IDS.map((id, i) => [id, i])); // no numbers of stops below
const only = process.argv[2];
const group = (name, fn) => { if (!only || only === name) { const t0 = performance.now(); console.log(`${name}: ${fn()} (${((performance.now() - t0) / 1000).toFixed(1)} s)`); } };
const v = (x) => (typeof x === 'function' ? x() : x);
const same = (a, b, what) => {
  for (const k of ['phase', 'elapsed', 'cyc', 'pc']) assert.equal(a[k], b[k], `${what}: ${k}`);
  for (const k of ['values', 'accent', 'ram']) assert.ok(Buffer.compare(a[k], b[k]) === 0, `${what}: ${k} differ`);
};

/** Reads the wires for one machine. */
function eyes({ rt, tour }) {
  const { gm, netlist: N, thread } = rt, { probes: p } = gm, val = rt.getVal(), shown = new Uint8Array(rt.accent.length);
  const bits = (arr, nets) => { let w = 0; for (let i = 0; i < nets.length; i++) w |= arr[nets[i]] << i; return w >>> 0; };
  const word = (nets) => bits(val, nets), amber = (nets) => bits(rt.accent, nets);
  const inside = (b, x, y) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  return {
    gm, N, p, val, word, amber, thread, tour, labels: rt.program.labels, sa: () => word(p.sa), held: () => rt.held,
    stop: () => tour.stops[tour.index],
    /** Amber wires or gate pins inside the part of the drawing the stop lights. */
    amberInFocus() {
      tour.amberInto(shown);
      for (let n = 0; n < shown.length; n++) assert.ok(!shown[n] || rt.accent[n], 'nothing is amber that is not the key\u2019s');
      // These stops write their wires out large themselves, over the drawing.
      if (SHEETS.includes(tour.stops[tour.index].id)) return new Set(shown.keys().filter((n) => shown[n]));
      const st = tour.stops[tour.index], f = v(st.focus) || v(st.target), boxes = Array.isArray(f) ? f : [f], found = new Set();
      for (let i = 0; i < N.segNet.length; i++) {
        if (!shown[N.segNet[i]]) continue;
        const [x0, y0, x1, y1] = N.segs.slice(4 * i, 4 * i + 4); // a wire that ends on the box is seen there too
        if (boxes.some((b) => inside(b, (x0 + x1) / 2, (y0 + y1) / 2) || inside(b, x0, y0) || inside(b, x1, y1))) found.add(N.segNet[i]);
      }
      for (let g = 0; g < N.nGates; g++) if (boxes.some((b) => inside(b, N.gX[g] + 2, N.gY[g] + 2))) {
        for (const net of [N.gOut[g], ...N.gIn.slice(N.gInStart[g], N.gInStart[g + 1])]) if (shown[net]) found.add(net);
      }
      return found;
    },
  };
}

/** The last card has lost it; the text version still says how many clock ticks the letter took. */
const ticksOf = (tour) => Object.fromEntries(tour.textVersion()[LAST].facts)['Clock ticks'];
const facts = (stop) => Object.fromEntries(stop.facts().map(([k, x]) => [k, String(x)]));

// What each card claims, checked on the wires. `s` carries what an earlier stop has shown.
const CLAIMS = {
  switch(e, code) {
    assert.equal(e.word(e.p.kbd), code, 'the eight wires hold the key');
    assert.equal(e.amber(e.p.kbd), 255, 'all eight are amber');
    assert.equal(e.held(), code, 'the cap is down');
    assert.equal(e.thread.key, null, 'before the program has read it');
    assert.ok(e.stop().body().includes(code.toString(2).padStart(8, '0')));
  },
  read(e, code) {
    assert.equal(e.thread.startPc, e.labels.tour_read);
    assert.equal(e.gm.ir, e.gm.view.getUint32(e.labels.tour_read, true), 'the instruction register holds the line');
    assert.equal(e.word(e.p.kbd), code);
    assert.equal(e.amber(e.p.kbd), 255);
  },
  load(e, code) {
    assert.equal(e.thread.startPc, e.labels.tour_read);
    assert.equal(e.sa(), 2);
    assert.equal(e.word(e.p.addr), 0x30000, 'the address points at the keyboard');
    for (const bus of [e.p.rdata, e.p.reg[10]]) { assert.equal(e.word(bus), code); assert.equal(e.amber(bus) & 255, 255); }
  },
  fetch(e, code) {
    assert.equal(e.gm.pc, e.labels.tour_index);
    assert.equal(e.word(e.p.addr), e.labels.tour_index);
    assert.equal(e.word(e.p.rdata), 0xfe050293, 'memory answers addi t0, a0, -32');
    assert.equal(e.gm.ir, 0xfe050293, 'and the instruction register has taken it');
    assert.equal(e.word(e.p.reg[10]), code);
    assert.equal(e.amber(e.p.reg[10]) & 255, 255);
    assert.equal((e.gm.ir >>> 15) & 31, 10);
    assert.equal(e.word(e.p.r1), code, 'a0 answers on the read port');
    assert.equal(e.amber(e.p.r1) & 255, 255);
    assert.notEqual(e.word(e.p.a), code, 'the adder has not taken it yet');
  },
  add(e, code, s) {
    assert.equal(e.word(e.p.a), code);
    assert.equal(e.word(e.p.b) | 0, -32);
    assert.equal(e.amber(e.p.a) & 255, 255);
    assert.equal(e.amber(e.p.b), 0);
    assert.deepEqual(Object.keys(facts(e.stop())), ['Input A', 'Input B'], 'no word of a sum that is not there');
    if (!s.travels) return;
    assert.notEqual(e.word(e.p.sum) | 0, code - 32, 'the answer is not there yet');
    assert.equal(e.p.carry.reduce((n, net) => n + e.val[net], 0), 0, 'no carry is up');
  },
  carry(e, code, s) {
    assert.equal(e.word(e.p.sum) | 0, code - 32);
    assert.equal(e.word(e.p.res) | 0, code - 32);
    assert.equal(typeof e.stop().again, 'function');
    const c = Array.from(e.p.carry, (n) => e.val[n]), m = Array.from(e.p.carry, (n) => e.thread.mask[n]);
    const from = c.indexOf(1) - 1, to = c.lastIndexOf(1) - 1;
    s.from = from;
    assert.equal(e.stop().body().includes('Watch it travel'), s.travels, 'the words fit the kind of carry');
    assert.ok(c.slice(from + 1).every(Boolean), 'one unbroken run of carries');
    assert.equal(e.val[e.p.a[from]] & e.val[e.p.b[from]], 1, 'it starts where both bits are 1');
    assert.ok(m.slice(from + 1).every(Boolean), 'and all of it depends on the key');
    const said = e.stop().body().match(/bit (\d+).*bit (\d+)/s).slice(1).map(Number);
    assert.deepEqual(said, [from, Math.min(to, 31)], 'the words name the same bits');
    assert.equal(facts(e.stop())['Columns with a carry'], String(c.slice(0, 32).filter(Boolean).length), 'as many as the sheet shows');
  },
  gate(e, code, s) {
    const box = v(e.stop().focus), { N } = e;
    const g = N.gX.findIndex((x, i) => x > box.x && x < box.x + box.w && N.gY[i] > box.y && N.gY[i] < box.y + box.h);
    const ins = [...N.gIn.slice(N.gInStart[g], N.gInStart[g + 1])];
    s.gate = g;
    assert.equal(N.gType[g], 1, 'a NAND');
    assert.ok(ins.includes(e.p.a[s.from]), 'one input is the key\u2019s own bit');
    assert.deepEqual(ins.map((n) => e.val[n]), [1, 1]);
    assert.equal(e.val[N.gOut[g]], 0);
    assert.equal(e.thread.mask[N.gOut[g]], 1);
    assert.ok(e.stop().body().includes(`bit ${s.from}.`));
  },
  transistor(e, code, s) {
    assert.equal(e.val[e.N.gOut[s.gate]], 0);
  },
  store(e, code, s) {
    assert.equal(e.thread.startPc, e.labels.tour_store);
    assert.equal(e.sa(), 2);
    assert.equal(e.gm.phaseIndex, 2);
    s.addr = e.word(e.p.addr);
    s.row = e.word(e.p.wl) & 255;
    assert.ok(s.addr >= 0x20000 && s.addr < 0x20400);
    assert.ok(s.row, 'a row with a dot in it');
    assert.equal(e.amber(e.p.wl) & 255, 255, 'the dots are the key\u2019s');
    assert.notEqual(e.word(e.p.wstb), 0, 'the write signal is up');
    s.bit = 31 - Math.clz32(s.row);
    s.pixel = e.p.vram[(s.addr - 0x20000) * 8 + s.bit];
    assert.equal(e.val[s.pixel], 0, 'the latch has not heard it');
  },
  latch(e, code, s) {
    const latch = e.N.latches.find((l) => l.q === s.pixel);
    assert.equal(e.val[s.pixel], 1);
    assert.equal(e.thread.mask[s.pixel], 1);
    assert.equal(latch.enables.map((n) => e.val[n]).reduce((a, b) => a + b), 1, 'exactly one select line is down');
    assert.equal(latch.enables.length, 2);
    assert.match(e.stop().body(), /One has just gone back to 0/);
  },
  pixel(e, code, s) {
    const lit = e.thread.events.filter((x) => x.type === 'pixel');
    for (const { x, y } of lit) {
      const net = e.p.vram[((y << 4) | (x >> 3)) * 8 + 7 - (x & 7)];
      assert.equal(e.val[net] & e.thread.mask[net], 1, `dot ${x},${y} is lit and amber`);
    }
    const stores = new Set(e.thread.events.filter((x) => x.type === 'memory' && x.region === 'vram' && x.pc === e.labels.tour_store).map((x) => x.address));
    assert.equal(stores.size, 8, 'all eight rows are written');
    assert.equal(ticksOf(e.tour).replace(/\u2009/g, ''), String(e.gm.cyc - s.startCycle), 'the clock agrees');
  },
};

function walk(m, code, what) {
  const { rt, tour } = m, e = eyes(m), s = { travels: m.travels }, seen = [];
  tour.offer.action();
  s.startCycle = rt.keySnapshot.arch.cyc; // the replay's own: every key on a machine just switched on
  for (let i = 0; i <= LAST; i++) {
    if (i) tour.next();
    const { id } = tour.stops[i];
    assert.equal(tour.busy, false);
    try { CLAIMS[id](e, code, s); } catch (error) { error.message = `${what}, ${id}: ${error.message}`; throw error; }
    if (e.amberInFocus().size === 0) assert.fail(`${what}, ${id}: nothing amber where the reader looks`);
    seen.push(wires(rt));
  }
  return seen;
}

group('claims', () => {
  let n = 0;
  const ticks = [];
  for (const source of [BOOT, CARRIES_UP]) {
    const m = machine({ source });
    m.frames(60);
    // Fresh offsets: the finger comes down at any point of the program's loop, also before the prompt is drawn.
    for (const [i, key] of ['a', 'K', '7', '~', '.', '_', 'K'].entries()) {
      m.frames(1 + i);
      m.rt.transport.tick(0.0004 * i);
      m.press(key);
      const code = key.charCodeAt(0);
      assert.ok(m.tour.offer.title.includes(key));
      const seen = walk(m, code, `key ${key}`);
      // Back from every stop: the same wires as on the way down.
      for (let k = LAST - 1; k >= 0; k--) { m.tour.prev(); assert.equal(m.tour.index, k); same(wires(m.rt), seen[k], `key ${key}, back to stop ${k}`); }
      assert.ok(m.rt.gm.time - m.rt.gm.rewindStart <= 2000 * CLOCK_PERIOD);
      m.tour.exit();
      m.frames(30);
      ticks.push(ticksOf(m.tour));
      n++;
    }
    // Space, as the very first key and as fast as a hand can be.
    const early = machine({ source });
    early.press(' ');
    early.frames(40);
    walk(early, 32, 'first key Space');
    n++;
  }
  return `${n} keys, ${IDS.length} stops each, and back; ticks ${ticks.join(' ')}`;
});

const bits = (arr, nets) => { let w = 0; for (let i = 0; i < nets.length; i++) w |= arr[nets[i]] << i; return w >>> 0; };
group('moves', () => {
  for (const source of [BOOT, CARRIES_UP]) {
    const quick = machine({ source });
    quick.frames(60);
    quick.press('K');
    const seen = walk(quick, 75, 'at once');
    quick.frames(1); // the end: the count stands
    assert.ok(quick.tour.ended);
    const total = quick.tour.counted;
    assert.match(total, /^\d{3}.\d{3} /);

    // Played as a reader sees it: the same moments, and each within a few seconds.
    const m = machine({ source, calm: false }), { rt, tour } = m;
    m.frames(60);
    m.press('K');
    tour.start();
    const secs = [];
    for (let i = 0; i <= LAST; i++) {
      if (i) tour.next();
      secs.push(m.playOut(480).toFixed(1));
      assert.equal(rt.transport.playing, false);
      same(wires(rt), seen[i], `played, stop ${i}`);
    }
    tour.next(); // to the end at once
    assert.equal(tour.counted, total, 'the count of switchings does not depend on how one travels');
    console.log('  seconds of play per stop:', secs.join(' '));

    // Next while a stop is playing brings its moment at once; and nothing the reader does to time breaks it.
    const pranks = [
      () => {}, () => m.frames(3), () => rt.transport.pause(), () => rt.transport.back('instr'), () => rt.transport.setSpeed(0),
      () => { rt.transport.setSpeed(5); m.frames(4); }, () => { rt.transport.pause(); rt.transport.step('delay'); },
      () => { rt.transport.setSpeed(3); m.frames(20); }, () => rt.key(66), () => { rt.toFast(); m.frames(2); rt.key(0); },
    ];
    for (let round = 0; round < pranks.length; round++) {
      tour.exit();
      m.frames(2);
      tour.resume();
      if (tour.busy) tour.next();
      while (tour.index) tour.prev();
      for (let i = 1; i <= LAST; i++) {
        tour.next();
        pranks[(round + i) % pranks.length]();
        if (tour.busy) tour.next();
        tour.next();
        if (tour.busy) tour.next();
        assert.ok(tour.index === i + 1 || i === LAST, `prank ${(round + i) % pranks.length} at stop ${i}: now at ${tour.index}`);
        if (!tour.active) { tour.resume(); if (tour.busy) tour.next(); while (tour.index < LAST) { tour.next(); if (tour.busy) tour.next(); } }
        tour.prev();
        assert.equal(tour.index, Math.min(i, LAST - 1));
        same(wires(rt), seen[tour.index], `prank ${(round + i) % pranks.length} at stop ${i}`);
      }
    }
    // A skip in the middle of the ripple.
    if (tour.active) tour.exit();
    tour.resume();
    if (tour.busy) tour.next();
    while (tour.index < AT.carry) { tour.next(); if (tour.busy) tour.next(); }
    while (tour.index > AT.add) tour.prev();
    tour.next();
    m.frames(20);
    assert.ok(tour.busy);
    tour.next();
    assert.equal(tour.index, AT.carry);
    assert.equal(tour.busy, false);
    same(wires(rt), seen[AT.carry], 'skipped ripple');
  }
  // The fetch is the machine's own: the question is on the wires first, then the answer, then the register
  // has it, and only then does a0 answer.
  {
    const r = machine({ calm: false }), when = {};
    r.frames(60);
    r.press('K');
    r.tour.start();
    while (r.tour.index < AT.fetch) { r.tour.next(); if (r.tour.busy && r.tour.index < AT.fetch) r.tour.next(); }
    const e = eyes(r), line = 0xfe050293, seen = { address: () => e.word(e.p.addr) === e.labels.tour_index, answer: () => e.word(e.p.rdata) === line, register: () => e.word(e.p.ir) === line, a0: () => e.word(e.p.r1) === 75 };
    for (let n = 0; r.tour.busy; n++) { r.frames(1); for (const [k, there] of Object.entries(seen)) { if (!there()) delete when[k]; else when[k] ??= n; } }
    const order = ['address', 'answer', 'register', 'a0'].map((k) => when[k]);
    assert.ok(order.every((n, i) => n >= 0 && (!i || n > order[i - 1])), `each in its own frame: ${order}`);
    console.log('  the fetch, frames until each is there:', order.join(' '));
  }
  // The carry front really climbs, bit after bit.
  const m = machine({ calm: false });
  m.frames(60);
  m.press('K');
  m.tour.start();
  while (m.tour.index < AT.carry) { m.tour.next(); if (m.tour.busy && m.tour.index < AT.carry) m.tour.next(); }
  const e = eyes(m), heights = [];
  while (m.tour.busy) {
    m.frames(1);
    const c = Array.from(e.p.carry, (n) => e.val[n]), top = c.lastIndexOf(1);
    if (heights.at(-1) !== top) heights.push(top);
  }
  assert.deepEqual(heights.slice(-25), Array.from({ length: 25 }, (_, i) => 8 + i), 'the top carry climbs through every bit');
  // One wave: at every frame of the ripple the carries drawn white are one unbroken run that begins just above
  // the starting bit, and each of them is a 1, and the run only grows. Amber stays with the key's own bits.
  for (const [key, from] of [['g', 5], ['K', 6], ['~', 5], ['_', 6], ['?', 5]]) {
    const r = machine({ calm: false }), shown = new Uint8Array(r.rt.accent.length), { carry, a } = r.rt.gm.probes, val = r.rt.getVal();
    r.frames(60);
    r.press(key);
    r.tour.start();
    while (r.tour.index < AT.carry) { r.tour.next(); if (r.tour.busy && r.tour.index < AT.carry) r.tour.next(); }
    for (let before = 0, n = 0; ; n++) {
      r.tour.amberInto(shown);
      assert.deepEqual(Array.from(a, (net) => shown[net]).join('').replace(/0*$/, ''), '1'.repeat(8), `${key}: the number is amber`);
      assert.ok(Array.from(carry).every((net) => !shown[net]), `${key}: the carries are white`);
      assert.ok(Array.from(r.rt.gm.probes.reg[10]).slice(0, 8).every((net) => shown[net]), `${key}: and the register that keeps it is amber`);
      const far = r.tour.verify.wave();
      if (!n) assert.equal(far, 0, `${key}: no carry before it starts`);
      for (let bit = from + 1; bit <= from + far; bit++) assert.equal(val[carry[bit]], 1, `${key}: the wave is ones, from bit ${from}`);
      assert.ok(far >= before, `${key}: it falls back from ${before} to ${far}`);
      before = far;
      if (!r.tour.busy) { assert.equal(before, 32 - from); break; }
      r.frames(1);
    }
  }
  // "Watch again" goes back to the start of the ripple and plays the same one, also with less motion.
  for (const calm of [false, true]) {
    const r = machine({ calm });
    r.frames(60);
    r.press('g');
    r.tour.start();
    while (r.tour.index < AT.carry || r.tour.busy) r.tour.next();
    const end = wires(r.rt), up = () => r.rt.gm.probes.carry.reduce((n, net) => n + r.rt.getVal()[net], 0), full = up();
    r.tour.stops[AT.carry].again();
    assert.ok(r.tour.busy);
    assert.equal(r.tour.stops[AT.carry].again, null, 'not twice at once');
    assert.equal(up(), 0, 'the carries are down again');
    assert.ok(r.tour.stops[AT.gate].facts().every(([, v]) => v !== undefined));
    const fronts = [];
    while (r.tour.busy) { r.frames(1); if (fronts.at(-1) !== up()) fronts.push(up()); }
    assert.equal(up(), full);
    assert.ok(fronts.length > 20, 'played, not jumped');
    same(wires(r.rt), end, 'watched again');
  }
  // Facts wait for their moment.
  const f = machine({ calm: false });
  f.frames(60);
  f.press('g');
  f.tour.start();
  for (let i = 0; i <= LAST; i++) {
    if (i) f.tour.next();
    // In every frame a number on the card is the one on the wires, or it says that it is changing, and no more than 2.5 times
    // a second. What can be read is never "changing", and nothing is "not yet" that the drawing shows.
    const st = f.tour.stops[i], { probes } = f.rt.gm, val = f.rt.getVal(), word = (nets) => bits(val, nets) | 0, log = new Map(), said = {};
    const minus = (n) => String(n).replace('-', '\u2212'), hex = (n) => '0x' + (n >>> 0).toString(16).padStart(5, '0');
    const true2 = { 'Eight wires': () => word(probes.kbd).toString(2).padStart(8, '0'), Address: () => hex(word(probes.addr)), 'Input A': () => String(word(probes.a)), 'Input B': () => minus(word(probes.b)),
      Sum: () => minus(word(probes.sum)), 'Columns with a carry': () => String(Array.from(probes.carry).slice(0, 32).reduce((n, net) => n + val[net], 0)) };
    for (let k = 0; ; k++) {
      for (const [label, v] of st.facts()) {
        assert.notEqual(v, '\u2014', `${st.id}: never a dash`);
        assert.ok(v !== 'not yet' || (st.id === 'store' && /^Row/.test(label) && f.tour.busy), `${st.id}: "${label}" is on the wires`);
        if (v !== 'changing' && true2[label]) assert.equal(String(v), true2[label](), `${st.id}: "${label}" at picture ${k} is what the wires say`);
        if (!f.tour.busy) assert.notEqual(v, 'changing', `${st.id}: told at the end`);
        if (said[label] !== undefined && said[label] !== v) {
          const times = [...(log.get(label) || []).filter((one) => one > k - 60), k];
          log.set(label, times);
          assert.ok(times.length <= 5, `${st.id}: "${label}" was rewritten ${times.length} times in a second`);
        }
        said[label] = v;
      }
      if (!f.tour.busy) break;
      assert.ok(k < 1200);
      f.frames(1);
    }
    if (i === LAST) f.frames(1);
  }
  // Watch the latch: each sentence about its two wires is said only while it is true of them.
  const l = machine({ calm: false }), heard = [];
  l.frames(60); l.press('g'); l.tour.start(); while (l.tour.index < AT.latch - 1) { l.tour.next(); if (l.tour.busy) l.tour.next(); }
  l.tour.next();
  for (const on = l.rt.getVal(); ; l.frames(1)) {
    const lit = l.tour.stops[AT.latch].body(), q = scoutKey(l.rt.program, l.rt.mem, l.rt.keySnapshot), pixel = l.rt.gm.probes.vram[(q.address - 0x20000) * 8 + q.bit];
    const both = l.rt.netlist.latches.find((one) => one.q === pixel).enables.every((net) => on[net]), what = /coming in/.test(lit) ? 'open' : /gone back/.test(lit) ? 'kept' : 'wait';
    assert.equal(what === 'open', both, 'it says that both are 1 while they are');
    if (what === 'kept') assert.equal(on[pixel], 1);
    if (heard.at(-1) !== what) heard.push(what);
    if (!l.tour.busy) break;
  }
  assert.equal(heard.at(-1), 'kept');
  assert.ok(heard.includes('open'), heard.join());
  return 'played, skipped, disturbed and wound back: the same wires everywhere';
});

group('slices', () => {
  // The page runs a long way in slices. Cut as small as they can be, one clock phase each, they end on the same wires.
  const whole = machine();
  whole.frames(60);
  whole.press('K');
  const seen = walk(whole, 75, 'whole');
  const m = machine({ slice: 0 }), { rt, tour } = m;
  let turns = 0;
  const settle = () => { let n = 0; while (tour.busy) { assert.ok(n++ < 5000, 'it never got there'); m.turn(); } turns = Math.max(turns, n); };
  m.frames(60);
  m.press('K');
  tour.start();
  for (let i = 0; i <= LAST; i++) {
    if (i) tour.next();
    if (i === LAST) { assert.ok(tour.busy); tour.next(); tour.next(); assert.equal(tour.index, LAST, 'on its way to the last stop'); }
    settle();
    assert.ok(tour.active && tour.index === i, 'the last stop is not pressed away unseen');
    same(wires(rt), seen[i], `slices, stop ${i}`);
  }
  for (let k = LAST - 1; k >= 0; k--) { tour.prev(); settle(); same(wires(rt), seen[k], `slices, back to ${k}`); }
  // Called off on its way: by Back, by leaving, by another program, by the reader's hand on the clock.
  const to = (i) => { while (tour.index < i) { tour.next(); settle(); } };
  to(LAST - 1);
  tour.next(); m.turn(); m.turn();
  tour.prev(); settle();
  assert.equal(tour.index, LAST - 1);
  same(wires(rt), seen[LAST - 1], 'Back in the middle');
  tour.next(); m.turn();
  rt.transport.play(); rt.transport.tick(1 / 60); settle();
  same(wires(rt), seen[LAST], 'played on in the middle');
  assert.equal(rt.transport.playing, false);
  tour.prev(); m.turn(); m.turn();
  tour.exit();
  assert.deepEqual([tour.active, tour.busy, m.turn()], [false, false, false], 'nothing goes on after leaving');
  m.frames(5);
  tour.resume(); m.turn();
  rt.load('automaton');
  assert.deepEqual([tour.active, tour.busy, m.turn()], [false, false, false], 'nor in another program');
  // Played, by a reader who runs the machine on in real time at every stop: Next brings it back first.
  const free = machine({ slice: 0, calm: false });
  free.frames(60);
  free.press('K');
  free.tour.start();
  for (let i = 0; i <= LAST; i++) {
    if (i) { free.rt.toFast(); free.rt.transport.tick(1 / 60); free.tour.next(); assert.ok(free.tour.busy); }
    free.playOut();
    same(wires(free.rt), seen[i], `slices, played after real time, stop ${i}`);
  }
  // A press that comes just after a stop has ended by itself counts, and so does every press while the machine is brought there.
  const slow = machine({ calm: false });
  slow.frames(60);
  slow.press('K');
  slow.tour.start();
  slow.playOut();
  slow.tour.next();
  assert.equal(slow.tour.index, 1);
  const quiet = machine({ slice: 0 }); // with less motion nothing plays, and every press counts at once
  quiet.frames(60);
  quiet.press('K');
  quiet.tour.start();
  while (quiet.tour.busy) quiet.turn();
  for (let i = 1; i <= LAST; i++) quiet.tour.next(); // all in one breath: none has the time to finish
  assert.ok(quiet.tour.busy && quiet.tour.index < LAST, 'the machine is still on its way');
  while (quiet.tour.busy) quiet.turn();
  assert.equal(quiet.tour.index, LAST, 'no press is lost');
  same(wires(quiet.rt), seen[LAST], 'after all the presses at once');
  quiet.tour.prev();
  quiet.tour.next(); quiet.tour.prev(); // Back takes back what was still to come
  while (quiet.tour.busy) quiet.turn();
  assert.ok(quiet.tour.index < LAST);
  return `the same wires in up to ${turns} slices`;
});

group('waits', () => {
  // A second finger before the first letter is drawn, and a key in the first moment of a reloaded program:
  // the program reads such a key late. The tour must not make the reader sit through that.
  const cases = {
    rollover(m) { m.frames(60); m.rt.key(65); m.rt.key(66); m.frames(20); m.rt.key(0); m.frames(20); return 66; },
    reload(m) { m.frames(60); m.rt.load('boot'); m.rt.key(67); m.frames(60); m.rt.key(0); m.frames(20); return 67; },
  };
  const said = [];
  for (const [name, act] of Object.entries(cases)) {
    const calm = machine(), code = act(calm), typed = calm.rt.typed;
    const seen = walk(calm, code, name);
    for (let k = LAST - 1; k >= 0; k--) { calm.tour.prev(); same(wires(calm.rt), seen[k], `${name}, back to ${k}`); }
    const m = machine({ calm: false });
    act(m);
    m.tour.start();
    let longest = 0;
    for (let i = 0; i <= LAST; i++) {
      if (i) m.tour.next();
      longest = Math.max(longest, m.playOut(600));
      same(wires(m.rt), seen[i], `${name}, played, stop ${i}`);
    }
    said.push(`${name}: ${ticksOf(m.tour)} ticks, longest stop ${longest.toFixed(1)} s`);
    m.tour.exit();
    m.frames(20);
    assert.equal(m.rt.typed, typed, `${name}: nothing typed twice, nothing lost`);
  }
  return said.join('; ');
});

group('words', () => {
  const m = machine(), { rt, tour } = m;
  assert.equal(tour.active, false);
  assert.equal(tour.offer, null);
  tour.start();
  assert.equal(tour.active, false, 'no tour without a key');
  assert.equal(tour.textVersion().length, IDS.length);
  assert.ok(tour.textVersion()[0].note.includes('\u201ca\u201d'), 'the sample key is named');
  m.frames(60);
  m.press(13);
  assert.equal(tour.offer, null, 'Enter draws nothing: no offer');
  m.press('a');
  m.press('b');
  assert.ok(tour.offer.title.includes('b'), 'the offer names the latest key');
  m.press(8);
  assert.ok(tour.offer.title.includes('b'));
  const event = (key, extra) => ({ type: 'keydown', key, ...extra });
  assert.equal(tour.onKey(event('x')), false, 'free play: keys are for the machine');
  tour.start();
  for (let i = 0; i <= LAST; i++) {
    for (const lang of ['en', 'uk']) {
      setLang(lang);
      const st = tour.stops[tour.index], all = [st.title(), st.body(), st.note(), ...st.facts().flat().map(String)].join(' ');
      assert.ok(!/[{}]|tour\.|undefined|NaN/.test(all), `${lang} ${st.id}: ${all}`);
      assert.ok(st.body().length < 330, `${lang} ${st.id}: ${st.body().length} characters`);
    }
    setLang('en');
    if (i === AT.load) {
      assert.equal(tour.onKey(event('x')), true);
      assert.ok(/after the tour/.test(tour.stops[AT.load].note()), 'typing is answered once');
      assert.equal(tour.onKey(event('x')), true);
    }
    if (i === AT.load + 1) assert.ok(!/after the tour/.test(tour.stops[AT.load + 1].note()));
    if (i < LAST) assert.equal(tour.onKey(event([' ', 'Enter', 'ArrowRight', 'PageDown'][i % 4])), true);
  }
  assert.equal(tour.index, LAST);
  tour.onKey(event('ArrowLeft'));
  assert.equal(tour.index, LAST - 1);
  tour.onKey(event('PageUp'));
  assert.equal(tour.index, LAST - 2);
  assert.equal(tour.onKey(event('ArrowRight', { shiftKey: true })), false, 'Shift and arrows step time');
  assert.equal(tour.onKey(event('Enter', { repeat: true })), true);
  assert.equal(tour.index, LAST - 2, 'a held Enter does not race through');
  assert.equal(tour.onKey({ type: 'keyup', key: 'x' }), false);
  // Leave in the middle: the machine runs on, the letter finishes, typing works, and one can come back.
  tour.exit();
  assert.equal(tour.offer.title.includes('b'), true);
  m.frames(30);
  assert.equal(rt.mode, 'fast');
  assert.equal(rt.typed, '\nab', 'following a key does not type it again');
  tour.resume();
  assert.equal(tour.index, LAST - 2);
  tour.exit();
  m.frames(5);
  m.press('Q');
  tour.resume();
  assert.ok(tour.stops[LAST - 2].body().includes('Q'), 'a new key is followed from the same stop');
  assert.match(tour.stops[LAST - 2].note(), /now follows \u201cQ\u201d/, 'and the card says so');
  tour.exit();
  tour.resume();
  assert.ok(!/now follows/.test(tour.stops[LAST - 2].note()), 'the same key again: nothing to say');
  while (tour.active) { tour.next(); if (tour.busy) tour.next(); }
  assert.equal(tour.index, 0, 'a finished tour starts afresh');
  m.frames(30);
  assert.ok(rt.accent.some(Boolean), 'the last key stays amber');
  // "Press another key": at the end the key is the machine's again. And a new key can be taken up at any stop.
  m.press('Z');
  tour.start();
  while (tour.index < LAST || tour.busy) tour.next();
  assert.ok(tour.finished && /Press another key/.test(tour.stops[LAST].body()));
  assert.equal(tour.onKey(event('w')), false);
  assert.equal(tour.active, false);
  m.press('w');
  m.frames(20);
  assert.ok(rt.typed.endsWith('w') && tour.offer.title.includes('w'), 'it is typed, and can be followed');
  tour.start();
  while (tour.index < LAST - 1 || tour.busy) tour.next();
  tour.exit();
  m.press('v');
  tour.resume();
  assert.equal(tour.index, LAST - 1);
  tour.exit();
  tour.start();
  rt.load('automaton');
  assert.equal(tour.active, false, 'another program ends the tour');
  m.frames(5);
  assert.equal(tour.offer, null, 'another program: nothing to follow');
  return 'offer, keys, languages, leaving and coming back';
});

group('text', () => {
  // The text version against the wires: every fact of every card, for keys of both kinds, in both languages.
  let n = 0;
  const plain = (list, what) => {
    assert.equal(list.length, IDS.length, what);
    for (const [i, { title, body, note, facts: rows }] of list.entries()) {
      assert.ok(title && body && rows.length, `${what}, stop ${i + 1} is told`);
      const all = [title, body, note, ...rows.flat()];
      assert.ok(all.every((x) => typeof x === 'string') && !/[{}]|tour\.|undefined|NaN|\u2014$/.test(all.join('\n')), `${what}, stop ${i + 1}: ${all.join(' | ')}`);
      assert.equal(new Set(rows.map(([label]) => label)).size, rows.length, `${what}, stop ${i + 1}: no fact twice`);
    }
  };
  for (const source of [BOOT, CARRIES_UP]) {
    const m = machine({ source }), { rt, tour } = m;
    for (const lang of ['en', 'uk']) { setLang(lang); plain(tour.textVersion(), `no key, ${lang}`); }
    setLang('en');
    m.frames(60);
    for (const key of ['g', 'K', '~', ' ', '_']) {
      m.press(key);
      const before = tour.textVersion();
      tour.start();
      for (let i = 0; i <= LAST; i++) {
        if (i) tour.next();
        for (const lang of ['uk', 'en']) {
          setLang(lang);
          const list = tour.textVersion(), st = tour.stops[i], told = Object.fromEntries(list[i].facts);
          plain(list, `${key}, ${lang}`);
          assert.equal(list[i].title, st.title());
          assert.equal(list[i].body, st.body());
          for (const [label, value] of st.facts()) {
            if (/^(Row|Рядок) /.test(label)) continue;
            assert.equal(told[label], String(value), `${key}, ${st.id}, ${label}`);
            n++;
          }
        }
        const row = (nets) => [...nets].slice(0, 32).reverse().map((net) => rt.getVal()[net]).join(''), { probes: p } = rt.gm;
        const told = Object.fromEntries(tour.textVersion()[i].facts), same2 = (label, nets) => assert.equal(told[label].replace(/[^01]/g, ''), row(nets), `${key}: ${label}`);
        if (i === AT.carry) {
          same2('Carry', p.carry);
          same2(Object.keys(told).find((label) => label.startsWith('Input A,')), p.a);
          same2('Input B: \u221232', p.b);
          same2('The sum\u2019s 32 bits', p.sum);
        }
        if (i === AT.store) same2(Object.keys(told)[1], p.wl.slice(0, 8));
        if (i === LAST) {
          const shown = new Uint8Array(rt.accent.length);
          tour.amberInto(shown);
          const lit = [...p.vram].reduce((sum, net) => sum + (shown[net] & rt.getVal()[net]), 0), rows = tour.textVersion()[LAST].facts.at(-1)[1];
          assert.equal(rows.split(', ').length, 8);
          assert.equal(rows.replace(/[^1]/g, '').length, lit, 'as many dots as are lit on the screen');
        }
      }
      assert.deepEqual(before, tour.textVersion(), 'the same text before and during the tour');
      tour.exit();
      m.frames(20);
    }
    rt.load('automaton');
    plain(tour.textVersion(), 'another program is running');
  }
  return `${n} facts equal the cards, sheets equal the wires`;
});

group('sheets', () => {
  // What the large sheets write, caught on its way to the canvas: words in place, digits equal to the wires.
  const written = [];
  const ctx = new Proxy({ canvas: { width: 1440, height: 900 }, measureText: () => ({ width: 50 }), fillText: (text, x, y) => written.push({ text: String(text), x, y }) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
  const { tour, rt, press, frames } = machine();
  for (const [w, h] of [[1002, 756], [540, 600], [390, 330], [390, 240], [700, 250]]) {
    const cam = { free: { x: 0, y: 0, w, h }, x: 0, y: 0, s: 1, w, h, moving: false, worldToScreen(x, y) { return { x: (x - this.x) * this.s, y: (y - this.y) * this.s }; }, viewOf: (b) => ({ x: b.x, y: b.y, s: 1 }), set() {} };
    tour.opened({ camera: cam, flyTo() {} });
    frames(60);
    press('g');
    tour.start();
    for (let i = 0; i <= LAST; i++) {
      if (i) tour.next();
      const st = tour.stops[i], sheet = SHEETS.includes(st.id);
      const target = v(st.target), focus = v(st.focus);
      if (!sheet) continue;
      const room = Math.min(48, w / 8, h / 8);
      cam.s = Math.min((w - 2 * room) / target.w, (h - 2 * room) / target.h);
      for (const lang of ['en', 'uk']) {
        setLang(lang);
        written.length = 0;
        for (let k = 0; k < 3; k++) { written.length = 0; tour.draw(ctx, cam, {}, { now: 1000 + k, dt: 1, reduced: true }); }
        const all = written.map((x) => x.text).join(' ');
        assert.ok(written.length > 30 && !/[{}]|tour\.|undefined|NaN/.test(all), `${st.id}, ${lang}, ${w}x${h}: ${all}`);
      }
      assert.ok(focus.h * cam.s <= h, `${st.id} fits ${w}x${h}: ${Math.round(focus.h * cam.s)} px high`);
      assert.ok(focus.w * cam.s <= w + 1, `${st.id} fits the width of ${w}`);
      const { probes: p } = rt.gm, rows = { read: p.ir, load: p.rdata, fetch: p.addr, add: p.carry, carry: p.carry, store: p.addr }[st.id];
      const first = written.filter((x) => /^[01]$/.test(x.text)).slice(0, 32).map((x) => x.text).join('');
      assert.equal(first, Array.from(rows).slice(0, 32).map((net) => rt.getVal()[net]).join(''), `${st.id}: the first row is what the wires say`);
      // A click on a digit is a click on its wire, and the wire's card can say what it is.
      const found = new Map(), step = 4;
      let below;
      for (let y = step / 2; y < focus.h * cam.s; y += step) for (let x = 1; x < focus.w * cam.s; x += step) {
        const hit = tour.pick(focus.x + x / cam.s, focus.y + y / cam.s, cam.s);
        if (hit === undefined) { below ??= y; assert.ok(st.id === 'add' || st.id === 'carry', `${st.id}: on the sheet the drawing under it is not picked`); } else assert.ok(below === undefined || y === below, `${st.id}: under the sum the gates themselves can be picked`);
        if (hit) found.set(hit.id, hit);
      }
      const wanted = { read: [p.ir, p.kbd], load: [p.rdata, p.reg[10]], fetch: [p.addr, p.rdata, p.ir, p.r1], add: [p.carry.slice(0, 32), p.a, p.b, p.sum], store: [p.addr, Array.from(p.wl).slice(0, 8)] };
      const nets = new Set((wanted[st.id] || wanted.add).flatMap((row) => Array.from(row)));
      for (const net of nets) assert.ok(found.has(net), `${st.id}, ${w}x${h}: ${rt.netlist.netName(net)} can be picked`);
      assert.equal(found.size, nets.size, `${st.id}: nothing else can`);
      for (const [net, hit] of found) {
        const { sentence, now } = explain(hit, rt);
        assert.ok(sentence.length > 12 && !sentence.startsWith(STR.en['ex.wire.plain'].slice(0, 12)) && now, `${rt.netlist.netName(net)}: ${sentence}`);
        assert.ok(hit.label && hit.bbox.x >= focus.x && hit.bbox.x + hit.bbox.w <= focus.x + focus.w + 1e-6);
      }
      assert.equal(tour.pick(focus.x - 1, focus.y, cam.s), undefined, 'beside the sheet the drawing is picked');
      assert.equal(tour.pick(focus.x + 1, focus.y + 1, cam.s * 4), undefined, 'and where the sheet has faded');
    }
    setLang('en');
    tour.exit();
    frames(20);
  }
  return 'five sizes of window, both languages; every digit opens its own wire';
});

group('fast', () => {
  // While the machine plays faster than the eye, a sheet's digits come and go less than three times a second, the sheet says
  // why there are lights instead, and all is exact again in the frame in which the machine stands.
  let written = [];
  const ctx = new Proxy({ canvas: { width: 1440, height: 900 }, measureText: () => ({ width: 50 }), fillText: (text, x, y) => written.push([Math.round(x) + ',' + Math.round(y), String(text)]) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
  const { tour, rt, press, frames } = machine(), w = 1002, h = 756, val = rt.getVal(), { transport } = rt;
  const cam = { free: { x: 0, y: 0, w, h }, x: 0, y: 0, s: 1, w, h, moving: false, worldToScreen(x, y) { return { x: (x - this.x) * this.s, y: (y - this.y) * this.s }; }, viewOf: (b) => ({ x: b.x, y: b.y, s: 1 }), set() {} };
  tour.opened({ camera: cam, flyTo() {} });
  frames(60);
  press('g');
  tour.start();
  const p = rt.gm.probes, rows = { read: p.ir, load: p.rdata, fetch: p.addr, add: p.carry, carry: p.carry, store: p.addr }, WARNS = { en: STR.en['tour.tooFast'], uk: STR.uk['tour.tooFast'] };
  const digits = () => new Map(written.filter(([, text]) => /^[01]$/.test(text))), first = () => written.filter(([, text]) => /^[01]$/.test(text)).slice(0, 32).map(([, text]) => text).join('');
  const picture = (dt) => { written = []; tour.draw(ctx, cam, {}, { now: 1000, dt, reduced: false }); return written.some(([, text]) => text === WARNS[getLang()]); };
  // Words about the key, its number or its row stand on a sheet only while these are on the wires, and always where the tour stops.
  const value = (nets) => Array.from(nets).reduce((n, net, i) => n | (val[net] << i), 0);
  const SAYS = { read: [['line.kbd', () => value(p.kbd) === CODE]], store: [['store.here', () => value(p.addr) === AT]],
    add: [['adder.a', () => value(p.a) === CODE], ['adder.b', () => value(p.b) === -32], ['adder.sum', () => value(p.a) === CODE && value(p.b) === -32]] };
  SAYS.carry = SAYS.add;
  let AT = null, unsaid = 0;
  const CODE = 'g'.charCodeAt(0), said = (id, still) => {
    if (id === 'store' && still) AT = value(p.addr);
    for (const [key, so] of SAYS[id] || []) {
      const words = STR[getLang()]['tour.sheet.' + key].split('{')[0], there = written.some(([, text]) => text.startsWith(words) && text !== STR[getLang()]['tour.sheet.' + key + 'Any']);
      if (still) assert.ok(there && so(), `${id}: at the stop the sheet says "${words}"`);
      else if (there) assert.ok(so(), `${id}: the sheet says "${words}" and the wires do not`);
      else unsaid++;
    }
  };
  let most = 0, lights = 0, greys = 0, readable = 1;
  for (let i = 0; i <= LAST; i++) {
    if (i) tour.next();
    const st = tour.stops[i], target = v(st.target);
    if (!SHEETS.includes(st.id)) continue;
    cam.s = Math.min((w - 96) / target.w, (h - 96) / target.h);
    const wire = () => Array.from(rows[st.id]).slice(0, 32).map((net) => val[net]).join('');
    for (let k = 0; k < 3; k++) picture(1);
    said(st.id, true);
    for (const [speed, lang] of [[4, 'en'], [5, 'uk']]) {
      setLang(lang);
      transport.setSpeed(speed);
      transport.play();
      const turns = new Map();
      let had = null, warned = 0;
      for (let k = 0; k < 180; k++) {
        frames(1);
        if (picture(1 / 60)) warned++;
        said(st.id, false);
        const now = digits();
        if (had) for (const at of new Set([...had.keys(), ...now.keys()])) if (had.get(at) !== now.get(at)) turns.set(at, (turns.get(at) || 0) + 1);
        had = now;
        lights = Math.max(lights, 32 - Math.min(32, first().length));
      }
      const worst = Math.max(0, ...turns.values());
      most = Math.max(most, worst);
      assert.ok(worst <= 12, `${st.id}, speed ${speed}: a digit came, went or changed ${worst} times in three seconds`); // two make one flash
      assert.ok(warned > 120, `${st.id}, speed ${speed}, ${lang}: says why there are no digits in ${warned} of 180 frames`);
      transport.pause();
      assert.equal(picture(1 / 60), false, 'standing still it can be read');
      assert.equal(first(), wire(), `${st.id}: exact again at once`);
    }
    // "Slow motion" and "Four instructions a second": the sheet keeps its title, a digit that is there is the one on its wire, only
    // cells that keep changing are without one, and all of it is exact in the picture in which the machine stands.
    for (const [speed, lang] of [[1, 'en'], [2, 'uk']]) {
      setLang(lang);
      picture(1 / 60);
      const all = digits().size, places = [...digits().keys()].slice(0, 32); // of the first row, bit 0 first
      transport.setSpeed(speed);
      transport.play();
      const nets = Array.from(rows[st.id]).slice(0, 32), log = new Map();
      let had = val.slice();
      for (let k = 0; k < 240; k++) {
        frames(1);
        const warned = picture(1 / 60), texts = written.map(([, text]) => text);
        assert.ok(!warned && !texts.includes(STR[lang]['tour.tooFastShort']), `${st.id}, speed ${speed}: "too fast" in picture ${k}`);
        assert.ok(texts.includes(STR[lang][`tour.sheet.${{ read: 'line', add: 'adder', carry: 'adder' }[st.id] || st.id}.caption`]), `${st.id}, speed ${speed}: its title is there`);
        for (let net = 0; net < had.length; net++) if (had[net] !== val[net]) log.set(net, [...(log.get(net) || []), k]);
        had = val.slice();
        // In the first row: a cell without its digit, or with an old one on its way out, has a wire that changed twice in the last two seconds.
        const now = digits();
        places.forEach((at, bit) => {
          if (now.get(at) === String(val[nets[bit]])) return;
          const times = (log.get(nets[bit]) || []).filter((one) => one > k - 120).length;
          assert.ok(times >= 2, `${st.id}, speed ${speed}, picture ${k}: bit ${bit} is ${now.get(at)}, its wire is ${val[nets[bit]]} and changed ${times} times`);
          greys++;
        });
        readable = Math.min(readable, digits().size / all);
      }
      transport.pause();
      assert.equal(picture(1 / 60), false);
      assert.equal(digits().size, all, `${st.id}: every cell has its digit when the machine stands`);
      assert.equal(first(), wire(), `${st.id}: exact at once after speed ${speed}`);
    }
    // One gate delay after another: the digits are the wires in every frame.
    setLang('en');
    transport.setSpeed(0);
    transport.play();
    for (let k = 0; k < 60; k++) { frames(1); assert.equal(picture(1 / 60), false); assert.equal(first(), wire(), `${st.id}: gate by gate`); }
    transport.pause();
  }
  tour.exit();
  // While a stop of the tour plays, every cell has its digit and nothing is "too fast", at whatever speed the stop brings the
  // machine there; and yet no digit changes more than six times in a second (two make one flash).
  const film = machine({ calm: false });
  film.tour.opened({ camera: cam, flyTo() {} });
  film.frames(60);
  film.press('g');
  film.tour.start();
  let quickest = 0, played = 0;
  for (let i = 0; i <= LAST; i++) {
    if (i) film.tour.next();
    const st = film.tour.stops[i], log = new Map(), target = v(st.target);
    if (!SHEETS.includes(st.id)) { film.playOut(); continue; }
    cam.s = Math.min((w - 96) / target.w, (h - 96) / target.h);
    const shoot = (dt) => { written = []; film.tour.draw(ctx, cam, {}, { now: 1000, dt, reduced: false }); return written.some(([, text]) => [WARNS.en, STR.en['tour.tooFastShort']].includes(text)); };
    for (let k = 0; k < 3; k++) shoot(1);
    const cells = digits().size;
    let was = digits();
    for (let k = 0; film.tour.busy; k++) {
      film.frames(1);
      assert.equal(shoot(1 / 60), false, `${st.id}: "too fast" while the stop plays, picture ${k}`);
      const now = digits();
      assert.equal(now.size, cells, `${st.id}: a cell without its digit, picture ${k}`);
      for (const [at, text] of now) if (was.get(at) !== text) {
        const times = (log.get(at) || []).filter((one) => one > k - 60);
        times.push(k);
        log.set(at, times);
        quickest = Math.max(quickest, times.length);
      }
      was = now;
      played++;
    }
    assert.ok(cells >= 32, `${st.id}: ${cells} cells`);
  }
  assert.ok(played > 300 && quickest >= 2 && quickest <= 6, `${played} pictures, a digit changed ${quickest} times in one second`);
  assert.ok(greys > 100, `restless cells were met only ${greys} times`);
  assert.ok(unsaid > 500, `the words about the key were left out in only ${unsaid} pictures`);
  return `at a tenth and at real time a digit changes at most ${most} times in three seconds, up to ${lights} of 32 bits are lights; exact when it stands and gate by gate; words about the key left out in ${unsaid} pictures without it; at the two slower speeds the title stays and at least ${Math.round(readable * 100)} % of the digits are there`;
});

group('steps', () => {
  // The three step buttons during the tour: the card stays and answers, its facts are the wires', and the stop is not lost.
  const m = machine({ calm: false }), { rt, tour } = m, { transport, gm } = rt;
  const word = (nets) => nets.reduce((n, net, i) => (n | (rt.getVal()[net] << i)) >>> 0, 0);
  m.frames(60); m.press('g');
  tour.start(); m.playOut();
  const plain = [];
  for (let i = 0; i <= LAST; i++) {
    if (i) { tour.next(); m.playOut(); }
    const stop = tour.stops[i], before = stop.note(), rest = wires(rt);
    plain.push(before);
    assert.ok(!/Your step/.test(before), IDS[i]);
    for (const [kind, says] of [['delay', /^Your step\. (No gate switched in this step|1 gate switched in: [A-Z]\w+.*|\d+ gates switched(, most of them)? in: [A-Z]\w+.*)\./], ['phase', /^Your step\. The machine is now \w/], ['instr', /^Your step\. The machine is now \w/]]) {
      const from = gm.time, old = rt.getVal().slice();
      transport.step(kind);
      assert.ok(gm.time > from && tour.active && tour.index === i, `${IDS[i]}, ${kind}`);
      assert.match(stop.note(), says);
      if (kind === 'delay') assert.equal(Number((/\. (\d+) gate/.exec(stop.note()) || [0, 0])[1]), rt.getVal().reduce((n, v, net) => n + (v !== old[net] && rt.netlist.driver[net] >= 0), 0));
      if (IDS[i] === 'add') assert.deepEqual(stop.facts().map(([, v]) => v), [word(gm.probes.a), word(gm.probes.b), word(gm.probes.sum)].map((n, k) => String(k ? n | 0 : n).replace('-', '\u2212')).map((v, k) => (k ? v : Number(v))));
    }
    transport.back('instr');
    assert.match(stop.note(), /^Your step/);
    if (i) { tour.prev(); assert.ok(!/Your step/.test(tour.stops[i - 1].note())); tour.next(); m.playOut(); same(wires(rt), rest, `${IDS[i]}: played again after the steps`); }
  }
  // The row on its way to the screen: "not yet", then its dots, then "already written", and that is so in the eight latches.
  for (const lang of ['en', 'uk']) {
    setLang(lang);
    const says = (n) => STR[lang][`tour.fact.${n}`], row = () => tour.stops[AT.store].facts()[1][1], order = [];
    tour.exit(); m.press('g'); tour.start(); while (tour.index < AT.store - 1) tour.next(); tour.next(); tour.next(); // held
    assert.ok(tour.index === AT.store && !tour.busy);
    const held = row(), at = (Number(tour.stops[AT.store].facts()[0][1]) - 0x20000) * 8;
    const kept = () => word(Array.from(gm.probes.vram).slice(at, at + 8)).toString(2).padStart(8, '0').replace(/0/g, '\u00b7').replace(/1/g, '\u25a0') === held;
    assert.ok(/^[\u25a0\u00b7]{8}$/.test(held) && !kept(), `${lang}: ${held}`);
    const look = () => { const now = row(); if (now !== order.at(-1)) order.push(now); assert.notEqual(now, says('notYet'), 'never again'); if (now === says('written')) assert.ok(kept(), 'the latches hold it'); };
    look();
    for (let n = 0; n < 200 && order.length < 2; n++) { transport.step('delay'); look(); }
    for (let n = 0; n < 6; n++) { transport.step('instr'); look(); }
    assert.deepEqual(order, [held, says('written')], lang);
    transport.setSpeed(3); transport.play(); m.frames(200); transport.pause(); look();
    assert.equal(row(), says('written'), 'and after the reader has played on');
  }
  setLang('en');
  // In the middle of a stop that plays: the facts are there at once, and Next brings the stop's own moment.
  tour.exit(); m.press('g'); tour.start(); m.playOut(); tour.next(); tour.next(); tour.next();
  m.frames(8);
  assert.ok(tour.busy);
  transport.step('delay');
  assert.ok(!/Your step/.test(plain[0]) && /^Your step/.test(tour.stops[tour.index].note()));
  tour.next();
  assert.ok(!tour.busy && !/Your step/.test(tour.stops[tour.index].note()));
  return 'three kinds of step at every stop: the card answers, and the tour goes on from its own moment';
});

group('whole', () => {
  // Where the shell dims what is beside the point, a wire that is seen in the lit part is cut out of the veil all along.
  const { tour, rt, press, frames } = machine(), { segs, segNet } = rt.netlist;
  frames(60); press('g'); tour.start();
  let checked = 0, slowest = 0;
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const id of ['gate', 'transistor', 'latch']) {
    while (tour.stops[tour.index].id !== id) { if (tour.index > AT[id]) tour.prev(); else tour.next(); }
    const f = v(tour.stops[tour.index].focus) || v(tour.stops[tour.index].target), boxes = Array.isArray(f) ? f : [f], cam = new Camera({ bounds: { x: 0, y: 0, w: 3572, h: 3764 } });
    cam.setViewport(w, h);
    cam.set(v(tour.stops[tour.index].target));
    const cuts = [], ctx = { beginPath() { cuts.push([]); }, rect(x, y, a, b) { cuts.at(-1).push([x, y, x + a, y + b]); }, moveTo() {}, arc() {}, clip(rule) { assert.equal(rule, 'evenodd'); } };
    const veil = { boxes, sign: id + w }; // collected in slices; until then nothing is cut
    for (let n = 0, there = false; !there; n++) {
      assert.ok(n < 200 && !cuts.length, `${id}, ${w}: ${n} slices, ${cuts.length} cuts before the wires are there`);
      const t0 = performance.now();
      there = tour.clear(ctx, cam, { w, h }, veil);
      slowest = Math.max(slowest, performance.now() - t0);
    }
    /** Is the point free of the veil: outside an odd number of times in at least one clip? The first of each is the whole view. */
    const free = (x, y) => cuts.some((list) => list.filter(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d).length % 2 === 0);
    const inside = (j) => boxes.some((b) => Math.min(segs[j], segs[j + 2]) <= b.x + b.w && Math.max(segs[j], segs[j + 2]) >= b.x && Math.min(segs[j + 1], segs[j + 3]) <= b.y + b.h && Math.max(segs[j + 1], segs[j + 3]) >= b.y);
    const mine = new Set(); for (let i = 0; i < segNet.length; i++) if (inside(i * 4)) mine.add(segNet[i]);
    let seen = 0, veiled = 0;
    for (let i = 0; i < segNet.length; i++) for (const part of [0.03, 0.5, 0.97]) {
      const j = i * 4, p = cam.worldToScreen(segs[j] + (segs[j + 2] - segs[j]) * part, segs[j + 1] + (segs[j + 3] - segs[j + 1]) * part);
      if (p.x < 0 || p.x > w || p.y < 0 || p.y > h) continue;
      if (mine.has(segNet[i])) { seen++; assert.ok(free(p.x, p.y), `${id}, ${w}: wire ${segNet[i]} is dim at ${p.x}, ${p.y}`); } else if (!free(p.x, p.y)) veiled++;
    }
    assert.ok(seen > 5 && (veiled > 10 || id === 'transistor' || w < 500), `${id}, ${w}: ${seen} ${veiled}`);
    checked += seen;
  }
  return `${checked} places on the wires of the lit parts, all as bright as inside; the longest slice takes ${slowest.toFixed(0)} ms`;
});

group('camera', () => {
  // The shell's own camera, and frames as the shell draws them.
  const ctx = new Proxy({ canvas: { width: 1440, height: 900 }, measureText: () => ({ width: 50 }), fillText: (text, x, y) => { said.push(String(text)); put.push([String(text), x, y]); },
    roundRect: (x, y, w, h) => { boxes.push({ x, y, w, h }); }, fillRect: (x, y, w, h) => { boxes.push({ x, y, w, h }); } }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
  let said = [], put = [], boxes = [];
  const open = (options) => {
    const m = machine({ calm: false, ...options }), { tour, rt } = m, home = { x: 0, y: 0, w: 3572, h: 3764 };
    const cam = new Camera({ bounds: home });
    cam.setViewport(1440, 900);
    cam.reduced = options?.calm || false;
    cam.set(home, 16);
    let now = 1000;
    m.framed = [];
    tour.opened({ camera: cam, flyTo(target, { pad } = {}) { const box = v(target); m.framed.push(box); return cam.flyTo(box, { pad }); } });
    /** n frames; `ms` between them. each(): after every one. */
    m.show = (n, each = () => {}, ms = 1000 / 60) => { for (let i = 0; i < n; i++) { now += ms; rt.transport.tick(ms / 1000); cam.update(ms / 1000); said = []; tour.draw(ctx, cam, {}, { now, dt: ms / 1000, reduced: cam.reduced }); each(i); } };
    m.now = () => ({ x: cam.x, y: cam.y, s: cam.s });
    return Object.assign(m, { cam, home });
  };
  const still = (a, b, what) => { for (const k of ['x', 'y', 's']) assert.ok(Math.abs(a[k] - b[k]) < 1e-6 * Math.max(1, Math.abs(b[k])), `${what}: ${JSON.stringify(a)} is not ${JSON.stringify(b)}`); };
  const arrive = (m) => { // at the last stop, played, with the camera where the tour wants it
    m.frames(60); m.press(m.key || 'g'); m.tour.start();
    while (m.tour.index < LAST) { m.tour.next(); if (m.tour.index < LAST && m.tour.busy) m.tour.next(); }
    m.cam.set(v(m.tour.stops[LAST].target));
    m.frames(1);
    let n = 0;
    while (m.tour.busy) { m.show(1); assert.ok(n++ < 1000); }
    m.show(5);
  };
  const number = (text) => Number(text.replace(/[^0-9]/g, ''));

  // The end: the letter, then the whole machine, and a count that only shows what it once was.
  const m = open();
  arrive(m);
  const last = m.tour.stops[LAST];
  still(m.now(), m.cam.viewOf(v(last.target)), 'the letter is framed');
  const drawn = () => { const i = said.findIndex((x) => /^Gate switchings/.test(x)); return i < 0 ? -1 : number(said[i + 1] + (/^\d{3}$/.test(said[i + 2]) ? said[i + 2] : '')); };
  assert.ok(drawn() < 0 && m.tour.counted === '' && !last.facts().length, 'no number yet, and none in the card');
  assert.ok(m.tour.finished && !m.tour.ended);
  assert.equal(m.tour.picture, null, 'no last picture yet');
  m.frames(0); m.turn(); // the letter has stayed a while
  const shown = [], views = [];
  m.show(400, () => { shown.push(drawn()); views.push(m.cam.s); });
  assert.ok(shown.slice(1).every((n) => n >= 0), 'it is in the drawing all the way');
  assert.equal(last.facts().length, 0, 'and only there');
  assert.ok(m.tour.ended);
  assert.ok(shown.every((n, i) => !i || n >= shown[i - 1]) && views.every((s, i) => !i || s <= views[i - 1] + 1e-9), 'it only goes up, and the camera only back');
  const quick = machine(); quick.frames(60); quick.press('g'); quick.tour.start(); while (quick.tour.index < LAST) quick.tour.next(); quick.frames(1);
  const total = number(quick.tour.counted);
  assert.equal(shown.at(-1), total, 'it ends on the real number');
  assert.ok(new Set(shown).size > 12, 'and runs');
  const turns = shown.flatMap((n, i) => (i && n !== shown[i - 1] ? [i] : [])).slice(0, -1); // the last one is the end
  assert.ok(turns.every((at, i) => !i || at - turns[i - 1] >= 20), 'but at most three times a second: digits that change faster flash');
  const end = v(last.target);
  still(m.now(), m.cam.viewOf(end), 'the last picture');
  assert.ok(m.cam.s > 1.4 * m.cam.viewOf(m.home, 16).s, 'where the letter is much larger than on the whole machine');
  assert.equal(last.focus(), null, 'nothing is dimmed');
  { // what the shell's tests ask for: the letter in its frame and the count on its ground, where they were painted
    boxes = []; put = []; m.show(1);
    const { letter, count } = m.tour.picture, near = (a, b, out) => Math.abs(a.x - out - b.x) + Math.abs(a.y - out - b.y) + Math.abs(a.w + 2 * out - b.w) + Math.abs(a.h + 2 * out - b.h) < 1e-6;
    assert.ok(boxes.some((b) => near(b, letter, T.stroke.bold / 2)), 'the frame, with its line');
    assert.ok(boxes.some((b) => near(b, count, 0)), 'the ground of the count');
    assert.ok(Math.abs(letter.h - 2 * T.space[1] - T.stroke.bold - 300) < 1, 'a third of the window, and the frame');
    const words = put.filter(([text]) => /^Gate switchings|^[\d\s]+$/.test(text));
    assert.ok(words.length > 1 && words.every(([, x, y]) => x > count.x && x < count.x + count.w && y > count.y && y < count.y + count.h), 'the words stand on their ground');
    assert.ok(count.y >= letter.y + letter.h, 'under the letter');
    for (const b of [letter, count]) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1440 && b.y + b.h <= 900, 'both are inside the window');
  }
  // The program has wiped its greeting meanwhile, and waits: nothing but the letter is lit.
  const alone = (one, what) => {
    const { probes: q2 } = one.rt.gm, value = one.rt.getVal(), lit = [...q2.vram].filter((net) => value[net]);
    assert.equal(one.rt.gm.pc, one.rt.program.labels.tour_read, `${what}: the program waits for the next key`);
    assert.ok(lit.length > 4 && lit.length < 40 && lit.every((net) => one.rt.accent[net]), `${what}: only the letter is lit`);
  };
  alone(m, 'played'); alone(quick, 'at once');
  m.tour.next();
  assert.equal(m.tour.active, false);
  assert.equal(m.tour.picture, null, 'gone with the tour');

  // Three keys, each on three machines just switched on: the same count, and it is what the end draws beside the letter.
  for (const key of ['g', 'A', '7']) {
    const three = [0, 1, 2].map(() => {
      const one = open();
      arrive(Object.assign(one, { key })); one.turn();
      for (let i = 0; i < 600 && !one.tour.ended; i++) one.show(1);
      one.show(2);
      assert.equal(drawn(), number(one.tour.counted), `${key}: the end draws what was counted`);
      return drawn();
    });
    assert.ok(three[0] > 1e5 && new Set(three).size === 1, `${key}: ${three}`);
    console.log(`  the count for ${key} on three machines, as drawn: ${three.join(' ')}`);
  }

  // One key, one number: whenever it was pressed, after whatever else, in however many pages.
  for (const key of ['g', 'A', '7']) {
    const all = [[1, ''], [60, ''], [333, 'hello, '], [7, 'x'], [90, 'Press any key? No.\r']].map(([wait, before]) => {
      const one = machine();
      one.frames(wait);
      for (const c of before) one.press(c, 1, 3);
      one.press(key);
      const was = one.rt.screenText(), typed = one.rt.typed, offer = one.tour.offer.title, own = one.rt.keySnapshot;
      one.tour.start(); while (one.tour.index < LAST) one.tour.next(); one.frames(1);
      const said2 = one.tour.counted;
      alone(one, key);
      assert.ok(number(said2) > 1e5, said2);
      one.tour.exit(); one.frames(20);
      assert.equal(one.rt.screenText(), was, 'and the reader has their own words back');
      assert.equal(one.rt.typed, typed);
      assert.equal(one.tour.offer.title, offer);
      assert.equal(scoutKey(one.rt.program, one.rt.mem, one.rt.keySnapshot).cycles, scoutKey(one.rt.program, one.rt.mem, own).cycles, 'and their own press: one number of ticks everywhere');
      return number(said2);
    });
    assert.equal(new Set(all).size, 1, `${key}: ${all}`);
  }

  // The reader takes the camera, by as little as one pixel: it stays theirs, and the number is there.
  for (const [what, take] of Object.entries({ drag: (c) => c.panBy(1, 0), wheel: (c) => c.zoomAt(700, 400, 1.01), press: (c) => { c.held = true; } })) {
    const r = open();
    arrive(r); r.turn(); r.show(60);
    assert.ok(!r.tour.ended && r.cam.s < 6);
    take(r.cam);
    r.show(2);
    assert.ok(r.tour.ended, what);
    assert.equal(number(r.tour.counted), total, what);
    r.show(30);
    const at = r.now();
    r.show(60);
    still(r.now(), at, `${what}: nobody moves it any more`);
  }
  // Next on the way goes to the end at once, and only then leaves.
  const n = open();
  arrive(n); n.turn(); n.show(30);
  n.tour.next();
  assert.ok(n.tour.active && n.tour.ended);
  n.show(90);
  still(n.now(), n.cam.viewOf(v(n.tour.stops[LAST].target)), 'Next: the last picture');

  // The last picture: the letter is about a third of the window high, the count stands under it, and stood there all the way. When the
  // card grows on a phone, the letter stays where it is.
  for (const [w, h, inset, grown, least] of [[1440, 900, { l: 392, t: 62, r: 0, b: 82 }, 82, 0.33], [1024, 768, { l: 352, t: 62, r: 66, b: 82 }, 82, 0.33], [390, 844, { l: 0, t: 55, r: 0, b: 241 }, 404, 0.26], [360, 740, { l: 0, t: 54, r: 0, b: 280 }, 446, 0.15], [320, 640, { l: 0, t: 54, r: 0, b: 303 }, 312, 0.15]]) {
    const r = open(), at = [];
    r.cam.setViewport(w, h);
    r.cam.inset = inset;
    const pins = [];
    r.scene.pinName = (on) => pins.push(on);
    arrive(r); r.turn();
    const N2 = r.rt.netlist, a = N2.arrays.find((e) => e.id === 'vram'), box = () => { const p = r.cam.worldToScreen(a.x, a.y); return { x: p.x, y: p.y, h: 8 * a.ch * r.cam.s }; };
    const large = box();
    r.show(400, () => { const b = box(); at.push([b.x, b.y + b.h]); });
    assert.ok(r.tour.ended);
    assert.ok(at.every(([x, y]) => Math.hypot(x - at[0][0], y - at[0][1]) < 1.5), `${w}x${h}: its lower left corner stands still`);
    const end = box(), below = h - grown - (end.y + end.h);
    assert.ok(end.h >= least * h && end.h <= 0.35 * h && large.h >= end.h - 1, `${w}x${h}: the letter is ${end.h.toFixed()} px high, before it ${large.h.toFixed()}`);
    r.cam.inset = { ...inset, b: grown };
    r.cam.set(v(r.tour.stops[LAST].target)); // the shell reads it afresh
    const now2 = box();
    assert.ok(Math.hypot(now2.x - end.x, now2.y - end.y) < 1.5 && Math.abs(now2.h - end.h) < 1.5, `${w}x${h}: and stays when the card grows`);
    assert.ok(now2.y >= inset.t + (w === 390 ? 46 : 8) && now2.y + now2.h + 98 <= h - grown, `${w}x${h}: the letter from ${now2.y.toFixed()} to ${(now2.y + now2.h).toFixed()}, the count below it, the card at ${h - grown}`);
    // However little is left, down to what the longest card once left: the count is whole in the free view, and not on the letter.
    if (w < 500) for (const left of [365, 274, 240, 200, 161, 140, 119]) {
      r.cam.inset = { ...inset, b: h - inset.t - left };
      r.cam.set(v(r.tour.stops[LAST].target)); r.show(1);
      const { letter, count } = r.tour.picture;
      assert.ok(count.y >= inset.t && count.y + count.h <= inset.t + left && letter.y >= inset.t && count.y >= letter.y + letter.h, `${w}x${h}, ${left} px free: ${JSON.stringify(r.tour.picture)}`);
      assert.ok(left < 240 || letter.h >= 96, `${w}x${h}, ${left} px free: the letter is ${letter.h.toFixed()} px high`);
    }
    r.tour.exit(); r.show(2);
    assert.deepEqual(pins, w < 500 ? [false, true] : [], `${w}x${h}: on a phone the name of the part is away, and comes back`);
    console.log(`  the end at ${w}x${h}: ${large.h.toFixed()} px, then ${end.h.toFixed()}, ${below.toFixed()} px left below it; with the grown card ${now2.h.toFixed()}`);
  }

  { // The name of the part stands at the top left, but not where a large sheet lies over it: that has a title of its own.
    const r = open();
    let on = true;
    r.scene.pinName = (yes) => { on = yes; };
    r.frames(60); r.press('g'); r.tour.start();
    for (let i = 0; i <= LAST; i++) {
      if (i) { r.tour.next(); if (r.tour.index < i || r.tour.busy) r.tour.next(); }
      r.show(40);
      assert.equal(on, !SHEETS.includes(IDS[i]), `${IDS[i]}: the name of the part ${on ? 'stands' : 'is away'}`);
    }
    r.tour.exit(); r.show(40);
    assert.ok(on, 'and it is back after the tour');
  }

  // One gate: beside its terminals stands what is on its wires, in the part that stays lit.
  for (const [w, h, inset] of [[1440, 900, { l: 392, t: 62, r: 0, b: 82 }], [390, 844, { l: 0, t: 55, r: 0, b: 300 }]]) for (const key of ['g', '!', ' ', '~']) {
    const r = open();
    r.cam.setViewport(w, h);
    r.cam.inset = inset;
    r.frames(60); r.press(key); r.tour.start();
    while (r.tour.index < AT.gate) r.tour.next();
    r.frames(1);
    r.cam.set(v(r.tour.stops[AT.gate].target));
    put = [];
    r.show(1);
    const facts = r.tour.stops[AT.gate].facts(), f = v(r.tour.stops[AT.gate].focus), a = r.cam.worldToScreen(f.x, f.y), z = r.cam.worldToScreen(f.x + f.w, f.y + f.h);
    assert.equal(put.map(([text]) => text).join(''), 'A 1B 1Y 0', `${w}x${h}, ${key}`);
    assert.equal(facts[0][1] + facts[1][1], '1  10', 'as the card has it');
    assert.ok(put.every(([, x, y]) => y > a.y && y < z.y), 'in the lit part');
    assert.ok(r.cam.s >= 24 - 1e-6 && r.cam.s <= 34 + 1e-6 && (w < 500 || r.cam.s > 33), `${w}x${h}: ${r.cam.s.toFixed(1)} px a unit`);
  }

  // While the machine plays, what is written beside the wires of stops 7 and 10 changes at most 2.5 times a second; when it stands
  // or is stepped it is what the wires are, in the same picture.
  let changes = 0;
  for (const id of ['gate', 'latch']) for (let speed = 0; speed < 6; speed++) {
    const r = open(), { rt } = r, { transport } = rt;
    r.frames(60); r.press('g'); r.tour.start();
    while (r.tour.index < AT[id]) r.tour.next();
    r.frames(2); while (r.tour.busy) r.tour.next();
    r.cam.set(v(r.tour.stops[AT[id]].target));
    /** What is written at each place, in one picture. */
    const look = () => { put = []; r.show(1); const all = put.map(([text]) => text); return id === 'gate' ? [all[0] + all[1], all[2] + all[3], all[4] + all[5]] : all.filter((text) => /^(row|column)/.test(text)); };
    const exact = (what) => {
      const now3 = look(), facts = r.tour.stops[AT.gate].facts();
      if (id === 'gate') assert.deepEqual(now3, [...facts[0][1].split('  ').map((bit, i) => 'AB'[i] + ' ' + bit), 'Y ' + facts[1][1]], `${id}, speed ${speed}: ${what}`);
      else assert.deepEqual(now3, look(), `${id}, speed ${speed}: ${what}`);
    };
    let was = look();
    assert.ok(id === 'gate' ? was.join() === 'A 1,B 1,Y 0' : /^row: [01],column: [01]$/.test(was.join()), `${id}: ${was}`);
    transport.setSpeed(speed); transport.play();
    const since = was.map(() => -99);
    for (let i = 0; i < 240; i++) {
      const now3 = look();
      now3.forEach((text, k) => { if (text === was[k]) return; assert.ok(i - since[k] >= 24, `${id}, speed ${speed}: "${was[k]}" stood for ${i - since[k]} pictures`); since[k] = i; changes++; });
      was = now3;
    }
    transport.pause();
    exact('exact when it stands');
    for (let i = 0; i < 6; i++) { transport.step('delay'); exact('and at every step'); }
  }
  assert.ok(changes > 20, `it was looked at while they changed: ${changes}`);

  // The dive.
  const d = open();
  assert.equal(d.tour.dive(), false, 'no key, no dive');
  d.frames(60); d.press('g'); d.frames(40);
  assert.equal(d.tour.diving, null);
  const p = d.rt.gm.probes, val = d.rt.getVal(), N = d.rt.netlist;
  assert.equal(d.tour.dive({ x: 3000, y: 600 }), false, 'a double-click beside the letter is not ours');
  const letter = d.tour.nearest({ x: 0, y: 0, s: 1 }).box, home = d.now();
  assert.ok(d.tour.dive());
  assert.equal(d.tour.diving, 'down');
  let before = d.now(), steps = 0;
  const path = [];
  while (d.tour.diving === 'down') {
    d.show(1);
    const now2 = d.now(), jump = Math.hypot(now2.x - before.x, now2.y - before.y) * before.s, zoom = now2.s / before.s;
    assert.ok(jump < 12 && zoom >= 1 - 1e-9 && zoom < 1.03, `one way without a jump: ${jump.toFixed(1)} px, x${zoom.toFixed(3)} at frame ${steps}`);
    path.push(now2.s);
    before = now2;
    if (++steps > 480) d.frames(1); // the rest at the bottom
    assert.ok(steps < 600);
  }
  assert.equal(d.tour.diving, 'there');
  assert.ok(steps > 450 && steps < 500, `about eight seconds: ${(steps / 60).toFixed(1)}`);
  assert.ok(home.s < 0.6 && before.s > 80);
  // What is in the middle: a transistor that is on, in the gate that keeps a lit dot of the letter.
  const gate = Array.from({ length: N.nGates }, (_, g) => g).find((g) => before.x > N.gX[g] && before.x < N.gX[g] + 4 && before.y > N.gY[g] && before.y < N.gY[g] + 4), q = N.gOut[gate];
  const bit = Array.from(p.vram).indexOf(q);
  assert.ok(bit >= 0 && val[q] === 1 && d.rt.accent[q], 'it keeps a lit dot of the key');
  assert.ok(before.x > letter.x && before.x < letter.x + letter.w && before.y > letter.y && before.y < letter.y + letter.h);
  assert.equal(N.gType[gate], 1, 'a NAND');
  const ins = [...N.gIn.slice(N.gInStart[gate], N.gInStart[gate + 1])].map((net) => val[net]);
  assert.ok(ins.includes(0), 'one of its inputs is 0, so a switch to the supply is closed');
  d.show(60);
  assert.equal(d.tour.diving, 'there', 'it rests');
  assert.match(d.tour.holding, /^This switch helps hold one dot of your /, 'it keeps the dot lit now, by the wires');
  d.tour.surface();
  assert.equal(d.tour.diving, 'up');
  assert.equal(d.tour.holding, '');
  let climb = 0;
  while (d.tour.diving) { d.show(1); assert.ok(climb++ < 300); }
  assert.ok(climb >= 120 && climb <= 180, `up in two to three seconds: ${(climb / 60).toFixed(1)}`);
  d.show(30);
  still(d.now(), d.cam.viewOf(d.home, 16), 'back up');
  // The way back can be cut short: by asking again, or by hand.
  d.tour.dive(); d.show(500); d.frames(1); d.tour.surface(); d.show(20); d.tour.surface();
  assert.equal(d.tour.diving, null);
  d.show(90);
  still(d.now(), d.cam.viewOf(d.home, 16), 'at once');
  // Any touch takes the camera, however small, also a press that moves nothing, also at the bottom.
  for (const [what, frames, take] of [['drag', 200, (c) => c.panBy(1, 0)], ['wheel', 200, (c) => c.zoomAt(700, 400, 1.01)], ['press', 200, (c) => { c.held = true; }], ['at the start', 1, (c) => { c.held = true; }], ['at the bottom', 484, (c) => c.panBy(1, 0)]]) {
    d.cam.held = false;
    d.cam.set(d.home, 16);
    assert.ok(d.tour.dive({ x: letter.x + letter.w / 2, y: letter.y + letter.h / 2 }), 'a double-click on the letter');
    d.show(frames);
    assert.ok(d.tour.diving, what);
    take(d.cam);
    d.show(2);
    assert.equal(d.tour.diving, null, what);
    d.cam.held = false;
    d.show(30);
    const at = d.now();
    d.show(30);
    still(d.now(), at, what);
  }
  // From the last card of the tour: the shell flies home first, and the dive begins there.
  arrive(n);
  assert.ok(n.tour.active && n.tour.dive());
  assert.equal(n.tour.active, false);
  n.cam.flyTo(n.home, { pad: 16 });
  let least = Infinity;
  n.show(600, () => { least = Math.min(least, n.cam.s); });
  assert.ok(least < 0.6 && n.cam.s > 80 && n.tour.diving, 'home, and then down');
  assert.ok(n.framed.at(-2).s < 0.6 && n.framed.at(-1).s > 80, 'the shell is told what is framed: the start, and the end');
  // The end leaves room for the shell's button over the lower edge of the free window: 44 px, 8 px above it.
  const latches = new Set(p.vram);
  for (const [w, h, inset] of [[1440, 900, { l: 0, t: 62, r: 0, b: 82 }], [1280, 720, { l: 0, t: 62, r: 66, b: 82 }], [1024, 768, { l: 0, t: 62, r: 66, b: 82 }], [390, 844, { l: 0, t: 62, r: 0, b: 190 }]]) {
    const r = open();
    r.cam.setViewport(w, h);
    r.cam.inset = inset;
    r.cam.set(r.home, 16);
    r.frames(60); r.press('g'); r.frames(40);
    assert.ok(r.tour.dive());
    r.show(520);
    const at = r.now(), it = Array.from({ length: N.nGates }, (_, g) => g).find((g) => N.gX[g] < at.x + 4 && N.gX[g] + 4 > at.x - 4 && latches.has(N.gOut[g]) && r.cam.worldToScreen(N.gX[g], 0).x < w / 2 && r.cam.worldToScreen(N.gX[g] + 4, 0).x > w / 2 && r.cam.worldToScreen(0, N.gY[g] + 4).y > h / 3 && r.cam.worldToScreen(0, N.gY[g]).y < h * 0.6);
    const top = r.cam.worldToScreen(0, N.gY[it]).y, low = r.cam.worldToScreen(0, N.gY[it] + 4).y;
    assert.ok(top >= inset.t && low <= h - inset.b - 52 - 8, `${w}x${h}: the gate from ${top.toFixed()} to ${low.toFixed()}, the button at ${h - inset.b - 52}`);
  }
  // Up again, as it came down: in every picture the letter touches the free part of the window, and nothing jumps.
  for (const [w, h, inset] of [[1440, 900, { l: 0, t: 62, r: 0, b: 82 }], [390, 844, { l: 0, t: 62, r: 0, b: 190 }]]) {
    const r = open();
    r.cam.setViewport(w, h);
    r.cam.inset = inset;
    r.cam.set(r.home, 16);
    r.frames(60); r.press('g'); r.frames(40);
    const box = r.tour.nearest({ x: 0, y: 0, s: 1 }).box, f = r.cam.free;
    const touches = (what) => {
      const a = r.cam.worldToScreen(box.x, box.y), z = r.cam.worldToScreen(box.x + box.w, box.y + box.h);
      assert.ok(z.x > f.x && a.x < f.x + f.w && z.y > f.y && a.y < f.y + f.h, `${w}x${h}: the letter is out of the window ${what}`);
    };
    assert.ok(r.tour.dive());
    while (r.tour.diving === 'down') { r.show(1); r.frames(1); touches('on the way down'); }
    r.show(60);
    r.tour.surface();
    let n = 0, was = r.now(), worst = 0;
    while (r.tour.diving) {
      r.show(1); n++;
      touches(`on the way up, picture ${n}`);
      const at = r.now();
      worst = Math.max(worst, Math.hypot(at.x - was.x, at.y - was.y) * Math.min(at.s, was.s));
      was = at;
    }
    assert.ok(n > 100 && worst < 40, `${w}x${h}: ${n} pictures, at most ${worst.toFixed(1)} px between two`);
  }
  // Stop 1: no word of the working memory is where the corner's buttons would cover it, and the keyboard is in the middle.
  for (const [w, h, inset, moved] of [[1440, 900, { l: 392, t: 62, r: 0, b: 82 }, true], [1024, 768, { l: 352, t: 62, r: 66, b: 82 }, true], [390, 844, { l: 0, t: 62, r: 0, b: 400 }, false]]) {
    const r = open();
    r.cam.setViewport(w, h);
    r.cam.inset = inset;
    r.frames(60); r.press('g'); r.tour.start();
    const { target, focus } = r.tour.stops[0], box = v(target), to = r.cam.viewOf(box), at = (y) => (y - to.y) * to.s + h / 2, ram = N.blockList.find((b) => b.id === 'ram'), k = v(focus),
      words = [0.15, 0.74].map((part) => at(ram.y + part * ram.h)), mid = (inset.t + h - inset.b) / 2;
    assert.equal(words[1] <= 0 || words[0] >= inset.t, moved, `${w}x${h}: the words stand from ${words.map((y) => y.toFixed()).join(' to ')}`);
    assert.ok(at(k.y) < mid && at(k.y + k.h) > mid, `${w}x${h}: the middle of the window is on the keyboard`);
    assert.ok(at(k.y) >= inset.t && at(k.y + k.h) <= h - inset.b, `${w}x${h}: the whole keyboard is free, from ${at(k.y).toFixed()} to ${at(k.y + k.h).toFixed()}`);
  }
  // From the last card after a longer text: the replay's letter stood in the corner, the reader's does not.
  const w = open();
  w.frames(60); for (const c of 'hello') w.press(c);
  w.press('g');
  w.tour.start(); while (w.tour.index < LAST) { w.tour.next(); if (w.tour.busy) w.tour.next(); }
  w.tour.next(); w.frames(2);
  assert.ok(w.tour.dive());
  w.show(620, () => w.frames(0)); w.frames(1);
  assert.ok(w.tour.holding);
  assert.equal(w.rt.screenText(), 'hellog');
  assert.ok(w.now().x > letter.x + 4.5 * letter.w, 'it is the sixth letter of the line');
  // Less motion: three pictures.
  const c = open({ calm: true });
  c.frames(60); c.press('g'); c.frames(20);
  c.framed.length = 0;
  assert.ok(c.tour.dive());
  const stills = [];
  while (c.tour.diving !== 'there') { c.turn(); c.show(1); if (stills.at(-1) !== c.cam.s) stills.push(c.cam.s); }
  assert.equal(stills.length, 3);
  assert.ok(stills[0] < stills[1] && stills[1] < stills[2]);

  // The nearest place.
  const e = open();
  assert.equal(e.tour.nearest(), null, 'before a key');
  e.frames(60); e.press('g'); e.frames(40);
  const view = (x, y, s) => e.tour.nearest({ x, y, s });
  const found = new Set();
  for (let x = 0; x <= 3572; x += 60) for (let y = 0; y <= 3764; y += 60) for (const s of [0.8, 3, 12, 60]) {
    const one = view(x, y, s);
    found.add(one.id);
    assert.equal(IDS[one.index], one.id);
    assert.ok(one.title && !/[{}]|tour\./.test(one.title + one.key));
    assert.ok(Math.abs(Math.hypot(one.x, one.y) - 1) < 1e-9 || (one.away === 0 && one.x === 0 && one.y === 0));
    const right = one.box.x + one.box.w / 2 - x; // it points that way
    if (Math.abs(one.x) > 0.01) assert.equal(Math.sign(one.x), Math.sign(right));
  }
  assert.deepEqual([...found].sort(), ['carry', 'gate', 'latch', 'load', 'pixel', 'store', 'switch'], 'each of the places is somewhere the nearest');
  assert.equal(view(1240, 700, 5).inView, false, 'the middle of the screen: nothing of the key');
  assert.equal(view(1240, 700, 5).id, 'pixel');
  assert.ok(view(1240, 990, 0.5).inView, 'in the whole machine it is in view');
  e.tour.nearest({ x: 2394, y: 1676, s: 3 }).go();
  assert.deepEqual([e.tour.active, IDS[e.tour.index]], [true, 'load']);
  assert.equal(e.tour.nearest(), null, 'the tour says it itself');
  e.tour.exit(); e.press('h'); e.frames(20);
  e.tour.nearest({ x: 2394, y: 1676, s: 3 }).go();
  assert.ok(!/now follows/.test(e.tour.stops[AT.load].note()), 'one asked for this key');
  return `the end runs to ${total}; the dive takes ${(steps / 60).toFixed(1)} s, from x${home.s.toFixed(2)} to x${before.s.toFixed(0)}`;
});
