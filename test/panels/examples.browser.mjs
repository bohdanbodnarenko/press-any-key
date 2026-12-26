// A click on an example loads its program together with its sentence: PAK_PAGE=<page> node test/panels/examples.browser.mjs
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { EXAMPLES, example } from '../../src/panels/source.js';

const browser = await launch(), errors = [];
// The third time with a browser whose insert command says yes and does nothing.
for (const [w, h, lang, deaf] of [[1440, 900, 'en'], [390, 844, 'uk'], [1440, 900, 'en', true]]) {
  const phone = w < 700, T = PANEL_TEXT[lang];
  const page = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (deaf) await page.addInitScript(() => { document.execCommand = () => true; });
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
  await page.evaluate((l) => pressAnyKeyApp.app.setLanguage(l), lang);
  await page.keyboard.press('g'); await page.waitForTimeout(700);
  await page.evaluate(() => pressAnyKeyApp.panels.show('editor')); await page.waitForTimeout(500);
  const field = page.locator('.prog textarea'), text = () => field.inputValue();
  const press = async (name) => { const el = page.locator('.prog .tools .chip', { hasText: name }).first(); await (phone ? el.tap() : el.click()); await page.waitForTimeout(450); };
  const look = async (language, id, before) => {
    await press(T['prog.edit.example.' + id]);
    const now = await text(), own = example(language, id, (k) => T[k]);
    assert.equal(now, own, `${lang} ${language}/${id}: the program in the field`);
    assert.notEqual(now, before, id);
    assert.equal((await page.locator('.prog .sheet pre').textContent()).trimEnd(), own, id + ': the coloured copy over it');
    const said = (await page.locator('.prog .edit > .go').textContent()).replace(/\u00a0/g, ' ');
    assert.equal(said, T[language === 'lantern' ? 'prog.edit.try.' + id : 'prog.edit.about.assembly'], id);
    return now;
  };
  for (const language of ['lantern', 'assembly']) {
    await press(T['prog.edit.' + language]);
    let before = '';
    for (const id of [...EXAMPLES[language].slice(1), EXAMPLES[language][0]]) before = await look(language, id, before);
    // The same after a run, and after the reader has typed something.
    await page.evaluate(() => document.querySelector('.prog .run').click()); await page.waitForTimeout(500);
    if (await page.evaluate(() => !pressAnyKeyApp.panels.visible)) await page.evaluate(() => pressAnyKeyApp.panels.show('editor'));
    before = await look(language, EXAMPLES[language][1], before);
    await field.focus(); await page.keyboard.press('End'); await page.keyboard.type(' ');
    await look(language, EXAMPLES[language][0], await text());
  }
  console.log(`ok  ${w}x${h} ${lang}${deaf ? ', insert command without effect' : ''}: every example, first and after a run and after typing`);
}
assert.deepEqual(errors, []);
console.log('EXAMPLES OK');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
