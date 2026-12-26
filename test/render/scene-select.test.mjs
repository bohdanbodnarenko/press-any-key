// A selection is drawn only on what is selected. Among the gates every pixel that a selection adds must lie on a routed segment of the
// selected net, on its leads into the gates it joins, or on the frame of a gate. PAK_PAGE=build/scene.html node test/render/scene-select.test.mjs
// Points are taken at random over four blocks at five scales; each is also selected from afar, where it is a cell, and looked at from near.
import { launch, open } from './engine.mjs';
const browser = await launch(), page = await open(browser, { width: 1000, height: 700, scale: 1 }, {});
setTimeout(() => { console.log('five minutes: stopped'); process.exit(1); }, 300000).unref();
await page.waitForTimeout(1500);
const r = await page.evaluate(async () => {
  const { runtime, scene } = pressAnyKeyApp, { netlist: n } = runtime, w = 1000, h = 700, view = { w, h, dpr: 1, free: { x: 0, y: 0, w, h } };
  runtime.transport.pause(); scene.prepare?.();
  const ctx = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { alpha: false, willReadFrequently: true });
  let clock = performance.now(), seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const picture = (cam, times = 3) => { for (let i = 0; i < times; i++) { clock += 600; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = '#0a0d13'; ctx.fillRect(0, 0, w, h); scene.draw(ctx, cam, view, { now: clock, dt: 0.6, n: i, moving: false, reduced: false }); } return ctx.getImageData(0, 0, w, h).data; };
  const segsOf = new Map(); n.segNet.forEach((net, i) => { if (!segsOf.has(net)) segsOf.set(net, []); segsOf.get(net).push(i * 4); });
  const kinds = {}, wrong = []; let tried = 0;
  const check = (pick, cam, how) => {
    scene.setSelection(null); const before = picture(cam, 7).slice(); // seven: the names of the place have come in
    scene.setSelection(pick); const after = picture(cam); scene.setSelection(null);
    const net = pick.kind === 'net' ? pick.id : pick.kind === 'cell' ? pick.net : -1, reach = 5 / cam.s, near = [];
    for (const j of segsOf.get(net) ?? []) near.push([Math.min(n.segs[j], n.segs[j + 2]) - reach, Math.min(n.segs[j + 1], n.segs[j + 3]) - reach, Math.max(n.segs[j], n.segs[j + 2]) + reach, Math.max(n.segs[j + 1], n.segs[j + 3]) + reach]);
    for (const j of segsOf.get(net) ?? []) for (const e of [0, 2]) near.push([n.segs[j + e] - 7 / cam.s, n.segs[j + e + 1] - 7 / cam.s, n.segs[j + e] + 7 / cam.s, n.segs[j + e + 1] + 7 / cam.s]); // the dot where wires join
    if (net >= 0) { // the leads inside the gates it joins
      const gates = [n.driver[net]]; for (let i = n.foStart[net]; i < n.foStart[net + 1]; i++) gates.push(n.fo[i]);
      for (const g of gates) if (g >= 0) near.push([n.gX[g] - reach, n.gY[g] - reach, n.gX[g] + 4 + reach, n.gY[g] + 4 + reach]);
    } else if (pick.kind === 'gate') { const b = pick.bbox, more = 16 / cam.s; near.push([b.x - more, b.y - more, b.x + b.w + more, b.y + b.h + more]); }
    let stray = 0, at = null, added = 0; const off = new Set(); // pixels of no wire
    for (let i = 0, p = 0; i < after.length; i += 4, p++) {
      if (after[i] + after[i + 1] + after[i + 2] - before[i] - before[i + 1] - before[i + 2] < 60) continue;
      added++;
      const x = cam.x + (p % w - w / 2 + 0.5) / cam.s, y = cam.y + ((p / w | 0) - h / 2 + 0.5) / cam.s;
      if (!near.some((q) => x >= q[0] && x <= q[2] && y >= q[1] && y <= q[3])) off.add(p);
    }
    // Chrome rounds a lone pixel at the edge of a gate either way from one picture to the next: a mark has at least two that touch.
    for (const p of off) if ([1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1].some((d) => off.has(p + d))) { stray++; at ??= [p % w, p / w | 0]; }
    tried++; const key = `${how} ${pick.kind}`; (kinds[key] ??= [0, 0])[0]++; if (added) kinds[key][1]++;
    if (stray) wrong.push(`${how}: ${pick.kind} ${pick.id} from scale ${cam.s} at ${cam.x.toFixed(1)},${cam.y.toFixed(1)}: ${stray} pixels off its wires, the first at ${at}`);
  };
  const spots = [[2201.6, 2672.4]]; // the carry from bit 16 to bit 17, where it was found
  const boxes = ['adder', 'regs', 'control', 'shifter'].map((id) => n.blockList.find((b) => b.id === id)).filter(Boolean);
  for (let i = 0; i < 44; i++) { const b = boxes[i % boxes.length]; spots.push([b.x + random() * b.w, b.y + random() * b.h]); }
  for (const [x, y] of spots) for (const s of [7, 12, 23, 34, 60]) {
    const direct = scene.pick(x, y, s), afar = scene.pick(x, y, 3), cam = { x: x + (random() - 0.5) * 20 / s, y, s };
    if (direct) check(direct, cam, 'clicked near');
    if (afar && afar.kind === 'cell') check(afar, cam, 'clicked afar');
    await new Promise((ok) => setTimeout(ok, 0));
  }
  return { tried, kinds, wrong };
});
for (const [k, [all, seen]] of Object.entries(r.kinds)) console.log(`${k.padEnd(20)} ${all} selections, ${seen} of them seen in the window`);
for (const line of r.wrong.slice(0, 12)) console.log('  ' + line);
const enough = (r.kinds['clicked near net']?.[1] ?? 0) >= 20 && (r.kinds['clicked near cell']?.[0] ?? 0) >= 10;
console.log(r.wrong.length ? `${r.wrong.length} of ${r.tried} selections draw where nothing is selected` : enough ? `ok  ${r.tried} selections, every pixel on a wire of the net or around the gate` : 'too few wires and cells were tried');
await Promise.race([browser.close(), new Promise((ok) => setTimeout(ok, 5000))]);
process.exit(r.wrong.length || !enough ? 1 : 0);
