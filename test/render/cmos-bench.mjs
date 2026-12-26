// Cost of the transistor level: whole scene.draw() per frame while values change in every frame.
//   PAK_PAGE=build/cmos.html [PAK_ENGINE=chrome] node test/render/cmos-bench.mjs        exit 1 if p95 is over 8 ms
import { launch, PAGE } from './engine.mjs';
const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 })).newPage();
page.on('pageerror', (e) => console.log('PAGE ERROR', e.stack || String(e)));
await page.goto(PAGE);
await page.waitForFunction(() => !!globalThis.pressAnyKeyApp);
const rows = await page.evaluate(async () => {
  const { runtime, scene } = pressAnyKeyApp;
  runtime.transport.pause();
  runtime.key(65);
  runtime.toGate();
  const canvas = document.createElement('canvas');
  canvas.width = 3840; canvas.height = 2160;
  const ctx = canvas.getContext('2d', { alpha: false });
  const viewport = { w: 1920, h: 1080, dpr: 2 };
  scene.prepare(ctx);
  const N = runtime.netlist, rows = [];
  let now = performance.now();
  const places = ['adder', 'regs', 'control'].map((id) => { // the gate in the middle of the block's gates
    const b = N.blockList.find((x) => x.id === id), own = [];
    for (let g = 0; g < N.nGates; g++) if (N.gX[g] >= b.x && N.gX[g] < b.x + b.w && N.gY[g] >= b.y && N.gY[g] < b.y + b.h) own.push(g);
    const mid = own[own.length >> 1];
    return [id, N.gX[mid], N.gY[mid]];
  });
  for (const [where, x, y] of places) for (const s of [36, 50, 100]) for (const step of ['stepPhase', 'stepDelay']) {
    const vw = 1920 / s / 2, vh = 1080 / s / 2;
    let gates = 0;
    for (let g = 0; g < N.nGates; g++) if (Math.abs(N.gX[g] + 2 - x) < vw + 2 && Math.abs(N.gY[g] + 2 - y) < vh + 2) gates++;
    const script = [], full = [];
    for (let i = 0; i < 70; i++) {
      runtime[step]();
      now += step === 'stepDelay' ? 125 : 17; // slow enough for every change to fade
      for (const at of step === 'stepDelay' ? [0, 60] : [0]) {
        const t0 = performance.now();
        scene.draw(ctx, { x, y, s }, viewport, { now: now + at, dt: 0.017 });
        const t1 = performance.now();
        ctx.getImageData(0, 0, 1, 1); // wait until it is painted
        if (i > 9) { script.push(t1 - t0); full.push(performance.now() - t0); }
      }
      if (i % 20 === 0) await new Promise((r) => setTimeout(r));
    }
    const p95 = (list) => list.sort((a, b) => a - b)[Math.floor(list.length * 0.95)];
    rows.push({ where, s, step, gates, script: p95(script), full: p95(full) });
  }
  return rows;
});
let worst = 0;
for (const r of rows) {
  worst = Math.max(worst, r.script);
  console.log(`${r.where.padEnd(14)} ${String(r.s).padStart(3)} px/unit ${String(r.gates).padStart(3)} gates ${r.step}  script p95 ${r.script.toFixed(1)}  with raster p95 ${r.full.toFixed(1)} ms`);
}
await browser.close();
process.exitCode = worst > 8 ? 1 : 0;
