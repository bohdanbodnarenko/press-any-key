// The end of the tour and the dive in the built page: where the camera rests, what its frames cost, and that a
// reader's hand stops it. Takes pictures along the way.
//   PAK_PAGE=build/tour.html node test/tour/camera.mjs [size name] [en|uk]
import { strict as assert } from 'node:assert';
import { launch, CHROME, PAGE, SIZES } from './engine.mjs';
import { STR } from '../../src/strings.js';
const [only = '1440x900', lang = 'en'] = process.argv.slice(2);
const size = SIZES.find((s) => s.name === only), out = `shots/tour/${CHROME ? 'chrome' : 'c'}-${size.width}-${lang}`;
const browser = await launch();
const q = (a, f) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * f))];
try {
  const page = await (await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, hasTouch: !!size.phone, isMobile: !!size.phone })).newPage();
  const errors = [];
  page.on('pageerror', (e) => (/ResizeObserver loop/.test(e) ? console.log('  note: ' + e) : errors.push(String(e)))); // a notice about the shell's layout(): nothing is lost
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  await page.waitForTimeout(500);
  if (lang === 'uk') await page.locator('.corner button', { hasText: 'UK' }).first().click();
  await page.keyboard.press('g', { delay: 60 });
  await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
  const is = (what, ms = 12000) => page.waitForFunction((w) => { const { tour, app } = window.pressAnyKeyApp; return { ended: tour.ended, there: tour.diving === 'there', free: tour.diving === null, still: !app.camera.moving, letter: tour.finished }[w]; }, what, { timeout: ms });
  const run = (name) => page.evaluate((n) => { window.pressAnyKeyApp.tour[n](); }, name), work = () => page.evaluate(() => window.pressAnyKeyVerify.takeFrameWork());
  const cam = () => page.evaluate(() => { const c = window.pressAnyKeyApp.app.camera; return { x: c.x, y: c.y, s: c.s }; });
  const home = () => page.evaluate(() => { const { app, scene } = window.pressAnyKeyApp; return app.camera.viewOf(scene.home, 16); });
  const same = async (a, b, what) => { for (const k of ['x', 'y', 's']) assert.ok(Math.abs(a[k] - b[k]) < 0.01 * Math.max(1, Math.abs(b[k])), `${what}: ${JSON.stringify(a)} is not ${JSON.stringify(b)}`); };
  const cost = async (what) => { const w = await work(); console.log(`  ${what}: ${w.length} frames, p95 ${q(w, 0.95).toFixed(1)} ms, worst ${Math.max(...w).toFixed(1)}`); };
  const shot = (name) => page.screenshot({ path: `${out}-${name}.png` });

  // The end, played: the dot, the letter, the whole machine.
  await run('start');
  const last = await page.evaluate(() => window.pressAnyKeyApp.tour.stops.length - 1);
  while ((await page.evaluate(() => window.pressAnyKeyApp.tour.index)) < last) {
    await page.evaluate(async () => { const { tour } = window.pressAnyKeyApp; const i = tour.index; for (let n = 0; tour.index === i; n++) { if (n > 200) throw new Error(`stuck at ${i}, active ${tour.active}, busy ${tour.busy}`); tour.next(); await new Promise((r) => setTimeout(r, 30)); } });
  }
  await page.waitForTimeout(100);
  await work();
  await is('letter');
  await shot('end-1');
  await page.waitForTimeout(3300);
  await shot('end-2');
  await is('ended');
  await is('still');
  await cost('the end');
  await page.waitForTimeout(400);
  await shot('end-3');
  await same(await cam(), await page.evaluate(() => { const { app, tour } = window.pressAnyKeyApp; return app.camera.viewOf(tour.stops[tour.index].target()); }), 'the end rests on the whole screen');
  assert.match(await page.evaluate(() => window.pressAnyKeyApp.tour.counted), /(^|\D)1\d\d\W\d{3}(\D|$)/);

  // The dive from the last card. Then the hand.
  await run('dive');
  await page.waitForTimeout(1000);
  await work();
  for (let i = 1; i <= 7; i++) { await page.waitForTimeout(1000); if (only === '1440x900' || i % 3 === 1) await shot(`dive-${i}`); }
  await is('there');
  await cost('the dive (with pictures taken)');
  // The way back is offered in words, and it is on the page, not only in the state.
  await page.getByRole('button', { name: STR[lang]['dive.up'], exact: true }).waitFor({ state: 'visible', timeout: 2000 });
  await page.waitForTimeout(400);
  assert.ok(await page.evaluate(() => window.pressAnyKeyApp.tour.holding), 'the switch in the frame holds a dot of the key');
  await shot('dive-8');
  // The gate in the middle, with the words under it, is clear of that button and of the time bar.
  const clear = await page.evaluate((name) => {
    const { app, rt, runtime } = window.pressAnyKeyApp, { camera: c } = app, N = (rt || runtime).netlist, b = [...document.querySelectorAll('.notes button')].find((x) => x.textContent.trim() === name).getBoundingClientRect();
    const vram = new Set((rt || runtime).gm.probes.vram);
    let low = 0;
    for (let g = 0; g < N.nGates; g++) if (vram.has(N.gOut[g])) {
      const a = c.worldToScreen(N.gX[g], N.gY[g]), z = c.worldToScreen(N.gX[g] + 4, N.gY[g] + 4);
      if (a.x < b.right && z.x > b.left && a.y < b.top && z.y > innerHeight / 3) low = Math.max(low, z.y);
    }
    return { low, button: b.top };
  }, STR[lang]['dive.up']);
  console.log(`  the gate ends ${Math.round(clear.button - clear.low)} px above the button`);
  assert.ok(clear.low > 0 && clear.low + 8 <= clear.button, JSON.stringify(clear));
  await run('surface');
  await is('free', 4000);
  await page.waitForTimeout(600);
  await same(await cam(), await home(), 'back up');
  await work();
  await run('dive');
  await is('there');
  await cost('the dive');
  await run('surface');
  await is('free', 4000);
  await page.waitForTimeout(600);
  const x = size.width / 2, y = size.height / 3;
  const hands = {
    async 'a slow drag of 5 px'() { await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 5; i++) { await page.mouse.move(x + i, y); await page.waitForTimeout(30); } await page.mouse.up(); },
    async 'a press'() { await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); },
    async 'a small turn of the wheel'() { await page.mouse.move(x, y); await page.mouse.wheel(0, 3); },
  };
  for (const [what, hand] of Object.entries(size.phone ? { 'a press': hands['a press'] } : hands)) {
    assert.ok(await page.evaluate(() => window.pressAnyKeyApp.tour.dive()), what);
    await page.waitForTimeout(2500);
    await hand();
    await is('free', 1000);
    await is('still', 3000);
    await page.waitForTimeout(400);
    const at = await cam();
    await page.waitForTimeout(400);
    await same(await cam(), at, what);
    await page.evaluate(() => { window.pressAnyKeyApp.app.select(null); window.pressAnyKeyApp.app.goHome(); });
    await page.waitForTimeout(1200);
  }
  assert.deepEqual(errors, []);
  console.log(`camera ${only} ${lang}: the end and the dive rest where they should, and any touch takes the camera`);
} finally { await browser.close(); }
