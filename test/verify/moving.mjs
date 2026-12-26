// What a reader sees while the drawing moves: the whole page, the camera set anew in every frame along the paths of
// test/render/scene-pan.mjs, time running. Nothing is read back, so it is fair to Chrome, where a read-back takes the canvas off
// the graphics card (scene-pan.mjs reads back and so cannot judge Chrome).
//   PAK_PAGE=copy.html [PAK_ENGINE=chrome] node test/verify/moving.mjs
// Per path: the time between two pictures, and the page's own script in a frame. Limits: script 8 ms at p95 and 50 at worst; no gap
// over 50 ms. Exit 1 when one is missed.
import { launch, ENGINE, SIZES, openPage, key, findings } from './kit.mjs';

const { check, end } = findings('moving');
const PATHS = [ // name, from: block, shares of it, scale; to: the same
  ['registers 6', 'regs', 0.1, 0.2, 6, 'regs', 0.4, 0.5, 6], ['register gates 6', 'regs', 0.7, 0.3, 6, 'regs', 0.95, 0.6, 6], ['registers 5', 'regs', 0.1, 0.2, 5, 'regs', 0.4, 0.5, 5],
  ['diagonal 9', 'regs', 0.1, 0.2, 9, 'alu', 0.7, 0.9, 9], ['blocks 1.2', 'regs', 0.3, 0.5, 1.2, 'alu', 0.6, 0.5, 1.2], ['blocks 1.8', 'regs', 0.3, 0.5, 1.8, 'alu', 0.6, 0.5, 1.8],
  ['cells 3', 'regs', 0.2, 0.6, 3, 'adder', 0.6, 0.5, 3], ['cells 5', 'regs', 0.2, 0.6, 5, 'adder', 0.6, 0.5, 5], ['gates 7', 'shifter', 0.2, 0.4, 7, 'adder', 0.6, 0.5, 7],
  ['adder 5', 'adder', 0.4, 0.5, 5, 'adder', 0.9, 0.5, 5], ['adder 17', 'adder', 0.6, 0.5, 17, 'adder', 0.75, 0.5, 17], ['control 6', 'control', 0.1, 0.4, 6, 'control', 0.9, 0.6, 6], ['memory port 6', 'memio', 0.1, 0.3, 6, 'memio', 0.9, 0.6, 6],
  ['transistors 60', 'adder', 0.6, 0.5, 60, 'adder', 0.63, 0.5, 60], ['screen 7', 'vram', 0.1, 0.15, 7, 'vram', 0.5, 0.4, 7],
  ['zoom registers', 'machine', 0.5, 0.5, 0.2, 'regs', 0.3, 0.4, 30], ['zoom adder', 'machine', 0.5, 0.5, 0.2, 'adder', 0.7, 0.5, 100]];
function probe() {
  const raf = window.requestAnimationFrame.bind(window), p = (window.__move = { spent: 0, raf });
  window.requestAnimationFrame = (fn) => raf((now) => { const t = performance.now(); try { fn(now); } finally { p.spent += performance.now() - t; } });
}
const stats = (list) => { const s = [...list].sort((a, b) => a - b), at = (q) => +(s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0).toFixed(1); return { median: at(0.5), p95: at(0.95), worst: at(1), over: list.filter((v) => v > 50).length, late: list.filter((v) => v > 25).length }; };

const browser = await launch(), out = { rows: [] };
for (const size of [{ ...SIZES[0], scale: 2 }, { ...SIZES[2], scale: 3 }]) {
  const page = await openPage(browser, size, { scale: size.scale, init: probe });
  await key(page, 'a');
  await page.waitForFunction(() => pressAnyKeyApp.tour.offer);
  await page.evaluate(() => pressAnyKeyApp.app.explore());
  await page.waitForTimeout(1200);
  if (!out.card) { out.card = await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl'), e = gl && gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'not told'; }); console.log(`${ENGINE}, graphics: ${out.card}`); }
  for (const speed of [5, 4]) for (const path of PATHS) {
    const r = await page.evaluate(async ({ path, speed }) => {
      const { runtime, app } = pressAnyKeyApp, cam = app.camera, p = window.__move, blocks = runtime.netlist.blockList;
      const at = (id, u, v) => { const b = blocks.find((k) => k.id === id); if (!b) throw new Error('no block ' + id); return [b.x + b.w * u, b.y + b.h * v]; };
      const [, b0, u0, v0, s0, b1, u1, v1, s1] = path, [x0, y0] = at(b0, u0, v0), [x1, y1] = at(b1, u1, v1);
      runtime.transport.setSpeed(speed); runtime.transport.play();
      const gaps = [], script = [];
      let last = 0;
      const seen = [];
      for (let i = -20; i < 90; i++) {
        const now = await new Promise((ok) => p.raf(ok)); // this callback was asked for after the page's own, so the page draws first
        if (i > 0) { gaps.push(now - last); script.push(p.spent); }
        last = now; p.spent = 0;
        const k = Math.max(0, i) / 89, s = s0 * (s1 / s0) ** k, near = s0 === s1 ? k : 1 - (1 - k) ** 4;
        cam.set({ x: x0 + (x1 - x0) * near, y: y0 + (y1 - y0) * near, s });
        if (i === 0 || i === 89) seen.push([cam.x, cam.y, cam.s]);
      }
      return { gaps, script, seen };
    }, { path, speed });
    const g = stats(r.gaps), w = stats(r.script), name = `${size.name} speed ${speed} ${path[0]}`;
    out.rows.push({ size: size.name, speed, path: path[0], gaps: g, script: w, seen: r.seen });
    const good = w.p95 <= 8 && w.worst <= 50 && !g.over;
    console.log(`${name.padEnd(36)} between pictures: median ${g.median}  p95 ${g.p95}  worst ${g.worst}, ${g.late} over 25 ms   script p95 ${w.p95} worst ${w.worst}${good ? '' : '   OVER'}`);
    check(good, name, JSON.stringify({ g, w }));
    check(w.median > 0.2, `${name}: the page drew`, JSON.stringify(w)); // a page that does not draw is quick for the wrong reason
  }
  check(!page.problems.length, `${size.name}: no page errors`, page.problems.join(' | '));
  await page.context().close();
}
await browser.close();
end(out);
