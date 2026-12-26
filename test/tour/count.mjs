// The count of gate switchings in the built page: three keys, each on three pages that were left alone for
// different times, or typed on before. One key, one number. And the way it is reached by a link.
//   PAK_PAGE=build/tour.html node test/tour/count.mjs
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
const browser = await launch(), t0 = Date.now();
const count = (page) => page.evaluate(async () => {
  const { tour } = window.pressAnyKeyApp, turn = () => new Promise((r) => setTimeout(r, 20));
  tour.start();
  for (let i = 0; i < 900 && !tour.ended; i++) { tour.next(); await turn(); }
  return tour.counted || `none: active ${tour.active}, stop ${tour.index}, busy ${tour.busy}`;
});
try {
  const open = async (hash = '') => {
    const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
    await page.goto(PAGE + hash);
    await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
    return page;
  };
  for (const key of ['g', 'A', '7']) {
    const all = [];
    for (const [wait, before] of [[100, ''], [1700, ''], [400, 'hi ']]) {
      const page = await open();
      await page.waitForTimeout(wait);
      for (const c of before + key) { await page.keyboard.press(c === ' ' ? 'Space' : c, { delay: 50 }); await page.waitForTimeout(150); }
      await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
      all.push(await count(page));
      console.log(`    ${((Date.now() - t0) / 1000).toFixed(1)} s, after ${wait} ms and "${before}": ${all.at(-1)}`);
      await page.context().close();
    }
    if (key === 'g') { // the one who gets the link
      const page = await open(`#;p=boot;k=${key.charCodeAt(0)}`);
      await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer, null, { timeout: 20000 });
      all.push(await count(page));
      await page.context().close();
    }
    console.log(`  ${key}: ${all.join(' | ')}`);
    assert.ok(/\d{3}.\d{3}/.test(all[0]) && new Set(all).size === 1, key);
  }
  console.log('count: one key, one number');
} finally { await browser.close(); }
