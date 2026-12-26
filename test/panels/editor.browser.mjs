// The editor in headless WebKit: PAK_PAGE=build/panels.html node test/panels/editor.browser.mjs
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';

const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })).newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack || e)));
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
const run = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => page.waitForTimeout(ms);
const done = (what) => console.log('ok  ' + what);
const field = page.locator('.prog textarea');
const check = () => page.locator('.prog .check').innerText();

await page.keyboard.press('q');
await run(() => {
  pressAnyKeyApp.panels.show('source');
  const { runtime } = pressAnyKeyApp, key = runtime.key;
  window.heard = [];
  runtime.key = (c) => { window.heard.push(c); key(c); };
});
await page.getByRole('tab', { name: 'Write your own' }).click();
await wait(300);
await page.screenshot({ path: 'shots/panels/editor.png' });
assert.match(await check(), /^Ready: 290 instructions/);
const boxes = await run(() => [...document.querySelectorAll('.prog .edit > *')].filter((e) => !e.hidden).map((e) => { const b = e.getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; }));
boxes.forEach((b, i) => assert.ok(b[0] >= 1004 && b[1] <= 1425 && (!i || b[2] >= boxes[i - 1][3] - 1), JSON.stringify(boxes)));
done('opens with an example that is ready: ' + await check());

await page.getByRole('radio', { name: 'Assembly', exact: true }).click();
assert.match(await check(), /^Ready: 17 instructions, 68 bytes/);
// Nothing typed in the field reaches the machine or moves the drawing.
await field.click();
const before = await run(() => JSON.stringify([pressAnyKeyApp.runtime.program.name, location.hash, pressAnyKeyApp.runtime.transport.playing]));
await page.keyboard.press('Meta+ArrowDown');
await page.keyboard.type('# abc XYZ 019 +-');
for (const k of ['Enter', 'Backspace', 'Space', 'ArrowLeft', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown', 'Alt+ArrowRight', 'Alt+Digit0']) await page.keyboard.press(k);
assert.deepEqual(await run(() => window.heard), []);
assert.equal(await run(() => JSON.stringify([pressAnyKeyApp.runtime.program.name, location.hash, pressAnyKeyApp.runtime.transport.playing])), before);
done('27 keys typed in the field: none heard by the machine or the shell');

// A key held before the field is entered comes up in the machine.
await page.locator('#scene').focus();
await page.keyboard.down('m');
await field.focus();
await page.keyboard.up('m');
assert.deepEqual(await run(() => window.heard), [109, 0]);
done('a key held on the way in is released');

// The coloured copy lies exactly under the text, and the caret stays in view.
await run(() => { const f = document.querySelector('.prog textarea'); f.focus(); f.select(); });
await page.keyboard.press('Backspace');
await run((s) => document.execCommand('insertText', false, s), Array.from({ length: 80 }, (_, i) => `  addi a0, a0, ${i}   # line ${i + 1}`).join('\n') + '\n  nop  # ' + 'long '.repeat(30));
await wait(100);
const sizes = () => run(() => {
  const p = document.querySelector('.prog .paper'), f = p.querySelector('textarea'), c = p.querySelector('pre');
  const a = f.getBoundingClientRect(), b = c.getBoundingClientRect();
  return { top: p.scrollTop, left: p.scrollLeft, inner: [f.scrollTop, f.scrollLeft], off: [a.left - b.left, a.top - b.top, a.width - b.width, a.height - b.height], over: [f.scrollWidth - f.clientWidth, f.scrollHeight - f.clientHeight] };
});
let at = await sizes();
console.log('    after pasting', JSON.stringify(at));
assert.deepEqual(at.inner, [0, 0]);
assert.ok(at.off.every((v) => Math.abs(v) < 1) && at.over.every((v) => v <= 0), JSON.stringify(at));
await page.keyboard.type('x');
await wait(50);
at = await sizes();
console.log('    after a letter', JSON.stringify(at));
assert.ok(at.top > 0 && at.left > 0, 'the caret at the end is in view');
await page.keyboard.press('Meta+ArrowUp');
await wait(50);
at = await sizes();
assert.ok(at.top < 20 && at.inner[0] === 0, JSON.stringify(at));
for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
at = await sizes();
assert.ok(at.top > 0 && at.inner[0] === 0 && at.inner[1] === 0, JSON.stringify(at));
await page.screenshot({ path: 'shots/panels/editor-long.png' });
done('one scroll position for text and colours; the caret is followed');

// While a letter is composed the field shows its own text.
const shown = await run(() => {
  const f = document.querySelector('.prog textarea'), look = () => [getComputedStyle(f).color !== 'rgba(0, 0, 0, 0)', getComputedStyle(document.querySelector('.prog .sheet pre')).visibility];
  const out = [look()];
  f.dispatchEvent(new CompositionEvent('compositionstart')); out.push(look());
  f.dispatchEvent(new CompositionEvent('compositionend')); out.push(look());
  return out;
});
assert.deepEqual(shown, [[false, 'visible'], [true, 'hidden'], [false, 'visible']]);
done('composition events switch to the plain text and back (events simulated)');

// A mistake is named with its line; Run goes to it; the running program is left alone.
await run(() => document.querySelector('.prog textarea').select());
await page.keyboard.type('  li a0, 1\n  addd a0, a0, 1\nstop: j stop');
await wait(600);
console.log('    ' + await check());
assert.match(await check(), /^Line 2 needs a change/);
await page.screenshot({ path: 'shots/panels/editor-error.png' });
await page.getByRole('button', { name: 'Run on the machine' }).click();
const sel = await run(() => { const f = document.querySelector('.prog textarea'); return [f.value.slice(f.selectionStart, f.selectionEnd), document.activeElement === f, pressAnyKeyApp.runtime.program.name]; });
assert.deepEqual(sel, ['  addd a0, a0, 1', true, 'boot']);
done('an error is named, Run selects its line, the machine keeps its program');

// Example, run by keyboard, then keys go to the machine again.
await page.getByRole('radio', { name: 'Wick', exact: true }).click();
await page.getByRole('button', { name: 'Tape' }).click();
await wait(100);
await page.screenshot({ path: 'shots/panels/editor-lantern.png' });
await field.focus();
await page.keyboard.press('Meta+Enter');
await wait(1500);
assert.equal(await run(() => pressAnyKeyApp.runtime.program.name), 'own');
for (const k of 'hello') { await page.keyboard.down(k); await wait(500); await page.keyboard.up(k); await wait(200); }
const lit = await run(() => [0, 4, 8, 12, 16].map((y) => { let v = 0; for (let b = 0; b < 8; b++) v = v * 2 + (pressAnyKeyApp.runtime.emu.vram[y * 16 + 4 + b] ? 1 : 0); return String.fromCharCode(v); }).join(''));
assert.equal(lit, 'hello');
await page.screenshot({ path: 'shots/panels/own-tape.png' });
done('typed on the reader\u2019s own program: the tape on the screen reads "' + lit + '"');

// The text is remembered; undo brings back what an example replaced.
await page.getByRole('tab', { name: 'Write your own' }).click();
await page.getByRole('radio', { name: 'Assembly', exact: true }).click();
assert.match(await field.inputValue(), /addd a0/);
await page.getByRole('button', { name: 'Wall', exact: true }).click();
assert.match(await field.inputValue(), /brick wall/i);
await page.keyboard.press('Meta+z');
assert.match(await field.inputValue(), /addd a0/);
await page.getByRole('button', { name: 'Wall', exact: true }).click();
await page.keyboard.press('Escape');
assert.equal(await run(() => document.activeElement.className), 'run');
await page.keyboard.press('Enter');
await wait(4500);
assert.match(await run(() => pressAnyKeyApp.runtime.program.source), /brick wall/i);
await page.screenshot({ path: 'shots/panels/own-wall.png' });
done('text kept per language, undo works, Esc then Enter runs');

// Ukrainian, tablet and phone.
await run(() => { pressAnyKeyApp.app.setLanguage('uk'); pressAnyKeyApp.panels.show('editor'); });
await wait(200);
await page.screenshot({ path: 'shots/panels/editor-uk.png' });
await page.setViewportSize({ width: 1024, height: 768 });
await wait(300);
await page.screenshot({ path: 'shots/panels/editor-1024.png' });
await page.setViewportSize({ width: 390, height: 844 });
await wait(300);
await page.screenshot({ path: 'shots/panels/editor-390.png' });
assert.deepEqual(errors, []);
console.log('EDITOR IN WEBKIT OK');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]); // closing can hang in this WebKit
process.exit(0);
