// A film strip of one continuous zoom, from the opening frame down to a transistor, the machine playing at a tenth.
//   PAK_PAGE=build/scene.html node test/render/scene-strip.mjs [--out file.json]     pictures: shots/scene/strip-<target>-<size>[-chrome].png
// TARGET=register,adder  SIZE=desk,phone  N=14  FROM=0.3 TO=3 (scales, instead of the whole way)  SPEED=4  PAK_ENGINE=chrome
import { mkdirSync } from 'node:fs';
import { CHROME, launch, open, ROOT } from './engine.mjs';
import { jsonOut } from './out.mjs';
const save = jsonOut(), N = Number(process.env.N || 14), DIR = new URL('shots/scene/', ROOT.href ? ROOT : 'file://' + String(ROOT).replace(/\/?$/, '/')).pathname;
const SIZE = { desk: { width: 1440, height: 900, scale: 1, across: 3, shown: 720 }, phone: { width: 390, height: 844, scale: 2, phone: true, across: 7, shown: 300 } };
mkdirSync(DIR, { recursive: true });
const browser = await launch(), made = [];
// Closing can hang, and a script that hangs keeps its place in the queue for everybody else: at most five seconds, and ten minutes in all.
const close = (it) => Promise.race([it.close(), new Promise((ok) => setTimeout(ok, 5000))]);
setTimeout(() => { console.log('ten minutes: stopped'); process.exit(1); }, 600000).unref();
for (const size of (process.env.SIZE || 'desk,phone').split(',')) for (const target of (process.env.TARGET || 'register,adder').split(',')) {
  const page = await open(browser, SIZE[size], {}), shots = [];
  await page.waitForTimeout(2500);
  const from = await page.evaluate(() => { const { x, y, s } = pressAnyKeyApp.app.camera; return { x, y, s }; }); // the opening, before anything is touched
  await page.keyboard.press('a', { delay: 60 });
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: /on my own/i }).click({ timeout: 3000 }).catch(() => {}); // the card would hide the lower middle
  await page.waitForTimeout(1200);
  const to = await page.evaluate((target) => {
    const { runtime } = pressAnyKeyApp, { netlist: n } = runtime, block = (id) => n.blockList.find((b) => b.id === id);
    runtime.transport.setSpeed(Number(globalThis.stripSpeed ?? 4)); runtime.transport.play();
    if (target === 'register') { // a cell in the middle of the registers
      const b = block('regs'), a = n.arrays.filter((a) => a.x >= b.x && a.x < b.x + b.w && a.y >= b.y && a.y < b.y + b.h).sort((p, q) => p.y - q.y), r = a[a.length >> 1], c = r.cols >> 1;
      const cx = r.x + c * r.cw; let gate = -1; // its first gate, at the left
      for (let i = 0; i < n.nGates; i++) if (n.gX[i] >= cx && n.gX[i] < cx + r.cw && n.gY[i] >= r.y && n.gY[i] < r.y + r.ch && (gate < 0 || n.gX[i] < n.gX[gate])) gate = i;
      return { x: n.gX[gate] + 2, y: n.gY[gate] + 2, s: 220 };
    }
    const b = block('adder'); let best = -1;
    for (let i = 0; i < n.nGates; i++) if (n.gX[i] > b.x + b.w * 0.55 && n.gX[i] < b.x + b.w && n.gY[i] >= b.y && n.gY[i] < b.y + b.h && (best < 0 || n.gX[i] < n.gX[best])) best = i;
    return { x: n.gX[best] + 2, y: n.gY[best] + 2, s: 220 };
  }, target);
  if (process.env.SPEED) await page.evaluate((s) => pressAnyKeyApp.runtime.transport.setSpeed(s), +process.env.SPEED);
  const s0 = Number(process.env.FROM) || from.s, s1 = Number(process.env.TO) || to.s;
  for (let i = 0; i < N; i++) {
    const s = s0 * (s1 / s0) ** (i / (N - 1)), whole = Math.log(s / from.s) / Math.log(to.s / from.s); // share of the whole way
    const off = (from.s / s) * Math.max(0, 1 - whole * 1.6); // the target goes from its place in the opening to the middle
    await page.evaluate(([x, y, s]) => pressAnyKeyApp.app.flyTo({ x, y, s }, { duration: 0 }), [to.x + (from.x - to.x) * off, to.y + (from.y - to.y) * off, s]);
    await page.waitForTimeout(700);
    shots.push({ s, png: (await page.screenshot({ scale: SIZE[size].phone ? 'device' : 'css' })).toString('base64') });
  }
  const { across, shown } = SIZE[size], sheet = await browser.newPage({ viewport: { width: across * (shown + 12) + 12, height: 800 }, deviceScaleFactor: 1 });
  await sheet.setContent(`<body style="margin:12px;background:#333;display:grid;grid-template-columns:repeat(${across},${shown}px);gap:12px;font:14px monospace;color:#fff">${shots.map((p, i) => `<div>${i + 1}: scale ${p.s.toFixed(2)}<img style="width:100%;display:block" src="data:image/png;base64,${p.png}"></div>`).join('')}`);
  await sheet.waitForTimeout(500);
  const name = `strip-${target}-${size}${process.env.FROM ? `-${process.env.FROM}-${process.env.TO}` : ''}${CHROME ? '-chrome' : ''}.png`;
  await sheet.screenshot({ path: DIR + name, fullPage: true });
  console.log(DIR + name, page.problems?.length ? page.problems : '');
  made.push({ name, from, to, scales: shots.map((p) => p.s) });
  await close(sheet); await close(page);
}
save(made);
await close(browser);
process.exit(0);
