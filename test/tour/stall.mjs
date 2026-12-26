// No step of the tour may stop the picture. Every Next is pressed in the built page, and every frame after it is recorded: the
// page's own work in it, and the time from one frame to the next.
//   walk: each stop plays to its end and rests, then Next.      hurry: Next every 150 ms, no rest anywhere.
//   PAK_PAGE=build/tour.html [PAK_ENGINE=chrome] node test/tour/stall.mjs [1440x900] [walk|hurry]
// The Mac is in use, and another program can hold a frame up. So a way with a slow frame is walked once more in a new page, and
// it fails if the same step is slow again. A stall of the page itself comes every time.
import { strict as assert } from 'node:assert';
import { loadavg } from 'node:os';
import { launch, CHROME, PAGE } from './engine.mjs';
import { next } from '../shard.mjs';
const WORK = 50, GAP = 100, LAST = 3000; // ms: the work in a frame, between two frames, and how long the last step is watched
const args = process.argv.slice(2), sizes = [[1440, 900], [390, 844]].filter(([w, h]) => !args.some((a) => /x/.test(a)) || args.includes(`${w}x${h}`));
const ways = ['walk', 'hurry'].filter((way) => !args.some((a) => !/x/.test(a)) || args.includes(way));
assert.ok(sizes.length && ways.length && args.length <= 2, `no such window or way: ${args.join(' ')}`);

async function go(browser, width, height, way) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 }), page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  await page.waitForTimeout(600);
  await page.keyboard.press('g', { delay: 60 });
  await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
  const steps = await page.evaluate(({ way, LAST }) => new Promise((done, fail) => {
    const { tour } = window.pressAnyKeyApp, { takeFrameWork } = window.pressAnyKeyVerify, last = tour.stops.length - 1, steps = [];
    const pause = (ms) => new Promise((then) => setTimeout(then, ms));
    const button = () => [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === 'Next');
    let was = 0, now = null, on = true;
    const close = () => { if (now) now.work = Math.max(0, now.work, ...takeFrameWork()); };
    const open = (from) => { close(); takeFrameWork(); steps.push((now = { from, work: 0, gap: 0, frames: 0 })); };
    const each = () => { const t = performance.now(); if (now && was) { now.gap = Math.max(now.gap, t - was); now.frames++; } was = t; if (on) requestAnimationFrame(each); };
    requestAnimationFrame(each);
    (async () => {
      tour.start();
      for (let presses = 0; tour.index < last;) {
        if (way === 'walk') { do await pause(50); while (tour.busy); await pause(tour.index === last - 1 ? 1500 : 500); } else await pause(150);
        if (++presses > 60) throw new Error(`stuck at stop ${tour.index + 1}`);
        const from = tour.index;
        if (way === 'walk' || !now || !tour.busy) open(from + 1);
        button().click();
        if (tour.index !== from) now.from = from + 1; // in a hurry the first press may only end what the stop plays
      }
      await pause(LAST);
      on = false;
      close();
      done(steps);
    })().catch(fail);
  }), { way, LAST });
  await context.close();
  assert.deepEqual(errors, []);
  return steps;
}
const slow = (steps) => steps.filter((s) => s.work > WORK || s.gap > GAP).map((s) => s.from);

const browser = await launch(), wrong = [];
try {
  for (const [width, height] of sizes) for (const way of ways) {
    if (!next()) continue; // another share of this test walks this one (test/shard.mjs)
    const seen = [];
    for (let turn = 0; turn < 2 && (!turn || seen[0].length); turn++) {
      const steps = await go(browser, width, height, way), what = `${CHROME ? 'chrome' : 'webkit'} ${width}x${height} ${way}`;
      seen.push(slow(steps));
      console.log(`${what}, load ${loadavg()[0].toFixed(0)}, worst work/gap in ms: ${steps.map((s) => `${s.from}>${s.from + 1} ${s.work.toFixed(0)}/${s.gap.toFixed(0)}`).join('  ')}`);
      assert.ok(steps.some((s) => s.from === 10), `${what}: the step from stop 10 was not seen`);
      if (turn) for (const from of seen[1]) if (seen[0].includes(from)) wrong.push(`${what}: Next at stop ${from} stops the picture`);
      if (turn && !wrong.length) console.log(`${what}: slow once and not again, so not the page`);
    }
  }
  if (wrong.length) console.log('wrong:', wrong); // written before the browser is closed
} finally { await browser.close(); }
assert.deepEqual([...new Set(wrong)], []);
console.log(`stall: no step holds a frame for more than ${WORK} ms or the picture for more than ${GAP} ms`);
