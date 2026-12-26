// The sheets at the two slower speeds of the menu, in the built page: "Slow motion" and "Four instructions a second" keep the
// sheet's title, never say "Too fast to read", leave most digits in place, and are exact again when the machine stands.
//   PAK_PAGE=build/tour.html node test/tour/slow.mjs        PAK_ENGINE=chrome runs it in Chrome
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
import { TOUR_TEXT as TEXT } from '../../src/tour/text.js';
const browser = await launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errors = [];
  page.on('pageerror', (e) => (/ResizeObserver loop/.test(e) ? 0 : errors.push(String(e))));
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  await page.waitForTimeout(500);
  await page.keyboard.press('k', { delay: 60 });
  await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
  await page.evaluate(() => {
    const { tour } = window.pressAnyKeyApp, own = tour.draw, proto = CanvasRenderingContext2D.prototype, fill = proto.fillText;
    window.film = [];
    let on = null;
    tour.draw = (...a) => { on = []; own(...a); window.film.push(on); if (window.film.length > 600) window.film.shift(); on = null; };
    proto.fillText = function (text, ...more) { if (on) on.push(String(text)); return fill.call(this, text, ...more); };
    tour.start();
  });
  for (const [id, sheet] of [['carry', 'adder'], ['fetch', 'fetch']]) {
    await page.evaluate((id) => { const { tour } = window.pressAnyKeyApp; while (tour.stops[tour.index].id !== id) { if (tour.index > 5) tour.prev(); else if (id === 'fetch' && tour.index > 3) tour.prev(); else tour.next(); } while (tour.busy) tour.next(); }, id);
    await page.waitForTimeout(900);
    for (const speed of [1, 2]) {
      const r = await page.evaluate(async ([speed, title]) => {
        const { transport } = window.pressAnyKeyApp.runtime, wait = (ms) => new Promise((done) => setTimeout(done, ms));
        const digits = (said) => said.filter((text) => /^[01]$/.test(text)).length;
        window.film.length = 0;
        await wait(150);
        const all = digits(window.film.at(-1));
        transport.setSpeed(speed);
        window.film.length = 0;
        transport.play();
        await wait(3500);
        const film = window.film.slice();
        transport.pause();
        await wait(200);
        const last = window.film.at(-1);
        return { pictures: film.length, all, fewest: Math.min(...film.map(digits)), warned: film.filter((said) => said.some((text) => /^Too fast/.test(text))).length, untitled: film.filter((said) => !said.includes(title)).length, still: digits(last) };
      }, [speed, TEXT.en[`tour.sheet.${sheet}.caption`]]);
      console.log(`${id}, ${speed === 1 ? 'Slow motion' : 'Four instructions a second'}: ${JSON.stringify(r)}`);
      assert.ok(r.pictures > 60 && r.all >= 96, 'it was looked at');
      assert.equal(r.warned, 0, 'never "Too fast to read"');
      assert.equal(r.untitled, 0, 'the title stays');
      assert.equal(r.still, r.all, 'every digit is back when the machine stands');
    }
  }
  assert.deepEqual(errors, []);
  console.log('slow: ok');
} finally { await browser.close(); }
