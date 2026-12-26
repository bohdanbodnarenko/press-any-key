// The card of every stop on a phone, in both languages: all of its text is seen without scrolling, or the row of buttons stands
// in the card and the rest scrolls; enough of the drawing is left above it; every button is a finger wide and high and not cut; and the
// card is clear of what it speaks of. Small and sideways phones too. In the first small phones' windows (under 568 px, inside the browser)
// the large sheets and the switches of stop 8 also stand clear of the buttons in the upper corners.
//   PAK_PAGE=build/name.html [PAK_ENGINE=chrome] node test/tour/cards.mjs [390x844[,320x460]]
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
const only = process.argv[2], LEFT = 0.32; // of the window's height that stays free for the drawing, on a phone upright and not a short one
const SIZES = [[390, 844], [360, 740], [390, 664], [360, 640], [320, 568], [320, 560], [390, 520], [320, 500], [320, 480], [360, 460], [320, 460], [320, 440], [844, 390], [844, 340], [667, 375], [568, 320]];
const browser = await launch(), wrong = [];
try {
  const walk = async (w, h, lang) => {
    const page = await (await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })).newPage();
    await page.goto(PAGE);
    await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
    if ((await page.evaluate(() => document.documentElement.lang)) !== lang) await page.locator('.corner button', { hasText: lang.toUpperCase() }).first().click({ timeout: 4000 });
    await page.keyboard.press('W', { delay: 60 }); // the widest letter
    await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
    await page.evaluate(() => window.pressAnyKeyApp.tour.start());
    const rows = [];
    for (let i = 0; i < 11; i++) {
      if (i) await page.evaluate(() => window.pressAnyKeyApp.tour.next());
      await page.waitForFunction((at) => { const { tour } = window.pressAnyKeyApp; return tour.index === at && !tour.busy; }, i);
      await page.waitForTimeout(250);
      const r = await page.evaluate(() => {
        const card = document.querySelector('.card'), box = card.getBoundingClientRect(), { free } = window.pressAnyKeyApp.app.camera;
        const next = [...card.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((b) => b.width).at(-1);
        const parts = [card, ...card.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY));
        const small = [...card.querySelectorAll('button')].map((b) => [b, b.getBoundingClientRect()]).filter(([b, q]) => q.width && (q.width < 43.5 || q.height < 43.5 || b.scrollWidth > b.clientWidth + 1 || q.right > box.right + 0.5)).map(([b]) => b.innerText);
        const { tour } = window.pressAnyKeyApp, cam = window.pressAnyKey.camera, f = tour.index < 10 && tour.stops[tour.index].focus(), a = f && cam.worldToScreen(f.x, f.y);
        const gate = Array.isArray(f) && f[0], bodyTop = gate && cam.worldToScreen(gate.x, gate.y + gate.h / 2 - 2).y, bodyEnd = bodyTop + 4 * cam.s; // the switches: a gate's own body, four units high (places.js); its last 5 px are empty, below the word GND
        const roof = Math.max(...[...document.querySelectorAll('.corner button, .where button')].map((b) => b.getBoundingClientRect().bottom));
        const under = innerHeight < 568 && innerWidth < 500 && (gate ? bodyTop < roof - 0.5 : !!f && [1, 2, 3, 4, 5, 8].includes(tour.index) && a.y < roof - 0.5);
        const over = gate ? bodyEnd > box.top + 5 && innerWidth < 500 : !!f && a.x < box.right - 0.5 && a.x + f.w * cam.s > box.left + 0.5 && a.y < box.bottom - 0.5 && a.y + f.h * cam.s > box.top + 0.5;
        return { small, over, under, high: Math.round(box.height), free: Math.round(free.h), hidden: parts.map((e) => e.scrollHeight - e.clientHeight), seen: next.bottom <= box.bottom + 0.5 && box.bottom <= innerHeight };
      });
      rows.push(`${r.high}${r.hidden.length ? `(+${r.hidden})` : ''}/${r.free}`);
      const what = `${w}x${h} ${lang}, stop ${i + 1}`;
      if (!r.seen) wrong.push(`${what}: its buttons are not in the window`);
      if (r.hidden.length) wrong.push(`${what}: ${r.hidden} px of the text are hidden`);
      if (r.small.length) wrong.push(`${what}: too small, cut or outside: ${r.small}`);
      if (r.over) wrong.push(`${what}: the card covers what it speaks of`);
      if (r.under) wrong.push(`${what}: the buttons in the corners cover what the card speaks of`);
      if (h >= 740 && r.free < LEFT * h) wrong.push(`${what}: ${r.free} px are left for the drawing`);
    }
    console.log(`${w}x${h} ${lang}: card/free ${rows.join('  ')}`);
    await page.context().close();
  };
  const jobs = SIZES.filter(([a, b]) => !only || only.split(',').includes(`${a}x${b}`)).flatMap(([a, b]) => [[a, b, 'en'], [a, b, 'uk']]);
  await Promise.all([1, 2, 3, 4].map(async () => { for (let job; (job = jobs.shift());) await walk(...job); }));
} finally { await browser.close(); }
assert.deepEqual(wrong, []);
console.log('cards: every card is seen whole');
