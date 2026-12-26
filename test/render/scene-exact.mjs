// The same pictures of a machine that stands still from two builds, compared pixel by pixel:
//   PAK_PAGE=build/new.html PAK_OLD=build/old.html node test/render/scene-exact.mjs
// For each picture: the largest difference of a colour channel (0..255), and how many of its 1,296,000 pixels differ by more
// than 24. OUT=<folder> SAVE=<regexp> keeps both pictures. Rounding at the edge of a line gives a few; a line that moved or changed colour gives thousands.
import { launch, open, PAGE, ROOT } from '../browser.mjs';
import { places } from './places.mjs';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
if (process.argv.length > 2 || !process.env.PAK_OLD) { console.error('choose the pages with PAK_PAGE and PAK_OLD, no arguments'); process.exit(2); }
const browser = await launch();
const shoot = () => {
  const { runtime, scene } = pressAnyKeyApp;
  runtime.transport.pause(); runtime.load('boot'); runtime.toGate();
  runtime.runUntil((r) => r.gm.cyc > 3000, 40000); runtime.key(65);
  runtime.runUntil((r) => r.keyInfo && r.keyInfo.readCycle >= 0, 400000);
  for (let i = 0; i < 9; i++) runtime.stepDelay();
  const c = document.createElement('canvas'); c.width = 1440; c.height = 900;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  scene.prepare(ctx);
  const rows = {};
  let now = performance.now() + 1e5;
  const take = (name, x, y, s, step) => {
    for (let i = 0; i < 12; i++) {
      if (step && i === 6) runtime.stepDelay();
      now += 100;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = '#0a0d13'; ctx.fillRect(0, 0, 1440, 900); ctx.save();
      scene.draw(ctx, { x, y, s }, { w: 1440, h: 900, dpr: 1 }, { now, dt: 0.1, n: i, moving: false, reduced: false });
      ctx.restore();
      if (step && i === 7) break;
    }
    rows[name] = c.toDataURL();
  };
  const [ax, ay] = placeOf('adder', 0.7, 0.5);
  for (const [n, x, y] of [['adder', ax, ay], ['registers', ...placeOf('regs', 0.4, 0.4)], ['screen', ...placeOf('vram', 0.2, 0.2)]]) for (const s of [0.2, 0.45, 0.9, 1.6, 3, 4.8, 5.6, 7, 12, 17, 34, 90]) take(`${n} ${s}`, x, y, s, false);
  for (const s of [1.6, 5, 17]) take(`adder ${s} after a step`, ax, ay, s, true);
  // The followed letter on its way through the adder.
  const n = runtime.netlist, near = [], b = n.blockList.find((block) => block.id === 'adder');
  for (let g = 0; g < n.nGates; g++) if (n.gX[g] > b.x + b.w * 0.7 && n.gY[g] > b.y && n.gY[g] < b.y + b.h) near.push(n.gOut[g]);
  for (let i = 0; i < 3000 && near.reduce((k, net) => k + (runtime.accent[net] ? 1 : 0), 0) < 50; i++) runtime.stepPhase();
  for (const s of [1.6, 3.6, 5.4, 8, 17]) take(`amber ${s}`, ...placeOf('adder', 0.85, 0.4), s, false);
  return rows;
};
async function pictures(url) {
  const page = await open(browser, { width: 1440, height: 900, scale: 1 }, {});
  if (url !== PAGE) { await page.goto(url); await page.waitForFunction(() => !!globalThis.pressAnyKey); }
  await page.waitForTimeout(1500);
  await places(page);
  const rows = await page.evaluate(shoot);
  if (page.problems.length) console.log('PAGE ERRORS', page.problems);
  return { page, rows };
}
const [now, was] = await Promise.all([pictures(PAGE), pictures(pathToFileURL(resolve(ROOT, process.env.PAK_OLD)).href)]);
if (process.env.OUT) for (const [side, { rows }] of [['new', now], ['old', was]]) for (const name in rows) {
  if (new RegExp(process.env.SAVE || '^$').test(name)) writeFileSync(`${process.env.OUT}/${name.replaceAll(' ', '-')}-${side}.png`, Buffer.from(rows[name].split(',')[1], 'base64'));
}
const report = await now.page.evaluate(async ({ a, b }) => {
  const g = Object.assign(document.createElement('canvas'), { width: 1440, height: 900 }).getContext('2d', { willReadFrequently: true });
  const read = async (src) => { const i = new Image(); i.src = src; await i.decode(); g.drawImage(i, 0, 0); return g.getImageData(0, 0, 1440, 900).data; };
  const out = [];
  for (const name in a) {
    const p = await read(a[name]), q = await read(b[name]);
    let most = 0, many = 0;
    for (let i = 0; i < p.length; i += 4) {
      const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]));
      if (d > most) most = d;
      if (d > 24) many++;
    }
    out.push([name, most, many]);
  }
  return out;
}, { a: now.rows, b: was.rows });
for (const [name, most, many] of report) if (most > 2) console.log(name.padEnd(28), 'largest difference', String(most).padStart(3), '  pixels over 24:', many);
console.log(report.filter((r) => r[1] <= 2).length + ' of ' + report.length + ' pictures differ by at most 2 of 255');
await browser.close();
