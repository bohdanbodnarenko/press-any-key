// The tour's last card on a desk at 200% zoom, and a phone that is turned while the last stop goes on.
//   PAK_PAGE=build/name.html [PAK_ENGINE=chrome] node test/tour/last.mjs
// 640x400 and lower, down to 640x320, with a mouse, both languages: the sentence is read, nothing has to be scrolled, and every offer stands above the fade over the
// bottom row. 390x844 with touch, turned at five moments of the last stop, once and back: the letter ends as large and where it belongs.
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
const browser = await launch(), wrong = [];
const last = async (options) => {
  const page = await (await browser.newContext({ deviceScaleFactor: 1, ...options })).newPage();
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  await page.keyboard.press('W', { delay: 60 }); // the widest letter
  await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
  await page.evaluate(() => window.pressAnyKeyApp.tour.start());
  while ((await page.evaluate(() => { const { tour } = window.pressAnyKeyApp; if (tour.index < 10) tour.next(); return tour.index; })) < 10) await page.waitForTimeout(60);
  return page;
};
const ended = (page) => page.waitForFunction(() => window.pressAnyKeyApp.tour.ended, null, { timeout: 30000 });
const desk = async (lang, width = 640, height = 400) => {
  const page = await last({ viewport: { width, height }, reducedMotion: 'reduce', locale: lang === 'uk' ? 'uk-UA' : 'en-US' });
  await ended(page);
  await page.waitForTimeout(500);
  const r = await page.evaluate(() => {
    const card = document.querySelector('.card'), go = card.querySelector('.go'), row = go.getBoundingClientRect().top - parseFloat(getComputedStyle(go, '::before').height), words = card.querySelector('.said p').getBoundingClientRect();
    return { said: words.height > 30, hidden: card.scrollHeight - card.clientHeight, under: [...card.querySelectorAll('.choices button')].filter((b) => b.offsetWidth && b.getBoundingClientRect().bottom > row).map((b) => b.innerText) };
  });
  if (!r.said || r.hidden > 0 || r.under.length) wrong.push(`${width}x${height} ${lang}: ${JSON.stringify(r)}`);
  await page.context().close();
};
const turned = async (after, back) => {
  const page = await last({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  if (after < 0) await ended(page); else await page.waitForTimeout(after);
  await page.setViewportSize({ width: 844, height: 390 });
  if (back) { await page.waitForTimeout(300); await page.setViewportSize({ width: 390, height: 844 }); }
  await ended(page);
  await page.waitForTimeout(1200);
  const r = await page.evaluate(() => { const { tour, app } = window.pressAnyKeyApp, cam = app.camera, v = cam.viewOf(tour.stops[10].target()); return { scale: cam.s / v.s, off: Math.hypot(cam.x - v.x, cam.y - v.y) * cam.s }; });
  if (Math.abs(r.scale - 1) > 0.02 || r.off > 4) wrong.push(`turned ${after < 0 ? 'at the end' : `after ${after} ms`}${back ? ' and back' : ''}: ${JSON.stringify(r)}`);
  await page.context().close();
};
try {
  const jobs = [[640, 400], [640, 380], [640, 340], [640, 320], [800, 360]].flatMap(([w, h]) => [() => desk('en', w, h), () => desk('uk', w, h)]);
  jobs.push( ...[600, 2000, 3500, 5000, -1].flatMap((ms) => [() => turned(ms, false), () => turned(ms, true)]));
  await Promise.all([1, 2, 3, 4].map(async () => { while (jobs.length) await jobs.shift()(); }));
} finally { await browser.close(); }
assert.deepEqual(wrong, []);
console.log('last: the sentence and the offers on a zoomed desk, and the letter on a phone that is turned, are where they belong');
