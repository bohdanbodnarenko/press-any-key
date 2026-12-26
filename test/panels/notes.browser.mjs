// "Write your own": the program that never ends, one note at a time, and the reader's text behind an example.
//   PAK_PAGE=<page> node test/panels/notes.browser.mjs [WxH] [en|uk]
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';
import { PANEL_TEXT } from '../../src/panels/text.js';

const [w, h] = (process.argv[2] || '1440x900').split('x').map(Number), lang = process.argv[3] || 'en', T = PANEL_TEXT[lang], phone = w < 700;
const browser = await launch(), page = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1 })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const wait = (ms) => page.waitForTimeout(ms), run = (f, a) => page.evaluate(f, a), done = (s) => console.log('ok  ' + s);
const shot = (n) => page.screenshot({ path: `shots/panels/r4-notes-${w}-${lang}-${n}.png` });
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
await run((l) => pressAnyKeyApp.app.setLanguage(l), lang);
await page.keyboard.press('g'); await wait(700);
await page.keyboard.press('Escape'); await wait(300);
await run(() => { const a = pressAnyKeyApp; if (a.tour?.active) a.tour.stop?.(); a.panels.show('editor'); }); await wait(500);

const type = async (text) => { await run((s) => { const f = document.querySelector('.prog textarea'); f.focus(); f.select(); document.execCommand('insertText', false, s); f.blur(); }, text); await wait(550); };
const press = async (sel) => { await (phone ? page.locator(sel).tap() : page.locator(sel).click()); await wait(200); };
const notes = () => run(() => {
  const seen = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 2).map((e) => e.innerText.trim()).filter(Boolean).join(' ');
  return { now: seen('.prog .doing p'), beside: seen('.prog .wrong'), below: seen('.prog .check > span'), next: seen('.prog .doing .chip') };
});
/** Letters of the program that lie under the note beside a mistake. */
const covered = () => run(() => {
  const n = document.querySelector('.prog .wrong');
  if (n.hidden || getComputedStyle(n).visibility === 'hidden') return '';
  const b = n.getBoundingClientRect(), pre = document.querySelector('.prog .sheet pre'), walk = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT), r = document.createRange();
  let out = '';
  for (let node = walk.nextNode(); node; node = walk.nextNode()) for (let i = 0; i < node.length; i++) {
    if (!node.data[i].trim()) continue;
    r.setStart(node, i); r.setEnd(node, i + 1);
    const c = r.getBoundingClientRect();
    if (c.left < b.right && c.right > b.left && c.top + c.height / 2 > b.top && c.top + c.height / 2 < b.bottom) out += node.data[i];
  }
  return out;
});
const has = (text, key) => text.includes(T[key].split('{')[0]);

// The row of examples has air at its right end.
const row = await run(() => { const p = document.querySelector('.prog').getBoundingClientRect(); return [...document.querySelectorAll('.prog .tools .chip')].filter((e) => e.getClientRects().length).map((e) => [e.innerText, Math.round(p.right - e.getBoundingClientRect().right), Math.round(e.getBoundingClientRect().top)]).concat([['panel', Math.round(p.width), Math.round(p.left)]]); });
console.log('    px to the right edge:', row.map(([n, d, y]) => `${n} ${d} @${y}`).join(', '));
await shot('1row');
if (!phone) assert.ok(row.slice(0, -1).every(([, d]) => d >= 12), "air at the right, and the button has its own");

// A program that never ends.
await type('let line = 0;\nwhile (line < 8) {\n  say(line, line, "HELLO");\n}');
await press('.prog .run');
await wait(2500);
let n = await notes();
assert.ok(has(n.now, 'prog.run.fast'), JSON.stringify(n));
await page.waitForFunction((s) => document.querySelector('.prog .doing p').innerText === s, T['prog.run.ever'], { timeout: 6000 });
await shot('2ever');
n = await notes();
assert.ok(!n.next.includes(T['prog.run.next']));
const cut = await run(() => { const p = document.querySelector('.prog .doing p'); return [p.scrollHeight - p.clientHeight, p.scrollWidth - p.clientWidth]; });
assert.ok(cut.every((v) => v <= 1), 'not cut ' + cut);
done(`after a few seconds: ${n.now}`);
await press('.prog .run'); await wait(600);
assert.ok(has((await notes()).now, 'prog.run.fast'), 'Run starts over, and so does the wait');
await type('while (key() == 0) {}\nsay(0, 0, "HI");');
await press('.prog .run'); await wait(6000);
assert.ok(has((await notes()).now, 'prog.run.fast'), 'a program that waits for a key is not called endless');
done('a program that waits for a key is left in peace');

// One note at a time, and it covers nothing.
const five = 'let line = 0;\nwhile (line < 8) {\n  say(line, line, "HELLO);\n  line = line + 1;\n}';
await type(five);
n = await notes();
assert.equal(n.now, '', JSON.stringify(n));
assert.ok(!!n.beside !== !!n.below && has(n.beside + n.below, 'prog.err.quote'), JSON.stringify(n));
assert.equal(await covered(), '');
await press('.prog .run'); await wait(400);
n = await notes();
assert.ok(!n.now && !!n.beside !== !!n.below && has(n.beside + n.below, 'prog.err.quote'), JSON.stringify(n));
assert.equal(await covered(), '');
await shot('3mistake');
done('one note, ' + (n.beside ? 'beside the line' : 'below the text') + ', no letter under it: ' + (n.beside || n.below));
await type(five.replace('line = line + 1;', 'line = line + 1; # one line further down the screen, then'));
n = await notes();
assert.ok(!n.now && !!n.beside !== !!n.below); assert.equal(await covered(), '');
await type(five.replace('HELLO', 'HELLO"'));
n = await notes();
assert.ok(!n.beside && (phone || has(n.now, 'prog.run.changed')), JSON.stringify(n));
done('put right: the note about the changed text comes back');

// An example keeps the reader's text.
const own = 'say(1, 1, "MINE");', value = () => page.locator('.prog textarea').inputValue();
await type(own);
const back = '.prog .tools .back', example = (i) => `.prog .tools [role="group"] .chip:nth-of-type(${i})`;
await press(example(1));
const first = await value();
assert.notEqual(first, own);
assert.equal(await page.locator(back).innerText(), T['prog.edit.back']);
const at = await page.locator(back).boundingBox();
assert.ok(at.x >= 0 && at.x + at.width <= w, 'in sight');
await shot('4back');
await press(example(2)); // looking at another example does not lose it
await press(back);
assert.equal(await value(), own);
assert.ok(!(await page.locator(back).isVisible()));
await press(example(1)); await page.reload(); await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
await page.keyboard.press('g'); await wait(500); await run(() => pressAnyKeyApp.panels.show('editor')); await wait(500);
await press(back);
assert.equal(await value(), own);
done('the reader\'s text comes back after two examples, and after the page was opened anew');
assert.deepEqual(errors, []);
console.log(`NOTES OK ${w}x${h} ${lang}`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
