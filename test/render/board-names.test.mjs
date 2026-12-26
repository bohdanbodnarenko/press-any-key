// A name in the drawing stands for the thing it names: PAK_PAGE=build/name.html node test/render/board-names.test.mjs   (OUT=<folder> keeps pictures)
// 1. A click on a name opens the card of that part, in the whole machine and closer in.
// 2. Opening the card hides no name that is not under the card or another panel, with any part of its line (names() finds the
//    middle of a line to 4 px); the frame of the selection cuts through no name.
// Nor does a panel cut one.
// 3. One amber cell of a register opens its own card as soon as it is drawn as a cell.
import assert from 'node:assert/strict';
import { launch, open } from '../browser.mjs';
const browser = await launch(), OUT = process.env.OUT, bad = [];
/** In the page: every name that answers to a click, by id, with the middle of the place that does. */
const names = () => {
  const { app: { camera: c }, scene } = pressAnyKeyApp, W = innerWidth, H = innerHeight, out = {};
  for (let y = 2; y < H; y += 4) for (let x = 2; x < W; x += 4) {
    const p = c.screenToWorld(x, y), hit = scene.pick(p.x, p.y, c.s), top = document.elementFromPoint(x, y)?.id === 'scene';
    if (hit?.named && !top) (globalThis.under ||= new Set()).add(hit.id);
    if (hit?.named && top) (out[hit.id] ||= []).push([x, y]);
  }
  return Object.fromEntries(Object.entries(out).map(([id, l]) => { const [x, y] = l[l.length >> 1], p = c.screenToWorld(x, y); return [id, [x, y, p.x, p.y, Math.min(...l.map((q) => q[0])) - x, Math.max(...l.map((q) => q[0])) - x]]; }));
};
const still = async (page) => {
  const at = () => page.evaluate(() => { const { x, y, s } = pressAnyKeyApp.app.camera; return [x, y, s].join(); });
  for (let last = '', n = 0, i = 0; n < 4 && i < 60; i++) { await page.waitForTimeout(100); const now = await at(); n = now === last ? n + 1 : 0; last = now; }
};
const runs = [['en', 1440, 900], ['uk', 1440, 900], ['en', 1024, 768], ['uk', 390, 844]];
await Promise.all(runs.map(async ([lang, width, height]) => {
  const phone = width < 640, page = await open(browser, { width, height, scale: 1, phone }, { lang });
  await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene);
  await page.evaluate(() => { const { scene } = pressAnyKeyApp, set = scene.setSelection; scene.setSelection = (p) => { globalThis.picked = p; return set.call(scene, p); }; });
  await page.keyboard.press('b', { delay: 60 });
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /on my own|самостійно|сам/i }).first().click({ timeout: 3000 }).catch(() => {});
  await page.keyboard.press('Home');
  await still(page);
  const views = [['whole', null], ['processor', { x: 1600, y: 2700, s: 0.3 }]];
  for (const [view, to] of phone ? views.slice(0, 1) : views) {
    // A card may move the drawing to bring its part out from under itself: every click starts from the same view.
    const back = async () => { if (to) await page.evaluate((v) => pressAnyKeyApp.app.flyTo(v), to); else await page.keyboard.press('Home'); await still(page); };
    await back();
    await page.waitForTimeout(400);
    const before = await page.evaluate(names), cam = await page.evaluate(() => pressAnyKeyApp.app.camera.s), ids = Object.keys(before), at = `${lang} ${width} ${view}`;
    console.log(`${at}: ${ids.join(' ')}`);
    if (ids.length < (phone ? 1 : 5)) bad.push(`${at}: only ${ids.length} names`);
    if (OUT) await page.screenshot({ path: `${OUT}/${lang}-${width}-${view}.png` });
    for (const id of ids) {
      await back();
      await page.mouse.click(before[id][0], before[id][1]);
      await page.waitForTimeout(400);
      await still(page);
      const got = await page.evaluate(() => {
        const p = document.querySelector('.part:not([hidden])'), r = p?.getBoundingClientRect(), { app: { camera: c } } = pressAnyKeyApp;
        return { id: globalThis.picked?.id, text: p?.innerText.split('\n')[0], words: p?.innerText || '', card: r && [r.left, r.top, r.right, r.bottom], cam: [c.x, c.y, c.s] };
      });
      if (process.env.ALL) console.log(`  ${at} ${id}: ${got.id} "${got.text}"`);
      // Where the caps are too small to press, the keyboard's own click goes to the keys.
      if (id === 'kbd' && !got.id && got.cam[2] > cam * 1.2) continue;
      if (id === 'regs' && !got.words.includes(lang === 'en' ? 'Amber is your “b”' : 'це ваша клавіша «b»')) bad.push(`${at}: the card of the registers does not name the key: ${got.words}`);
      if (got.id !== id) bad.push(`${at}: a click on the name of ${id} opened ${got.id}`);
      // Every name of the same picture is still there, but for those under a panel or out of the window.
      if (Math.abs(got.cam[2] / cam - 1) < 0.02) {
        const now = await page.evaluate(() => { globalThis.under = new Set(); }).then(() => page.evaluate(names)), cut = await page.evaluate(() => [...under]);
        if (cut.length) bad.push(`${at}: with the card of ${id} a panel cuts ${cut.join(' ')}`);
        const hidden = await page.evaluate((list) => list.filter(([, , , x, y, l, r]) => { const p = pressAnyKeyApp.app.camera.worldToScreen(x, y); return [l - 4, 0, r + 4].every((d) => [-9, 0, 9].every((e) => document.elementFromPoint(p.x + d, p.y + e)?.id === 'scene')); }).map(([n]) => n),
          ids.filter((n) => !now[n]).map((n) => [n, ...before[n]]));
        if (hidden.length) bad.push(`${at}: the card of ${id} hides ${hidden.join(' ')}`);
      }
      if (OUT && ['rom', 'regs', 'alu', 'kbd', 'processor'].includes(id)) await page.screenshot({ path: `${OUT}/${lang}-${width}-${view}-${id}.png` });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      await still(page);
      if (await page.evaluate(() => !!globalThis.picked)) bad.push(`${at}: Escape leaves the card of ${id} open`);
    }
  }
  // One amber cell, from the first zoom at which it is drawn as a cell, with the card of its register file open.
  if (!phone) {
    await page.keyboard.press('Escape');
    const cell = await page.evaluate(() => {
      const { scene, runtime: { netlist: n, accent } } = pressAnyKeyApp, a = n.arrays.find((e) => e.id === 'registers');
      const i = a.qNet.findIndex((net, k) => accent[net] && k % a.cols > 8 && scene.pick(a.x + (k % a.cols + 0.5) * a.cw, a.y + (Math.floor(k / a.cols) + 0.5) * a.ch, 14)?.kind === 'cell');
      return { x: a.x + (i % a.cols + 0.5) * a.cw, y: a.y + (Math.floor(i / a.cols) + 0.5) * a.ch, h: a.ch, name: n.netName(a.qNet[i]) };
    });
    for (const s of [0.19, 0.25, 0.4, 0.8, 2]) {
      await page.evaluate((v) => pressAnyKeyApp.app.flyTo(v), { x: cell.x, y: cell.y, s });
      await still(page);
      await page.evaluate(() => pressAnyKey.select({ kind: 'block', id: 'regs', label: '', bbox: { ...pressAnyKeyApp.scene.places.regs } }));
      await page.waitForTimeout(500);
      await still(page);
      const at = await page.evaluate(({ x, y }) => { const p = pressAnyKey.camera.worldToScreen(x, y); return [p.x, p.y]; }, cell);
      await page.mouse.click(...at);
      await page.waitForTimeout(400);
      const got = await page.evaluate(() => [globalThis.picked?.kind, globalThis.picked?.label]);
      if (process.env.ALL) console.log(`  ${lang} ${width} cell ${cell.name} at ${s} (${(cell.h * s).toFixed(1)} px high): ${got.join(' ')}`);
      if (got[0] !== 'cell') bad.push(`${lang} ${width}: a click on the amber cell at ${s} opened ${got.join(' ')}`);
    }
  }
  bad.push(...page.problems.map((p) => `${lang} ${width}: ${p}`));
}));
await browser.close();
assert.deepEqual(bad, []);
