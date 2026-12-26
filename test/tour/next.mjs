// A click on Next is never lost: the real button in the built page, clicked every 150 ms. The first click may end what a
// stop plays; each one after it goes on by one stop, so no click may leave the page as it was.
//   PAK_PAGE=build/tour.html node test/tour/next.mjs [width height]        PAK_ENGINE=chrome runs it in Chrome
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
const sizes = process.argv[3] ? [process.argv.slice(2, 4).map(Number)] : [[1440, 900], [390, 844]];
const browser = await launch();
try {
  for (const [width, height] of sizes) {
    const context = await browser.newContext({ viewport: { width, height } }), page = await context.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(PAGE);
    await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
    await page.waitForTimeout(600);
    await page.keyboard.press('k', { delay: 60 });
    await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
    const r = await page.evaluate(() => new Promise((done) => {
      const { tour } = window.pressAnyKeyApp, log = [], last = tour.stops.length - 1;
      const button = () => [...document.querySelectorAll('button')].find((b) => b.offsetParent && b.textContent.trim() === 'Next');
      tour.start();
      const t0 = performance.now();
      let clicks = 0;
      const click = () => {
        if (tour.index === last || clicks > 60) return setTimeout(() => done({ log, clicks, at: tour.index, active: tour.active, ms: Math.round(performance.now() - t0) }), 700);
        const b = button(), was = tour.index;
        if (!b || b.disabled) log.push(`no button at stop ${was + 1}`); else { clicks++; b.click(); log.push(`${was + 1}>${tour.index + 1}`); }
        setTimeout(click, 150);
      };
      setTimeout(click, 150);
    }));
    console.log(`${width}x${height}: ${JSON.stringify(r)}`);
    assert.deepEqual(errors, []);
    assert.ok(!r.log.some((x) => /no button/.test(x)), 'the button is always there');
    assert.ok(r.active && r.at === 10, 'at the last stop, and not out of the tour');
    // At most two clicks to a stop: one ends what it plays, the next goes on.
    assert.ok(r.clicks <= 20, `${r.clicks} clicks for ten steps`);
    await context.close();
  }
  console.log('next: ok');
} finally { await browser.close(); }
