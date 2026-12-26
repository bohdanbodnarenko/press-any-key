// The programs, from the cards, on the page: PAK_PAGE=build/panels.html node test/panels/play.browser.mjs
// The game is played to the end with clicks on the drawn keyboard; the score is read out of video memory.
import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { Emu } from '../../src/emu.js';
import { programSource } from '../../programs/load.mjs';
import { launch, PAGE } from './engine.mjs';

const boot = assemble(programSource('boot')), font = boot.bytes.slice(boot.labels.font, boot.labels.font + 96 * 8);
const glyphs = new Map(Array.from({ length: 95 }, (_, i) => [String([...font.slice(i * 8, i * 8 + 8)]), String.fromCharCode(32 + i)]));
/** The screen as eight lines of text; a cell that is no letter is '\u00b7'. */
const text = (vram) => Array.from({ length: 8 }, (_, l) => Array.from({ length: 16 }, (_, c) => glyphs.get(String(Array.from({ length: 8 }, (_, r) => vram[l * 128 + r * 16 + c]))) || '\u00b7').join(''));

const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })).newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack || e)));
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
const run = (fn, arg) => page.evaluate(fn, arg), wait = (ms) => page.waitForTimeout(ms);
const done = (what) => console.log('ok  ' + what);
const pixels = () => run(() => { const { emu, gm, mode } = pressAnyKeyApp.runtime; return [...(mode === 'fast' ? emu.vram : gm.vram || emu.vram)]; });
const screen = async () => text(await pixels());
const until = async (what, test, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = await test(); if (v) return v; assert.ok(Date.now() < end, 'waited for ' + what); await wait(60); } };

await wait(2500);
// "Press any key", as an emulator of its own draws it in node.
const fresh = await pixels();
{
  const mem = new Uint8Array(0x20000); mem.set(boot.bytes);
  const emu = new Emu(mem); while (emu.cyc < 60000) emu.step();
  assert.ok(emu.vram.some(Boolean)); assert.deepEqual(fresh, [...emu.vram]);
}

// The cards.
await page.keyboard.press('Tab');
await wait(400);
await page.getByRole('button', { name: 'Program', exact: true }).click();
const cards = page.locator('.prog .tile');
const choose = async (id) => { await run(() => pressAnyKeyApp.panels.show('programs')); await page.locator(`.prog .tile[data-id="${id}"]`).click(); };
assert.equal(await cards.count(), 5);
// The marks are brought up to date while the panel shows.
const current = async () => { const open = await run(() => { const { panels } = pressAnyKeyApp, was = panels.visible; panels.show('programs'); return was; }); await wait(30); const ids = await marked(); if (!open) await run(() => pressAnyKeyApp.panels.hide()); return ids; };
const marked = () => page.locator('.prog .tile[aria-current]').evaluateAll((els) => els.map((e) => e.dataset.id));
assert.deepEqual(await current(), ['boot']);
for (const el of await cards.all()) assert.ok((await el.locator('p').innerText()).length > 30);
await cards.first().focus();
await page.keyboard.press('Tab');
assert.equal(await run(() => pressAnyKeyApp.runtime.program.name), 'boot', 'walking over the cards starts nothing');
done('five cards, each with its sentence; the running one is marked');

// The game, by the drawn keyboard.
await choose('game');
assert.equal(await run(() => pressAnyKeyApp.panels.visible), false, 'the panel makes room for the game');
await wait(1600);
assert.deepEqual(await current(), ['game']);
await wait(700);
const how = page.locator('.pad');
assert.ok(await how.isVisible() && /A adds a dark lamp/.test(await how.innerText()), 'how to play is on the page');
for (const b of await how.locator('.rows button').all()) assert.ok(await b.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), 'the keys beside it are not covered');
assert.equal(await run(() => document.activeElement.id), 'scene');
/** Where a cap can be clicked now: its middle, if the drawing (not a panel) is there and the cap is large enough. */
const cap = (code) => run((want) => {
  const { scene } = pressAnyKeyApp, b = scene.places.kbd, c = pressAnyKey.camera;
  let l = Infinity, r = -Infinity, u = Infinity, d = -Infinity;
  for (let y = b.y; y < b.y + b.h; y += 2) for (let x = b.x; x < b.x + b.w; x += 2) if (scene.keyAt(x, y, c.s) === want) { l = Math.min(l, x); r = Math.max(r, x); u = Math.min(u, y); d = Math.max(d, y); }
  if (l === Infinity) return null;
  const p = c.worldToScreen((l + r) / 2, (u + d) / 2);
  return document.elementFromPoint(p.x, p.y)?.id === 'scene' ? [p.x, p.y, (r - l) * c.s] : null;
}, code);
let reached = !!(await cap(97)) && !!(await cap(100));
if (!reached) { // from the game's own view the caps are covered or too small: go to the keyboard
  await run(() => { const b = pressAnyKeyApp.scene.places.kbd; pressAnyKeyApp.app.flyTo({ x: b.x, y: b.y, w: b.w, h: b.h }); });
  await wait(1200);
}
console.log('    caps clickable from the view the game opens in:', reached);
const at = {};
for (const code of [97, 100, 13]) { at[code] = await cap(code); assert.ok(at[code], 'cap ' + code); }
console.log('    the A cap is', at[97][2].toFixed(0), 'px wide');
await page.screenshot({ path: 'shots/panels/play-caps.png' });
const click = async (code) => { await page.mouse.move(at[code][0], at[code][1]); await page.mouse.down(); await wait(90); await page.mouse.up(); await wait(130); };
const state = () => run(() => { const x = pressAnyKeyApp.runtime.emu.x; return { goal: x[21], left: x[22], tape: x[19] & 15, card: x[26], points: x[24] * 10 + x[25] }; });
let points = 0, moves = 0;
const line = async () => (await screen())[7].trim();
// The first card lost on purpose: the word stays until Enter, and Enter deals the same card.
for (let i = 0; i < 3; i++) await click(97);
await until('MISSED', async () => await line() === 'MISSED: ENTER');
await wait(3000);
await click(97); await click(100);
assert.equal(await line(), 'MISSED: ENTER', 'the word stands three seconds later and under other keys');
assert.deepEqual(await state(), { goal: 5, left: 0, tape: 0, card: 1, points: 0 });
await click(13);
await until('the keys again', async () => await line() === 'A 0 D 1');
assert.deepEqual(await state(), { goal: 5, left: 3, tape: 0, card: 1, points: 0 }, 'the same card with all its moves');
done('a card lost: MISSED stays until Enter, and Enter deals the same card');
for (let card = 1; card <= 12; card++) {
  const s = await until('card ' + card, async () => { const v = await state(); return v.card === card && v.left === 3 && v; });
  // The shortest way: how many lamps of the row can stay?
  let n = 1;
  while (n < 3 && ((s.tape << n) & 15 & ~((1 << n) - 1)) !== (s.goal & ~((1 << n) - 1) & 15)) n++;
  for (let i = n - 1; i >= 0; i--) { await click((s.goal >> i) & 1 ? 100 : 97); moves++; }
  points += 4 - n;
  if (card === 12) break;
  await until('WON', async () => await line() === 'WON: ENTER');
  await click(13);
}
await until('the last word', async () => await line() === 'ALL WON: ENTER');
await wait(2000);
assert.equal(await line(), 'ALL WON: ENTER', 'it stands by itself');
const end = await until('the end', async () => { const l = (await screen()).join('\n'); return l.includes(String(points)) && l; });
done(`twelve cards played with ${moves} clicks on the caps: ${points} points, and the screen says so:\n        ` + end.split('\n').join('\n        '));
await page.screenshot({ path: 'shots/panels/play-end.png' });
assert.equal(await run(() => pressAnyKeyApp.runtime.program.name), 'game');

// One press is one move, however long it is held; a second key counts while the first is still down.
await page.keyboard.press('Enter');
for (const held of [60, 220, 400, 1500]) {
  await until('a new game', async () => { const v = await state(); return v.card === 1 && v.left === 3 && v.tape === 0; });
  await page.keyboard.down('d'); await wait(held); await page.keyboard.up('d'); await wait(250);
  assert.deepEqual([(await state()).left, (await state()).tape], [2, 1], `D held for ${held} ms`);
  await page.keyboard.press('Enter');
}
await until('a new game', async () => { const v = await state(); return v.card === 1 && v.left === 3 && v.tape === 0; });
await page.keyboard.down('d'); await wait(120); await page.keyboard.down('a'); await wait(120); await page.keyboard.up('d'); await wait(120); await page.keyboard.up('a'); await wait(250);
assert.deepEqual([(await state()).left, (await state()).tape], [1, 2], 'D, then A before D is up: two moves');
done('D held for 60, 220, 400 and 1500 ms: one move each; two overlapping keys: two moves');

// Every program from its card, at real time and at a tenth.
for (const [id, key] of [['monitor', 'k'], ['automaton', 'r'], ['game', 'd'], ['boot', 'h']]) {
  await choose(id);
  await wait(900);
  assert.deepEqual(await current(), [id]);
  await run(() => document.getElementById('scene').focus());
  const shown = await how.isVisible();
  assert.equal(shown, id !== 'boot', 'how to play: ' + id);
  for (const speed of [5, 4]) {
    await run((s) => { const { transport } = pressAnyKeyApp.runtime; transport.setSpeed(s); transport.play(); }, speed);
    await wait(300);
    const before = await run(() => ({ t: performance.now(), c: pressAnyKeyApp.runtime.transport.status().cycle, v: pressAnyKeyApp.runtime.mode }));
    const was = String(await pixels());
    await page.keyboard.down(key); await wait(speed === 5 ? 120 : 900); await page.keyboard.up(key); await wait(speed === 5 ? 700 : 2600);
    const after = await run(() => ({ t: performance.now(), c: pressAnyKeyApp.runtime.transport.status().cycle }));
    const rate = (after.c - before.c) / (after.t - before.t) * 1000, now = String(await pixels());
    console.log(`    ${id}, ${speed === 5 ? 'real time' : 'a tenth'} (${before.v}): ${Math.round(rate)} cycles a second, the screen ${now === was ? 'is the same' : 'answered'}`);
    assert.ok(rate > (speed === 5 ? 7000 : 600) && rate < (speed === 5 ? 11500 : 1200), String(rate));
    assert.notEqual(now, was, `${id} answers ${key}`);
  }
}
// Back to the start-up program: what a fresh page shows.
await choose('monitor');
await wait(400);
await choose('boot');
await wait(2600);
assert.deepEqual(await pixels(), fresh);
assert.equal(await how.isVisible(), false);
done('back to the start-up program: the same screen as on a fresh page');
assert.deepEqual(errors, []);
console.log('PLAY IN WEBKIT OK');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]); // closing can hang in this WebKit
process.exit(0);
