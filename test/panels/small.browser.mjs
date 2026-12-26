// The smallest phones: PAK_PAGE=build/x.html [PAK_ENGINE=chrome] node test/panels/small.browser.mjs [run|fields|lamps|way|hold ...]
//   run     held sideways, lower than 370 px: after Run both buttons are whole under a finger, and the line that runs is in sight
//   fields  upright, up to 600 px high: the marked place is named in one line, and three fields (in Ukrainian, with longer words, two) stand whole over it
//   lamps   568x320: the time bar has the clock's lamps, and its readout is whole
//   way     "Back to your k" lies clear of every other control and panel on upright phones
//   hold    a button that shows only a sign says its name when it is held, and is not pressed then
import assert from 'node:assert/strict';
import { launch, PAGE, CHROME } from './engine.mjs';
import { next, SHARD } from '../shard.mjs';

const only = process.argv.slice(2), browser = await launch(), failed = [];
const NOTCH = { up: { top: 59, bottom: 34 }, side: { left: 59, right: 59, bottom: 21 } };
async function open(size, lang, notch) {
  const [width, height] = size.split('x').map(Number);
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: lang === 'uk' ? 'uk-UA' : 'en-US' });
  await context.addInitScript(() => { try { localStorage.setItem('press-any-key.hinted', '1'); } catch { /* private */ } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e.stack || e)));
  if (notch) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: width > height ? NOTCH.side : NOTCH.up });
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
  await page.keyboard.press('k');
  await page.waitForTimeout(900);
  return page;
}
async function check(part, sizes, notches, fn) {
  const own = next(); // asked for every part, in every share of this test (test/shard.mjs)
  if (!own || (only.length && !only.includes(part))) return;
  for (const size of sizes) for (const lang of ['en', 'uk']) for (const notch of CHROME ? notches : [false]) {
    const page = await open(size, lang, notch), name = `${part} ${size} ${lang}${notch ? ' notch' : ''}`;
    try { console.log(`ok  ${name}: ${await fn(page, size, lang)}`); assert.deepEqual(page.errors, []); } catch (e) { failed.push(name); console.log(`FAIL ${name}: ${e.message}`); }
    await page.context().close();
  }
}

await check('run', ['568x320', '667x331', '844x340'], [false, true], async (page) => {
  await page.evaluate(() => pressAnyKeyApp.panels.show('editor'));
  await page.waitForTimeout(500);
  await page.locator('.prog .edit .run').tap();
  const look = (what) => page.evaluate((what) => {
    const hit = (e) => { const r = e.getBoundingClientRect(); return [0.1, 0.5, 0.9].every((v) => e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height * v))); };
    const [next, slow] = document.querySelectorAll('.prog :is(.doing .top, .foot) > .chip:not(.send)'), run = document.querySelector('.prog .edit .run'), row = document.querySelector('.prog .run-row');
    const p = document.querySelector('.prog .paper').getBoundingClientRect(), r = row.getBoundingClientRect(), sheet = document.querySelector('.prog .sheet');
    const seen = !!r.height && r.top >= p.top - 1 && r.bottom <= p.bottom + 1 && [0.1, 0.9].every((v) => sheet.contains(document.elementFromPoint(r.x + 90, r.y + r.height * v)));
    const small = [next, slow, run].filter((e) => e.offsetHeight < 44 || e.offsetWidth < 44 || e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight).map((e) => e.textContent);
    return { what, next: hit(next), slow: hit(slow), run: hit(run), send: !document.querySelector('.prog .send').hidden && hit(document.querySelector('.prog .send')), seen, small };
  }, what);
  const right = (what) => ({ what, next: true, slow: true, run: true, send: true, seen: true, small: [] });
  const until = async (what) => { let m; for (let i = 0; i < 20; i++) { await page.waitForTimeout(150); m = await look(what); if (m.next && m.slow && m.seen) break; } assert.deepEqual(m, right(what)); };
  await until('at real time');
  await page.locator('.prog :is(.doing .top, .foot) > .chip:not(.send)').nth(1).tap();
  await until('slowed down');
  // A program of twenty lines: the text turns to the line that runs.
  await page.evaluate(() => { const f = document.querySelector('.prog textarea'); f.value = 'let n = 0;\n' + '\n'.repeat(18) + 'while (1) { n = n + 1; }'; f.dispatchEvent(new Event('input')); });
  await page.waitForTimeout(600);
  await page.locator('.prog .edit .run').tap();
  await until('line 20');
  return 'both buttons, Run, the link and the running line';
});

await check('fields', ['320x568', '375x553', '360x600'], [false], async (page, size, lang) => {
  await page.evaluate(() => { const { runtime: r, panels } = pressAnyKeyApp; r.transport.pause(); r.rewindToKey(); r.key(103); panels.show('fields'); for (let i = 0; i < 4000 && !(r.gm.pc === r.program.labels.tour_index && r.gm.atInstructionBoundary); i++) r.stepPhase(); for (let i = 0; i < 10; i++) r.stepPhase(); });
  await page.waitForTimeout(700);
  const want = lang === 'uk' && size !== '360x600' ? 2 : 3, look = () => page.evaluate(() => {
    const strip = document.querySelector('.prog .goes'), s = strip.getBoundingClientRect(), body = document.querySelector('.prog .body').getBoundingClientRect(), top = document.querySelector('.prog .parts').getBoundingClientRect().bottom;
    const range = document.createRange(); range.selectNodeContents(strip.firstChild);
    const fields = [...document.querySelectorAll('.prog .f')].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    return { strip: s.height > 10, uncut: range.getBoundingClientRect().right <= s.right && s.height < 24, whole: fields.filter((r) => r.top >= top - 1 && r.bottom <= Math.min(body.bottom, s.height > 10 ? s.top : Infinity) + 1).length, bits: new Set([...document.querySelectorAll('.prog .bits i')].map((e) => Math.round(e.getBoundingClientRect().top))).size, text: strip.firstChild.textContent };
  });
  assert.ok((await look()).whole >= want, 'at rest ' + JSON.stringify(await look()));
  const said = [];
  for (const i of [0, 1, 2]) {
    await page.locator('.prog .f').nth(i).tap();
    await page.waitForTimeout(500);
    const m = await look();
    assert.ok(m.strip && m.uncut && m.whole >= want && m.bits === 1, JSON.stringify(m));
    said.push(m.text);
  }
  return said.join('; ');
});

await check('lamps', ['568x320'], [false], async (page) => {
  await page.evaluate(() => pressAnyKeyApp.panels.show('source'));
  await page.waitForTimeout(500);
  const out = [];
  for (const id of await page.evaluate(() => pressAnyKeyApp.runtime.transport.speeds.map((s) => s.id))) {
    const m = await page.evaluate(async (id) => {
      const T = pressAnyKeyApp.runtime.transport, wait = (ms) => new Promise((f) => setTimeout(f, ms));
      T.setSpeed(T.speeds.findIndex((s) => s.id === id)); T.play(); await wait(500); T.pause(); await wait(200);
      const bar = document.querySelector('.bar'), read = bar.querySelector('.read').getBoundingClientRect(), vals = bar.querySelector('.vals');
      const words = [...vals.querySelectorAll('b, i')].filter((e) => e.textContent && e.checkVisibility({ visibilityProperty: true })).map((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); }).filter((r) => r.width);
      const lamps = [...vals.querySelectorAll('.phases i')].map((e) => e.getBoundingClientRect());
      const cross = words.concat([...words.slice(1)]).filter((a) => words.some((b) => a !== b && a.left < b.left - 1 && a.right > b.right - 1 && a.right < b.left)).length;
      return { cut: bar.scrollWidth - bar.clientWidth, past: Math.max(...words.map((r) => r.right)) > read.right + 0.5, lamps: lamps.filter((r) => r.width >= 5 && r.height >= 3 && r.left >= read.left && r.right <= read.right + 0.5 && r.bottom <= bar.getBoundingClientRect().bottom).length, on: vals.querySelectorAll('.phases i[data-on]').length, cross };
    }, id);
    assert.deepEqual(m, { cut: 0, past: false, lamps: 4, on: 1, cross: 0 }, id);
    out.push(id);
  }
  return out.join(' ');
});

const clear = async (page) => {
  const seen = {};
  await page.locator('.intro .go .btn:not(.solid)').tap();
  await page.waitForTimeout(1500); // the view goes home first
  await page.locator('.zoom .btn.icon').first().tap(); // the view is the reader's own from here on
  await page.waitForTimeout(600);
  for (const panel of ['', 'source', 'fields']) {
    await page.evaluate((x) => { const { runtime, panels } = pressAnyKeyApp; if (x) { runtime.transport.pause(); panels.show(x); } }, panel); // without a panel time goes on: the controls look at the view when something moves
    await page.waitForTimeout(1300);
    for (let i = 0; i < 4; i++) {
      await page.evaluate((i) => { const { app, scene } = pressAnyKeyApp, c = app.camera, m = scene.places.screen, a = (i * Math.PI) / 2 + (i === 3 ? 0 : 0.4), s = i % 2 ? 6 : 14, r = (1.2 * Math.max(c.free.w, c.free.h)) / s; c.set({ x: m.x + m.w / 2 + (r + m.w / 2) * Math.cos(a), y: m.y + m.h / 2 + (r + m.h / 2) * Math.sin(a), s }); app.invalidate(); }, i);
      await page.waitForTimeout(300);
      const m = await page.evaluate(() => {
        const vis = (e) => e && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.offsetWidth, near = document.querySelector('.near');
        if (!vis(near)) return null;
        const a = near.getBoundingClientRect(), over = [...document.querySelectorAll('.zoom, .where, .corner > .panel, .bar, .pill, .side, .notes > *, .part, .pad')].filter(vis).filter((e) => { const b = e.getBoundingClientRect(); return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5; }).map((e) => e.className);
        return { over, inside: a.left >= 0 && a.right <= innerWidth && a.top >= 0 };
      });
      if (!m) continue;
      assert.deepEqual(m, { over: [], inside: true }, `${panel || 'no panel'}, side ${i}`);
      seen[panel || 'none'] = (seen[panel || 'none'] || 0) + 1;
    }
  }
  assert.ok(seen.none >= 3, 'without a panel it is there: ' + JSON.stringify(seen));
  return JSON.stringify(seen);
};
await check('way', ['320x568', '360x640', '375x553'], [false], clear);
await check('way', ['390x664', '390x844'], [false, true], clear);

// Real touches come through Chrome's own protocol; WebKit has no such way in, there the same pointer events are sent to the button.
await check('hold', ['390x844', '844x390'], [false, true], async (page) => {
  const cdp = CHROME ? await page.context().newCDPSession(page) : null;
  await page.locator('.intro .go .btn:not(.solid)').tap();
  await page.waitForTimeout(900);
  await page.evaluate(() => { window.pressed = 0; for (const b of document.querySelectorAll('button')) b.addEventListener('click', () => { window.pressed++; }); });
  const touch = (type, x, y) => (cdp ? cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x, y }] })
    : page.evaluate(([type, x, y]) => { const e = type === 'down' ? (window.under = document.elementFromPoint(x, y)) : window.under; e.dispatchEvent(new PointerEvent('pointer' + type, { pointerType: 'touch', isPrimary: true, bubbles: true, clientX: x, clientY: y })); if (type === 'up') e.closest('button').click(); }, [type, x, y]));
  const tip = () => page.evaluate(() => { const e = document.querySelector('.tip[data-on]'); if (!e) return null; const r = e.getBoundingClientRect(); return { text: e.firstChild.textContent, l: r.left, t: r.top, r: r.right, b: r.bottom, w: innerWidth, h: innerHeight }; });
  const pressed = () => page.evaluate(() => { const n = window.pressed; window.pressed = 0; return n; });
  const buttons = await page.evaluate(() => [...document.querySelectorAll('.zoom .icon, .bar .icon, .play, .corner .icon')].filter((b) => b.checkVisibility({ visibilityProperty: true, opacityProperty: true })).map((b) => { const r = b.getBoundingClientRect(); return { name: b.getAttribute('aria-label'), x: r.x + r.width / 2, y: r.y + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom }; }));
  assert.ok(buttons.length >= 6, String(buttons.length));
  for (const b of buttons) {
    await touch('down', b.x, b.y);
    await page.waitForTimeout(250);
    assert.equal(await tip(), null, 'not at once: ' + b.name);
    await page.waitForTimeout(500);
    const m = await tip();
    assert.ok(m && m.text === b.name, JSON.stringify([b, m]));
    assert.ok(m.l >= 0 && m.t >= 0 && m.r <= m.w && m.b <= m.h && (m.r <= b.l || m.l >= b.r || m.b <= b.t || m.t >= b.b), JSON.stringify([b, m]));
    await touch('up', b.x, b.y);
    await page.waitForTimeout(150);
    assert.deepEqual([await tip(), await pressed()], [null, 0], 'lifted: ' + b.name);
  }
  const b = buttons[0];
  await touch('down', b.x, b.y); await page.waitForTimeout(80); await touch('up', b.x, b.y); await page.waitForTimeout(600);
  assert.deepEqual([await tip(), await pressed()], [null, 1], 'a short tap presses');
  await touch('down', b.x, b.y); await page.waitForTimeout(700); await touch('move', b.x + 30, b.y); await page.waitForTimeout(60);
  assert.equal(await tip(), null, 'a finger that moves away');
  await touch('up', b.x + 30, b.y); await page.waitForTimeout(60);
  return buttons.map((x) => x.name).join(', ');
});

await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
if (failed.length) { console.log(`SMALL PHONES: ${failed.length} failed: ${failed.join(', ')}`); process.exit(1); }
console.log('SMALL PHONES OK' + SHARD.label);
process.exit(0);
