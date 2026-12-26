// What a still picture does not show: SETUP=<js> PAK_PAGE=build/scene.html node test/render/scene-check.mjs [--out prefix]
//  flight  from the whole machine into one gate at the adder: a contact sheet, and the brightness of the
//          middle of the picture in 240 steps (a level that pops in would be a jump)
//  contrast  measured pixels against the ground: block outlines, and idle wires by length
//  pick    a wire is found within 6 CSS px and not beyond
import { launch, PAGE } from '../browser.mjs';
import { writeFileSync } from 'node:fs';
import { pictureOut } from './out.mjs';
import { places } from './places.mjs';
const [picture] = pictureOut();
const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })).newPage();
page.on('pageerror', (e) => console.log('PAGE ERROR', e.stack || String(e)));
await page.goto(PAGE);
await page.waitForFunction(() => !!globalThis.pressAnyKeyApp);
await page.waitForTimeout(1500);
await places(page);
const out = await page.evaluate(`(async () => {
  const { app, runtime, scene } = pressAnyKeyApp;
  ${process.env.SETUP || ''}
})()`);
console.log('setup', JSON.stringify(out));
const result = await page.evaluate(async () => {
  const { runtime, scene } = pressAnyKeyApp;
  scene.prepare(document.createElement('canvas').getContext('2d'));
  const surface = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const W = 1440, H = 900;
  const c = surface(W, H), ctx = c.getContext('2d', { willReadFrequently: false });
  let now = performance.now() + 1000;
  const paint = (cam, times = 1) => {
    for (let i = 0; i < times; i++) {
      now += 100;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = '#0a0d13'; ctx.fillRect(0, 0, W, H);
      scene.draw(ctx, cam, { w: W, h: H, dpr: 1 }, { now, dt: 0.1, n: i, moving: true, reduced: false });
    }
  };
  const [ax, ay] = placeOf('adder', 0.6, 0.4), [mx, my] = placeOf('machine', 0.5, 0.5);
  const at = (k) => ({ x: ax + (mx - ax) * (1 - k) ** 5, y: ay + (my - ay) * (1 - k) ** 5, s: 0.2 * Math.pow(110 / 0.2, k) });
  // contact sheet
  const cols = 4, rows = 4, tw = 720, th = 450;
  const sheet = surface(cols * tw, rows * th), sc = sheet.getContext('2d');
  for (let i = 0; i < cols * rows; i++) {
    const cam = at(i / (cols * rows - 1));
    paint(cam, 4);
    sc.drawImage(c, (i % cols) * tw, Math.floor(i / cols) * th, tw - 4, th - 4);
    sc.fillStyle = '#fff'; sc.font = '20px monospace'; sc.fillText('x' + cam.s.toFixed(2), (i % cols) * tw + 10, Math.floor(i / cols) * th + 26);
  }
  // brightness of the middle, at a fixed place so that only the level of detail changes
  const small = surface(72, 45), mc = small.getContext('2d', { willReadFrequently: true });
  mc.imageSmoothingEnabled = true; mc.imageSmoothingQuality = 'high';
  const curve = [];
  for (let i = 0; i < 240; i++) {
    const cam = at(i / 239);
    paint(cam);
    mc.drawImage(c, 0, 0, 72, 45);
    const d = mc.getImageData(0, 0, 72, 45).data;
    let sum = 0; for (let j = 0; j < d.length; j += 4) sum += 0.21 * d[j] + 0.72 * d[j + 1] + 0.07 * d[j + 2];
    curve.push({ s: cam.s, v: sum / (d.length / 4) });
  }
  // contrast, at DPR 2: the brightest pixel across a line, middle value over many lines
  const big = surface(2 * W, 2 * H), bc = big.getContext('2d', { willReadFrequently: true });
  const netlist = runtime.netlist, val = runtime.getVal(), contrast = [];
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const floor = lum(0x0a, 0x0d, 0x13);
  const leaves = []; const walk = (b) => { const r = b.bbox ?? b; if (b.children?.length) b.children.forEach(walk); else leaves.push([r.x, r.y, r.x, r.y + r.h]); };
  netlist.blocks.children.filter((b) => b.id === 'processor').forEach(walk);
  for (const s of [0.8, 1.2, 1.6, 2.5, 4, 6, 9, 16, 30]) {
    const cam = { x: ax, y: ay, s };
    for (let i = 0; i < 5; i++) {
      now += 100;
      bc.setTransform(1, 0, 0, 1, 0, 0); bc.globalAlpha = 1; bc.fillStyle = '#0a0d13'; bc.fillRect(0, 0, 2 * W, 2 * H);
      scene.draw(bc, cam, { w: W, h: H, dpr: 2 }, { now, dt: 0.1, n: i, moving: true, reduced: false });
    }
    const data = bc.getImageData(0, 0, 2 * W, 2 * H).data;
    const across = (x1, y1, x2, y2) => { // at a quarter of the line, where little else is
      const px = ((x1 * 3 + x2) / 4 - cam.x) * s * 2 + W, py = ((y1 * 3 + y2) / 4 - cam.y) * s * 2 + H;
      if (px < 4 || py < 4 || px > 2 * W - 5 || py > 2 * H - 5) return null;
      let best = 0;
      for (let d = -2; d <= 2; d++) {
        const j = (Math.round(py + (x1 === x2 ? 0 : d)) * 2 * W + Math.round(px + (x1 === x2 ? d : 0))) * 4;
        best = Math.max(best, lum(data[j], data[j + 1], data[j + 2]));
      }
      return (best + 0.05) / (floor + 0.05);
    };
    const middle = (list) => { list = list.filter((v) => v !== null).sort((a, b) => a - b); return list.length > 2 ? list[list.length >> 1] : null; };
    const wires = [[], []];
    for (let i = 0; i < netlist.segNet.length; i++) {
      const n = netlist.segNet[i]; if (val[n] & 1 || runtime.accent[n]) continue;
      const [x1, y1, x2, y2] = netlist.segs.subarray(i * 4, i * 4 + 4), l = Math.abs(x2 - x1) + Math.abs(y2 - y1);
      if (l >= 64) wires[0].push(across(x1, y1, x2, y2)); else if (l >= 3 && l < 12) wires[1].push(across(x1, y1, x2, y2));
    }
    contrast.push({ s, outline: middle(leaves.map((l) => across(...l))), long: middle(wires[0]), local: middle(wires[1]) });
  }
  // pick
  const { segs, segNet } = pressAnyKeyApp.netlist ?? runtime.gm.netlist ?? runtime.netlist;
  let near = 0, far = 0, tried = 0, wrong = [];
  const s = 16;
  for (let i = 7; i < segNet.length && tried < 600; i += 397) {
    const [x1, y1, x2, y2] = segs.subarray(i * 4, i * 4 + 4);
    if (Math.abs(x2 - x1) + Math.abs(y2 - y1) < 2) continue;
    tried++;
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, across = y1 === y2 ? [0, 1] : [1, 0];
    const hit = scene.pick(mx + across[0] * 5 / s, my + across[1] * 5 / s, s);
    if (hit?.kind === 'net') near++; else wrong.push([i, hit?.kind]);
  }
  // scattered points: a wire is picked exactly when the nearest one, found by brute force, is within 6 px
  let agree = 0, points = 0, inside = 0; const differ = [];
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [x0, y0, w, h] of [[...placeOf('adder', 0.4, 0.1), 560, 60], [...placeOf('regs', 0.2, 0.2), 500, 300], [...placeOf('vram', 0.1, 0.15), 900, 500]]) {
    for (let i = 0; i < 100; i++) {
      const x = x0 + random() * w, y = y0 + random() * h;
      let best = Infinity;
      for (let j = 0; j < segs.length; j += 4) {
        const dx = x - Math.max(Math.min(segs[j], segs[j + 2]), Math.min(Math.max(segs[j], segs[j + 2]), x));
        const dy = y - Math.max(Math.min(segs[j + 1], segs[j + 3]), Math.min(Math.max(segs[j + 1], segs[j + 3]), y));
        const d = dx * dx + dy * dy; if (d < best) best = d;
      }
      const px = Math.sqrt(best) * s;
      if (Math.abs(px - 6) < 0.01) continue;
      points++; if (px <= 6) inside++;
      const kind = scene.pick(x, y, s)?.kind;
      if ((kind === 'net') === (px <= 6)) agree++; else differ.push([x.toFixed(1), y.toFixed(1), px.toFixed(1), kind]);
    }
  }
  return { sheet: sheet.toDataURL('image/png'), curve, contrast, pick: { tried, near, wrong: wrong.slice(0, 5), points, inside, agree, differ: differ.slice(0, 5) } };
});
if (picture) writeFileSync(picture('flight'), Buffer.from(result.sheet.split(',')[1], 'base64'));
let jump = { d: 0 };
for (let i = 1; i < result.curve.length; i++) {
  const d = Math.abs(result.curve[i].v - result.curve[i - 1].v);
  if (d > jump.d) jump = { d, s: result.curve[i].s };
}
console.log('brightness (0..255) by scale:', result.curve.filter((_, i) => i % 12 === 0).map((c) => `${c.s.toFixed(1)}:${c.v.toFixed(0)}`).join(' '));
console.log(`largest step between neighbouring frames (2.3% of zoom each): ${jump.d.toFixed(1)} at scale ${jump.s?.toFixed(2)}`);
const f = (v) => (v === null ? '-' : v.toFixed(2)).padStart(6);
console.log('contrast to the ground   scale  outline  long idle  local idle');
for (const c of result.contrast) console.log(`${String(c.s).padStart(30)}  ${f(c.outline)}   ${f(c.long)}     ${f(c.local)}`);
console.log(`pick 5 px beside ${result.pick.tried} wires: ${result.pick.near} found`, JSON.stringify(result.pick.wrong));
console.log(`pick at ${result.pick.points} scattered points (${result.pick.inside} within 6 px of a wire): ${result.pick.agree} agree with brute force`, JSON.stringify(result.pick.differ));
await browser.close();
