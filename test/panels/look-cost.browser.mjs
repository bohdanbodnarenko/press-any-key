// What "Look inside" costs while the machine plays at real time and while it is stepped:
// PAK_PAGE=build/panels.html node test/panels/look-cost.browser.mjs
// WebKit's clock has steps of 1 ms: small updates are timed in tens (p95), single ones only for the longest.
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';
const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
await page.keyboard.press('a');
await page.waitForTimeout(600);
const stats = (list) => { const s = [...list].sort((a, b) => a - b), at = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))]; return { n: s.length, median: +at(0.5).toFixed(2), p95: +at(0.95).toFixed(2), max: +s[s.length - 1].toFixed(2) }; };

// Each sample moves the machine as the page does, then times the panel's update with its layout.
const measure = (mode) => page.evaluate(async (mode) => {
  const { runtime: r, panels } = pressAnyKeyApp, x = r.transport, tens = [], single = [];
  panels.show('source');
  panels.places.go(panels.places.word(0x4c));
  if (mode === 'real') { x.setSpeed(x.speeds.findIndex((s) => s.id === 'real')); x.play(); } else x.pause();
  for (let s = 0; s < 60; s++) {
    let spent = 0;
    if (s % 20 === 0) { r.key(0); r.key(97 + s / 20); }
    for (let i = 0; i < 10; i++) {
      if (mode === 'real') x.tick(0.1); else if (mode === 'instruction') { do r.stepPhase(); while (!r.gm.atInstructionBoundary); } else r.stepPhase();
      const t = performance.now();
      panels.update();
      panels.element.offsetHeight;
      const d = performance.now() - t;
      spent += d; single.push(d);
    }
    tens.push(spent / 10);
    await new Promise((ok) => setTimeout(ok));
  }
  r.key(0);
  return { tens, longest: Math.max(...single) };
}, mode);
const report = {};
for (const mode of ['real', 'instruction', 'phase']) {
  const { tens, longest } = await measure(mode), s = stats(tens);
  report[mode] = { p95: s.p95, median: s.median, longest };
  console.log(`${mode === 'real' ? 'real time' : 'stepped by ' + mode}: one update, median ${s.median} ms, p95 ${s.p95} ms, longest of 600 ${longest} ms`);
}
// What the page itself did in the same time, in whole frames, playing for five seconds.
await page.evaluate(() => { const { app, panels, runtime: r } = pressAnyKeyApp; r.transport.play(); app.takeFrameWork(); panels.takeWork(); });
await page.waitForTimeout(5000);
const own = await page.evaluate(() => ({ frames: pressAnyKeyApp.app.takeFrameWork(), updates: pressAnyKeyApp.panels.takeWork() }));
console.log('the page playing 5 s at real time: updates', JSON.stringify(stats(own.updates)), 'whole frames', JSON.stringify(stats(own.frames)));
// The heaviest moments: another program's listing, another width.
const heavy = await page.evaluate(async () => {
  const { runtime: r, panels } = pressAnyKeyApp, out = {}, lines = document.querySelector('.prog .lines');
  for (const name of ['game', 'boot', 'monitor', 'automaton', 'boot']) {
    r.load(name);
    const t = performance.now(); panels.update(); panels.element.offsetHeight; out['load ' + name] = performance.now() - t;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return { ...out, rows: lines.childElementCount };
});
console.log('a new listing:', JSON.stringify(heavy));
for (const [mode, r] of Object.entries(report)) assert.ok(r.p95 < 2 && r.longest <= 50, mode + ' ' + JSON.stringify(r));
assert.ok(stats(own.updates).p95 <= 2 && Math.max(...own.updates) <= 50);
assert.ok(Object.entries(heavy).every(([k, v]) => k === 'rows' || v <= 50));
console.log('LOOK INSIDE COST OK');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
