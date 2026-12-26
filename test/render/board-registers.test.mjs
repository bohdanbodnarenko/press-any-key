// The names of the registers: all 31 or none, in one brightness, and no bit number under the pinned name of the block.
//   PAK_PAGE=build/name.html node test/render/board-registers.test.mjs
import assert from 'node:assert/strict';
import { launch, open } from './engine.mjs'; // PAK_ENGINE=chrome runs it in the installed Chrome, headless
const browser = await launch(), bad = [];
const page = await open(browser, { width: 1440, height: 1100, scale: 1 }, { lang: 'en' });
await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene);
await page.getByRole('button', { name: /on my own/i }).first().click({ timeout: 3000 }).catch(() => {});
await page.evaluate(() => {
  const { app: { camera } } = pressAnyKeyApp, proto = CanvasRenderingContext2D.prototype, fill = proto.fillText;
  let line = null;
  proto.fillText = function (text, x, y, ...rest) { if (line && this.canvas.id === 'scene' && this.globalAlpha > 0.01) line.push([String(text), +this.globalAlpha.toFixed(2), x, y, this.measureText(text).width]); return fill.call(this, text, x, y, ...rest); };
  globalThis.look = async (x, y, s) => {
    camera.set({ x, y, s });
    for (let i = 0; i < 30; i++) { line = []; pressAnyKey.invalidate?.(); await new Promise(requestAnimationFrame); }
    const words = line;
    line = null;
    return words;
  };
});
let none = 0, every = 0;
for (const s of [0.46, 0.5, 0.54, 0.58, 0.6, 0.62, 0.64, 0.68, 0.75, 0.85]) { // up and down again: they come and go at two places
  const words = await page.evaluate((s) => { const b = pressAnyKeyApp.scene.places.block('regs'); return look(b.x + 650 / s, b.y + b.h / 2, s); }, s);
  const names = words.filter((w) => /^x\d+ \w+$/.test(w[0])), lights = new Set(names.map((w) => w[1]));
  console.log(`  ${s}: ${names.length} names, brightness ${[...lights].join(' ') || '-'}`);
  if (names.length === 31) every++; else if (!names.length) none++;
  if ((names.length && names.length !== 31) || lights.size > 1 || (lights.size && ![...lights].every((a) => a > 0.98))) bad.push(`${s}: ${names.length} of 31 names, brightness ${[...lights].join(' ')}`);
}
if (!none || !every) bad.push('the names never came in: nothing was tested');
// Into the block, its first row of numbers at the height of the pinned name: the numbers beside the name stay, none stands under it.
let met = 0;
for (const [part, right] of [[0.25, 0], [0.5, 40], [0.5, 80], [0.5, 120], [0.75, 160], [0.5, 200]]) { // the row is moved along under the name, too
  const got = await page.evaluate(async ([part, right]) => {
    const s = 0.8, { scene } = pressAnyKeyApp, grid = pressAnyKeyApp.runtime.netlist.arrays.find((a) => a.id === 'registers');
    const go = (y) => look(grid.x + (innerWidth / 2 - 30 - right) / s, grid.y - (y - innerHeight / 2) / s, s), row = (words) => words.filter((w) => /^\d+$/.test(w[0]) && +w[0] > 1 && +w[0] < 32 && w[2] > 0 && w[2] < innerWidth); // not the digits in the cells
    // Where the row of numbers stands when the block's top is at 300, and where the name is pinned: from these the place that brings them together.
    const above = row(await go(300)).find((w) => Math.abs(w[3] - 300) < 40)?.[3] - 300;
    await go(20);
    const name = scene.pinnedBox;
    if (!name || !Number.isFinite(above)) return { name, above };
    const digits = row(await go(name.y + part * name.h - above)), box = scene.pinnedBox;
    if (!box) return { box };
    const level = digits.filter((w) => Math.abs(w[3] - box.y - box.h / 2) < (box.h + 10) / 2);
    return { box, level: level.length, at: level.map((w) => w[0] + ' at ' + Math.round(w[2])).join(', '), under: level.filter((w) => w[2] < box.x + box.w && w[2] + w[4] > box.x).map((w) => w[0]) };
  }, [part, right]);
  if (got.level) met++;
  console.log(`  pinned, ${part} and ${right} px: ${JSON.stringify(got)}`);
  if (got.under?.length) bad.push(`the pinned name stands on the bit numbers ${got.under}`);
}
if (!met) bad.push('no bit number came to the height of the pinned name: nothing was tested');
bad.push(...page.problems);
assert.deepEqual(bad, []);
console.log('ok');
process.exit(0);
