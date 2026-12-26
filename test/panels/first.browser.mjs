// The first ten seconds of "Write your own": PAK_PAGE=build/panels.html node test/panels/first.browser.mjs
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';

const browser = await launch();
const errors = [];
const HELLO = 'let line = 0;\nwhile (line < 8) {\n  say(line, line, "HELLO");\n  line = line + 1;\n}';

for (const [w, h, phone, lang] of [[1440, 900, false, 'en'], [1024, 768, false, 'uk'], [390, 844, true, 'en'], [390, 844, true, 'uk']]) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(String(e.stack || e)));
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
  if (lang === 'uk') await page.evaluate(() => pressAnyKeyApp.app.setLanguage('uk'));
  await page.evaluate(() => pressAnyKeyApp.panels.show('source'));
  const name = `${w}x${h} ${lang}`, field = page.locator('.prog textarea'), run = page.locator('.prog .edit .foot .run');
  const chosen = () => page.evaluate(() => { const f = document.querySelector('.prog textarea'); return document.activeElement === f ? f.value.slice(f.selectionStart, f.selectionEnd) : null; });
  const tab = page.getByRole('tab', { name: lang === 'uk' ? 'Написати свою' : 'Write your own' });
  await (phone ? tab.tap() : tab.click());
  await page.waitForTimeout(400);

  // Five lines, one framed word, one sentence that names it, and Run: all in view, nothing to scroll.
  assert.equal(await field.inputValue(), HELLO);
  const seen = await page.evaluate(() => {
    const p = document.querySelector('.prog .paper'), box = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
    const here = [...document.querySelectorAll('.prog .sheet .here')];
    return { over: [p.scrollWidth - p.clientWidth, p.scrollHeight - p.clientHeight], here: here.map((e) => e.textContent), boxes: [document.querySelector('.prog .edit > .go'), ...here, document.querySelector('.prog .edit .foot .run')].map(box), size: parseFloat(getComputedStyle(p.querySelector('pre')).fontSize) };
  });
  assert.deepEqual(seen.over.map((v) => v > 0), [false, false], name + ' ' + JSON.stringify(seen));
  assert.deepEqual(seen.here, ['"HELLO"']);
  for (const b of seen.boxes) assert.ok(b[0] >= 0 && b[1] >= 0 && b[2] <= w && b[3] <= h && b[3] > b[1], name + ' ' + JSON.stringify(seen.boxes));
  assert.match(await page.locator('.prog .edit > .go').innerText(), /HELLO/);
  assert.ok(seen.size >= (phone ? 16 : 15));

  // With a mouse the word is already selected. On a phone the first tap on it selects it, and no keyboard comes before that.
  assert.equal(await chosen(), phone ? null : 'HELLO', name);
  if (phone) {
    const b = seen.boxes[1];
    await page.touchscreen.tap((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
    await page.waitForTimeout(400);
    assert.equal(await chosen(), 'HELLO', name + ' after a tap');
  }
  await page.keyboard.type('MIA');
  assert.equal(await field.inputValue(), HELLO.replace('HELLO', 'MIA'));
  if (phone) await run.tap(); else await page.keyboard.press('Enter');
  await page.waitForFunction(() => pressAnyKeyApp.runtime.program.name === 'own');
  assert.equal(await field.inputValue(), HELLO.replace('HELLO', 'MIA'), 'Enter inside the word runs, it adds no line');

  // The running line is lit where the machine is, and named in words.
  await page.waitForFunction(() => { const r = document.querySelector('.prog .sheet .run-row'); return r && !r.hidden && r.getBoundingClientRect().height > 0; });
  const lit = await page.evaluate(() => {
    const r = document.querySelector('.prog .sheet .run-row'), a = r.getBoundingClientRect(), p = r.closest('.paper').getBoundingClientRect(), s = getComputedStyle(r);
    return { back: s.backgroundColor, high: a.height, inside: a.top >= p.top && a.bottom <= p.bottom, words: document.querySelector('.prog .doing').innerText };
  });
  assert.ok(lit.inside && lit.high >= 20 && !/, 0\)$|transparent/.test(lit.back), JSON.stringify(lit));
  assert.match(lit.words, lang === 'uk' ? /рядок [1-5]/ : /line [1-5]/);
  // The word is on the screen, line by line: the machine wrote it.
  await page.waitForFunction(() => { const v = pressAnyKeyApp.runtime.emu.vram; let n = 0; for (let y = 0; y < 8; y++) for (let x = 0; x < 128; x++) n += v[y * 128 + x] ? 1 : 0; return n > 20; });

  // The example chosen once more: its word is there to be typed over, marked for a mouse, taken by the first tap on a phone.
  const mine = await field.inputValue(), word = page.locator('.prog .tools [role="group"] .chip').first();
  await (phone ? word.tap() : word.click()); await page.waitForTimeout(300);
  if (phone) {
    const b = await page.locator('.prog .sheet .here').boundingBox();
    assert.notEqual(await page.locator('.prog .sheet .here').evaluate((e) => getComputedStyle(e).boxShadow), 'none', 'nothing is marked, so the frame stays');
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(400);
  }
  assert.equal(await chosen(), 'HELLO', name + ', the example again');
  assert.equal(await page.locator('.prog .sheet .here').evaluate((e) => getComputedStyle(e).boxShadow), 'none', 'the selection alone marks the word');
  await page.evaluate((v) => { const f = document.querySelector('.prog textarea'); f.focus(); f.select(); document.execCommand('insertText', false, v); f.blur(); }, mine);
  await page.waitForTimeout(200);

  // Another example brings its own sentence, also after a run.
  if (phone) {
    const typed = await field.inputValue();
    await page.getByRole('button', { name: lang === 'uk' ? 'Малювання' : 'Sketch' }).tap();
    await page.waitForTimeout(200);
    assert.match(await page.locator('.prog .edit > .go').innerText(), /W, A, S/);
    assert.ok(await page.locator('.prog .edit > .go').isVisible() && !await page.locator('.prog .doing').isVisible());
    await page.evaluate((v) => { const f = document.querySelector('.prog textarea'); f.focus(); f.select(); document.execCommand('insertText', false, v); f.blur(); }, typed);
    await page.waitForTimeout(200);
    assert.ok(!await page.locator('.prog .edit > .go').isVisible() && await page.locator('.prog .doing').isVisible(), 'the text that runs is back');
  }
  // A mistake is said beside its line, in the reader's language.
  await page.evaluate(() => { const f = document.querySelector('.prog textarea'); f.focus(); f.select(); document.execCommand('insertText', false, f.value.replace('say(', 'sya(')); const at = f.value.indexOf('sya') + 3; f.setSelectionRange(at, at); f.dispatchEvent(new KeyboardEvent('keyup')); });
  await page.waitForTimeout(600);
  // or, where the words would cover a line of the program, under the text.
  const wrong = await page.evaluate(() => { const below = document.querySelector('.prog .edit').hasAttribute('data-peek'), e = document.querySelector(below ? '.prog .check .all' : '.prog .wrong'), b = e.getBoundingClientRect(), p = document.querySelector(below ? '.prog' : '.prog .paper').getBoundingClientRect(); return { text: e.innerText, inside: b.left >= p.left && b.right <= p.right && b.top >= p.top && b.bottom <= p.bottom && b.height > 0 }; });
  assert.ok(wrong.inside, name + ' ' + JSON.stringify(wrong));
  assert.match(wrong.text, lang === 'uk' ? /Слова «sya» немає/ : /There is no word “sya”/);
  console.log(`ok  ${name}: opened, ${phone ? 'tapped' : 'selected'}, typed, run ("${lit.words.split('\n')[0]}"), mistake named`);
}
assert.deepEqual(errors, []);
console.log('FIRST TEN SECONDS OK');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
