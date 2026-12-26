// What the page opens on: PAK_PAGE=build/name.html node test/render/opening.test.mjs
// The words on the screen are not smaller than they were (one dot of the screen, in px); nothing is written into the
// address of an untouched page, so that a reload brings the same opening; Home shows the whole machine clear of the card.
import assert from 'node:assert/strict';
import { launch, open } from '../browser.mjs';
const browser = await launch(), errors = [];
await Promise.all([[1440, 900, 6.38], [1024, 768, 4.57], [390, 844, 2.65]].map(async ([width, height, dot]) => {
  const page = await open(browser, { width, height, scale: 1, phone: width < 640 }, {}), at = `${width} x ${height}`;
  page.on('pageerror', (e) => errors.push(`${at}: ${e.message}`));
  await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene);
  await page.waitForTimeout(1200);
  const first = await page.evaluate(() => {
    const { app: { camera: c }, scene } = pressAnyKeyApp, v = scene.places.screen, p = scene.places.pixel(0, 0);
    const X = (x) => (x - c.x) * c.s + innerWidth / 2, Y = (y) => (y - c.y) * c.s + innerHeight / 2;
    return { dot: p.w * c.s, screen: [X(p.x), Y(p.y), X(p.x + 128 * p.w), Y(p.y + 64 * p.h)], block: Y(v.y + v.h), card: document.querySelector('.intro').getBoundingClientRect().top, hash: location.hash };
  });
  assert.ok(first.dot >= dot - 0.01, `${at}: a dot is ${first.dot.toFixed(2)} px, it was ${dot}`);
  assert.ok(first.screen[0] >= 0 && first.screen[1] >= 0 && first.screen[2] <= width && first.block <= first.card, `${at}: the whole screen is in sight: ${JSON.stringify(first)}`);
  assert.equal(first.hash, '', `${at}: the address of an untouched page`);
  await page.keyboard.press('g', { delay: 60 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Home');
  await page.waitForTimeout(2200);
  const whole = await page.evaluate(() => {
    const { app: { camera: c }, scene } = pressAnyKeyApp, b = typeof scene.home === 'function' ? scene.home() : scene.home;
    return { top: (b.y - c.y) * c.s + innerHeight / 2, bottom: (b.y + b.h - c.y) * c.s + innerHeight / 2, card: document.querySelector('.intro').getBoundingClientRect().top, hash: location.hash };
  });
  assert.ok(whole.top >= -1 && whole.bottom <= whole.card + 1, `${at}: Home keeps the machine clear of the card: ${JSON.stringify(whole)}`);
  errors.push(...page.problems.map((p) => `${at}: ${p}`));
}));
await browser.close();
assert.deepEqual([...new Set(errors)], []);
console.log('opening: three sizes, the words as large as before, a clean address, Home clear of the card');
