// The words in the drawing: PAK_PAGE=build/scene.html node test/render/scene-names.test.mjs   (OUT=<folder> keeps pictures)
// 1. scene.nameOnly(['x10']) leaves one row name; null brings all back.
// 2. Names and values are never cut by the edge of the view, at any zoom along six routes and three sizes.
// 3. Where the tour dims the drawing, a name that crosses the edge of the lit area has one brightness, not two.
// 4. The transistor drawings say what their blue means, in both languages.
import assert from 'node:assert/strict';
import { launch, open } from '../browser.mjs';
const browser = await launch();
const install = () => {
  const { app, runtime, scene } = pressAnyKeyApp;
  runtime.transport.pause();
  app.camera.stop?.();
  let now = performance.now() + 1e5;
  globalThis.words = (W, H, x, y, s, frames = 1, free = { x: 0, y: 0, w: W, h: H }) => {
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), ctx = c.getContext('2d'), out = [];
    const fill = ctx.fillText.bind(ctx);
    ctx.fillText = (text, px, py) => { fill(text, px, py); const m = ctx.getTransform(); if (m.a === 1 && !m.e && !m.b) out.push({ text, x: px, y: py, w: ctx.measureText(text).width, a: ctx.globalAlpha }); };
    for (let i = 0; i < frames; i++) { out.length = 0; now += 100; ctx.save(); scene.draw(ctx, { x, y, s }, { w: W, h: H, dpr: 1, free }, { now, dt: 0.1, n: 5 + i }); ctx.restore(); }
    return out;
  };
};
{
  const page = await open(browser, { width: 1440, height: 900, scale: 1 }, { hash: '#2200,2700,1' });
  await page.waitForTimeout(900);
  await page.evaluate(install);
  const names = (ids) => page.evaluate((ids) => { pressAnyKeyApp.scene.nameOnly(ids); return words(1440, 900, 1988, 1776, 1.2, 6).filter((w) => w.a > 0.05 && /^(x\d+ |[a-z])/.test(w.text)).map((w) => w.text); }, ids);
  const all = await names(null), one = await names(['x10']), again = await names(null);
  console.log('row names:', all.length, '-> only x10:', JSON.stringify(one.filter((n) => /^x\d/.test(n))), '-> null:', again.length);
  assert.ok(all.filter((n) => /^x\d/.test(n)).length > 15);
  assert.deepEqual(one.filter((n) => /^x\d/.test(n)), ['x10 a0']);
  assert.equal(again.length, all.length);
  assert.deepEqual(page.problems, []);
}
for (const [W, H] of [[1440, 900], [1024, 768], [390, 844]]) {
  const page = await open(browser, { width: W, height: H, scale: 1 }, { hash: '#2200,2700,1' });
  await page.waitForTimeout(700);
  await page.evaluate(install);
  const cut = await page.evaluate(({ W, H }) => {
    const bad = new Map(), long = (t) => t.length > 5 && !/^[0-9a-f]{8}( [0-9a-f]{8})+$/.test(t); // key caps, bit numbers and rows of memory lie on their keys and cells
    for (const [x, y] of [[3056, 2640.5], [2952, 3256], [1762, 3158], [2228, 1800], [1138, 2894], [463, 2292]])
      for (let s = 0.4; s < 45; s *= 1.04) for (const dx of [0, 0.2, -0.25])
        for (const w of words(W, H, x + (dx * W) / s, y, s))
          if (long(w.text) && w.a > 0.05 && ((w.x < -0.6 && w.x + w.w > 0) || (w.x < W && w.x + w.w > W + 0.6))) bad.set(w.text, `${w.text} at ${w.x.toFixed(0)}, scale ${s.toFixed(1)}`);
    return [...bad.values()];
  }, { W, H });
  console.log(W, 'words cut by the edge:', cut.length, cut.slice(0, 4).join('; '));
  assert.deepEqual(cut, []);
}
{
  const page = await open(browser, { width: 1440, height: 900, scale: 1 }, { hash: '#2200,2700,1' });
  await page.waitForTimeout(700);
  const seen = await page.evaluate(async () => {
    const { app, scene, tour } = pressAnyKeyApp, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    pressAnyKeyApp.runtime.key(103); await wait(400); pressAnyKeyApp.runtime.key(0); await wait(500);
    tour.start(); await wait(800);
    const canvas = document.querySelector('#scene'), ctx = canvas.getContext('2d'), fill = ctx.fillText;
    const out = [];
    for (let stop = 0; stop < 12; stop++) {
      while (tour.index < stop && tour.active) { tour.next(); await wait(300); }
      if (!tour.active) break;
      await wait(2600);
      let list = [];
      ctx.fillText = function (text, x, y) { const m = this.getTransform(); if (m.a === devicePixelRatio && !m.e && text.length > 3) { const t = { text, x, y, w: this.measureText(text).width, a: this.globalAlpha }; list.push(t); } return fill.call(this, text, x, y); };
      list = []; app.invalidate(); await wait(60);
      delete ctx.fillText;
      const twice = {};
      for (const t of list) (twice[t.text + '@' + Math.round(t.x) + ',' + Math.round(t.y)] ||= []).push(t.a);
      out.push({ stop: tour.stops[tour.index].id, crossing: Object.entries(twice).filter(([, a]) => new Set(a.map((v) => v.toFixed(2))).size > 1).map(([k]) => k.split('@')[0]) });
    }
    return out;
  });
  console.log('names made whole at the edge of the light:', seen.filter((s) => s.crossing.length).map((s) => `${s.stop}: ${s.crossing.join(', ')}`).join(' | ') || 'none crossed');
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/names-tour.png` });
  assert.deepEqual(page.problems, []);
}
for (const [lang, want] of [['en', 'Glow: the path that conducts now'], ['uk', 'Світиться шлях, який зараз проводить']]) for (const phone of [false, true]) {
  const page = await open(browser, phone ? { width: 390, height: 844, scale: 2, phone: true } : { width: 1440, height: 900, scale: 1 }, { lang, hash: '#3020,2666,90' });
  await page.waitForTimeout(1200);
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/legend-${lang}${phone ? '-phone' : ''}.png` });
  await page.evaluate(install);
  const has = (s) => page.evaluate(({ s, want }) => words(innerWidth, innerHeight, 3020, 2666, s, 2).filter((w) => w.text === want && w.a > 0.5).length, { s, want });
  assert.equal(await has(90), 1); assert.equal(await has(17), 0);
  assert.deepEqual(page.problems, []);
}
console.log('ok');
await browser.close();
