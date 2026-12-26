// Startup, and frame times of a scripted visit: zoom from the whole machine into the registers and back,
// drag, one long flight, while time runs. Pages are measured one by one, about 45 seconds in all.
//   node test/perf.mjs [size or "startup"]     builds build/shell.html (or PAK_PAGE), never index.html
// Exit 0 only if, at the 95th percentile, both the interval between frames and the work of a frame
// (script + raster) are within 16.7 ms. Exit 1: over, and the page is to blame. Exit 2: the interval
// is over, but a blank page on this machine misses 16.7 ms as well (WebKit's clock ticks in whole ms,
// so 60 Hz reads as 16 to 18; Low Power Mode caps it at 30 Hz) and no frame came late: read the
// "late frames" and "script + raster" lines instead.
import { build } from '../build.mjs';
import { T } from '../src/ui/tokens.js';

process.env.PAK_PAGE = process.env.PAK_PAGE || 'build/shell.html';
const { launch, open, SIZES } = await import('./browser.mjs');
const only = process.argv[2] || '';
const RUNS = 5;
const PROMPT = 2769; // cycles until the boot program has drawn "Press any key" (test/lead)
const BUDGET = T.motion.frameBudget, LONG = 50;

// Runs before the page: times every animation-frame callback and watches for a blocked main thread.
function probe() {
  const raf = globalThis.requestAnimationFrame.bind(globalThis);
  const p = (globalThis.__probe = { on: false, flush: false, gaps: [], work: [], blocked: 0 });
  let last = 0;
  globalThis.requestAnimationFrame = (fn) => raf((now) => {
    const t0 = performance.now();
    fn(now);
    if (p.flush) document.querySelector('#scene').getContext('2d').getImageData(0, 0, 1, 1);
    if (!p.on) return;
    const t1 = performance.now();
    if (last) p.gaps.push(t0 - last);
    p.work.push(t1 - t0);
    if (t1 - t0 > 50) p.blocked++;
    last = t0;
  });
  p.reset = () => { p.gaps = []; p.work = []; p.blocked = 0; last = 0; p.on = true; };
  let beat = performance.now();
  (function pulse() {
    const now = performance.now();
    if (p.on && now - beat > 50 + 10) p.blocked++; // timers fire every 4 to 9 ms when nothing blocks
    beat = now;
    setTimeout(pulse, 4);
  })();
}

const stats = (list) => {
  const s = [...list].sort((a, b) => a - b), at = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
  return { median: at(0.5), p95: at(0.95), worst: at(1), n: s.length };
};
const show = (s) => `median ${s.median.toFixed(1)}  p95 ${s.p95.toFixed(1)}  worst ${s.worst.toFixed(1)} ms`;

async function visit(page, size, flush) {
  // Over register x10: from the whole machine through words, cells and gates to transistors.
  await page.evaluate(() => pressAnyKey.goHome());
  await page.waitForTimeout(300);
  const { x: cx, y: cy } = await page.evaluate(() => { const { x, y, w, h } = pressAnyKeyApp.scene.places.regs; return pressAnyKey.camera.worldToScreen(x + w / 2, y + h / 2); });
  await page.evaluate((f) => { const p = globalThis.__probe; p.flush = f; p.reset(); }, flush);
  await page.mouse.move(cx, cy);
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 26; i++) { await page.mouse.wheel(0, dir * 120); await page.waitForTimeout(35); }
    await page.waitForTimeout(250);
  }
  await page.mouse.down();
  for (let i = 0; i < 20; i++) { await page.mouse.move(cx - i * 7, cy + i * 3); await page.waitForTimeout(16); }
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.evaluate(() => { const { x, y, w, h } = pressAnyKeyApp.scene.places.adderBit(5); pressAnyKey.flyTo({ x: x + w / 2 - 15, y: y + h / 2 - 11, w: 30, h: 22 }); });
  await page.evaluate(() => globalThis.pressAnyKey.goHome());
  return page.evaluate(() => { const p = globalThis.__probe; p.on = false; return { gaps: p.gaps, work: p.work, blocked: p.blocked }; });
}

async function main() {
  await build({ out: process.env.PAK_PAGE || 'build/test-page.html', quiet: true });
  const browser = await launch();
  let over = false, missed = false, blankMisses = false;
  try {
    const blank = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const idle = stats(await blank.evaluate(async () => {
      const gaps = [];
      let last = 0;
      await new Promise((done) => { const f = () => { const t = performance.now(); if (last) gaps.push(t - last); last = t; if (gaps.length < 60) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); });
      return gaps.slice(5);
    }));
    await blank.close();
    blankMisses = idle.p95 > BUDGET;
    const capped = idle.median > 20;
    console.log('Headless WebKit is a stand-in for the real browser: same engine, no display, so treat these as a proxy.');
    console.log(`blank page     ${show(idle)}${capped ? '   <- the browser itself is capped at ' + Math.round(1000 / idle.median) + ' frames a second here' : ''}`);

    if (!only || only === 'startup') for (const size of [SIZES[0], SIZES[2]]) {
      const paint = [], prompt = [], ready = [], marks = {};
      for (let i = 0; i < RUNS; i++) {
        const page = await open(browser, size);
        const at = await page.evaluate((n) => new Promise((done) => {
          const look = () => (pressAnyKeyApp.runtime.transport.status().cycle > n
            ? requestAnimationFrame(() => done([performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN, performance.now()])) : requestAnimationFrame(look));
          look();
        }), PROMPT);
        paint.push(at[0]);
        ready.push(await page.evaluate(() => performance.getEntriesByName('pak:ready')[0]?.startTime ?? NaN));
        for (const [name, t] of await page.evaluate(() => performance.getEntriesByType('mark').filter((m) => m.name.startsWith('pak:')).map((m) => [m.name.slice(4), m.startTime]))) (marks[name] ||= []).push(t);
        prompt.push(at[1]);
        await page.context().close();
      }
      console.log(`\nstartup ${size.name}, ${RUNS} runs, times from opening the page`);
      console.log(`  first paint      ${show(stats(paint))}`);
      console.log(`  ready for a key  ${show(stats(ready))}`);
      console.log(`  done at          ${Object.entries(marks).map(([k, v]) => `${k} ${Math.round(stats(v).median)}`).join(', ')} ms`);
      console.log(`  prompt on screen ${show(stats(prompt))}`);
    }

    for (const size of SIZES.filter((s) => !only || s.name.includes(only))) {
      const page = await open(browser, size, { phone: false, init: probe });
      await page.keyboard.press('a', { delay: 60 });
      await page.locator('.intro .go .btn:not(.solid)').click({ timeout: 4000 });
      await page.waitForTimeout(400);
      const plain = await visit(page, size, false), drawn = await visit(page, size, true);
      const gaps = stats(plain.gaps), script = stats(plain.work), full = stats(drawn.work);
      const late = plain.gaps.filter((g) => g > idle.median * 1.5).length, blocked = plain.blocked + drawn.blocked;
      const bad = full.p95 > BUDGET || (gaps.p95 > BUDGET && (!blankMisses || gaps.p95 > idle.median * 1.5));
      missed = missed || gaps.p95 > BUDGET;
      over = over || bad;
      console.log(`\n${size.name} at ${size.scale}x, ${gaps.n} frames${bad ? '   OVER BUDGET' : ''}`);
      console.log(`  frame interval  ${show(gaps)}   late frames ${late}`);
      console.log(`  script per frame ${show(script)}`);
      console.log(`  script + raster  ${show(full)}   (waits for the canvas to be painted)`);
      console.log(`  tasks over ${LONG} ms: ${blocked}`);
      if (page.problems.length) { over = true; console.log('  PAGE ERRORS: ' + page.problems.join(' | ')); }
      await page.context().close();
    }
    console.log(over ? `\nFAIL: over ${BUDGET} ms at the 95th percentile.`
      : missed ? `\nLIMIT NOT MET, PAGE NOT AT FAULT: intervals are over ${BUDGET} ms at the 95th percentile, and so are a blank\npage's on this machine. Frames did not come late and the work of a frame fits in ${BUDGET} ms.`
      : `\nPASS: intervals and frame work within ${BUDGET} ms at the 95th percentile.`);
    process.exitCode = over ? 1 : missed ? 2 : 0;
  } finally {
    // A browser that does not close holds up nobody: ten seconds, then this says so and the end of the process ends it.
    const closed = await Promise.race([browser.close().then(() => true), new Promise((r) => { setTimeout(r, 10000, false).unref(); })]);
    if (!closed) { console.log('close timed out'); setTimeout(() => process.exit(), 1000); }
  }
}
await main();
