// What a frame costs at the transistor level, in the page itself: its own loop, the machine playing, the most gates a window can hold.
//   PAK_PAGE=build/cmos.html [PAK_ENGINE=chrome] [ONLY=390] node test/render/cmos-frames.mjs     about 50 s; exit 1 if over
// 300 frames in which the scene was drawn, at "four a second" (2) and in real time (5). "frame" is the whole callback (machine, panels
// and scene), "scene" its drawing alone. Allowed: p95 8 ms, none over 50 ms. The time between frames also depends on what else the Mac
// does, so before and after the rows of a size a blank page is timed the same way.
import { launch, open } from './engine.mjs';
const FRAMES = 300, P95 = 8, WORST = 50, SPEEDS = { 2: 'four a second', 5: 'real time' };
const browser = await launch(), soon = (p) => Promise.race([p, new Promise((ok) => setTimeout(ok, 3000))]);
setTimeout(() => { console.log('gave up after 110 s'); process.exit(2); }, 110000).unref();
function probe() {
  const raf = globalThis.requestAnimationFrame.bind(globalThis), p = (globalThis.__p = { on: false, drawn: false, scene: 0, rows: [], last: 0 });
  globalThis.requestAnimationFrame = (fn) => raf((now) => {
    p.drawn = false;
    const t0 = performance.now(); fn(now); const t1 = performance.now();
    if (p.on && p.drawn) p.rows.push([t1 - t0, p.scene, p.last ? t0 - p.last : 0]);
    p.last = t0;
  });
  // A timer that beats every 4 ms: where it stops the page's own thread was held; where only the frames stop, they came late from outside.
  let beat = performance.now();
  (function pulse() { const t = performance.now(); if (p.on) p.held = Math.max(p.held || 0, t - beat); beat = t; setTimeout(pulse, 4); })();
}
let bad = false;
async function blank(size) {
  const page = await browser.newPage({ viewport: { width: size.width, height: size.height } });
  const gaps = await page.evaluate(() => new Promise((done) => { const l = []; let last = 0; const f = () => { const t = performance.now(); if (last) l.push(t - last); last = t; if (l.length < 150) requestAnimationFrame(f); else done(l); }; requestAnimationFrame(f); }));
  await page.close(); gaps.sort((a, b) => a - b);
  console.log(`${size.width}x${size.height} a blank page: between frames p95 ${gaps[142].toFixed(1)} worst ${gaps[149].toFixed(1)} ms`);
}
for (const size of [{ width: 1440, height: 900, scale: 2 }, { width: 390, height: 844, scale: 3, phone: true }]) {
  if (process.env.ONLY && !String(size.width).includes(process.env.ONLY)) continue;
  await blank(size);
  const page = await open(browser, size, { init: probe });
  await page.waitForTimeout(700);
  await page.keyboard.press('a', { delay: 60 });
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: /on my own/i }).click({ timeout: 3000 }).catch(() => {});
  const spots = await page.evaluate(({ width, height }) => {
    const { runtime, tour, scene } = pressAnyKeyApp, N = runtime.netlist, p = globalThis.__p, draw = scene.draw;
    if (tour.active) tour.exit();
    scene.draw = function (...a) { const t = performance.now(), r = draw.apply(this, a); p.scene = performance.now() - t; p.drawn = true; return r; };
    // The fullest window: each gate in turn is its corner; the gates in it are counted by their middles.
    return [34, 45].map((s) => {
      const w = width / s, h = height / s, order = [...Array(N.nGates).keys()].sort((a, b) => N.gX[a] - N.gX[b]);
      let best = { gates: 0 };
      for (let i = 0; i < order.length; i++) {
        const x = N.gX[order[i]], ys = [];
        for (let k = i; k < order.length && N.gX[order[k]] <= x + w - 4; k++) ys.push(N.gY[order[k]]);
        if (ys.length <= best.gates) continue;
        ys.sort((a, b) => a - b);
        for (let a = 0, b = 0; b < ys.length; b++) { while (ys[b] - ys[a] > h - 4) a++; if (b - a + 1 > best.gates) best = { gates: b - a + 1, x: x + w / 2, y: ys[a] + h / 2, s }; }
      }
      return best;
    });
  }, size);
  for (const spot of spots) for (const speed of [2, 5]) {
    const { rows, arrival, held } = await page.evaluate(async ({ spot, speed, FRAMES }) => {
      const { app, runtime } = pressAnyKeyApp, p = globalThis.__p;
      p.rows = []; p.last = 0; p.on = true;
      app.flyTo({ x: spot.x, y: spot.y, s: spot.s }, { duration: 0 });
      runtime.transport.setSpeed(speed); runtime.transport.play();
      await new Promise((ok) => setTimeout(ok, 600)); // arriving: the pictures of this place are made
      const arrival = Math.max(...p.rows.map((r) => r[0]));
      p.rows = []; p.held = 0;
      const end = performance.now() + 10000;
      while (p.rows.length < FRAMES && performance.now() < end) await new Promise((ok) => setTimeout(ok, 50));
      p.on = false; runtime.transport.pause();
      return { rows: p.rows.slice(0, FRAMES), arrival, held: p.held };
    }, { spot, speed, FRAMES });
    const at = (k, q) => { const l = rows.map((r) => r[k]).sort((a, b) => a - b); return l[Math.min(l.length - 1, Math.floor(l.length * q))] ?? 0; };
    const over = rows.length < FRAMES || at(0, 0.95) > P95 || Math.max(arrival, at(0, 1)) > WORST;
    bad ||= over;
    console.log(`${size.width}x${size.height} ${spot.s} px/unit ${String(spot.gates).padStart(2)} gates ${SPEEDS[speed].padEnd(13)} ${rows.length} frames: frame p50 ${at(0, 0.5).toFixed(1)} p95 ${at(0, 0.95).toFixed(1)} worst ${at(0, 1).toFixed(1)}, on arrival ${arrival.toFixed(1)}; scene p95 ${at(1, 0.95).toFixed(1)} worst ${at(1, 1).toFixed(1)}; between frames p95 ${at(2, 0.95).toFixed(1)} worst ${at(2, 1).toFixed(1)}; thread held at most ${held.toFixed(0)} ms${over ? '  OVER' : ''}`);
  }
  if (page.problems.length) { bad = true; console.log(page.problems); }
  await page.context().close();
  await blank(size);
}
await soon(browser.close());
process.exit(bad ? 1 : 0);
