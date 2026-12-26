// Flashing inside the gates, at the places where the most switches: PAK_PAGE=build/x.html [PAK_ENGINE=chrome] node test/render/cmos-flash.mjs <speed 0..5> ...
// GATE=id looks at that gate only.
// flash.mjs looks at fixed places; this one finds the busiest windows of the board first. Prints the worst point over three a second and what its gate did; exit 1 if there is one.
import { launch, open } from './engine.mjs';
import { places } from './places.mjs';
const b = await launch(), page = await open(b, { width: 1440, height: 900, scale: 1 }, {}), wait = (ms) => page.waitForTimeout(ms);
await wait(1000); await page.keyboard.press('a', { delay: 60 }); await wait(700);
await page.getByRole('button', { name: /on my own/i }).click({ timeout: 3000 }).catch(() => {});
await places(page);
let bad = 0;
for (const speed of process.argv.slice(2).map(Number)) {
await page.evaluate((speed) => { const { runtime } = pressAnyKeyApp;  runtime.transport.setSpeed(speed); runtime.transport.play(); }, speed);
// the busiest windows of the board, by changes seen in 5 s
const spots = await page.evaluate(() => new Promise((done) => { const { runtime } = pressAnyKeyApp, N = runtime.netlist, inner = new Set(); for (const a of N.arrays) if (/vram|ram|rom/.test(a.id)) a.qNet.forEach((n) => inner.add(n));
  const was = runtime.getVal().slice(), n = new Uint16Array(N.nGates), t0 = performance.now();
  requestAnimationFrame(function f() { const v = runtime.getVal(); for (let g = 0; g < N.nGates; g++) { const o = N.gOut[g]; if (v[o] !== was[o]) n[g]++; } was.set(v);
    if (performance.now() - t0 < 5000) return requestAnimationFrame(f);
    const box = new Map(); for (let g = 0; g < N.nGates; g++) if (n[g]) { const k = Math.floor(N.gX[g] / 9) + ',' + Math.floor(N.gY[g] / 6), b = box.get(k) || { n: 0, x: 0, y: 0, c: 0 }; b.n += n[g]; b.c++; b.x += N.gX[g] + 2; b.y += N.gY[g] + 2; box.set(k, b); }
    done([...box.values()].sort((a, b) => b.n - a.n).filter((b, i, all) => all.slice(0, i).every((o) => Math.abs(o.n - b.n) > 9)).slice(0, 5).map((b) => ({ x: b.x / b.c, y: b.y / b.c, changes: b.n }))); }); }));
if (process.env.GATE) spots.splice(0, 9, await page.evaluate((g) => { const N = pressAnyKeyApp.runtime.netlist; return { x: N.gX[g] + 2, y: N.gY[g] + 2, gate: g, type: N.gType[g], block: N.blockList[N.gateBlock[g]].id }; }, +process.env.GATE));
for (const spot of spots) {
await page.evaluate(({ x, y }) => pressAnyKeyApp.app.flyTo({ x, y, s: 90 }), spot);
await wait(1800);
const r = await page.evaluate((SECS) => new Promise((done) => {
  const { app, runtime, scene } = pressAnyKeyApp, N = runtime.netlist, src = document.querySelector('canvas'), W = 800, H = 500, X = 320, Y = 200;
  const g = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
  const lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4));
  const n = W * H, lo = new Float32Array(n).fill(2), hi = new Float32Array(n).fill(-1), dir = new Int8Array(n), cnt = new Uint16Array(n), ev = [], states = [];
  const a = app.camera.screenToWorld(X, Y), z = app.camera.screenToWorld(X + W, Y + H), gs = [];
  for (let i = 0; i < N.nGates; i++) if (N.gX[i] + 4 > a.x && N.gX[i] < z.x && N.gY[i] + 4 > a.y && N.gY[i] < z.y) gs.push(i);
  const bitsOf = (i) => Array.from(N.gIn.slice(N.gInStart[i], N.gInStart[i + 1]), (k) => runtime.getVal()[k]).join('') + '>' + runtime.getVal()[N.gOut[i]];
  const last = {}, t0 = performance.now(); let frames = 0;
  requestAnimationFrame(function f() {
    const t = Math.round(performance.now() - t0); frames++;
    for (const i of gs) { const s = bitsOf(i); if (s !== last[i]) { last[i] = s; states.push([t, i, s]); } }
    g.drawImage(src, X, Y, W, H, 0, 0, W, H); const d = g.getImageData(0, 0, W, H).data;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const l = 0.2126 * lin[d[j]] + 0.7152 * lin[d[j + 1]] + 0.0722 * lin[d[j + 2]];
      if (l < lo[i]) lo[i] = l; if (l > hi[i]) hi[i] = l;
      if (dir[i] <= 0 && l - lo[i] >= 0.1 && lo[i] < 0.8) { if (frames > 1) { cnt[i]++; ev.push([i, t, 1]); } dir[i] = 1; hi[i] = lo[i] = l; }
      else if (dir[i] >= 0 && hi[i] - l >= 0.1 && l < 0.8) { if (frames > 1) { cnt[i]++; ev.push([i, t, -1]); } dir[i] = -1; hi[i] = lo[i] = l; }
      else if (dir[i] === 1) lo[i] = l; else if (dir[i] === -1) hi[i] = l;
    }
    if (t < SECS * 1000) return requestAnimationFrame(f);
    const by = new Map(), peak = new Map(), when = new Map(); for (const e of ev) if (cnt[e[0]] > 6) by.has(e[0]) ? by.get(e[0]).push(e[1]) : by.set(e[0], [e[1]]);
    for (const [i, ts] of by) for (let q = 0; q < ts.length; q++) { let m = q; while (m < ts.length && ts[m] < ts[q] + 1000) m++; if (m - q > (peak.get(i) || 0)) { peak.set(i, m - q); when.set(i, ts[q]); } }
    const all = [...peak.keys()].sort((p, q) => peak.get(q) - peak.get(p)), over = all.filter((i) => peak.get(i) > 6), top = all.slice(0, 5);
    done({ frames, gates: gs.length, over: over.length, top: top.map((i) => { const x = i % W + X, y = (i / W | 0) + Y, w = app.camera.screenToWorld(x, y), id = gs.find((k) => w.x >= N.gX[k] && w.x <= N.gX[k] + 4 && w.y >= N.gY[k] && w.y <= N.gY[k] + 4);
      return { x, y, peak: peak.get(i), id, type: id && N.gType[id], rot: id && N.gRot[id], in: id !== undefined && [(w.x - N.gX[id]).toFixed(3), (w.y - N.gY[id]).toFixed(3)], ev: ev.filter((e) => e[0] === i && e[1] >= when.get(i) - 300 && e[1] < when.get(i) + 1100).map((e) => (e[2] > 0 ? '+' : '-') + e[1]).join(' '), states: states.filter((s) => s[1] === id && s[0] >= when.get(i) - 300 && s[0] < when.get(i) + 1100).map((s) => s[0] + ':' + s[2]).join(' ') }; }) });
  });
}), Number(process.env.SECS || 5));
if (r.over) bad++;
console.log('speed', speed, JSON.stringify(spot), 'frames', r.frames, 'gates', r.gates, 'over', r.over, r.over ? JSON.stringify(r.top[0]) : ''); }
}
await Promise.race([b.close(), new Promise((ok) => setTimeout(ok, 3000))]);
process.exit(bad ? 1 : 0);
