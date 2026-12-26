// The board from afar draws without a page error and has its names: PAK_PAGE=build/board.html node test/render/board-views.test.mjs
// Two sizes, two languages, playing and paused: the opening, the whole machine, the processor, the three devices.
import assert from 'node:assert/strict';
import { launch, open } from '../browser.mjs';
const browser = await launch(), errors = [], views = ['machine', 'processor', 'kbd', 'rom', 'ram'];
await Promise.all([['en', { width: 1440, height: 900, scale: 1 }], ['uk', { width: 1440, height: 900, scale: 1 }], ['en', { width: 390, height: 844, scale: 2, phone: true }]].map(async ([lang, size]) => {
  const page = await open(browser, size, { lang }), at = `${lang} ${size.width}`;
  page.on('pageerror', (e) => errors.push(`${at}: ${e.message}`));
  await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene);
  // Which words the board writes: what is asked of the canvas in one frame.
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype, fill = proto.fillText;
    globalThis.words = [];
    proto.fillText = function (text, ...rest) { if (this.globalAlpha > 0.5) words.push(String(text)); return fill.call(this, text, ...rest); };
  });
  await page.waitForTimeout(700);
  const look = async (name, playing) => {
    await page.evaluate(({ name, playing }) => {
      const { app, scene, runtime: { transport } } = pressAnyKeyApp;
      if (playing) transport.play();
      else { // an instruction being executed, every wire settled
        transport.pause();
        const { runtime: rt } = pressAnyKeyApp;
        rt.runUntil(() => rt.gm.state === 1 && !rt.gm.sim.pending, 60000);
        transport.pause();
      }
      app.flyTo(scene.places[name]);
    }, { name, playing });
    await page.waitForTimeout(1300);
    return page.evaluate(() => { words.length = 0; pressAnyKeyApp.app.invalidate(); return new Promise((ok) => setTimeout(() => ok([...words]), 200)); });
  };
  for (const playing of [true, false]) for (const name of views) {
    const seen = await look(name, playing), missing = [];
    if (size.width > 1000 && name === 'processor') {
      const want = lang === 'uk' ? ['КЕРУВАННЯ', 'РЕГІСТРИ', 'НАСТУПНА АДРЕСА', 'ЛІЧИЛЬНИК КОМАНД', 'ОПЕРАНД A', 'ОПЕРАНД B', 'КОМАНДА', 'РЕЗУЛЬТАТ', 'ЛІЧИЛЬНИК ТАКТІВ', 'ПОРТ ПАМ’ЯТІ', 'ВІДЕОПОРТ']
        : ['CONTROL', 'REGISTERS', 'NEXT ADDRESS', 'PROGRAM COUNTER', 'OPERAND A', 'OPERAND B', 'ARITHMETIC AND LOGIC', 'INSTRUCTION', 'RESULT', 'CYCLE COUNTER', 'MEMORY PORT', 'VIDEO PORT'];
      for (const w of want) if (!seen.includes(w)) missing.push(w);
      // Stopped, every one of these has its number behind its name (two numbers may be equal, so each is looked for by its name).
      const numbered = lang === 'uk' ? ['НАСТУПНА АДРЕСА', 'ЛІЧИЛЬНИК КОМАНД', 'ОПЕРАНД A', 'ОПЕРАНД B', 'РЕЗУЛЬТАТ', 'ПОРТ ПАМ’ЯТІ'] : ['NEXT ADDRESS', 'PROGRAM COUNTER', 'OPERAND A', 'OPERAND B', 'RESULT', 'MEMORY PORT'];
      if (!playing) for (const w of numbered) if (!/^[0-9a-f]{8}$/.test(seen[seen.indexOf(w) + 1])) missing.push(`the number of ${w}`);
    }
    assert.deepEqual(missing, [], `${at}, ${name}, ${playing ? 'playing' : 'paused'}: ${[...new Set(seen)].join(' | ')}`);
  }
  errors.push(...page.problems.map((p) => `${at}: ${p}`));
}));
await browser.close();
assert.deepEqual([...new Set(errors)], []);
console.log(`board views: ${views.length} places, 3 pages, playing and paused, no page error`);
