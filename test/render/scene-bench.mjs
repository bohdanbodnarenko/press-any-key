// Cost of scene.draw on the real netlist, per zoom band: PAK_PAGE=build/scene.html node test/render/scene-bench.mjs [--out file.json]
// Two numbers per band: "draw" is the page's own work; "flush" adds a one-pixel read-back, which makes
// WebKit finish the raster, so it is an upper bound for work the GPU process would do in parallel.
// ONLY=<regexp> times just the bands whose name matches.
// The machine runs (one phase per frame at least), so wire values change every frame. PLAY=<speed index>: the
// machine plays at that speed instead, so that the slow brightness of the fast speeds is timed too.
import { launch, PAGE } from '../browser.mjs';
import { places } from './places.mjs';
import { jsonOut } from './out.mjs';
const save = jsonOut();
const browser = await launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
page.on('pageerror', (e) => console.log('PAGE ERROR', e.stack || String(e)));
page.on('console', (m) => console.log('[' + m.type() + ']', m.text()));
await page.addInitScript(() => {
  globalThis.longFrames = [];
  const raf = globalThis.requestAnimationFrame.bind(globalThis);
  globalThis.requestAnimationFrame = (fn) => raf((now) => {
    if (globalThis.hold) { globalThis.held = fn; return; }
    const t = performance.now(); fn(now); const d = performance.now() - t;
    if (d > 20) globalThis.longFrames.push(+d.toFixed(1));
  });
});
await page.goto(PAGE);
await page.waitForFunction(() => !!globalThis.pressAnyKeyApp);
await page.waitForTimeout(2500);
await places(page);
const out = await page.evaluate(async ({ only, play }) => {
  const { app, runtime, scene } = pressAnyKeyApp;
  const opening = longFrames.slice();
  hold = true; // the shell's loop stands still while the scene is timed
  await new Promise((r) => setTimeout(r, 100));
  runtime.transport.pause();
  if (play) { runtime.transport.setSpeed(+play); runtime.transport.play(); runtime.key(65); }
  const canvas = document.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const viewport = { w: 1440, h: 900, dpr: 2 };
  const frame = () => new Promise((r) => { hold = false; requestAnimationFrame(() => { hold = true; r(); }); });
  const stats = (a) => { a = a.slice().sort((x, y) => x - y); const q = (p) => +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1); return { n: a.length, med: q(0.5), p95: q(0.95), max: q(1) }; };
  const rows = [];
  async function run(name, n, view) {
    if (only && !new RegExp(only).test(name)) return;
    const a = [], b = [];
    for (let i = 0; i < n; i++) {
      if (play) runtime.transport.tick(0.016); else runtime.stepPhase();
      const cam = view(i / (n - 1));
      ctx.setTransform(2, 0, 0, 2, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = '#0a0d13'; ctx.fillRect(0, 0, 1440, 900);
      ctx.save();
      const flush = i % 2;
      if (flush) ctx.getImageData(0, 0, 1, 1);
      const t = performance.now();
      scene.draw(ctx, cam, viewport, { now: t, dt: 0.016, n: i, moving: true, reduced: false });
      if (flush) ctx.getImageData(0, 0, 1, 1);
      (flush ? b : a).push(performance.now() - t);
      ctx.restore();
      if (!flush || i % 4 === 1) await frame();
    }
    rows.push({ name, draw: stats(a), flush: stats(b) });
  }
  const pan = (from, to, s, [x0, y0] = placeOf(...from), [x1, y1] = placeOf(...to)) => (k) => ({ x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k, s });
  const REGS = ['regs', 0.1, 0.2], MORE = ['regs', 0.4, 0.5], SUM = ['adder', 0.6, 0.5], SUM2 = ['adder', 0.75, 0.5], ALU = ['alu', 0.6, 0.4];
  await run('machine 0.25', 60, pan(['machine', 0.45, 0.45], ['machine', 0.55, 0.55], 0.25));
  for (const s of [1.2, 2.2]) await run('blocks ' + s, 80, pan(MORE, ALU, s));
  for (const s of [3, 5]) await run('cells ' + s, 80, pan(MORE, SUM, s));
  for (const s of [7, 9]) await run('gates ' + s, 80, pan(['shifter', 0.2, 0.4], SUM, s));
  await run('gates 16', 80, pan(SUM, SUM2, 16));
  await run('gates 30', 80, pan(SUM, ['adder', 0.67, 0.5], 30));
  await run('fade 45', 60, pan(SUM, ['adder', 0.65, 0.5], 45));
  await run('trans 70', 60, pan(SUM, ['adder', 0.63, 0.5], 70));
  for (const s of [5, 6, 8, 10, 12]) await run('registers ' + s, 60, pan(REGS, MORE, s));
  for (const s of [3, 7]) await run('screen ' + s, 80, pan(['vram', 0.1, 0.15], ['vram', 0.5, 0.4], s));
  const [zx, zy] = placeOf(...SUM);
  await run('zoom .2->120', 400, (k) => ({ x: zx, y: zy - 500 * (1 - k) ** 6, s: 0.2 * Math.pow(120 / 0.2, k) }));
  return { opening, rows };
}, { only: process.env.ONLY || '', play: process.env.PLAY || '' });
console.log('frames over 20 ms while opening:', out.opening.join(' ') || 'none');
for (const r of out.rows) console.log(r.name.padEnd(16), 'draw', JSON.stringify(r.draw), ' flush', JSON.stringify(r.flush));
save(out);
await browser.close();
