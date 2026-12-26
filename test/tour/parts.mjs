// The card of every part of the machine on a small phone held sideways (568x320), in both languages. What a part does now changes with
// every step, so the words are collected first: the machine is stepped, phase by phase, from the pressed key until its letter is on the
// screen, and every card is then measured with every form of its words. What the part is and does is always read without scrolling; the
// way to the details too, but for the parts below in their longest words.
//   PAK_PAGE=build/name.html [PAK_ENGINE=chrome] node test/tour/parts.mjs
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
const LINE = 17, WHOLE = ['npc', 'videoPort']; // px; the parts whose card never scrolls
const browser = await launch(), wrong = [];
try {
  await Promise.all(['en', 'uk'].map(async (lang) => {
    const page = await (await browser.newContext({ viewport: { width: 568, height: 320 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true, reducedMotion: 'reduce', locale: lang === 'uk' ? 'uk-UA' : 'en-US' })).newPage();
    await page.goto(PAGE);
    await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
    await page.keyboard.press('W', { delay: 60 }); // the widest letter
    await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
    // At the tour's first stop the key has just been pressed; its letter is on the screen a few hundred cycles later.
    await page.evaluate(() => window.pressAnyKeyApp.tour.start());
    await page.waitForFunction(() => !window.pressAnyKeyApp.tour.busy && document.documentElement.hasAttribute('data-tour') && !document.documentElement.hasAttribute('data-quiet')); // the shell has seen it too
    const said = await page.evaluate(async () => {
      const { tour, runtime } = window.pressAnyKeyApp, { inspector, transport } = runtime, ids = runtime.netlist.blockList.map((b) => b.id), forms = Object.fromEntries(ids.map((id) => [id, {}]));
      tour.exit();
      transport.pause();
      for (let i = 0; i < 2400; i++) {
        transport.step('phase');
        for (const id of ids) { inspector.select({ kind: 'block', id }); const { now } = inspector.current, form = now.replace(/[\d\u202f]+/g, '0'); if (now.length > (forms[id][form] ?? '').length) forms[id][form] = now; }
        if (i % 50 === 49) await new Promise((done) => setTimeout(done));
      }
      return Object.fromEntries(ids.map((id) => [id, Object.values(forms[id])]));
    });
    assert.equal(said.videoPort.length, 2, 'the video port was seen at work and at rest');
    await page.waitForFunction(() => document.querySelector('.bar').offsetHeight > 40); // the card stands above the time bar
    const most = {};
    for (const [id, words] of Object.entries(said)) {
      await page.evaluate((id) => window.pressAnyKeyApp.runtime.inspector.select({ kind: 'block', id }), id);
      await page.waitForTimeout(250);
      const r = await page.evaluate((words) => {
        const card = document.querySelector('.part'), now = card.querySelector('.doing'), finger = (e) => { const q = e.getBoundingClientRect(); return q.width > 43.5 && q.height > 43.5; };
        const out = { hidden: 0, unread: 0, words: '', fingers: finger(card.querySelector('header button')) && finger(card.querySelector('summary')) };
        for (const text of words) {
          now.textContent = text;
          const hidden = card.scrollHeight - card.clientHeight, unread = Math.max(...[...card.querySelectorAll('.sentence')].map((p) => p.getBoundingClientRect().bottom - card.getBoundingClientRect().bottom));
          if (hidden > out.hidden) Object.assign(out, { hidden, words: text });
          out.unread = Math.max(out.unread, Math.round(unread));
        }
        return out;
      }, words);
      if (r.hidden) most[id] = r.hidden;
      if (!r.fingers || r.unread || r.hidden > (WHOLE.includes(id) ? 0 : 2 * LINE)) wrong.push(`${lang}, ${id}: ${JSON.stringify(r)}`);
    }
    console.log(`${lang}: ${Object.values(said).flat().length} forms of ${Object.keys(said).length} cards; px left to scroll at most: ${JSON.stringify(most)}`);
    await page.context().close();
  }));
} finally { await browser.close(); }
assert.deepEqual(wrong, []);
console.log('parts: every card of a part is read on a small phone held sideways');
