// The tour in the built page for a reader who prefers less motion: every stop at once, nothing plays.
//   PAK_PAGE=build/tour.html node test/tour/calm.mjs
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
const IDS = ['switch', 'read', 'load', 'fetch', 'add', 'carry', 'gate', 'transistor', 'store', 'latch', 'pixel'];
const browser = await launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 }, reducedMotion: 'reduce' })).newPage();
  const errors = [];
  page.on('pageerror', (e) => (/ResizeObserver loop/.test(e) ? console.log('  note: ' + e) : errors.push(String(e)))); // a notice about the shell's layout(): nothing is lost
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  await page.waitForTimeout(500);
  await page.keyboard.press('g', { delay: 60 });
  await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
  await page.keyboard.press('Alt+Enter');
  const seen = [];
  for (let i = 0; i < IDS.length; i++) {
    if (i) await page.keyboard.press(['PageDown', 'Enter', 'Space', 'ArrowRight'][i % 4]);
    await page.waitForFunction(() => !window.pressAnyKeyApp.tour.busy, null, { timeout: 2000 }); // a long way takes a few turns
    seen.push(await page.evaluate(() => { const { tour, runtime } = window.pressAnyKeyApp; return [tour.stops[tour.index].id, tour.busy, runtime.transport.playing]; }));
    await page.waitForTimeout(150);
  }
  assert.deepEqual(seen, IDS.map((id) => [id, false, false]));
  await page.keyboard.press('Enter');
  await page.keyboard.press('h', { delay: 60 });
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => [window.pressAnyKeyApp.tour.active, window.pressAnyKeyApp.runtime.typed]), [false, 'gh']);
  assert.deepEqual(errors, []);
  console.log('calm: every stop by Alt+Enter, PageDown, Enter, Space and the arrow, none of them played; then typing works');
} finally { await browser.close(); }
