// First steps, in a browser. A new reader finds a button that counts five things to do here; on an upright phone, whose top
// row has no room for it, the menu's button wears its ring and the menu holds the steps. Each step is ticked by doing it,
// wherever the reader does it; "Show me" starts a step or puts a ring around the control it is done with; the list can be
// put away, found again in the menu and started over; and the browser remembers all of it. At a desk, on a tablet and on
// phones both ways up, in both languages; and in a window that remembers nothing. A step is the reader's own doing: what a
// link brings, what the tour shows and what the page plays again ticks nothing.
//   PAK_PAGE=<page> [PAK_ENGINE=chrome] node test/ui/steps.browser.mjs [WxH [en|uk] | tail]     tail: only what follows the sizes
import assert from 'node:assert/strict';
import { launch, PAGE } from '../panels/engine.mjs';
import { STR } from '../../src/strings.js';
import { T as TOKENS } from '../../src/ui/tokens.js';

const ONLY = process.argv[2] || '', TAIL = !ONLY || ONLY === 'tail';
const CASES = ONLY === 'tail' ? [] : ONLY ? [[ONLY, process.argv[3] || 'en']] : [['1440x900', 'en'], ['1024x768', 'uk'], ['390x844', 'uk'], ['844x390', 'en'], ['320x568', 'uk'], ['390x844', 'en']];
const ALL = 'key,tour,gates,time,program', TOTAL = 5;
const browser = await launch();
let checks = 0;
const ok = (value, what) => { assert.ok(value, what); checks++; };
const same = (a, b, what) => { assert.deepEqual(a, b, what); checks++; };

/** In the page: what a reader sees of the first steps, and what the browser keeps. */
function look() {
  const q = (s) => document.querySelector(s), box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
  const shown = (e) => !!e && e.offsetWidth > 0 && getComputedStyle(e).opacity !== '0' && getComputedStyle(e).visibility !== 'hidden';
  const meet = (a, b) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
  const inside = (a) => a.l >= -0.5 && a.t >= -0.5 && a.r <= innerWidth + 0.5 && a.b <= innerHeight + 0.5;
  const holder = q('.stepper'), button = q('.stepper .btn'), list = q('.firsts'), ring = q('.coach-ring'), words = q('.coach');
  // The controls the page's own test of "no control lies over another" looks at.
  const others = [...document.querySelectorAll('.where, .corner > *, .zoom, .bar, .pill, .pad, .card, .part, .side, .intro, .near, .notes > *')].filter((e) => e !== holder && shown(e));
  const { camera: c } = pressAnyKey, { home } = pressAnyKeyApp.scene, p = c.worldToScreen(home.x, home.y), e = c.worldToScreen(home.x + home.w, home.y + home.h);
  const machine = { l: p.x, t: p.y, r: e.x, b: e.y }, whole = Math.abs(c.s / c.viewOf(home, 16).s - 1) < 0.02;
  let kept = 'refused';
  try { kept = localStorage.getItem('press-any-key.steps'); } catch { /* a window that remembers nothing */ }
  return {
    kept, quiet: document.documentElement.hasAttribute('data-quiet'), size: document.documentElement.dataset.size, low: document.documentElement.hasAttribute('data-low'),
    intro: shown(q('.intro')), after: shown(q('.after')), tour: pressAnyKeyApp.tour.active, stop: pressAnyKeyApp.tour.index, program: pressAnyKeyApp.runtime.program.name, whole, scale: c.s,
    named: button.getAttribute('aria-label'), all: holder.hasAttribute('data-all'), worn: shown(q('.wears .ring')), corner: q('.corner').offsetWidth,
    beat: !!q('.stepper[data-new], .wears[data-new]'), tight: window.tightest,
    button: !shown(holder) ? null : {
      name: button.getAttribute('aria-label'), text: button.innerText.replace(/\s+/g, ' ').trim(), open: button.getAttribute('aria-expanded'), all: holder.hasAttribute('data-all'),
      over: others.filter((o) => meet(box(holder), box(o))).map((o) => o.className), inside: inside(box(holder)), onMachine: whole && meet(box(holder), machine),
      tight: button.scrollWidth > button.clientWidth + 1,
    },
    list: !shown(list) ? null : {
      title: q('.firsts h2').textContent, of: q('.firsts .of').textContent, inside: inside(box(list)), wide: list.scrollWidth > list.clientWidth + 1,
      rows: [...list.querySelectorAll('li')].map((li) => ({ name: li.querySelector('b').textContent, done: li.hasAttribute('data-done'), next: li.getAttribute('aria-current') === 'step', show: li.querySelector('.btn') ? li.querySelector('.btn').textContent : '' })),
      end: shown(q('.firsts .end')) ? q('.firsts .end').textContent : '', again: shown(q('.firsts footer .btn:last-child')), focus: list.contains(document.activeElement),
    },
    ring: ring.hidden ? null : box(ring),
    words: words.hidden ? null : { text: words.textContent, inside: inside(box(words)), box: box(words) },
    focus: document.activeElement ? document.activeElement.getAttribute('aria-label') || document.activeElement.id || document.activeElement.className : '',
  };
}
/** In the page: a point of the drawing that no control lies over. */
function bare() {
  const scene = document.querySelector('#scene');
  for (let y = innerHeight - 8; y > 0; y -= 12) for (let x = 8; x < innerWidth; x += 12) if (document.elementFromPoint(x, y) === scene) return { x, y };
  return null;
}

for (const [size, lang] of CASES) {
  const [w, h] = size.split('x').map(Number), phone = Math.min(w, h) < 500, tiny = w < 480, errors = [], what = `${size} ${lang}`;
  const T = (key, vars = {}) => STR[lang][key].replace(/\{(\w+)\}/g, (_, k) => vars[k]);
  const named = (n) => T('steps.name', { n, total: TOTAL }), of = (n) => T('steps.count', { n, total: TOTAL });
  const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, locale: lang === 'uk' ? 'uk-UA' : 'en-US' });
  await context.addInitScript(() => { try { localStorage.setItem('press-any-key.hinted', '1'); } catch { /* private */ } });
  // In every frame: does a box of the top row hold more than it has room for? (The page's own rule; a ring that grows would break it.)
  await context.addInitScript(() => {
    window.tightest = { by: 0, who: '' };
    const frame = () => {
      for (const e of document.querySelectorAll('.corner > *')) if (e.offsetWidth && e.scrollWidth - e.clientWidth > window.tightest.by) window.tightest = { by: e.scrollWidth - e.clientWidth, who: e.className };
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const wait = (ms) => page.waitForTimeout(ms), see = () => page.evaluate(look), press = (l) => (phone ? l.tap() : l.click());
  const start = async () => { await page.goto(PAGE); await page.waitForFunction(() => window.pressAnyKeyApp?.panels); };
  /** A key, then "Explore on my own": the opening card goes, the view stays. */
  const explore = async (key = true) => {
    if (key) { await page.keyboard.press('g', { delay: 60 }); await page.locator('.intro .go .solid').waitFor(); }
    await press(page.locator('.intro .go .btn:not(.solid)'));
    await wait(900);
  };
  const chip = page.locator('.stepper .btn'), list = page.locator('.firsts'), more = page.locator('.corner button[aria-haspopup="menu"]').last();
  /** Since the page was opened, ticks and beats of the ring included. */
  const roomy = async (where) => { const { tight } = await see(); ok(tight.by <= 1, `${what}, ${where}: no box of the top row was too small for what is in it (${JSON.stringify(tight)})`); };
  /** By its button; on an upright phone by the menu, whose last line it is. */
  const openList = async () => {
    if (tiny) { await press(more); await wait(300); await press(page.locator('.menu [role="menuitem"]').last()); } else await press(chip);
    await wait(350);
    const s = await see();
    ok(s.list, `${what}: the list opens`);
    return s;
  };
  /** The button with its count, lying over nothing; on an upright phone no button, and the ring on the menu's. */
  const counted = (s, n, where) => {
    same([s.named, s.all], [named(n), n === TOTAL], `${what}, ${where}: ${n} of ${TOTAL} (the browser keeps "${s.kept}")`);
    if (tiny) return same([s.button, s.worn], [null, true], `${what}, ${where}: no button of its own on a phone; the menu's button wears the ring`);
    ok(s.button, `${what}, ${where}: the button is there`);
    same([s.button.over, s.button.inside, s.button.tight, s.button.onMachine, s.worn], [[], true, false, false, false], `${what}, ${where}: it lies over no control and not over the whole machine, in the window, with room for its words`);
  };
  /** "Show me" on the step that is next; gives what is on the page then. */
  const showMe = async (id) => {
    const s = await openList();
    same(s.list.rows.find((r) => r.next).name, T('steps.' + id), `${what}: the next step is "${id}"`);
    await press(list.locator('li[aria-current="step"] .btn'));
    await wait(450);
    return see();
  };
  /** Where the controls of these selectors stand, taken together; and the middle of one that is to be left out. */
  const stand = (selectors, apart = '') => page.evaluate(([sels, apart]) => {
    const all = sels.flatMap((sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetWidth > 0)).map((e) => e.getBoundingClientRect());
    const out = apart ? [...document.querySelectorAll(apart)].filter((e) => e.offsetWidth > 0).map((e) => e.getBoundingClientRect())[0] : null;
    return { l: Math.min(...all.map((r) => r.left)), t: Math.min(...all.map((r) => r.top)), r: Math.max(...all.map((r) => r.right)), b: Math.max(...all.map((r) => r.bottom)), out: out ? { x: (out.left + out.right) / 2, y: (out.top + out.bottom) / 2 } : null };
  }, [selectors, apart]);
  const holds = (ring, at) => !!ring && ring.l <= at.l + 0.5 && ring.t <= at.t + 0.5 && ring.r >= at.r - 0.5 && ring.b >= at.b - 0.5;
  /** A ring stands around the control, its words are in the window and lie over neither that control nor the ring. */
  const ringed = async (s, selector, step, apart = '') => {
    const selectors = [].concat(selector), at = await stand(selectors, apart);
    ok(s.list === null, `${what}, ${step}: the list has gone out of the way`);
    ok(holds(s.ring, at), `${what}, ${step}: a ring around ${selectors.join(' and ')}: ${JSON.stringify([s.ring, at])}`);
    if (at.out) ok(!(at.out.x > s.ring.l && at.out.x < s.ring.r && at.out.y > s.ring.t && at.out.y < s.ring.b), `${what}, ${step}: and not around ${apart}, which is no part of the step: ${JSON.stringify([s.ring, at.out])}`);
    ok(s.words && s.words.inside && s.words.text.length > 20, `${what}, ${step}: its words are in the window: ${JSON.stringify(s.words)}`);
    const b = s.words.box;
    ok(!(b.l < s.ring.r && s.ring.l < b.r && b.t < s.ring.b && s.ring.t < b.b), `${what}, ${step}: the words lie beside the ring, not over it`);
    ok(await page.evaluate((sels) => sels.some((sel) => [...document.querySelectorAll(sel)].some((e) => e.contains(document.activeElement))), selectors), `${what}, ${step}: the keyboard is on that control`);
  };

  // ── a first visit ──
  await start();
  let s = await see();
  same([s.quiet, s.button, s.worn, s.list, s.kept, s.beat], [true, null, false, null, null, false], `${what}: during the opening there is no button, no ring, no list, and nothing remembered`);
  await page.keyboard.press('g', { delay: 60 });
  await page.locator('.intro .go .solid').waitFor();
  s = await see();
  same([s.button, s.worn, s.kept], [null, false, 'v1:key:'], `${what}: the key is the first step, ticked while the opening still stands`);
  await page.keyboard.press('Tab'); // the reader takes a control: all of them come, and the opening card still stands
  await wait(500);
  s = await see();
  same([s.quiet, s.intro, s.beat], [false, true, false], `${what}: the controls are there beside the opening card, and the ring keeps still beside it`);
  counted(s, 1, 'beside the opening card');
  await explore(false);
  s = await see();
  same(s.intro, false, `${what}: "Explore on my own" takes the opening card away`);
  counted(s, 1, 'on one\'s own');
  same([s.list, s.beat], [null, true], `${what}: the list is closed until it is asked for; the ring beats for a reader who has not looked at it`);
  if (!tiny) same(s.button.text, s.size === 'wide' && !s.low ? `${T('steps.title')} 1/${TOTAL}` : `1/${TOTAL}`, `${what}: its words where there is room for them (${s.size})`);
  await page.keyboard.press('Home'); // the whole machine
  await wait(1100);
  s = await see();
  ok(s.whole, `${what}: the whole machine`);
  counted(s, 1, 'at the whole machine');

  // ── the list, by keyboard and by pointer ──
  if (tiny) s = await openList();
  else {
    await page.keyboard.press('Tab'); // the reader is at the keyboard now
    await chip.focus();
    await page.keyboard.press('Enter');
    await wait(300);
    s = await see();
    ok(s.list, `${what}: Enter on the button opens the list`);
    same(s.button.open, 'true', `${what}: and the button says that it is open`);
  }
  same([s.list.title, s.list.of, s.list.inside, s.list.wide, s.list.focus], [T('steps.title'), of(1), true, false, true], `${what}: the list is in the window, says how far the reader is, and has the keyboard`);
  same(s.list.rows.map((r) => [r.name, r.done, r.next, r.show]), ['key', 'tour', 'gates', 'time', 'program'].map((id, i) => [T('steps.' + id), i === 0, i === 1, i === 0 ? '' : T('steps.show')]), `${what}: five steps, the first done, the second next, a way to be shown each of the others`);
  same([s.kept, s.beat], ['v1:key:s', false], `${what}: that the list was opened is remembered, and the ring beats no more`);
  const typed = await page.evaluate(() => pressAnyKeyApp.runtime.screenText());
  await page.keyboard.press('Escape');
  await wait(250);
  s = await see();
  same([s.list, s.focus], [null, tiny ? T('menu.open') : named(1)], `${what}: Escape closes the list and gives the keyboard back to its button`);
  if (!tiny) same(s.button.open, 'false', `${what}: and the button says that it is closed`);
  same(await page.evaluate(() => pressAnyKeyApp.runtime.screenText()), typed, `${what}: that Escape was not a key for the machine`);
  await openList();
  const spot = await page.evaluate(bare);
  if (spot) {
    if (phone) await page.touchscreen.tap(spot.x, spot.y); else await page.mouse.click(spot.x, spot.y);
    await wait(250);
    same((await see()).list, null, `${what}: a press on the drawing closes the list`);
  }

  // ── step 2: the tour, started from the list ──
  s = await showMe('tour');
  same([s.tour, s.list], [true, null], `${what}: "Show me" on the tour starts it`);
  if (s.size === 'narrow') same([s.button, s.worn], [null, false], `${what}: on a phone the tour has the top row to itself`);
  await page.evaluate(async () => { const { tour } = pressAnyKeyApp; for (let i = 0; i < 90 && !tour.ended; i++) { tour.next(); await new Promise((r) => setTimeout(r, 25)); } });
  await page.waitForFunction(() => pressAnyKeyApp.tour.ended, null, { timeout: 20000 });
  await wait(300);
  same((await see()).kept, 'v1:key,tour:s', `${what}: the tour's end is the second step`);
  await page.evaluate(() => pressAnyKeyApp.tour.exit());
  await page.keyboard.press('Home');
  await wait(1100);
  s = await see();
  counted(s, 2, 'after the tour');

  // ── step 3: zooming in, with the ring around the zoom buttons ──
  const tourScale = await page.evaluate(async () => { // the tour stood among single gates, and the reader left it there
    const { tour } = pressAnyKeyApp;
    tour.index = 6; tour.resume();
    for (let i = 0; i < 80 && tour.busy; i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 600));
    const at = pressAnyKey.camera.s;
    tour.exit();
    await new Promise((r) => setTimeout(r, 1500));
    return at;
  });
  ok(tourScale >= TOKENS.lod.gates, `${what}: the tour's seventh stop shows single gates (${tourScale})`);
  same((await see()).kept, 'v1:key,tour:s', `${what}: gates that the tour showed are not the reader's zooming`);
  await page.keyboard.press('Home');
  await wait(1100);
  s = await showMe('gates');
  const zin = `.zoom .btn[aria-label="${T('nav.zoomIn')}"]`, zout = `.zoom .btn[aria-label="${T('nav.zoomOut')}"]`, keysWay = await page.locator('.zoom .another').isVisible();
  // Where the zoom buttons share their panel with the way to the keys, the ring is around the two of them alone.
  await ringed(s, keysWay ? [zin, zout] : '.zoom', 'zoom', keysWay ? '.zoom .another' : '');
  same([s.words.text, s.focus], [T(phone ? 'steps.gates.how.touch' : 'steps.gates.how'), T('nav.zoomIn')], `${what}: the words for this kind of pointer, and the keyboard on "zoom in"`);
  const zoomIn = page.locator(zin);
  await press(zoomIn);
  await wait(350);
  s = await see();
  if (!s.kept.includes('gates')) ok(holds(s.ring, await stand(keysWay ? [zin, zout] : ['.zoom'])), `${what}: the ring stays while the reader presses the control it shows, and keeps to it`);
  for (let i = 0; i < 24 && !(await see()).kept.includes('gates'); i++) { await press(zoomIn); await wait(330); }
  s = await see();
  same([s.kept, s.ring, s.words, s.named], ['v1:key,tour,gates:s', null, null, named(3)], `${what}: single gates in sight are the third step, and the ring goes with it`);
  await page.keyboard.press('Home');
  await wait(1100);

  // ── step 4: time, with the ring around its bar ──
  s = await showMe('time');
  await ringed(s, '.bar', 'time');
  await press(page.locator('.bar .play'));
  await wait(250);
  s = await see();
  ok(holds(s.ring, await stand(['.bar'])), `${what}: pausing is half of the step: the ring stays, around the bar as it stands now (${JSON.stringify(s.ring)})`);
  same(s.kept, 'v1:key,tour,gates:s', `${what}: and a pause alone is not the step`);
  await press(page.locator(`.bar .btn[aria-label="${T('time.forward')}"]`));
  await wait(300);
  s = await see();
  same([s.kept, s.ring, s.named], ['v1:key,tour,gates,time:s', null, named(4)], `${what}: a step in time is the fourth`);
  await press(page.locator('.bar .play'));
  await wait(200);

  // ── step 5: a program, with the ring around the way to them ──
  s = await showMe('program');
  const own = await page.locator('button.programs').isVisible(), way = own ? 'button.programs' : '.corner button[aria-haspopup="menu"]';
  await ringed(s, way, 'program');
  await press(page.locator(way).last());
  await wait(350);
  s = await see();
  same([s.ring, s.words], [null, null], `${what}: while its menu is open, the ring and its words are out of the way`);
  await page.keyboard.press('Escape');
  await wait(300);
  s = await see();
  ok(holds(s.ring, await stand([way])) && s.words, `${what}: closed without a choice, the menu gives the ring and its words back (${JSON.stringify([s.ring, s.words])})`);
  await press(page.locator(way).last());
  await wait(350);
  await press(page.locator('.menu [role^="menuitem"]').filter({ hasText: T('play.game') }).first());
  await wait(1200);
  s = await see();
  same([s.program, s.kept], ['game', `v1:${ALL}:s`], `${what}: a game that runs is the fifth step`);
  await page.evaluate(() => pressAnyKeyApp.runtime.load('boot'));
  await wait(900);
  await page.keyboard.press('Home');
  await wait(1100);
  s = await see();
  counted(s, 5, 'all done');
  same(s.beat, true, `${what}: the ring beats once more, for the last words`);
  await roomy('through all five steps');

  // ── all done: the last words, once; remembered on the next visit ──
  s = await openList();
  same([s.list.title, s.list.of, s.list.end, s.list.again, s.list.inside], [T('steps.all.title'), of(5), T('steps.all'), true, true], `${what}: the list says so, and offers to start over`);
  ok(s.list.rows.every((r) => r.done && !r.show), `${what}: every step is ticked and none is left to show`);
  same([s.kept, s.beat], [`v1:${ALL}:st`, false], `${what}: remembered, with the last words read`);
  await press(list.locator('header .btn'));
  await wait(250);
  await start();
  await explore();
  s = await see();
  counted(s, 5, 'on the next visit');
  same(s.beat, false, `${what}: nothing new on the next visit: the ring keeps still`);

  // ── put away, found again in the menu, started over ──
  const wide = s.corner;
  await openList();
  await press(list.locator('footer .btn').filter({ hasText: T('steps.hide') }));
  await wait(350);
  s = await see();
  same([s.button, s.worn, s.list, s.kept], [null, false, null, `v1:${ALL}:hst`], `${what}: hidden means gone, and remembered as gone`);
  if (tiny) same(s.corner, wide, `${what}: on a phone the top row is as it was`);
  else ok(s.corner < wide, `${what}: the top row has its room back (${wide} -> ${s.corner})`);
  await start();
  await explore();
  s = await see();
  same([s.button, s.worn], [null, false], `${what}: and stays gone on the next visit`);
  await press(more);
  await wait(300);
  const item = page.locator('.menu [role="menuitem"]').last();
  same(await item.textContent(), `${T('steps.title')} · ${of(5)}`, `${what}: the menu has them, with the count`);
  await press(item);
  await wait(400);
  s = await see();
  same([tiny ? s.worn : !!s.button, s.list && s.list.title, s.kept], [true, T('steps.all.title'), `v1:${ALL}:st`], `${what}: from the menu it is back, with its list open`);
  await press(list.locator('footer .btn').filter({ hasText: T('steps.again') }));
  await wait(300);
  s = await see();
  same([s.list.title, s.list.of, s.list.rows.filter((r) => r.done).length, s.list.focus, s.named, s.kept], [T('steps.title'), of(0), 0, true, named(0), 'v1::s'], `${what}: started over, nothing is done and the reader is still at the list`);

  // ── started over: "Show me" on the first step asks for a key, as the page first did ──
  await press(list.locator('li[aria-current="step"] .btn'));
  await wait(700);
  s = await see();
  same([s.intro, s.list, s.kept], [true, null, 'v1::s'], `${what}: "Show me" on the first step brings the opening card, which asks for a key`);
  await page.keyboard.press('h', { delay: 60 });
  await page.locator('.intro .go .solid').waitFor();
  same((await see()).kept, 'v1:key:s', `${what}: and the key that is pressed then is the step`);
  await explore(false);

  // ── a press on the list's own words, then Escape ──
  await openList();
  await press(list.locator('.of'));
  await wait(200);
  s = await see();
  ok(s.list, `${what}: a press on the list's words leaves it open`);
  const stoodAt = s.scale;
  await page.keyboard.press('Escape');
  await wait(350);
  s = await see();
  same([s.list, Math.abs(s.scale / stoodAt - 1) < 0.001], [null, true], `${what}: Escape closes it then too, and the drawing stays as it is`);

  // ── on the tour, the reader asks to be shown the tour ──
  s = await showMe('tour');
  same(s.tour, true, `${what}: the tour once more`);
  await page.evaluate(async () => { const { tour } = pressAnyKeyApp, rest = async () => { for (let i = 0; i < 80 && tour.busy; i++) await new Promise((r) => setTimeout(r, 100)); }; await rest(); tour.next(); await rest(); });
  const stop = (await see()).stop;
  await openList();
  await press(list.locator('li[aria-current="step"] .btn'));
  await wait(500);
  s = await see();
  same([s.tour, s.stop, s.intro, s.list], [true, stop, false, null], `${what}: asked for the tour while on it, the reader stays at the same stop and no card asks for a key`);
  ok(holds(s.ring, await stand(['.card .next'])) && s.words === null, `${what}: a ring around the tour's way on, and no words over the card's own (${JSON.stringify([s.ring, s.words])})`);
  ok(await page.evaluate(() => document.activeElement === document.querySelector('.card .next')), `${what}: and the keyboard is on it`);
  await press(page.locator('.card .next'));
  await page.waitForFunction((was) => pressAnyKeyApp.tour.index !== was, stop);
  await wait(250);
  same((await see()).ring, null, `${what}: the ring goes when the reader goes on`);
  await page.evaluate(() => pressAnyKeyApp.tour.exit());
  await wait(400);
  await roomy('to the end');
  same(errors, [], `${what}: nothing failed on the page`);
  await context.close();
  console.log(`  ok  ${what}`);
}

// ── a step is the reader's own doing: what a link brings, and what the page plays by itself, ticks nothing ──
if (TAIL) {
  const name = (n) => STR.en['steps.name'].replace('{n}', n).replace('{total}', TOTAL);
  const fresh = async (hash, kept = '') => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript((kept) => { try { localStorage.setItem('press-any-key.hinted', '1'); if (kept) localStorage.setItem('press-any-key.steps', kept); } catch { /* private */ } }, kept);
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(PAGE + hash);
    await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
    const end = async (what) => { same(errors, [], `${what}: nothing failed on the page`); await context.close(); console.log(`  ok  ${what}`); };
    return { page, see: () => page.evaluate(look), wait: (ms) => page.waitForTimeout(ms), end };
  };

  let v = await fresh('#;p=boot;k=103');
  await v.wait(3000);
  let s = await v.see();
  same([s.kept, s.named, s.intro], [null, name(0), false], 'a letter that came with a link is not a key the reader pressed');
  await v.page.keyboard.press('h', { delay: 60 });
  await v.wait(400);
  same((await v.see()).kept, 'v1:key:', 'the reader\'s own key after it is');
  await v.end('a link with a letter');

  v = await fresh('#;p=game');
  await v.wait(1500);
  s = await v.see();
  same([s.program, s.kept, s.named], ['game', null, name(0)], 'a game that a link started is not a program the reader started');
  await v.end('a link with a game');

  v = await fresh('#1460.4,1379.5,17');
  await v.wait(1500);
  s = await v.see();
  ok(s.scale >= TOKENS.lod.gates, `the link's place is among single gates (${s.scale})`);
  same([s.kept, s.named], [null, name(0)], 'single gates that a link opened are not the reader\'s zooming');
  await v.page.locator(`.zoom .btn[aria-label="${STR.en['nav.zoomIn']}"]`).click();
  await v.wait(700);
  same((await v.see()).kept, 'v1:gates:', 'one step further in, by the reader, is');
  await v.end('a link to a place among the gates');

  v = await fresh('#;p=boot;k=107;t=11');
  await v.page.waitForFunction(() => pressAnyKeyApp.tour.active, null, { timeout: 20000 });
  const toEnd = () => v.page.evaluate(async () => { const { tour } = pressAnyKeyApp; for (let i = 0; i < 90 && !tour.ended; i++) { tour.next(); await new Promise((r) => setTimeout(r, 25)); } return [tour.active, !!tour.ended, tour.index]; });
  same(await toEnd(), [true, true, 10], 'the link opens the tour at its last stop, which comes to its end');
  await v.wait(400);
  s = await v.see();
  same([s.kept, s.named], [null, name(0)], 'a link that opens the tour at its last stop is neither a key pressed nor a tour taken');
  await v.page.evaluate(async () => { const { tour } = pressAnyKeyApp; tour.prev(); for (let i = 0; i < 80 && tour.busy; i++) await new Promise((r) => setTimeout(r, 100)); });
  await v.wait(400); // the page looks at the tour once a frame: the reader is seen at the stop before
  same(await toEnd(), [true, true, 10], 'a stop back, and on to the end again');
  await v.wait(400);
  same((await v.see()).kept, 'v1:tour:', 'the reader who went back and came to the end again has taken it');
  await v.end('a link to the tour\'s last stop');

  // Asked to be shown a step at the end of a tour that a link opened: the tour begins again; the opening card comes alone.
  const atLinkedEnd = async () => {
    const v = await fresh('#;p=boot;k=107;t=11');
    await v.page.waitForFunction(() => pressAnyKeyApp.tour.active, null, { timeout: 20000 });
    await v.page.evaluate(async () => { const { tour } = pressAnyKeyApp; for (let i = 0; i < 90 && !tour.ended; i++) { tour.next(); await new Promise((r) => setTimeout(r, 25)); } });
    await v.page.waitForFunction(() => pressAnyKeyApp.tour.ended, null, { timeout: 20000 });
    await v.wait(400);
    await v.page.locator('.stepper .btn').click();
    await v.wait(350);
    return v;
  };
  v = await atLinkedEnd();
  await v.page.locator('.firsts li').nth(1).locator('.btn').click();
  await v.wait(900);
  s = await v.see();
  same([s.tour, s.stop, s.list, s.kept], [true, 0, null, 'v1::s'], 'asked for the tour at the end of one that a link opened: it begins at its first stop, and is not taken yet');
  await v.end('"Show me" for the tour at a linked end');

  v = await atLinkedEnd();
  await v.page.locator('.firsts li').nth(0).locator('.btn').click();
  await v.wait(1600);
  s = await v.see();
  same([s.intro, s.tour, s.after, s.whole, s.kept], [true, false, false, false, 'v1::s'], 'asked for a key there: the opening card alone, over its own view, with no offers of the tour beside it');
  await v.end('"Show me" for the key at a linked end');

  // The last card says "Press another key": a reader who does, before the count has run, has followed the key all the same.
  v = await fresh('');
  await v.page.keyboard.press('g', { delay: 60 });
  await v.page.locator('.intro .go .solid').click();
  await v.page.waitForFunction(() => pressAnyKeyApp.tour.active, null, { timeout: 20000 });
  same(await v.page.evaluate(async () => { const { tour } = pressAnyKeyApp; for (let i = 0; i < 400 && !tour.finished; i++) { tour.next(); await new Promise((r) => setTimeout(r, 25)); } return [tour.finished, !!tour.ended]; }), [true, false], 'the tour is at its last stop, and the count has not run');
  await v.page.keyboard.press('h', { delay: 60 });
  await v.wait(500);
  s = await v.see();
  same([s.tour, s.kept], [false, 'v1:key,tour:'], 'another key at the last stop ends the tour, and the tour is taken');
  await v.end('a key at the tour\'s last stop');

  // The reader's own zooming is the step also beside the opening card, and by the wheel.
  v = await fresh('');
  await v.page.keyboard.press('Tab'); // the controls come, the opening card stays
  await v.wait(500);
  const closer = v.page.locator(`.zoom .btn[aria-label="${STR.en['nav.zoomIn']}"]`);
  for (let i = 0; i < 30 && !String((await v.see()).kept).includes('gates'); i++) { await closer.click(); await v.wait(330); }
  s = await v.see();
  same([s.intro, s.kept], [true, 'v1:gates:'], 'zoomed in to single gates beside the opening card: the step is done there too');
  await v.end('zooming beside the opening card');

  v = await fresh('');
  await v.page.evaluate(() => pressAnyKey.explore());
  await v.wait(900);
  await v.page.keyboard.press('Home');
  await v.wait(1200);
  await v.page.mouse.move(720, 450);
  const before = (await v.see()).scale;
  await v.page.mouse.wheel(0, -240);
  await v.wait(300);
  const turn = (await v.see()).scale > before ? -240 : 240; // whichever way this wheel zooms in
  for (let i = 0; i < 80 && !String((await v.see()).kept).includes('gates'); i++) { await v.page.mouse.wheel(0, turn); await v.wait(120); }
  s = await v.see();
  ok(s.scale >= TOKENS.lod.gates, `the wheel came to single gates (${s.scale})`);
  same(s.kept, 'v1:gates:', 'by the wheel it is the step as well');
  await v.end('zooming by the wheel');

  v = await fresh('', 'v1:key,tour,gates,program:s');
  await v.page.evaluate(() => pressAnyKey.explore());
  await v.wait(900);
  await v.page.locator('.stepper .btn').click();
  await v.wait(350);
  s = await v.see();
  same(s.list && s.list.rows.find((r) => r.next).name, STR.en['steps.time'], 'four done, one left, and the list open');
  await v.page.keyboard.press('Alt+ArrowRight');
  await v.wait(500);
  s = await v.see();
  same([s.kept, s.list && s.list.title, s.list && s.list.end, s.beat], [`v1:${ALL}:st`, STR.en['steps.all.title'], STR.en['steps.all'], false], 'the last step done with the list open: its last words stand there at once, and the ring has nothing left to beat for');
  await v.end('the last step with the list open');
}

// ── a window that remembers nothing: the steps work for as long as the page is open ──
if (TAIL) {
  const errors = [], context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('refused'); } }); });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const go = async () => { await page.goto(PAGE); await page.waitForFunction(() => window.pressAnyKeyApp?.panels); };
  await go();
  await page.keyboard.press('g', { delay: 60 });
  await page.locator('.intro .go .solid').waitFor();
  await page.locator('.intro .go .btn:not(.solid)').click();
  await page.waitForTimeout(900);
  let s = await page.evaluate(look);
  same([s.kept, s.named], ['refused', STR.en['steps.name'].replace('{n}', 1).replace('{total}', TOTAL)], 'nothing remembered: the key is counted all the same');
  await go();
  await page.evaluate(() => pressAnyKey.explore());
  await page.waitForTimeout(900);
  s = await page.evaluate(look);
  same(s.named, STR.en['steps.name'].replace('{n}', 0).replace('{total}', TOTAL), 'nothing remembered: the next visit is a first visit');
  same(errors, [], 'nothing remembered: nothing failed on the page');
  await context.close();
  console.log('  ok  a window that remembers nothing');
}
await browser.close();
console.log(`first steps in a browser: ${checks} checks, 0 failures (${process.env.PAK_ENGINE === 'chrome' ? 'Chrome' : 'WebKit'})`);
