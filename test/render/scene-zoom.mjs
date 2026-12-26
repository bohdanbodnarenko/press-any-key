// What a slow zoom costs the way a visitor meets it: the page draws itself, nothing is read back.
// PAK_PAGE=build/name.html [PAK_ENGINE=chrome] node test/render/scene-zoom.mjs
// The page is the first and only one of its browser. Each row zooms from scale 2 to 6 in FRAMES animation frames:
// "work" is the page's own callback (takeFrameWork), "gap" the time from one animation frame to the next, which also
// holds the raster and the queue behind it. Budget: work 8 ms at p95, 50 at worst. BLOCKS=regs,adder SPEED=4,5 FRAMES=300 FROM=2 TO=6
import { launch, open } from './engine.mjs';
const FRAMES = +(process.env.FRAMES || 300), FROM = +(process.env.FROM || 2), TO = +(process.env.TO || 6);
const stop = setTimeout(() => { console.log('stopped after 14 minutes'); process.exit(2); }, 840000);
const browser = await launch();
const page = await open(browser, { width: 1440, height: 900, scale: 2 }, {});
await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene?.live);
await page.waitForTimeout(2500);
let over = 0;
const q = (list, p) => list.slice().sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];
for (const speed of (process.env.SPEED || '4,5').split(',').map(Number)) for (const block of (process.env.BLOCKS || 'regs,adder').split(',')) {
  const got = await page.evaluate(async ({ speed, block, FRAMES, FROM, TO }) => {
    const app = pressAnyKeyApp, { runtime } = app, k = runtime.netlist.blockList.find((b) => b.id === block);
    const next = () => new Promise((ok) => requestAnimationFrame(ok));
    const ui = app.app ?? app.ui ?? app, at = (s, duration) => ui.flyTo({ x: k.x + k.w * 0.4, y: k.y + k.h / 2, s }, { duration });
    runtime.transport.setSpeed(speed); runtime.transport.play(); at(FROM, 0);
    for (let i = 0; i < 40; i++) await next();
    // The two halves of that work: the machine's own computing, and the drawing.
    const part = { tick: [], draw: [] }, timed = (of, name, list) => { const was = of[name]; of[name] = function (...args) { const t = performance.now(), r = was.apply(this, args); list.push(performance.now() - t); return r; }; return () => { of[name] = was; }; };
    const undo = [timed(runtime.transport, 'tick', part.tick), timed(app.scene, 'draw', part.draw)];
    pressAnyKeyVerify.takeFrameWork();
    const gaps = []; let last = await next(); const t0 = performance.now(); at(TO, FRAMES * 1000 / 60);
    for (let i = 0; i < FRAMES; i++) {
      if (i % 60 === 0) runtime.key(i % 120 ? 98 : 97);
      const now = await next(); gaps.push(now - last); last = now;
      if (performance.now() - t0 > 45000) break;
    }
    runtime.key(0);
    for (const back of undo) back();
    return { ...part, gaps, work: pressAnyKeyVerify.takeFrameWork() };
  }, { speed, block, FRAMES, FROM, TO });
  const bad = q(got.work, 0.95) > 8 || q(got.work, 1) > 50; if (bad) over++;
  const show = (l) => [0.5, 0.95, 1].map((p) => q(l, p).toFixed(1).padStart(6)).join(' ');
  const mean = got.work.reduce((sum, w) => sum + w, 0) / got.work.length; // WebKit's clock counts whole milliseconds: a smaller difference shows only here
  console.log(`speed ${speed} ${block.padEnd(6)} ${String(got.gaps.length).padStart(3)} frames  work med/p95/worst ${show(got.work)}  mean ${mean.toFixed(2)}  gap med/p95/worst ${show(got.gaps)}  machine ${show(got.tick)}  drawing ${got.draw.length ? show(got.draw) : 'not seen'}${bad ? '  OVER' : ''}`);
}
if (page.problems.length) { console.log('PAGE ERRORS', page.problems); over++; }
clearTimeout(stop);
await Promise.race([browser.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
process.exit(over ? 1 : 0);
