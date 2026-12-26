// The zoom from a gate's symbol into its transistors: 12 frames on one sheet, and a measure that finds what jumps between them.
//   PAK_PAGE=build/x.html [PAK_ENGINE=chrome] [GATE=id] node test/render/cmos-strip.mjs shots/cmos/r4-strip-we.png
// The measure: the machine stands, the camera goes from 20 to 140 px a unit in steps of 1.5%, and each time the gate alone is laid
// on the same 240x240 field. What changes is then only how the gate is drawn. Exit 1 if one step changes more than LIMIT.
import { launch, open } from './engine.mjs';
const out = process.argv[2] || 'shots/cmos/strip.png', N = 12, FROM = 20, TO = 140, LIMIT = 0.02;
const browser = await launch(), soon = (p) => Promise.race([p, new Promise((ok) => setTimeout(ok, 3000))]);
setTimeout(() => { console.log('gave up after 80 s'); process.exit(2); }, 80000).unref();
const page = await open(browser, { width: 1440, height: 900, scale: 1 }, {}), shots = [];
await page.waitForTimeout(700);
await page.keyboard.press('a', { delay: 60 });
await page.waitForTimeout(700);
await page.getByRole('button', { name: /on my own/i }).click({ timeout: 3000 }).catch(() => {});
const gate = await page.evaluate((wanted) => {
  const { runtime, tour } = pressAnyKeyApp, N = runtime.netlist, b = N.blockList.find((x) => x.id === 'adder'), own = [];
  if (tour.active) tour.exit();
  runtime.transport.pause(); runtime.toGate();
  for (let g = 0; g < N.nGates; g++) if (N.gType[g] === 1 && N.gX[g] >= b.x && N.gX[g] < b.x + b.w && N.gY[g] >= b.y && N.gY[g] < b.y + b.h) own.push(g);
  const g = wanted || own[own.length >> 1];
  return { g, x: N.gX[g] + 2, y: N.gY[g] + 2, type: N.gType[g], turned: N.gRot[g] };
}, Number(process.env.GATE || 0));
for (let i = 0; i < N; i++) {
  const s = FROM * (TO / FROM) ** (i / (N - 1));
  await page.evaluate(({ x, y, s }) => pressAnyKeyApp.app.flyTo({ x, y, s }, { duration: 0 }), { ...gate, s });
  await page.waitForTimeout(450);
  shots.push({ s, png: (await page.screenshot()).toString('base64') });
}
const { list: steps, close } = await page.evaluate(({ gate, FROM, TO }) => {
  const { scene } = pressAnyKeyApp, W = 640, F = 240, make = (w) => Object.assign(document.createElement('canvas'), { width: w, height: w });
  const big = make(W * 2), small = make(F), a = big.getContext('2d', { alpha: false }), b = small.getContext('2d', { willReadFrequently: true });
  let now = performance.now() + 1e5, was = null; const list = [], close = [], marks = [32, 35, 38, 40, 42, 44, 46, 48, 50, 52, 55, 58, 62, 64.5, 65.5, 72];
  const picture = (s) => (a.setTransform(1, 0, 0, 1, 0, 0), a.globalAlpha = 1, a.fillStyle = '#0a0d14', a.fillRect(0, 0, W * 2, W * 2), scene.draw(a, { x: gate.x, y: gate.y, s }, { w: W, h: W, dpr: 2, free: { x: -9999, y: -9999, w: W, h: W } }, { now: now += 400, dt: 0.4 }));
  for (let k = 0; k < 40; k++) picture(FROM); // the lamps and wires settle first
  for (const s of marks) { const c = make(400), r = 5 * s * 2; picture(s); picture(s); c.getContext('2d').drawImage(big, W - r / 2, W - r / 2, r, r, 0, 0, 400, 400); close.push({ s, png: c.toDataURL() }); }
  for (let k = 0; k < 9; k++) picture(FROM);
  for (let s = FROM; s <= TO; s *= 1.015) {
    picture(s); picture(s);
    const r = 4 * s * 2;
    b.drawImage(big, W - r / 2, W - r / 2, r, r, 0, 0, F, F);
    const d = b.getImageData(0, 0, F, F).data; let sum = 0;
    if (was) for (let i = 0; i < d.length; i += 4) sum += Math.abs(d[i] - was[i]) + Math.abs(d[i + 1] - was[i + 1]) + Math.abs(d[i + 2] - was[i + 2]);
    if (was) list.push({ s: +s.toFixed(1), change: sum / (F * F * 765) });
    was = d;
  }
  return { list, close };
}, { gate, FROM, TO });
const sheet = await browser.newPage({ viewport: { width: 4 * 732 + 12, height: 800 }, deviceScaleFactor: 1 });
await sheet.setContent(`<body style="margin:12px;background:#333;display:grid;grid-template-columns:repeat(4,720px);gap:12px;font:14px monospace;color:#fff">${shots.map((p, i) => `<div>${i + 1}: scale ${p.s.toFixed(1)}<img style="width:100%;display:block" src="data:image/png;base64,${p.png}"></div>`).join('')}`);
await sheet.waitForTimeout(400);
await sheet.screenshot({ path: out, fullPage: true });
await sheet.setViewportSize({ width: 8 * 412 + 12, height: 800 });
await sheet.setContent(`<body style="margin:12px;background:#333;display:grid;grid-template-columns:repeat(8,400px);gap:12px;font:14px monospace;color:#fff">${close.map((p) => `<div>scale ${p.s}<img style="width:100%;display:block" src="${p.png}"></div>`).join('')}`);
await sheet.waitForTimeout(300);
await sheet.screenshot({ path: out.replace(/\.png$/, '-close.png'), fullPage: true });
const worst = [...steps].sort((p, q) => q.change - p.change).slice(0, 8), mid = [...steps].map((s) => s.change).sort((p, q) => p - q)[steps.length >> 1];
console.log('gate', JSON.stringify(gate), out);
console.log(`${steps.length} steps, usual change ${(100 * mid).toFixed(2)}%, largest:`, worst.map((w) => `${(100 * w.change).toFixed(2)}% at ${w.s}`).join(', '));
if (process.env.ALL) console.log(steps.map((w) => `${w.s}:${(100 * w.change).toFixed(2)}`).join(' '));
if (page.problems.length) console.log(page.problems);
await soon(browser.close());
process.exit(worst[0].change > LIMIT || page.problems.length ? 1 : 0);
