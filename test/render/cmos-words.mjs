// Wherever transistors are drawn, the page says what is simulated and what is only drawn, and a reader can read it.
//   PAK_PAGE=build/x.html [PAK_ENGINE=chrome] [OUT=shots/cmos/r3-we] [ONLY=320] node test/render/cmos-words.mjs
// Phones of 390 and 320 px and a desk, both languages, exploring alone (gates of four blocks, three scales) and at the tour's
// transistor stop: every word in the free part of the view, at full strength, nothing of the page on top of it. OUT keeps pictures.
// In the tour they must not lie on the gate either. Where the note does not fit in one line, its short form stands there, in one line.
import assert from 'node:assert/strict';
import { launch, open } from './engine.mjs';
import { STR } from '../../src/strings.js';
import { TOUR_TEXT } from '../../src/tour/text.js';
const SIZES = [[390, 844], [320, 640], [1440, 900]].filter(([w]) => !process.env.ONLY || +process.env.ONLY === w), browser = await launch(), bad = [];
setTimeout(() => { console.log('gave up after 100 s'); process.exit(2); }, 100000).unref();
const look = () => { // what stands on the canvas now, and what of it a reader cannot see
  const { app, tour } = pressAnyKeyApp, canvas = document.querySelector('#scene'), ctx = canvas.getContext('2d'), fill = ctx.fillText, list = [];
  return new Promise((done) => {
    ctx.fillText = function (text, x, y) { const m = this.getTransform(), f = devicePixelRatio; if (m.a === f && !m.e) { const w = this.measureText(text).width; list.push({ text, x, y, w, a: this.globalAlpha }); } return fill.call(this, text, x, y); };
    app.invalidate();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      delete ctx.fillText;
      const f = app.camera.free, seen = new Map();
      for (const w of list) seen.set(w.text + Math.round(w.y), w); // the last time it was written
      const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const N = pressAnyKeyApp.runtime.netlist; let gate = null; // the gate in the middle, on the screen
      for (let g = 0; g < N.nGates; g++) if (Math.abs(N.gX[g] + 2 - app.camera.screenToWorld(f.x + f.w / 2, 0).x) < 2 && Math.abs(N.gY[g] + 2 - app.camera.screenToWorld(0, f.y + f.h / 2).y) < 2) gate = app.camera.worldToScreen(N.gX[g], N.gY[g]);
      done({ scale: app.camera.s, gate, free: { ...f }, words: [...seen.values()].map((v) => {
        const w = { ...v, text: v.text.replaceAll('\u00a0', ' ') }; // t() ties a dash to the word before it
        const over = [], k = canvas.width / canvas.clientWidth, d = ctx.getImageData(Math.round(w.x * k), Math.round((w.y - 6) * k), Math.max(1, Math.round(w.w * k)), Math.round(12 * k)).data;
        for (let x = w.x + 1; x < w.x + w.w; x += 6) for (const y of [w.y - 5, w.y + 5]) { const e = document.elementFromPoint(x, y); if (e !== canvas && e && !e.contains(canvas)) over.push(e.className || e.tagName); }
        const W = Math.max(1, Math.round(w.w * k)), part = 24 * k, tops = []; // the brightest point of every 24 px of the line: no part of it may be dim
        for (let i = 0; i < d.length; i += 4) { const n = Math.min(Math.floor(((i / 4) % W) / part), Math.max(0, Math.floor(W / part) - 1)); tops[n] = Math.max(tops[n] || 0, 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2])); }
        const light = Math.min(...tops);
        return { ...w, light, over: [...new Set(over)], inside: w.x >= f.x && w.x + w.w <= f.x + f.w && w.y - 6 >= f.y && w.y + 6 <= f.y + f.h };
      }) });
    }));
  });
};
let checked = 0;
for (const lang of ['en', 'uk']) for (const [width, height] of SIZES) {
  const page = await open(browser, { width, height, scale: 2, phone: width < 500 }, { lang });
  await page.waitForTimeout(700);
  await page.keyboard.press('a', { delay: 60 });
  await page.waitForTimeout(500);
  const check = async (what) => {
    const { words, scale, gate } = await page.evaluate(look);
    for (const key of ['cmos.path', 'tour.notGates.transistor']) {
      const full = STR[lang][key] ?? TOUR_TEXT[lang][key], brief = STR[lang]['cmos.short'], short = key !== 'cmos.path' && words.some((w) => w.text.length > 3 && brief.startsWith(w.text) && !full.startsWith(w.text));
      const want = short ? brief : full, from = words.findIndex((w) => want.startsWith(w.text) && w.text.length > 3);
      const lines = []; // the text as it was broken into lines
      for (let i = from; i >= 0 && i < words.length && lines.map((w) => w.text).join(' ') !== want; i++) lines.push(words[i]);
      const where = `${lang} ${width} ${what} at ${scale.toFixed(0)}: ${key}`;
      if (lines.map((w) => w.text).join(' ') !== want) bad.push(`${where}: not written`);
      else if (lines.length > 1) bad.push(`${where}: ${lines.length} lines`);
      for (const w of lines) if (!w.inside || w.over.length || w.a < 0.99 || w.light < 0.2) bad.push(`${where}: "${w.text}" inside ${w.inside}, strength ${w.a.toFixed(2)}, light ${w.light.toFixed(2)}, under ${w.over}`);
      if (what === 'in the tour') for (const w of lines) if (!gate || w.y + 6 > gate.y && w.x < gate.x + 4 * scale && w.x + w.w > gate.x) bad.push(`${where}: "${w.text}" lies on the gate, ${gate && (w.y + 6 - gate.y).toFixed(0)} px`);
      checked++;
    }
  };
  const stop = await page.evaluate(async () => {
    const { tour, app } = pressAnyKeyApp, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    if (!tour.active) tour.start();
    for (let i = 0; i < 60 && tour.stops[tour.index].id !== 'transistor'; i++) { tour.next(); await wait(60); }
    if (tour.busy) tour.next();
    for (let i = 0; i < 40 && app.camera.moving; i++) await wait(100);
    await wait(700);
    return tour.stops[tour.index].id;
  });
  assert.equal(stop, 'transistor');
  await check('in the tour');
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}-${lang}-${width}-tour.png` });
  await page.evaluate(() => { pressAnyKeyApp.tour.exit(); pressAnyKeyApp.runtime.transport.pause(); });
  for (const [i, block] of ['adder', 'control', 'vram', 'regs'].entries()) for (const s of i ? [90] : [50, 58, 130]) {
    await page.evaluate(async ([block, s]) => {
      const { app, runtime } = pressAnyKeyApp, N = runtime.netlist, b = N.blockList.find((x) => x.id === block), own = [];
      for (let g = 0; g < N.nGates; g++) if (N.gX[g] >= b.x && N.gX[g] < b.x + b.w && N.gY[g] >= b.y && N.gY[g] < b.y + b.h) own.push(g);
      const g = own[own.length >> 1];
      app.flyTo({ x: N.gX[g] + 2, y: N.gY[g] + 2, s });
      for (let i = 0; i < 40; i++) { await new Promise((ok) => setTimeout(ok, 50)); if (!app.camera.moving) break; }
      await new Promise((ok) => setTimeout(ok, 350));
    }, [block, s]);
    await check(block);
    if (process.env.OUT && s === 90 && block === 'control' || process.env.OUT && s === 58) await page.screenshot({ path: `${process.env.OUT}-${lang}-${width}-${block}.png` });
  }
  if (page.problems.length) bad.push(...page.problems);
  await Promise.race([page.close(), new Promise((ok) => setTimeout(ok, 3000))]);
}
console.log(bad.length ? 'FAIL\n' + bad.join('\n') : `PASS: ${checked} texts in view, whole, bright and uncovered`);
await Promise.race([browser.close(), new Promise((ok) => setTimeout(ok, 3000))]);
process.exit(bad.length ? 1 : 0);
