// From "Look inside" into the machine and back: PAK_PAGE=build/panels.html node test/panels/links.browser.mjs [WxH] [en|uk] [picture prefix]
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';

const [size = '1440x900', lang = 'en', shots = ''] = process.argv.slice(2), [w, h] = size.split('x').map(Number), phone = w < 500;
const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone })).newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack || e)));
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
const run = (fn, arg) => page.evaluate(fn, arg), wait = (ms) => page.waitForTimeout(ms), done = (what) => console.log('ok  ' + what);
const shot = (name) => (shots ? page.screenshot({ path: `shots/panels/${shots}-${size}-${lang}-${name}.png` }) : null);
const words = await run((l) => { pressAnyKeyApp.app.setLanguage(l); return l; }, lang);
await page.keyboard.press('g');
await wait(900);
// Paused in the middle of the program, at a subtraction the tour speaks of.
await run(() => {
  const { runtime: r, panels } = pressAnyKeyApp;
  r.transport.pause(); r.rewindToKey(); r.key(103); panels.show('source');
  for (let i = 0; i < 4000 && !(r.gm.pc === r.program.labels.tour_index && r.gm.atInstructionBoundary); i++) r.stepPhase();
  for (let i = 0; i < 10; i++) r.stepPhase();
});
await wait(700);
await shot('1source');
const still = () => page.waitForFunction(() => !pressAnyKeyApp.app.camera.moving);
const part = (id) => (phone || h <= 820 ? run((p) => pressAnyKeyApp.panels.show(p), id) : null);
const press = async (loc) => { await wait(60); await (phone ? loc.tap() : loc.click()); await wait(60); await still(); await wait(80); };
/** The same once a hint that came up on the way has been made room for. */
const marked = async () => { let m; for (let i = 0; i < 12; i++) { m = await now(); if (!m || m.seen) break; await wait(200); } return m; };
/** The mark, and whether what is marked lies in the free part of the drawing. */
const now = () => run(() => {
  const { app, panels, scene } = pressAnyKeyApp, m = panels.places.marked, cam = app.camera, f = cam.free;
  if (!m) return null;
  const boxes = m.boxes().map((b) => { const a = cam.worldToScreen(b.x, b.y); return [a.x, a.y, a.x + b.w * cam.s, a.y + b.h * cam.s]; });
  const b = m.boxes()[0], hit = scene.pick(b.x + b.w / 2, b.y + b.h / 2, cam.s);
  return { boxes, free: f, id: m.id, name: m.name(), said: document.querySelector('.prog .goes > :first-child').textContent, seen: boxes.every((b) => b[0] >= f.x - 1 && b[1] >= f.y - 1 && b[2] <= f.x + f.w + 1 && b[3] <= f.y + f.h + 1), size: Math.round(boxes[0][2] - boxes[0][0]), hit: hit && hit.id, cell: m.id.startsWith('ir') && m.boxes().every((b) => { const i = panels.places.blocks('ir').boxes()[0]; return b.x >= i.x && b.y >= i.y && b.x + b.w <= i.x + i.w && b.y + b.h <= i.y + i.h && b.w < i.w; }), panel: panels.element.getClientRects().length > 0 };
});
const goes = () => page.locator('.prog .goes > :first-child').innerText();
const uk = lang === 'uk';

// 1. A line of the listing: the word of program memory with those very bits.
await part('source');
for (const address of [0x5c, 0, 0x4c, 0x474]) {
  await run((a) => { const r = [...document.querySelectorAll('.prog .r[data-to]')].filter((x) => x.dataset.k !== 'label' && parseInt(x.querySelector('.at').textContent, 16) === a).pop(); r.id = 'aim'; r.scrollIntoView({ block: 'center' }); }, address);
  const row = page.locator('#aim code');
  if (!phone) { await row.hover(); assert.match(await goes(), new RegExp('0x' + address.toString(16).padStart(3, '0') + '$')); }
  await press(row);
  const m = await marked();
  assert.ok(m && m.id === 'rom@' + address && m.hit === m.id && m.seen && m.panel && m.size > 60, JSON.stringify(m));
  assert.equal(await run((a) => pressAnyKeyApp.runtime.mem32(a) >>> 0, address), await run((a) => { const el = document.getElementById('aim').querySelector('.by').textContent.trim().split(' '); return el.slice(0, 4).reduce((v, b, i) => (v | (parseInt(b, 16) << (8 * i))) >>> 0, 0); }, address));
  if (address === 0x5c) await shot('2word');
  await run(() => { document.getElementById('aim').removeAttribute('id'); });
}
done('a line flies to its word in Program memory, and the drawing answers with the same address: ' + (await marked()).said);

// 2. Every field: registers to their row, the others to their own bits of the instruction register.
await part('fields');
const n = await page.locator('.prog .f:not([hidden])').count(), seenFields = [];
for (let i = 0; i < n; i++) {
  await press(page.locator('.prog .f').nth(i));
  const m = await marked(), what = await run((k) => { const f = document.querySelectorAll('.prog .f')[k]; return [f.querySelector('.n').textContent, f.querySelector('.w').textContent]; }, i);
  assert.ok(m.seen && m.panel, JSON.stringify([what, m]));
  if (/^r[sd]/.test(what[0])) { assert.match(m.id, /^reg\d+$/); assert.ok(what[1].includes(m.name.split(', ')[1])); } else { assert.match(m.id, /^ir/); assert.ok(m.cell, 'the bits stand in the register ' + JSON.stringify(m)); }
  seenFields.push(`${what[0]} → ${m.name}`);
  if (what[0] === 'rs1') await shot('3register');
}
done('fields: ' + seenFields.join('; '));

// 3. Every step, over a stretch of the program with all kinds of instructions.
await part('cycles');
const steps = new Set();
for (const label of ['tour_index', 'key_wait', 'tour_store', 'type_at_cursor']) {
  await run((l) => { const { runtime: r } = pressAnyKeyApp, to = r.program.labels[l]; r.rewindToKey(); r.key(103); for (let i = 0; i < 60000 && !(r.gm.pc === to && r.gm.atInstructionBoundary); i++) r.stepPhase(); for (let i = 0; i < 9; i++) r.stepPhase(); }, label);
  await wait(60);
  const list = await run(() => [...document.querySelectorAll('.prog .do')].map((e, i) => [i, e.getClientRects().length ? e.textContent : '']).filter((x) => x[1]));
  for (const [i, text] of list) {
    const key = text.replace(/0x\w+|\b[ast]\d+\b/g, '*');
    if (steps.has(key)) continue;
    await press(page.locator('.prog .do').nth(i));
    const m = await marked();
    assert.ok(m && m.seen && m.panel, JSON.stringify([text, m]));
    if (!phone) assert.equal(m.said.endsWith(m.name), true);
    steps.add(key);
    console.log(`    ${text} → ${m.name}`);
    if (/subtracts$|віднімає$/.test(text) || steps.size === 9) await shot('4step');
  }
}
done(`${steps.size} kinds of steps lead to a part of the machine`);

// 4. By keyboard: the strip names the place before Enter goes there; Esc takes the mark away.
if (!phone) {
  await page.locator('.prog .lines').focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < 40 && !/0x004/.test(await goes()); i++) await page.keyboard.press('ArrowDown');
  assert.match(await goes(), uk ? /^Показати в машині: Пам.ять програми, 0x004$/ : /^Show in the machine: Program memory, 0x004$/);
  await page.keyboard.press('Enter'); await wait(60); await still();
  assert.equal((await marked()).id, 'rom@4');
  assert.match(await page.locator('.prog .goes .heard').textContent(), /0x004$/);
  await page.keyboard.press('Escape');
  assert.equal(await marked(), null);
  for (const [box, first] of [['.prog .f', 'ir'], ['.prog .do', 'rom@']]) {
    await part(box.endsWith('.f') ? 'fields' : 'cycles');
    await run((s) => { [...document.querySelectorAll(s)].find((b) => b.tabIndex === 0 && b.getClientRects().length)?.focus(); }, box);
    assert.match(await goes(), uk ? /^Показати в машині: / : /^Show in the machine: /);
    await page.keyboard.press('Enter'); await wait(60); await still();
    assert.ok((await marked()).id.startsWith(first), JSON.stringify(await marked()));
  }
  done('by keyboard: named on focus, Enter goes, Esc takes the mark away');
}

// 5. From the machine: a word of program memory, its card, the offer, the same line in the listing.
await run(() => { pressAnyKeyApp.panels.hide(); pressAnyKeyApp.panels.show('programs'); });
await run(() => { const { panels, app } = pressAnyKeyApp; panels.places.go(panels.places.word(0x4c)); panels.hide(); return app; });
await still(); await wait(700);
const spot = await run(() => { const { panels, app } = pressAnyKeyApp, b = panels.places.word(0x4c).boxes()[0], cam = app.camera; const a = cam.worldToScreen(b.x + b.w / 2, b.y + b.h / 2); return [a.x, a.y, b.w * cam.s]; });
if (phone) await page.touchscreen.tap(spot[0], spot[1]); else await page.mouse.click(spot[0], spot[1]);
await wait(900);
if (phone) { await page.locator('.part .more').tap(); await wait(400); } // there the card begins with its first sentence
const offer = page.locator('.offer');
assert.ok(await offer.isVisible(), 'the card offers the program, word ' + JSON.stringify(spot));
await shot('5card');
await (phone ? offer.tap() : offer.click());
await wait(700); await still();
const back = await run(() => { const c = document.querySelector('.prog .r[data-cursor]'), l = document.querySelector('.prog .lines').getBoundingClientRect(), b = c && c.getBoundingClientRect(); return { at: c && c.querySelector('.at').textContent, inside: !!c && b.top >= l.top && b.bottom <= l.bottom, card: !!pressAnyKeyApp.runtime.inspector.current, playing: pressAnyKeyApp.runtime.transport.playing }; });
assert.deepEqual(back, { at: '04c', inside: true, card: false, playing: false });
const m = await marked();
assert.ok(m.id === 'rom@76' && m.seen && m.panel, JSON.stringify(m));
await shot('6back');
done('from the machine: word, card, "' + 'offer' + '", line 04c in the listing, the word still in sight and marked');

// 6. The listing: no marker labels, nothing cut.
const text = await run(() => { const l = document.querySelector('.prog .lines'); return { wide: l.scrollWidth - l.clientWidth, cut: [...document.querySelectorAll('.prog .r code')].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => `${c.textContent} (${c.scrollWidth} in ${c.clientWidth}, row ${c.parentElement.clientWidth}, list ${l.clientWidth})`), markers: [...document.querySelectorAll('.prog .r .l')].map((x) => x.textContent).filter((x) => x.startsWith('tour_')) }; });
assert.deepEqual([text.wide > 0, text.cut], [false, []]);
done('listing: nothing is cut; labels that begin with tour_: ' + (text.markers.join(' ') || 'none'));
assert.deepEqual(errors, []);
console.log('LINKS OK ' + size + ' ' + words);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
