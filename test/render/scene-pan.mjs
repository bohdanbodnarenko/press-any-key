// What a frame costs while a visitor explores a machine that plays: PAK_PAGE=build/scene.html node test/render/scene-pan.mjs
// Each row is 60 frames along one path. "frame" is scene.draw with a one-pixel read-back, so WebKit has finished the raster too:
// an upper bound, since the page itself lets that run beside the next frame. "script" is the part before the read-back.
// Budget: 8 ms at p95, nothing over 50. SIZE=desk|phone, SPEED=5,4 (speed index), ONLY=<regexp>.
import { launch, open } from './engine.mjs';
import { places } from './places.mjs';
const SIZE = { desk: { width: 1440, height: 900, scale: 2 }, phone: { width: 390, height: 844, scale: 3, phone: true } };
const PATHS = [ // name, from: block, shares of it, scale; to: the same
  ['pan registers 6', 'regs', 0.1, 0.2, 6, 'regs', 0.4, 0.5, 6], ['pan register gates 6', 'regs', 0.7, 0.3, 6, 'regs', 0.95, 0.6, 6], ['pan registers 5', 'regs', 0.1, 0.2, 5, 'regs', 0.4, 0.5, 5],
  ['pan diagonal 9', 'regs', 0.1, 0.2, 9, 'alu', 0.7, 0.9, 9], ['pan blocks 1.2', 'regs', 0.3, 0.5, 1.2, 'alu', 0.6, 0.5, 1.2], ['pan blocks 1.8', 'regs', 0.3, 0.5, 1.8, 'alu', 0.6, 0.5, 1.8],
  ['pan cells 3', 'regs', 0.2, 0.6, 3, 'adder', 0.6, 0.5, 3], ['pan cells 5', 'regs', 0.2, 0.6, 5, 'adder', 0.6, 0.5, 5], ['pan gates 7', 'shifter', 0.2, 0.4, 7, 'adder', 0.6, 0.5, 7],
  ['pan adder 5', 'adder', 0.4, 0.5, 5, 'adder', 0.9, 0.5, 5], ['pan adder 17', 'adder', 0.6, 0.5, 17, 'adder', 0.75, 0.5, 17], ['pan control 6', 'control', 0.1, 0.4, 6, 'control', 0.9, 0.6, 6], ['pan memory port 6', 'memio', 0.1, 0.3, 6, 'memio', 0.9, 0.6, 6],
  ['pan transistors 60', 'adder', 0.6, 0.5, 60, 'adder', 0.63, 0.5, 60], ['pan screen 7', 'vram', 0.1, 0.15, 7, 'vram', 0.5, 0.4, 7],
  ['zoom registers', 'machine', 0.5, 0.5, 0.2, 'regs', 0.3, 0.4, 30], ['zoom adder', 'machine', 0.5, 0.5, 0.2, 'adder', 0.7, 0.5, 100]];
const browser = await launch();
let over = 0;
for (const size of (process.env.SIZE || 'desk,phone').split(',')) {
  const page = await open(browser, SIZE[size], {});
  await page.waitForTimeout(1500);
  await places(page);
  for (const speed of (process.env.SPEED || '5,4').split(',').map(Number)) {
    const rows = await page.evaluate(async ({ paths, size, speed }) => {
      const { runtime, scene } = pressAnyKeyApp;
      const { width: w, height: h, scale: dpr } = size;
      const canvas = Object.assign(document.createElement('canvas'), { width: w * dpr, height: h * dpr });
      const ctx = canvas.getContext('2d', { alpha: false });
      const free = { x: 0, y: 0, w, h };
      runtime.transport.setSpeed(speed); runtime.transport.play();
      const out = [];
      for (const [name, b0, u0, v0, s0, b1, u1, v1, s1] of paths) {
        const [x0, y0] = placeOf(b0, u0, v0), [x1, y1] = placeOf(b1, u1, v1);
        const a = [], b = [];
        for (let i = -6; i < 60; i++) {
          if (i % 20 === 0) runtime.key(i % 40 ? 98 : 97);
          runtime.transport.tick(0.016);
          const k = Math.max(0, i) / 59, s = s0 * (s1 / s0) ** k, near = s0 === s1 ? k : 1 - (1 - k) ** 4;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = '#0a0d13'; ctx.fillRect(0, 0, w, h);
          ctx.getImageData(0, 0, 1, 1);
          const t = performance.now();
          scene.draw(ctx, { x: x0 + (x1 - x0) * near, y: y0 + (y1 - y0) * near, s }, { w, h, dpr, free }, { now: t, dt: 0.016, n: i, moving: true, reduced: false });
          const mid = performance.now();
          ctx.getImageData(0, 0, 1, 1);
          if (i >= 0) { a.push(performance.now() - t); b.push(mid - t); }
          await new Promise((ok) => setTimeout(ok, 0));
        }
        const q = (list, p) => list.slice().sort((m, n) => m - n)[Math.min(list.length - 1, Math.floor(list.length * p))].toFixed(0);
        out.push([name, q(a, 0.5), q(a, 0.95), q(a, 1), q(b, 0.95)]);
      }
      runtime.key(0);
      return out;
    }, { paths: PATHS.filter((p) => new RegExp(process.env.ONLY || '.').test(p[0])), size: SIZE[size], speed });
    for (const [name, med, p95, most, script] of rows) {
      if (+p95 > 8 || +most > 50) over++;
      console.log(`${size.padEnd(6)}speed ${speed}  ${name.padEnd(22)}frame median ${med.padStart(2)}  p95 ${p95.padStart(2)}  worst ${most.padStart(2)}   script p95 ${script}${+p95 > 8 ? '   OVER' : ''}`);
    }
  }
  if (page.problems.length) { console.log('PAGE ERRORS', page.problems); over++; }
}
console.log(over ? over + ' over budget' : 'all within budget: 8 ms at p95, 50 at worst');
await browser.close();
process.exitCode = over ? 1 : 0;
