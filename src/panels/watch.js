// The program at work: listing, the instruction's 32 bits, and what it does clock by clock.
// update(now) writes to the page only what changed since the last call.
//
// Every line, field and step leads to its place in the drawing: a click or Enter flies there and marks it,
// and the strip at the bottom names the place before that (places.js knows where things are).
import { h, setText, setAttr, flag } from '../ui/dom.js';
import { present, registerNow, explain, listing, retold, fitted, touched, busValue, hex } from './model.js';

const AIR = 4; // px above the first line (--sp-4 in style.js)
const SCROLL_EVERY = 1000; // ms between scrolls while the machine plays
const RUN_FOR = 8000; // ms "run to here" may take
const FIELD_ROWS = 8, CYCLES = 3, ITEMS = 4;

export function createWatch({ runtime, t, calm, highlight, places, busy }) {
  const { netlist, accent, probes } = runtime;
  const heard = touched(runtime);

  // ── where it is in the machine ────────────────────────────────────────────────────────────────
  // `ahead` answers with the place the pointer or the keyboard stands on: asked again after every change of
  // the machine, because the same row may name another register by then.
  let ahead = null;
  const goText = h('span', { id: 'prog-go' }), goSaid = h('span', { class: 'heard', role: 'status' });
  const strip = h('div', { class: 'goes' }, goText, goSaid);
  function name() {
    if (strip.hidden !== busy()) strip.hidden = busy();
    const p = ahead && ahead(), here = p && places.marked && places.marked.id === p.id;
    setText(goText, p ? t(here ? 'prog.go.here' : 'prog.go.to', { place: p.name() }) : places.marked ? t('prog.go.here', { place: places.marked.name() }) : t('prog.go.hint'));
    flag(strip, 'place', !!(p || places.marked));
  }
  const look = (fn) => { ahead = fn; name(); };
  function go(p) {
    if (!p || busy()) return;
    places.go(p);
    name();
    setText(goSaid, goText.textContent);
  }

  // ── listing ───────────────────────────────────────────────────────────────────────────────────
  const lines = h('div', { class: 'lines', tabindex: 0, role: 'listbox', 'aria-describedby': 'prog-go' });
  const followButton = h('button', { type: 'button', class: 'chip follow', tabindex: 0, hidden: true, onclick: () => { following = true; scrolledAt = -1e9; place(true); lines.focus({ preventScroll: true }); } });
  const runButton = h('button', { type: 'button', class: 'run', tabindex: -1, onclick: (e) => { e.stopPropagation(); run(); } });
  const saidText = h('span', { 'aria-live': 'polite' });
  const stopButton = h('button', { type: 'button', class: 'chip', tabindex: 0, onclick: () => endRun('prog.stopped') });
  const said = h('div', { class: 'said', hidden: true }, saidText, stopButton);
  const ruler = h('div', { class: 'ruler', 'aria-hidden': 'true' }); // a hundred characters wide, one line high
  const code = h('section', { class: 'code', 'data-part-of': 'source' }, ruler, lines, followButton, said);
  const wordOf = (i) => (i >= 0 && list.rows[i].address >= 0 ? places.word(list.rows[i].address) : null);

  let program = null, list = null, els = [];
  let nowRow = -1, nextRow = -1, cursor = -1, picked = -1;
  let marks = null, marked = [];
  let following = true, scrolledAt = -1e9, height = 0;
  let told = ''; // the language the comments were laid out in, by one of its texts
  let whole = null, columns = 0, ROW = 20; // the listing before it is fitted, its width in characters, the height of a line

  function build() {
    if (goal) { // it belonged to the program before
      clearTimeout(goal.timer);
      if (runtime.stopWhen === goal.test) runtime.stopWhen = null;
      goal = null;
    }
    say(null);
    program = runtime.program;
    whole = listing(program);
    following = true; scrolledAt = -1e9;
    fill();
    lines.scrollTop = 0;
  }
  /** The lines for the present width. */
  function fill() {
    told = t('prog.file');
    list = fitted(program.name === 'own' ? whole : retold(whole, t), program, columns || 48);
    nowRow = nextRow = cursor = picked = -1;
    marks = null; marked = [];
    runButton.remove();
    flag(code, 'under', false);
    followButton.hidden = true;
    els = list.rows.map((row, i) => {
      const el = h('div', { class: 'r', 'data-k': row.kind, role: 'option', id: 'prog-r' + i });
      if (row.address >= 0) flag(el, 'to', true);
      if (row.wide) flag(el, 'wide', true);
      if (row.kind === 'note' || row.kind === 'blank') el.append(words(row.parts));
      else {
        const at = h('span', { class: 'at' }, hex(row.address, 3).slice(2));
        if (row.kind !== 'code' && row.kind !== 'more') at.className = 'at quiet-at';
        const by = h('span', { class: 'by' }, row.bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ') + (row.more ? ' \u2026' : ''));
        el.append(at, by, words(row.parts));
      }
      return el;
    });
    lines.replaceChildren(...els);
  }
  /** The same program laid out again, for another width or in another language: the reader stays at the same line. */
  function refill() {
    const at = cursor >= 0 ? list.rows[cursor].address : -1;
    fill();
    update();
    if (at >= 0 && list.rowAt.has(at)) { setCursor(list.rowAt.get(at)); centre(cursor); }
  }
  function words(parts) {
    return h('code', {}, ...parts.map(([cls, text]) => h('span', { class: cls }, text)));
  }
  new ResizeObserver(([entry]) => {
    height = entry.contentRect.height;
    const { width: w, height: tall } = ruler.getBoundingClientRect();
    if (!height || !w) return;
    ROW = tall;
    const fits = Math.floor((entry.contentRect.width - ruler.offsetLeft - 8) / (w / 100));
    if (fits !== columns) {
      columns = fits;
      if (program && program === runtime.program) refill();
    }
    if (nowRow >= 0) place(true);
  }).observe(lines);

  /** Keep the current line in view: seldom while the machine plays, and gently when time is slow. */
  function place(force) {
    if (nowRow < 0 || !height || !following) return;
    const { playing, speeds, speedIndex } = runtime.transport, fast = playing && speeds[speedIndex].unit !== 'delay', now = performance.now();
    if (playing && !force && now - scrolledAt < SCROLL_EVERY) return;
    const top = nowRow * ROW, at = lines.scrollTop, edge = Math.min(3 * ROW, height / 4);
    if (!force && top >= at + edge && top + ROW <= at + height - edge) return;
    scrolledAt = now;
    const to = startOf(Math.round((top - height * 0.38) / ROW));
    const near = Math.abs(to - at) < height * 2;
    lines.scrollTo({ top: to, behavior: fast || force || !near || calm.matches ? 'auto' : 'smooth' });
  }
  /** The scroll position at which line k is the first one seen, and whole. */
  const startOf = (k) => (k > 0 ? k * ROW + AIR : 0);
  const centre = (i) => { lines.scrollTop = startOf(Math.round(i - (height || 7 * ROW) * 0.38 / ROW)); };
  const letGo = () => {
    if (!following || nowRow < 0) return;
    following = false;
    followButton.hidden = false;
  };
  lines.addEventListener('wheel', letGo, { passive: true });
  lines.addEventListener('touchmove', letGo, { passive: true });
  lines.addEventListener('pointerdown', (e) => { if (e.target === lines) letGo(); }); // the scroll bar

  const runnable = (i) => i >= 0 && list.rows[i].address >= 0 && ['code', 'more', 'label'].includes(list.rows[i].kind) && list.rowAt.has(list.rows[i].address);
  /** On a phone "Back to the current line" lies over the three lowest lines: while one of them is chosen it makes room for "Run to here". */
  function cover() {
    const y = picked < 0 ? -1 : picked * ROW + AIR - lines.scrollTop;
    flag(code, 'under', picked >= 0 && y < height + 2 * AIR && y + ROW > height - 3 * ROW);
  }
  lines.addEventListener('scroll', () => { if (picked >= 0) cover(); }, { passive: true });
  function pick(i) {
    if (picked >= 0) runButton.remove();
    picked = i;
    if (i >= 0) els[i].append(runButton);
    cover();
  }
  function setCursor(i) {
    if (cursor >= 0) { flag(els[cursor], 'cursor', false); els[cursor].removeAttribute('aria-selected'); }
    cursor = i;
    look(i < 0 ? null : () => wordOf(cursor));
    if (i < 0) return lines.removeAttribute('aria-activedescendant');
    const to = wordOf(i);
    if (to) setAttr(els[i], 'aria-description', t('prog.go.to', { place: to.name() }));
    flag(els[i], 'cursor', true);
    els[i].setAttribute('aria-selected', 'true');
    lines.setAttribute('aria-activedescendant', 'prog-r' + i);
  }
  lines.addEventListener('click', (e) => {
    choose(els.indexOf(e.target.closest('.r')));
  });
  /** One line is taken: its word is shown in the drawing, and it offers to be run to. */
  function choose(i) {
    if (busy() || i < 0 || list.rows[i].address < 0) return pick(-1);
    if (runtime.transport.playing) letGo(); // the line that was asked for stays in view
    setCursor(i);
    pick(runnable(i) ? i : -1);
    go(wordOf(i));
  }
  let over = -1;
  lines.addEventListener('pointerover', (e) => {
    over = els.indexOf(e.target.closest('.r'));
    look(wordOf(over) ? () => wordOf(over) : cursor >= 0 ? () => wordOf(cursor) : null);
  });
  lines.addEventListener('pointerleave', () => look(cursor >= 0 ? () => wordOf(cursor) : null));
  lines.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: Math.floor(height / ROW) - 1, PageUp: 1 - Math.floor(height / ROW), Home: -1e6, End: 1e6 }[e.key];
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (step) {
      const dir = Math.sign(step), from = cursor >= 0 ? cursor : nowRow >= 0 ? nowRow : 0;
      let i = Math.max(0, Math.min(els.length - 1, from + step));
      while (els[i] && list.rows[i].kind === 'blank' && els[i + dir]) i += dir;
      letGo();
      pick(-1);
      setCursor(i);
      const top = i * ROW, at = lines.scrollTop;
      if (top < at) lines.scrollTop = startOf(i); else if (top + 2 * ROW > at + height) lines.scrollTop = top + 2 * ROW - height + AIR;
    } else if (e.key === 'Enter' && cursor >= 0) {
      if (picked === cursor) run(); else choose(cursor);
    } else if (e.key === 'Escape' && (picked >= 0 || places.marked)) { pick(-1); places.clear(); name(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  lines.addEventListener('blur', () => setCursor(-1));

  // ── run to a line ─────────────────────────────────────────────────────────────────────────────
  let goal = null; // { address, test, timer }
  let saidTimer = 0, saying = null; // the words of the strip and their values, to say them again in another language
  function say(key, vars, stoppable = false) {
    clearTimeout(saidTimer);
    said.hidden = !key;
    saying = key ? [key, vars] : null;
    stopButton.hidden = !stoppable;
    if (!key) return;
    setText(saidText, t(key, vars));
    if (!stoppable) saidTimer = setTimeout(() => say(null), 6000);
  }
  function run() {
    const address = list.rows[picked].address;
    pick(-1);
    following = true;
    followButton.hidden = true;
    const speed = Math.max(0, runtime.transport.speeds.findIndex((s) => s.id === 'cycle'));
    const cycle = runtime.mode === 'fast' ? runtime.emu.cyc : runtime.gm.cyc;
    // The line may be the one that is about to run: then the program has to come round to it again.
    const test = (r) => r.gm.atInstructionBoundary && r.gm.pc === address && r.gm.cyc !== cycle;
    if (goal) clearTimeout(goal.timer);
    goal = { address, test, timer: setTimeout(() => endRun('prog.never'), RUN_FOR) };
    runtime.playUntil(test, speed);
    say('prog.running', { at: hex(address, 3) }, true);
  }
  function endRun(key) {
    if (!goal) return;
    const { address, test, timer } = goal;
    clearTimeout(timer);
    goal = null;
    // Something else (the tour) may have asked for another moment since: then time is not ours to stop.
    if (runtime.stopWhen === test) {
      runtime.stopWhen = null;
      runtime.transport.pause();
    }
    say(key, { at: hex(address, 3) });
  }
  function watchRun() {
    if (!goal || runtime.stopWhen === goal.test) {
      // The reader paused, or went back to real time: the goal is dropped, not left waiting.
      if (goal && (!runtime.transport.playing || runtime.mode === 'fast')) { runtime.stopWhen = null; endRun('prog.stopped'); }
      return;
    }
    const there = !runtime.transport.playing && runtime.gm.atInstructionBoundary && runtime.gm.pc === goal.address;
    endRun(there ? 'prog.arrived' : 'prog.stopped');
  }

  // ── the instruction ───────────────────────────────────────────────────────────────────────────
  const title = h('span', { class: 'mono' }), from = h('span', { class: 'quiet' });
  const cells = Array.from({ length: 32 }, (_, i) => h('i', { 'data-b': String(31 - i) }, '0'));
  const bits = h('div', { class: 'bits', role: 'img' }, ...cells);
  const fields = Array.from({ length: FIELD_ROWS }, (_, i) => {
    const el = h('button', { type: 'button', class: 'f', tabindex: i ? -1 : 0, 'aria-describedby': 'prog-go' });
    const name = h('span', { class: 'n' }), value = h('b'), text = h('span', { class: 'w' }), span = h('span', { class: 's' });
    el.append(name, value, text, span);
    return { el, name, value, text, span, ranges: [], register: -1, shown: NaN };
  });
  const rowsBox = h('div', { class: 'rows', role: 'group' }, ...fields.map((f) => f.el));
  const word = h('section', { class: 'word', 'data-part-of': 'fields' }, h('header', {}, title, from), bits, rowsBox);

  let info = null, lit = -1, bitsNow = -1, keyNow = -1, sourceNow = '';
  const inRanges = (ranges, b) => ranges.some(([hi, lo]) => b <= hi && b >= lo);
  function light(i) {
    if (i === lit) return;
    if (lit >= 0) flag(fields[lit].el, 'lit', false);
    lit = i;
    if (i >= 0) flag(fields[i].el, 'lit', true);
    const ranges = i >= 0 ? fields[i].ranges : [];
    for (let k = 0; k < 32; k++) flag(cells[k], 'lit', inRanges(ranges, 31 - k));
    highlight(i >= 0 ? probes.ir[ranges[ranges.length - 1][1]] : null);
    look(i >= 0 ? () => fieldPlace(lit) : null);
  }
  /** A field that names a register leads to the register; any other to its own bits. */
  const fieldPlace = (i) => (i < 0 || fields[i].el.hidden ? null : fields[i].register > 0 ? places.register(fields[i].register) : places.bits(fields[i].ranges));
  const fieldAt = (e) => {
    const b = e.target.dataset && e.target.dataset.b;
    return b === undefined ? fields.findIndex((f) => f.el.contains(e.target)) : fields.findIndex((f) => !f.el.hidden && inRanges(f.ranges, +b));
  };
  for (const box of [bits, rowsBox]) {
    box.addEventListener('pointerover', (e) => light(fieldAt(e)));
    box.addEventListener('pointerleave', () => light(-1));
    box.addEventListener('focusin', (e) => light(fieldAt(e)));
    box.addEventListener('focusout', () => light(-1));
    box.addEventListener('click', (e) => { const i = fieldAt(e); if (i >= 0) go(fieldPlace(i)); });
  }
  rove(rowsBox);

  function showFields() {
    fields.forEach((f, i) => {
      const row = info.rows[i];
      if (f.el.hidden !== !row) f.el.hidden = !row;
      if (!row) return;
      f.ranges = row.ids.map((id) => { const x = info.fields.find((y) => y.id === id); return [x.hi, x.lo]; });
      setText(f.name, t('prog.name.' + row.name));
      setText(f.value, row.value);
      setText(f.text, t(row.key, row.vars));
      f.register = row.register;
      f.isInput = row.name !== 'rd';
      f.shown = NaN;
      if (row.register <= 0) { setText(f.span, ''); flag(f.span, 'key', false); }
    });
    const starts = new Set(info.fields.map((f) => f.hi));
    for (let k = 1; k < 32; k++) flag(cells[k], 'cut', starts.has(31 - k));
    setText(title, info.assembly);
    if (lit >= 0) { const i = lit; lit = -1; light(info.rows[i] ? i : -1); }
  }

  function showBits(at) {
    const live = at.source !== 'memory';
    const val = runtime.getVal(), ir = probes.ir;
    const value = live ? busValue(val, ir) : at.word;
    const key = live ? busValue(accent, ir) : 0;
    if (value !== bitsNow || key !== keyNow) {
      const changed = bitsNow === -1 ? 0xffffffff : (value ^ bitsNow) | (key ^ keyNow);
      for (let b = 0; b < 32; b++) {
        if (!((changed >>> b) & 1)) continue;
        const cell = cells[31 - b], one = (value >>> b) & 1;
        cell.firstChild.data = one ? '1' : '0';
        flag(cell, 'on', one);
        flag(cell, 'key', (key >>> b) & 1);
      }
      bitsNow = value;
      keyNow = key;
    }
    if (sourceNow !== at.source) { sourceNow = at.source; setText(from, t('prog.from.' + at.source)); }
  }

  /** What the registers named by the instruction hold now: hex, and decimal while it is short. */
  function showRegisters() {
    for (const f of fields) {
      if (f.register <= 0 || f.el.hidden) continue;
      const { value: v, key } = registerNow(runtime, f.register, f.isInput);
      flag(f.span, 'key', key !== 0);
      if (v === f.shown) continue;
      f.shown = v;
      setText(f.span, v < 10 ? String(v) : v < 100000 ? `${hex(v)} \u00b7 ${v}` : (v | 0) < 0 && (v | 0) > -100000 ? String(v | 0).replace('-', '\u2212') : hex(v));
    }
  }

  // ── clock by clock ────────────────────────────────────────────────────────────────────────────
  const cycles = Array.from({ length: CYCLES }, (_, c) => {
    const name = h('div', { class: 'st' });
    const items = Array.from({ length: ITEMS }, (_, i) => h('button', { type: 'button', class: 'do', tabindex: c + i ? -1 : 0, 'aria-describedby': 'prog-go' }, ' '));
    return { el: h('div', { class: 'cy' }, name, h('div', { class: 'is' }, ...items)), name, items, step: null };
  });
  const all = h('div', { class: 'all', role: 'group' }, ...cycles.map((c) => c.el));
  const stepsTitle = h('h3');
  const steps = h('section', { class: 'steps', 'data-part-of': 'cycles' }, stepsTitle, all);
  let litDo = null;
  const lightDo = (el) => {
    if (el === litDo) return;
    if (litDo) flag(litDo, 'lit', false);
    litDo = el;
    if (el) flag(el, 'lit', true);
    const item = el && itemOf(el);
    highlight(item ? netlist.pins[item.signal][0] : null);
    look(el ? () => stepPlace(litDo) : null);
  };
  const stepPlace = (el) => { const item = el && !el.hidden && itemOf(el); return item ? places.step(item, info.address) : null; };
  const itemOf = (el) => { for (const c of cycles) { const i = c.items.indexOf(el); if (i >= 0) return c.step && c.step.items[i]; } return null; };
  all.addEventListener('pointerover', (e) => lightDo(e.target.closest('.do')));
  all.addEventListener('pointerleave', () => lightDo(null));
  all.addEventListener('focusin', (e) => lightDo(e.target.closest('.do')));
  all.addEventListener('focusout', () => lightDo(null));
  all.addEventListener('click', (e) => { const el = e.target.closest('.do'); if (el) go(stepPlace(el)); });
  rove(all);
  // After a click the shell gives Enter and Space to the machine; on these buttons they press the button.
  for (const box of [rowsBox, all]) box.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation(); });

  function showSteps() {
    cycles.forEach((c, k) => {
      const step = (c.step = info.steps[k] || null);
      if (c.el.hidden !== !step) c.el.hidden = !step;
      if (!step) return;
      setText(c.name, t('prog.state.' + step.state));
      c.items.forEach((el, i) => {
        const item = step.items[i];
        if (el.hidden !== !item) el.hidden = !item;
        if (!item) return;
        el.firstChild.data = t(item.key, item.vars);
      });
    });
  }
  function showLive(at) {
    const val = runtime.getVal();
    const whole = at.source === 'sampled';
    flag(steps, 'whole', whole);
    cycles.forEach((c) => {
      if (!c.step) return;
      const now = c.step.state === at.state;
      flag(c.el, 'now', now);
      if (now) setAttr(c.el, 'aria-current', 'step'); else if (c.el.hasAttribute('aria-current')) c.el.removeAttribute('aria-current');
      c.step.items.forEach((item, i) => {
        const el = c.items[i];
        const value = busValue(val, netlist.pins[item.signal]);
        flag(el, 'one', now && value);
        // It happens while the wire has the value that makes it happen, in the phase it is meant for.
        flag(el, 'live', now && value === item.on && at.phase >> 1 === item.phase >> 1);
        if (item.ask) {
          // The answer is a latch: it is known from the branch cycle on.
          const known = now || whole;
          const taken = val[probes.tk];
          const key = known ? (taken ? 'prog.do.taken' : 'prog.do.nottaken') : item.key;
          const text = t(key, item.vars);
          if (el.firstChild.data !== text) el.firstChild.data = text;
        }
        if (el === litDo || el.title) setAttr(el, 'title', now ? t('prog.wire', { signal: item.signal, value }) : item.signal);
        else el.title = item.signal;
      });
    });
  }

  // ── every change of the machine ───────────────────────────────────────────────────────────────
  function update() {
    if (runtime.program !== program) { places.clear(); build(); }
    watchRun();
    const at = present(runtime);
    const row = list.rowAt.has(at.address) ? list.rowAt.get(at.address) : -1;
    const next = at.pc !== at.address && list.rowAt.has(at.pc) && runtime.mode === 'gate' ? list.rowAt.get(at.pc) : -1;
    if (row !== nowRow) {
      if (nowRow >= 0) flag(els[nowRow], 'now', false);
      if (row >= 0) flag(els[row], 'now', true);
      nowRow = row;
    }
    if (next !== nextRow) {
      if (nextRow >= 0) els[nextRow].removeAttribute('data-next');
      if (next >= 0) els[next].setAttribute('data-next', t('prog.next'));
      nextRow = next;
    }
    place(false);
    const set = heard.read();
    if (set !== marks) {
      marks = set;
      for (const i of marked) flag(els[i], 'key', false);
      marked = [...set].filter((a) => list.rowAt.has(a)).map((a) => list.rowAt.get(a));
      for (const i of marked) flag(els[i], 'key', true);
    }
    const said = explain(at.word, at.address);
    if (said !== info) { info = said; showFields(); showSteps(); }
    showBits(at);
    showRegisters();
    showLive(at);
    name();
  }

  function texts() {
    setAttr(lines, 'aria-label', t('prog.list'));
    setText(followButton, t('prog.follow'));
    setText(runButton, t('prog.runTo'));
    setText(stopButton, t('prog.stop'));
    if (saying) setText(saidText, t(...saying));
    setText(stepsTitle, t('prog.steps'));
    setAttr(all, 'aria-label', t('prog.steps'));
    setAttr(rowsBox, 'aria-label', t('prog.bits'));
    setAttr(bits, 'aria-label', t('prog.bits'));
    sourceNow = '';
    if (program && program.name !== 'own' && program === runtime.program && told !== t('prog.file')) refill();
    if (nextRow >= 0) els[nextRow].setAttribute('data-next', t('prog.next'));
    if (info) { showFields(); showSteps(); }
    if (goSaid.textContent) setText(goSaid, places.marked ? t('prog.go.here', { place: places.marked.name() }) : ''); // the last thing said about a place, in the language of now
    name();
  }

  /** The listing at one instruction, as if the reader had walked there. */
  function point(address) {
    if (runtime.program !== program) build();
    const i = list.rowAt.has(address) ? list.rowAt.get(address) : -1;
    if (i < 0) return;
    following = false;
    followButton.hidden = false;
    lines.focus({ preventScroll: true });
    setCursor(i);
    centre(i);
    if (!busy()) places.mark(wordOf(i));
    name();
  }

  return { parts: [code, word, steps], strip, update, texts, point, reset() { light(-1); lightDo(null); pick(-1); look(null); places.clear(); } };
}

/** One Tab stop for a group of buttons; the arrows move inside it. */
export function rove(box, onMove = null) {
  box.addEventListener('keydown', (e) => {
    const dir = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!dir || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const items = [...box.querySelectorAll('button')].filter((b) => !b.hidden && b.offsetParent);
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    const to = items[(i + dir + items.length) % items.length];
    items.forEach((b) => { b.tabIndex = b === to ? 0 : -1; });
    to.focus();
    if (onMove) onMove(to);
    e.preventDefault();
    e.stopPropagation();
  });
}
