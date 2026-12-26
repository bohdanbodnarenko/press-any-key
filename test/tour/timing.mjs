// What the tour costs the page: PAK_PAGE=build/tour.html node test/tour/timing.mjs calls|frames
//   calls   the longest single task (the call itself, a timer or a frame) of every Start, Skip, Next and Back,
//           also after the reader has run the machine on in real time; and how long each took in all
import { launch, PAGE } from './engine.mjs';
const played = process.argv[2] === 'frames';
const browser = await launch();
const q = (a, f) => a.length ? a.sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * f))].toFixed(1) : '-';
async function open() {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
  await page.addInitScript(() => { // every task the page runs, timed: timers and frames
    window.tasks = [];
    const timed = (fn) => function (...a) { const t = performance.now(); try { return fn.apply(this, a); } finally { window.tasks.push(performance.now() - t); } };
    for (const name of ['setTimeout', 'requestAnimationFrame']) { const own = window[name]; window[name] = (fn, ...more) => own.call(window, timed(fn), ...more); }
  });
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  await page.waitForTimeout(600);
  await page.keyboard.press('K', { delay: 60 });
  await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
  await page.waitForTimeout(400);
  return page;
}
const call = (page, name) => page.evaluate((n) => { const t = window.pressAnyKeyApp.tour, a = performance.now(); t[n](); return performance.now() - a; }, name);
try {
  for (let i = 0; i < (played ? 1 : 2); i++) {
    const page = await open(), LAST = await page.evaluate(() => window.pressAnyKeyApp.tour.stops.length - 1);
    if (!played) {
      const rows = {};
      const act = (what, name, before) => page.evaluate(async ([n, b]) => {
        const { tour: t, runtime: rt } = window.pressAnyKeyApp;
        if (b) { rt.transport.setSpeed(rt.transport.speeds.length - 1); rt.transport.play(); await new Promise((r) => setTimeout(r, 80)); }
        window.tasks.length = 0;
        const a = performance.now();
        t[n]();
        const own = performance.now() - a, was = n === 'next' && t.busy;
        // Long enough for every slice; a stop that plays goes on by itself after that.
        await new Promise((r) => setTimeout(r, 30));
        for (let k = 0; k < 40 && t.busy && !was; k++) await new Promise((r) => setTimeout(r, 10));
        return { own, longest: Math.max(own, ...window.tasks), index: t.index };
      }, [name, before]).then(async (r) => { (rows[what] = rows[what] || []).push([r.longest, r.index + 1]); return r; });
      const busy = () => page.evaluate(() => window.pressAnyKeyApp.tour.busy), at = () => page.evaluate(() => window.pressAnyKeyApp.tour.index);
      const rest = async () => { await page.waitForFunction(() => !window.pressAnyKeyApp.tour.busy, null, { timeout: 9000 }); };
      await act('Start', 'start');
      for (const [next, skip, disturbed] of [['Next', 'Skip', false], ['Next after real time', 'Skip after it', true]]) {
        while (true) {
          if (await busy()) { await act(skip, 'next'); await rest(); }
          if ((await at()) === LAST) break;
          await act(next, 'next', disturbed);
        }
        while (await at()) { await act(disturbed ? 'Back after real time' : 'Back', 'prev', disturbed); await rest(); }
      }
      await page.evaluate(() => { const { tour } = window.pressAnyKeyApp; tour.exit(); });
      await act('Resume', 'resume'); await rest();
      for (const [what, list] of Object.entries(rows)) { const [ms, stop] = list.sort((a, b) => b[0] - a[0])[0]; console.log(`  ${what}: longest task ${ms.toFixed(0)} ms, at stop ${stop} (${list.length} measured)`); }
      console.log('  --');
      await page.context().close();
      continue;
    }
    const start = await call(page, 'start');
    {
      console.log(`fresh page: start ${start.toFixed(1)} ms`);
      const all = [];
      for (let stop = 0; stop <= LAST; stop++) {
        if (stop) { await page.evaluate(() => window.pressAnyKeyVerify.takeFrameWork()); await call(page, 'next'); }
        await page.waitForTimeout(250); // the camera sets off with the next frame
        await page.waitForFunction(() => !window.pressAnyKeyApp.tour.busy && !window.pressAnyKeyApp.app.camera.moving, null, { timeout: 9000 });
        const work = await page.evaluate(() => window.pressAnyKeyVerify.takeFrameWork());
        all.push(...work);
        console.log(`  stop ${stop + 1}: ${work.length} frames, p95 ${q(work, 0.95)} ms, worst ${q(work, 1)}`);
      }
      console.log(`  all: ${all.length} frames, median ${q(all, 0.5)}, p95 ${q(all, 0.95)} ms, worst ${q(all, 1)}`);
    }
    await page.context().close();
  }
} finally { await browser.close(); }
