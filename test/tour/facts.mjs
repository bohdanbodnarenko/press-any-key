// The card and the sheet at "The carry travels", in the built page, frame by frame with the key k: a number on the card is
// what the wires say in that same frame, or the card says that it is changing; once the wires rest both are the same.
//   PAK_PAGE=build/tour.html node test/tour/facts.mjs        PAK_ENGINE=chrome runs it in Chrome
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
const browser = await launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  await page.waitForTimeout(600);
  await page.keyboard.press('k', { delay: 60 });
  await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
  const r = await page.evaluate(() => new Promise((done, fail) => {
    const { tour, runtime } = window.pressAnyKeyApp, { probes } = runtime.gm, val = runtime.getVal();
    tour.start();
    const step = () => { if (tour.stops[tour.index].id !== 'carry') { tour.next(); setTimeout(step, 60); } else next(); };
    const t0 = performance.now();
    let wrong = [], numbers = 0, words = 0, last = '', rest = 0, seen = 0;
    const next = () => requestAnimationFrame(() => setTimeout(() => look(performance.now()), 0)); // after everything the page does in the frame
    const wires = () => { let sum = 0, up = 0; for (let i = 0; i < 32; i++) { sum |= (val[probes.sum[i]] & 1) << i; up += val[probes.carry[i]] & 1; } return `${String(sum).replace('-', '\u2212')} ${up}`; };
    const card = () => [...document.querySelectorAll('.card dd, .tour dd, dl dd')].filter((e) => e.offsetParent).slice(0, 2).map((e) => e.textContent).join(' ');
    function look(now) {
      const w = wires(), c = card();
      if (w !== last) { last = w; seen++; }
      c.split(' ').forEach((part, i) => { if (!/\d/.test(part)) words++; else if (part === w.split(' ')[i]) numbers++; else wrong.push(`${c} for ${w}`); });
      if (!tour.busy && !runtime.transport.playing) { rest ||= now; if (now - rest > 700) return done({ wrong, numbers, words, seen, wires: w, card: c }); }
      if (now - t0 > 40000) return fail(new Error('the carry did not arrive'));
      next();
    }
    step();
  }));
  console.log(JSON.stringify(r));
  assert.equal(r.card, r.wires, 'the wires rest, and the card says what the sheet shows');
  assert.equal(r.wires, '75 26', 'the sum of k and -32, and the lit cells of the row Carry');
  assert.deepEqual(r.wrong, [], 'a number on the card is on the wires in the same frame');
  assert.ok(r.seen > 20 && r.numbers > 60, 'and it was looked at while the carry moved');
  console.log('facts: ok');
} finally { await browser.close(); }
