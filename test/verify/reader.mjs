// The page as a reader without a mouse, a reader who wants less motion, and a reader of plain text use it.
//   PAK_PAGE=build/x.html node test/verify/reader.mjs [keys|calm|text]
// Findings go to verify-logs/page/reader-<part>.json, a picture of each kind to verify-logs/page/reader-<part>-*.png.
import { launch, SIZES, OUT, openPage, key, tourState, settled, startTour, findings } from './kit.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const only = process.argv[2];
const { check, end, list } = findings('reader' + (only ? '-' + only : ''));
const browser = await launch();
const out = { walks: [], operated: [], calm: [], text: [], notes: [] };
mkdirSync(OUT, { recursive: true });
let shots = 0;
/** A check that keeps a picture of what it saw when it fails. */
async function look(page, ok, what, more) {
  if (check(ok, what, more) || shots >= 24) return ok;
  const file = `reader-${only || 'all'}-${String(++shots).padStart(2, '0')}-${what.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.png`;
  list[list.length - 1].picture = `verify-logs/page/${file}`; // before the wait: the sizes run side by side
  await page.screenshot({ path: join(OUT, file) }).catch(() => {});
  return ok;
}

/** In the page: the control that has the focus, and what a reader sees of it. */
function focused() {
  const e = document.activeElement;
  if (!e || e === document.body) return null;
  const r = e.getBoundingClientRect(), s = getComputedStyle(e), frame = document.querySelector('.focus-frame');
  // The part of it that is on the screen: scrolling boxes cut it off too.
  let [l, t, rt, b] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)];
  for (let p = e.parentElement; p; p = p.parentElement) if (getComputedStyle(p).overflowY !== 'visible' && p !== document.body && p !== document.documentElement) {
    const q = p.getBoundingClientRect();
    [l, t, rt, b] = [Math.max(l, q.left), Math.max(t, q.top), Math.min(rt, q.right), Math.min(b, q.bottom)];
  }
  const big = r.height > innerHeight * 0.4, top = document.elementFromPoint((l + rt) / 2, (t + b) / 2);
  const shown = (style) => style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 1 && !/, 0\)$/.test(style.outlineColor);
  // A text field may show its focus on the frame around it.
  const lum = (c) => { const [x, y, z] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
  const field = e.localName === 'textarea' && e.parentElement, around = field && Math.max(...[e.parentElement, e.parentElement.parentElement].map((p) => { const c = getComputedStyle(p); return parseFloat(c.borderTopWidth) ? (lum(c.borderTopColor) + 0.05) / (lum('rgb(16,21,30)') + 0.05) : 0; }));
  if (!e.dataset.vid) e.dataset.vid = String(window.__vid = (window.__vid || 0) + 1);
  return {
    vid: e.dataset.vid, tag: e.localName, text: (e.getAttribute('aria-label') || e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60),
    ring: shown(s) || (e.id === 'scene' && !!frame && +getComputedStyle(frame).opacity > 0.5) || around >= 3,
    inView: rt - l > 0 && b - t > 0 && (big ? b - t > 40 : rt - l > r.width - 2 && b - t > r.height - 2),
    uncovered: e.id === 'scene' || (!!top && (e.contains(top) || top.contains(e))),
  };
}
/** In the page: every control a mouse could use now. Members of a radio group or menu count once: arrows move there. */
function offered() {
  const seen = [];
  const scope = document.querySelector('dialog[open]') || document;
  for (const e of scope.querySelectorAll('button, a[href], input, select, textarea, summary, canvas[tabindex], [role=button], [role=radio], [role=tab], [tabindex="0"]')) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === 'hidden' || e.disabled || e.closest('[hidden], [inert], [aria-hidden=true]')) continue;
    let o = 1; for (let p = e; p; p = p.parentElement) o *= +getComputedStyle(p).opacity;
    if (o < 0.1) continue;
    let group = e.closest('[role=radiogroup], [role=tablist], [role=listbox], [role=menu], [role=toolbar]');
    // One Tab stop for a row of buttons, arrows inside it: some of them carry tabindex -1.
    const row = !group && e.closest('[role=group]');
    if (row && row.querySelector('button[tabindex="0"]') && row.querySelector('button[tabindex="-1"]')) group = row;
    if (!e.dataset.vid) e.dataset.vid = String(window.__vid = (window.__vid || 0) + 1);
    if (group && !group.dataset.gid) group.dataset.gid = 'g' + e.dataset.vid;
    seen.push({ vid: e.dataset.vid, group: group ? group.dataset.gid : null, text: (e.getAttribute('aria-label') || e.innerText || e.id).trim().replace(/\s+/g, ' ').slice(0, 60) });
  }
  return seen;
}

/** Tab through all there is. Reports what cannot be reached, has no name, no visible focus, or lies under something. */
async function walk(page, where, tab = 'Tab') {
  const steps = [], seen = new Set();
  let idle = 0;
  for (let i = 0; i < 70; i++) {
    await page.keyboard.press(tab);
    await page.waitForTimeout(25);
    const f = await page.evaluate(focused);
    if (!f) { if (++idle > 1) break; continue; } // the browser's own turn
    if (seen.has(f.vid)) break;
    seen.add(f.vid);
    // "- button "Zoom in"", quoted as a whole when the name has a colon in it, or "- textbox: what is in it".
    let tree = (await page.locator(`[data-vid="${f.vid}"]`).first().ariaSnapshot().catch(() => '')).split('\n')[0].replace(/^- /, '');
    if (/^'/.test(tree)) tree = tree.slice(1, tree.lastIndexOf("'")).replace(/''/g, "'");
    f.role = /^\w+/.exec(tree)?.[0] || '';
    f.name = /^\w+ "((?:[^"\\]|\\.)*)"/.exec(tree)?.[1] || '';
    if (!f.name && f.tag === 'summary') f.name = f.text; // the snapshot gives a summary's words, but not as a name
    steps.push(f);
  }
  const all = await page.evaluate(offered);
  const groups = new Set(all.filter((o) => o.group && seen.has(o.vid)).map((o) => o.group));
  const missed = all.filter((o) => !seen.has(o.vid) && !groups.has(o.group));
  // Inside such a group an arrow must lead to the others.
  for (const gid of groups) {
    const mine = all.filter((o) => o.group === gid), start = mine.find((o) => seen.has(o.vid));
    if (mine.length < 2) continue;
    await page.evaluate((v) => document.querySelector(`[data-vid="${v}"]`)?.focus(), start.vid);
    const went = new Set([start.vid]);
    for (let i = 0; i < mine.length; i++) { await page.keyboard.press('ArrowDown'); const f = await page.evaluate(focused); if (f) went.add(f.vid); }
    const lost = mine.filter((o) => !went.has(o.vid));
    await look(page, !lost.length, `${where}: arrows reach every member of a group`, lost.map((o) => o.text).join(' | '));
  }
  await look(page, steps.length > 0, `${where}: ${tab} reaches the controls`, 'nothing took the focus');
  await look(page, !missed.length, `${where}: every control is reached with ${tab}`, missed.map((o) => o.text).join(' | '));
  for (const f of steps) {
    if (!f.name || !f.ring || !f.inView || !f.uncovered) await page.evaluate((v) => document.querySelector(`[data-vid="${v}"]`)?.focus(), f.vid);
    await look(page, !!f.name, `${where}: a control without a name`, `${f.tag} ${f.text}`);
    await look(page, f.ring, `${where}: focus is not visible`, f.name || f.text);
    await look(page, f.inView, `${where}: focus goes out of view`, f.name || f.text);
    await look(page, f.uncovered, `${where}: the focused control is covered`, f.name || f.text);
  }
  out.walks.push({ where, tab, reached: steps.length, offered: all.length, order: steps.map((f) => `${f.role} ${f.name}`) });
  return steps;
}
/** Tab until the control with this name has the focus. */
async function reach(page, name, limit = 60) {
  const want = (s) => (name instanceof RegExp ? name.test(s) : s === name);
  for (let i = 0; i < limit; i++) {
    const f = await page.evaluate(focused);
    if (f && want(f.text)) return true;
    await page.keyboard.press('Tab');
    await page.waitForTimeout(20);
  }
  return false;
}
const state = (page) => page.evaluate(() => {
  const { app, runtime, tour, panels } = pressAnyKeyApp, s = runtime.transport.status();
  return { s: +app.camera.s.toFixed(4), x: Math.round(app.camera.x), y: Math.round(app.camera.y), playing: runtime.transport.playing, speed: runtime.transport.speedIndex, cycle: s.cycle, elapsed: s.elapsed, phase: s.phase,
    tour: tour.active, stop: tour.index, panel: panels.visible, lang: document.documentElement.lang, dialog: !!document.querySelector('dialog[open]'), menu: [...document.querySelectorAll('.menu')].some((m) => !m.hidden),
    part: !!document.querySelector('.part:not([hidden])'), program: runtime.program.name, typed: runtime.typed };
});
/** Reach a control with Tab, use it, and see that it did its work. */
async function use(page, where, name, press, did, wait = 500) {
  await page.keyboard.press('Shift+Tab'); // from wherever the last one left the focus
  const found = await reach(page, name);
  await look(page, found, `${where}: ${name} can be reached`);
  if (!found) return false;
  const before = await state(page);
  await page.keyboard.press(press);
  await page.waitForTimeout(wait);
  const after = await state(page), ok = did(before, after);
  out.operated.push(`${where}: ${name}, ${press}: ${ok ? 'works' : 'DOES NOT WORK'}`);
  await look(page, ok, `${where}: ${name} works with ${press}`, JSON.stringify({ before, after }));
  return ok;
}
/** In an open menu: the arrow down until the item with these words has the focus. */
async function choose(page, words) {
  for (let i = 0; i < 12; i++) {
    if (words.includes((await page.evaluate(focused))?.text)) return true;
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(20);
  }
  return false;
}
const PAPERS = [['Text version of the tour', 'Екскурсія текстом'], ['Keys and gestures', 'Клавіші та жести'], ['What is simulated and what is not', 'Що змодельовано, а що ні']];
const free = async (page, letter = 'a') => { // the free view, by the card's own button
  await key(page, letter);
  await page.waitForTimeout(500);
  await reach(page, /explore|look around|on my own|myself/i);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(900);
};

// ── 1. the keyboard alone ────────────────────────────────────────────────────────────────────────
// The three sizes side by side in one browser: nothing here depends on how long a thing takes. Part 2 measures
// time, so it goes one page at a time.
if (!only || only === 'keys') await Promise.all(SIZES.map(async (size) => {
  const at = size.name, wide = size.width > 1100;
  let page = await openPage(browser, size);
  await walk(page, `${at} opening`);
  await page.context().close();
  page = await openPage(browser, size);
  await key(page, 'a');
  await page.waitForTimeout(500);
  await walk(page, `${at} offer card`);
  await page.context().close();
  if (wide) { // the way a Mac reaches every button when "press Tab to highlight each item" is off
    page = await openPage(browser, size);
    await key(page, 'a');
    await page.waitForTimeout(500);
    await walk(page, `${at} offer card`, 'Alt+Tab');
    await page.context().close();
  }

  page = await openPage(browser, size);
  await free(page);
  await look(page, !(await page.evaluate(() => !!document.querySelector('.intro:not([hidden])'))), `${at}: the card's second button opens the free view by keyboard`);
  await walk(page, `${at} free view`);
  if (size.width > 700) {
    await use(page, at, 'Zoom in', 'Enter', (a, b) => b.s > a.s * 1.3);
    await use(page, at, 'Zoom out', 'Space', (a, b) => b.s < a.s * 0.8);
    await use(page, at, 'Zoom in', 'Enter', (a, b) => b.s > a.s * 1.3);
    await use(page, at, 'Whole machine', 'Enter', (a, b) => b.s < a.s, 1100);
  }
  await use(page, at, 'Pause', 'Enter', (a, b) => a.playing && !b.playing);
  const moved = (a, b) => b.cycle !== a.cycle || b.elapsed !== a.elapsed || b.phase !== a.phase;
  await use(page, at, 'Step forward', 'Enter', moved);
  await use(page, at, 'Step back', 'Enter', moved);
  await use(page, at, 'Play', 'Space', (a, b) => !a.playing && b.playing);
  await use(page, at, /^Speed/, 'Enter', (a, b) => b.menu, 250);
  const speedWas = (await state(page)).speed; // which speeds the menu offers is the page's affair
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  let s = await state(page);
  await look(page, s.speed !== speedWas && !s.menu, `${at}: a speed is chosen with the arrow and Enter`, JSON.stringify(s));
  await look(page, /^Speed/.test((await page.evaluate(focused))?.text || ''), `${at}: the focus comes back to the speed button`);
  if (size.width > 700) {
    await use(page, at, 'UK Українська', 'Enter', (a, b) => b.lang === 'uk');
    await use(page, at, 'EN English', 'Enter', (a, b) => b.lang === 'en');
  }
  // the papers
  for (let i = 0; i < 3; i++) {
    const opened = await use(page, at, 'More about this page', 'Enter', (a, b) => b.menu, 250);
    if (!opened) break;
    await look(page, await choose(page, PAPERS[i]), `${at}: paper ${i + 1} is in the menu`);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await look(page, (await state(page)).dialog, `${at}: paper ${i + 1} opens from the menu by keyboard`);
    if (i === 0) await walk(page, `${at} text version`);
    const scrolls = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d ? d.scrollHeight > d.clientHeight + 4 : false; });
    if (scrolls) {
      await page.keyboard.press('PageDown');
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(400);
      await look(page, await page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollTop > 0 || [...d.querySelectorAll('*')].some((e) => e.scrollTop > 0); }), `${at}: paper ${i + 1} scrolls by keyboard`);
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await look(page, !(await state(page)).dialog, `${at}: Escape closes paper ${i + 1}`);
    await look(page, /More about/.test((await page.evaluate(focused))?.text || ''), `${at}: the focus comes back after paper ${i + 1}`, JSON.stringify(await page.evaluate(focused)));
  }
  // the shortcuts, from the drawing
  await page.keyboard.press('Home');
  await page.waitForTimeout(900);
  const short = async (k, did, what, wait = 700) => { const a = await state(page); await page.keyboard.press(k); await page.waitForTimeout(wait); const b = await state(page), ok = did(a, b); out.operated.push(`${at}: ${k}: ${ok ? 'works' : 'DOES NOT WORK'}`); await look(page, ok, `${at}: ${k} ${what}`, JSON.stringify({ a, b })); };
  await short('Alt+ArrowUp', (a, b) => b.s > a.s * 1.3, 'zooms in');
  await short('Alt+ArrowDown', (a, b) => b.s < a.s * 0.8, 'zooms out');
  await short('ArrowRight', (a, b) => b.x > a.x, 'moves the drawing');
  await short('Home', (a, b) => a.x !== b.x || a.s !== b.s, 'shows the whole machine', 1100);
  await short('Alt+Enter', (a, b) => b.s > a.s * 1.2, 'goes one level in', 1200);
  await short('Alt+Enter', (a, b) => b.s > a.s * 1.2, 'goes one level in again', 1200);
  await short('Escape', (a, b) => b.s < a.s * 0.9, 'goes one level out', 1200);
  await short('Alt+0', (a, b) => b.s < a.s, 'shows the whole machine', 1200);
  await short('Alt+Space', (a, b) => a.playing && !b.playing, 'pauses');
  await short('Alt+ArrowLeft', moved, 'steps back');
  await short('Alt+ArrowRight', moved, 'steps forward');
  await short('Alt+Space', (a, b) => !a.playing && b.playing, 'plays');
  // a part of the drawing: a mouse clicks it and reads what it is and does
  const asked = [];
  for (const k of ['Enter', 'Space', 'Alt+Enter']) { await page.evaluate(() => document.querySelector('#scene').focus()); await page.keyboard.press(k); await page.waitForTimeout(700); asked.push((await state(page)).part); }
  await look(page, asked.some(Boolean), `${at}: the card about a part of the drawing can be opened without a mouse`, 'Enter, Space and Alt+Enter on the drawing do not open it');
  await page.context().close();

  // the part card itself, opened by a click
  page = await openPage(browser, size);
  await free(page);
  await page.evaluate(() => pressAnyKeyApp.app.flyTo(pressAnyKeyApp.scene.places?.adder ?? { x: 1250, y: 1376, w: 60, h: 40 }));
  await page.waitForTimeout(1100);
  const spot = await page.evaluate(() => { const f = pressAnyKeyApp.app.camera.free; return [f.x + f.w / 2, f.y + f.h / 2]; });
  await (size.phone ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
  await page.waitForTimeout(800);
  if (await look(page, (await state(page)).part, `${at}: a click on the drawing opens the part card`)) {
    await walk(page, `${at} part card`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await look(page, !(await state(page)).part, `${at}: Escape closes the part card`);
  }
  await page.context().close();

  // the tour, by its buttons
  page = await openPage(browser, size);
  await key(page, 'g');
  await page.waitForTimeout(500);
  await reach(page, /^Follow/);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  await look(page, (await state(page)).tour, `${at}: the tour starts with Tab and Enter`);
  await settled(page);
  await walk(page, `${at} tour stop 1`);
  const { count } = await tourState(page), carry = await page.evaluate(() => pressAnyKeyApp.tour.stops.findIndex((x) => x.id === 'carry'));
  for (let i = 1; i < count; i++) {
    await settled(page);
    const ok = await reach(page, 'Next');
    if (!ok) { await look(page, false, `${at}: Next is reached at stop ${i}`); break; }
    await page.keyboard.press(i % 2 ? 'Enter' : 'Space');
    await page.waitForTimeout(150);
    const t = await tourState(page);
    if (!await look(page, t.index === i, `${at}: Next works at stop ${i}`, JSON.stringify(t))) break;
    if (i === carry) {
      await settled(page);
      await walk(page, `${at} tour, the carry`);
      const again = await reach(page, 'Watch again');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300);
      await look(page, again && (await tourState(page)).busy, `${at}: "Watch again" works by keyboard`);
      await settled(page);
    }
  }
  await settled(page);
  await walk(page, `${at} tour, last stop`);
  await reach(page, 'Back');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await look(page, (await tourState(page)).index === count - 2, `${at}: Back works by keyboard`);
  await settled(page);
  await reach(page, 'Next');
  await page.keyboard.press('Enter');
  await settled(page);
  // The last card has a "Finish" button, or it turns into what to do next once the ending has played.
  const choices = await page.evaluate(() => [...document.querySelectorAll('.card .choices button')].filter((b) => b.offsetWidth).map((b) => b.innerText.trim()));
  out.operated.push(`${at}: the last card offers ${choices.length ? choices.join(' | ') : 'Finish'}`);
  if (choices.length) {
    await look(page, choices.length >= 3, `${at}: the last card offers what to do next`, choices.join(' | '));
    for (const name of choices) await look(page, await reach(page, name), `${at}: "${name}" on the last card can be reached`);
    await page.keyboard.press('Escape');
  } else {
    await look(page, await reach(page, 'Finish'), `${at}: Finish can be reached`);
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(1300);
  await look(page, !(await state(page)).tour, `${at}: the tour is left by keyboard from its last card`);
  await walk(page, `${at} after the tour`);
  await page.context().close();

  // the Program panel, the programs and the editor
  page = await openPage(browser, size);
  await free(page);
  const named = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetWidth).map((b) => (b.getAttribute('aria-label') || b.innerText).trim()));
  const door = named.find((n) => /^Program\b/.test(n));
  if (await look(page, !!door, `${at}: there is a button for the Program panel`, named.join(' | '))) {
    await use(page, at, door, 'Enter', (a, b) => b.panel, 500);
    await walk(page, `${at} Program panel`);
    const wrote = await reach(page, /Write your own/);
    if (await look(page, wrote, `${at}: "Write your own" is reached`)) {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(400);
      let inField = false;
      for (let i = 0; i < 30 && !inField; i++) { inField = await page.evaluate(() => document.activeElement.localName === 'textarea'); if (!inField) await page.keyboard.press('Tab'); }
      await look(page, inField, `${at}: the editor's field is reached`);
      const before = (await state(page)).typed;
      await page.keyboard.type('# hi ');
      await look(page, (await state(page)).typed === before, `${at}: what is typed in the editor stays out of the machine`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      const next = await page.evaluate(focused);
      await look(page, next && next.tag !== 'textarea', `${at}: Escape leads out of the editor's field`, JSON.stringify(next));
      await walk(page, `${at} editor`);
    }
  }
  await look(page, !page.problems.length, `${at}: no page errors with the keyboard`, page.problems.join(' | '));
  await page.context().close();
}));

// ── 2. less motion ───────────────────────────────────────────────────────────────────────────────
/** In the page: what the reader sees change after this moment, frame by frame, for `span` ms. */
function watchPicture(span) {
  const scene = document.querySelector('#scene'), veil = document.querySelector('#veil');
  const c = document.createElement('canvas'), W = (c.width = 180), H = (c.height = Math.round((180 * innerHeight) / innerWidth)), g = c.getContext('2d', { willReadFrequently: true });
  let was = null, veilWas = null;
  const from = performance.now(), changes = [], moving = new Map(), rects = [];
  window.__seen = new Promise((done) => {
    const f = () => {
      const now = performance.now() - from;
      g.globalAlpha = 1; g.drawImage(scene, 0, 0, W, H);
      const o = +getComputedStyle(veil).opacity;
      if (o > 0) { g.globalAlpha = o; g.drawImage(veil, 0, 0, W, H); }
      const d = g.getImageData(0, 0, W, H).data;
      let n = 0;
      if (was) for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - was[i]) + Math.abs(d[i + 1] - was[i + 1]) + Math.abs(d[i + 2] - was[i + 2]) > 24) n++;
      if (n > 4 || (veilWas !== null && Math.abs(o - veilWas) > 0.01)) changes.push([Math.round(now), n]);
      was = d; veilWas = o;
      for (const a of document.getAnimations()) {
        const t = a.effect.getComputedTiming(), name = `${a.animationName || a.transitionProperty} on ${a.effect.target?.className || a.effect.target?.id || a.effect.target?.localName}`;
        if (a.playState === 'running') moving.set(name, Number.isFinite(t.endTime) ? Math.round(t.endTime) : 'for ever');
      }
      const card = document.querySelector('.card:not([hidden])')?.getBoundingClientRect();
      if (card) { const r = [card.left, card.top].map(Math.round).join(); if (rects[rects.length - 1]?.[1] !== r) rects.push([Math.round(now), r]); }
      if (now < span) requestAnimationFrame(f); else done({ runs: changes.reduce((list, [at]) => { const run = list[list.length - 1]; if (run && at - run[1] < 60) run[1] = at; else list.push([at, at]); return list; }, []), frames: changes.length, animations: [...moving], card: rects });
    };
    requestAnimationFrame(f);
  });
}
const LIMIT = 200, FRAME = 20; // ms; a change can only be seen at the next frame
if (!only || only === 'calm') for (const size of SIZES) {
  const page = await openPage(browser, size, { reduced: true });
  const measure = async (what, act, { span = 1400, limit = LIMIT, note = '' } = {}) => {
    await page.evaluate(watchPicture, span);
    await act();
    // Two moves with a rest between them are two moves: what counts is the longest one.
    const r = await page.evaluate(() => window.__seen), took = Math.max(0, ...r.runs.map(([a, b]) => b - a));
    const long = r.animations.filter(([, ms]) => ms === 'for ever' || ms > limit), cardFor = r.card.length > 1 ? r.card[r.card.length - 1][0] - r.card[0][0] : 0;
    out.calm.push({ size: size.name, what, picture: took, moves: r.runs, frames: r.frames, animations: r.animations, card: cardFor, note });
    if (limit) {
      await look(page, took <= limit + FRAME, `${size.name} less motion, ${what}: the picture is still within ${limit} ms`, `it changes for ${took} ms: ${JSON.stringify(r.runs)}`);
      await look(page, !long.length, `${size.name} less motion, ${what}: no animation is longer than ${limit} ms`, JSON.stringify(long));
    }
  };
  await measure('the opening at rest', async () => {}, { limit: 0, note: 'the machine runs here: its own changes count' });
  await key(page, 'g');
  await page.waitForFunction(() => pressAnyKeyApp.tour.offer);
  await page.waitForTimeout(300);
  await measure('start of the tour', () => page.keyboard.press('Alt+Enter'));
  const titles = [];
  const { count } = await tourState(page), carry = await page.evaluate(() => pressAnyKeyApp.tour.stops.findIndex((x) => x.id === 'carry'));
  for (let i = 1; i <= count; i++) {
    const t = await tourState(page);
    await look(page, t.active && t.index === i - 1 && !t.busy, `${size.name} less motion: stop ${i} is there at once and does not play`, JSON.stringify(t));
    titles.push(await page.evaluate(() => document.querySelector('.card h2').textContent));
    if (i === carry + 1 && await page.evaluate((c) => !!pressAnyKeyApp.tour.stops[c].again, carry)) {
      await measure('"Watch again" at the carry', async () => { await page.evaluate((c) => pressAnyKeyApp.tour.stops[c].again(), carry); }, { span: 9000, limit: 0, note: 'the reader asks for this one: it plays' });
      await settled(page);
    }
    if (i < count) await measure(`stop ${i} to ${i + 1}`, () => page.keyboard.press('PageDown'));
  }
  await settled(page);
  await measure('leaving the tour', () => page.keyboard.press('PageDown'), { limit: 0, note: 'the machine starts to run again: its own changes count' });
  await look(page, !(await tourState(page)).active, `${size.name} less motion: the last press ends the tour`);
  await page.evaluate(() => pressAnyKeyApp.runtime.transport.pause());
  await page.waitForTimeout(500);
  for (const [what, k] of [['one level in', 'Alt+Enter'], ['zoom in', 'Alt+ArrowUp'], ['move', 'ArrowRight'], ['one level out', 'Escape'], ['home', 'Home']]) {
    await measure(`${what} (${k}), time stopped`, () => page.keyboard.press(k));
    // A machine that runs changes the picture by itself: then the number above says nothing.
    await look(page, !(await state(page)).playing, `${size.name} less motion, ${what}: time is still stopped`);
  }
  await look(page, new Set(titles).size === count, `${size.name} less motion: nothing is lost, ${count} cards`, titles.join(' | '));
  await look(page, !page.problems.length, `${size.name} less motion: no page errors`, page.problems.join(' | '));
  await page.context().close();
}

// ── 3. the tour as text ──────────────────────────────────────────────────────────────────────────
if (!only || only === 'text') for (const lang of ['en', 'uk']) for (const size of [SIZES[0], SIZES[2]]) {
  const page = await openPage(browser, size, { lang, reduced: true }), where = `${size.name} ${lang} text version`;
  await page.keyboard.press('Tab');
  const label = lang === 'en' ? 'More about this page' : 'Більше про цю сторінку';
  await look(page, await reach(page, label), `${where}: its button is reached`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  await look(page, await choose(page, PAPERS[0]), `${where}: is in the menu`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const got = await page.evaluate(() => {
    const d = document.querySelector('dialog[open]');
    return d && { title: d.querySelector('h2').textContent, items: [...d.querySelectorAll('ol > li')].map((li) => ({ title: li.querySelector('h3').textContent, words: [...li.querySelectorAll('p')].map((p) => p.textContent).join(' ') })), wide: d.scrollWidth > d.clientWidth + 1 };
  });
  if (!await look(page, !!got, `${where}: opens`)) { await page.context().close(); continue; }
  await look(page, got.items.length === await page.evaluate(() => pressAnyKeyApp.tour.stops.length), `${where}: every step of the tour`, `${got.items.length}`);
  await look(page, got.items.every((i) => i.words.length > 40 && !/\{\w+\}|undefined|NaN|\[object/.test(i.words)), `${where}: every step has its words`, JSON.stringify(got.items.find((i) => i.words.length <= 40 || /\{\w+\}|undefined|NaN/.test(i.words))));
  await look(page, !got.wide, `${where}: nothing sticks out sideways`);
  // The same steps as the tour's own cards, read by walking it.
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('#scene').focus());
  await startTour(page);
  for (let i = 0; i < got.items.length; i++) {
    await page.waitForFunction(() => document.querySelector('.card:not([hidden]) h2')?.textContent).catch(() => {});
    const title = await page.evaluate(() => document.querySelector('.card h2').textContent);
    check(got.items[i]?.title === title, `${where}: step ${i + 1} has the title of the tour's card`, `"${got.items[i]?.title}" and "${title}"`);
    await page.keyboard.press('PageDown');
    if (i < got.items.length - 1) await page.waitForFunction((n) => pressAnyKeyApp.tour.index === n, i + 1).catch(() => {});
    await page.waitForTimeout(120);
  }
  out.text.push({ where, title: got.title, steps: got.items.length, words: got.items.reduce((n, i) => n + i.words.split(/\s+/).length, 0) });
  await page.context().close();
}
await browser.close();
for (const w of out.walks) console.log(`${w.where} (${w.tab}): ${w.reached} controls reached of ${w.offered} offered`);
const slow = out.calm.filter((c) => !c.note);
if (slow.length) console.log(`less motion: ${slow.length} moves, the longest change of the picture ${Math.max(...slow.map((c) => c.picture))} ms`);
end(out);
