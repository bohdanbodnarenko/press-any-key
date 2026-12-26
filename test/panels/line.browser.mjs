// The line that is lit is the line that runs: PAK_PAGE=build/panels.html node test/panels/line.browser.mjs
// The five-line program is changed in the text field and run by its button. Then every instruction is stepped
// on the page's gates, and the lit line is compared with a trace made here: a separate emulator, the
// compiler's own source map, and a list of calls kept from the jump instructions themselves.
import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { Emu } from '../../src/emu.js';
import { compile } from '../../lang/compiler.js';
import { translate } from '../../src/panels/wick.js';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { programSource } from '../../programs/load.mjs';
import { launch, PAGE } from './engine.mjs';

const boot = assemble(programSource('boot')), font = boot.bytes.slice(boot.labels.font, boot.labels.font + 96 * 8);
function trace(source, limit) {
  const made = translate(source, font), out = assemble(made.assembly), map = compile(made.text).sourceMap.addressToLine;
  const word = new Map(out.lines.filter((l) => l.word !== undefined).map((l) => [l.addr, l.word]));
  const mem = new Uint8Array(0x20000); mem.set(out.bytes);
  const emu = new Emu(mem), calls = [], list = [];
  while (list.length < limit) {
    const pc = emu.pc, own = map[pc];
    let line = 0, inside = false;
    if (own !== null && own <= made.lines) line = own;
    else if (own !== null) { inside = true; line = calls.map((a) => map[a]).filter((l) => l && l <= made.lines).pop(); }
    list.push({ cyc: emu.cyc, pc, line, inside });
    if (pc === made.halt) break;
    const w = word.get(pc);
    if ((w & 0xfff) === 0x0ef) calls.push(pc); else if (w === 0x8067) calls.pop();
    emu.step();
  }
  return { made, list, emu, at: (cyc) => { let a = 0, b = list.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (list[m].cyc <= cyc) a = m; else b = m - 1; } return list[a]; } };
}

const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })).newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack || e)));
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
const run = (fn, arg) => page.evaluate(fn, arg), wait = (ms) => page.waitForTimeout(ms);
const done = (what) => console.log('ok  ' + what);
await page.keyboard.press('Tab');
await wait(300);
await run(() => {
  pressAnyKeyApp.panels.show('editor');
  window.look = () => {
    const b = document.querySelector('.prog .run-row'), f = document.querySelector('.prog textarea').getBoundingClientRect(), r = b.getBoundingClientRect();
    return { line: b.hidden ? 0 : Math.round((r.top - f.top - 8) / r.height) + 1, inside: !b.hidden && b.hasAttribute('data-word') };
  };
});
const field = page.locator('.prog textarea');
const start = page.getByRole('button', { name: 'Run on the machine' });
assert.equal((await field.inputValue()).trimEnd().split('\n').length, 5);
assert.equal((await run(() => look())).line, 0, 'nothing is lit before it runs');

// Change a word and a number, by hand.
await field.click();
await field.press('Meta+ArrowUp');
const pick = (from, length) => run(([a, n]) => { const f = document.querySelector('.prog textarea'); f.setSelectionRange(a, a + n); }, [from, length]);
let source = await field.inputValue();
await pick(source.indexOf('HELLO'), 5); await page.keyboard.type('HI');
source = await field.inputValue();
await pick(source.indexOf('8'), 1); await page.keyboard.type('3');
source = await field.inputValue();
assert.equal(source, 'let line = 0;\nwhile (line < 3) {\n  say(line, line, "HI");\n  line = line + 1;\n}');
const want = trace(source, 50000);
await start.click();
await run(() => pressAnyKeyApp.runtime.transport.pause());
const where = await run(() => ({ name: pressAnyKeyApp.runtime.program.name, tab: document.querySelector('.prog').dataset.tab, cyc: pressAnyKeyApp.runtime.gm.cyc, focus: document.activeElement.id }));
assert.deepEqual([where.name, where.tab, where.focus], ['own', 'write', 'scene']);

// Every instruction from there to the end.
const steps = await run(async () => {
  const { runtime: r } = pressAnyKeyApp, out = [], one = () => { const l = look(); return [r.gm.cyc, r.gm.pc, l.line, l.inside]; };
  await 0; await 0;
  for (let i = 0; i < 6000; i++) {
    r.transport.step('instr');
    await 0; await 0; await 0;
    out.push(one());
    if (out.length > 1 && out[out.length - 1][1] === out[out.length - 2][1]) break; // the end: it jumps to itself
  }
  return out;
});
const seen = new Map();
let dark = 0;
for (const [cyc, pc, line, inside] of steps.slice(0, -1)) {
  const w = want.at(cyc);
  assert.deepEqual([pc, line, inside], [w.pc, w.line, w.inside], `at cycle ${cyc}`);
  if (line) seen.set(line, (seen.get(line) || 0) + 1); else dark++;
}
assert.ok(steps.length > 200, String(steps.length));
assert.deepEqual([...seen.keys()].filter((l) => l > 1).sort(), [2, 3, 4, 5]); // line 1 may be over before the pause; the closing brace is where main leaves
assert.deepEqual(await run(() => [...pressAnyKeyApp.runtime.gm.vram].filter(Boolean).length), [...want.emu.vram].filter(Boolean).length);
assert.match(await page.locator('.prog .doing p').innerText(), /^Finished/);
done(`a changed program, ${steps.length} instructions stepped on the gates from cycle ${where.cyc}: the lit line is right at every one (line: instructions ${[...seen].map(([l, n]) => `${l}: ${n}`).join(', ')}; none lit at the ${dark} of the compiler's own)`);

// Playing, at each speed: what is lit when a frame has been drawn.
for (const [name, speed, frames, max] of [['one instruction at a time', 2, 60, 1], ['a hundred cycles a second', 3, 60, 1], ['a tenth', 4, 60, 1], ['real time', 5, 60, 1]]) {
  await start.click();
  const got = await run(async ({ speed, frames }) => {
    const { runtime: r, panels } = pressAnyKeyApp, out = [];
    r.transport.setSpeed(speed); r.transport.play();
    for (let i = 0; i < frames; i++) {
      await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
      panels.update(); // by itself at most every 400 ms; asked here, to know the moment it shows
      const l = look();
      // The cycle counter turns in the last gap of a cycle, which still belongs to the instruction before.
      out.push([r.mode === 'fast' ? r.emu.cyc : r.gm.cyc - (r.gm.phaseIndex === 3 ? 1 : 0), l.line, l.inside]);
    }
    return out;
  }, { speed, frames });
  const lines = new Set(got.map((g) => g[1]));
  for (const [cyc, line, inside] of got) { const w = want.at(cyc); assert.deepEqual([line, inside], [w.line, w.inside], `${name}, cycle ${cyc}`); }
  done(`${name}: ${got.length} frames, cycles ${got[0][0]} to ${got[got.length - 1][0]}, lit lines ${[...lines].join(', ')}, all right`);
}

// The next line, by its button; then down into the instruction.
await start.click();
await run(() => pressAnyKeyApp.runtime.transport.setSpeed(2));
await wait(200);
const visited = [(await run(() => look())).line];
for (let i = 0; i < 4; i++) {
  await page.getByRole('button', { name: 'Next line' }).click();
  await page.waitForFunction(() => !pressAnyKeyApp.runtime.transport.playing);
  await wait(60);
  const l = await run(() => look());
  assert.equal(l.inside, false);
  visited.push(l.line);
}
assert.ok(visited.every((l, i) => !i || l !== visited[i - 1]) && new Set(visited).size >= 3, String(visited));
done('Next line goes ' + visited.join(', '));

// Afterwards the speed is the reader's own again: the same setting, and the machine really keeps to it.
const clock = async (ms) => { const at = () => run(() => [performance.now(), pressAnyKeyApp.runtime.transport.status().cycle]); const a = await at(); await wait(ms); const b = await at(); return (b[1] - a[1]) / (b[0] - a[0]) * 1000; };
assert.equal(await run(() => pressAnyKeyApp.runtime.transport.speedIndex), 2);
await start.click();
await run(() => pressAnyKeyApp.runtime.transport.setSpeed(4));
await wait(700); // inside say
// Within the page: at full speed the hunt lasts a quarter of a second, too short to be sure of from outside on a busy computer.
const stopped = await page.evaluate(async () => {
  const find = (name) => [...document.querySelectorAll('.prog .doing button')].find((b) => b.textContent.trim() === name && !b.hidden);
  find('Next line').click();
  for (let i = 0; i < 30 && !find('Stop'); i++) await new Promise((ok) => requestAnimationFrame(ok));
  const stop = find('Stop'), hunting = !!pressAnyKeyApp.runtime.stopWhen;
  if (stop) stop.click();
  return [!!stop, hunting, pressAnyKeyApp.runtime.stopWhen];
});
assert.deepEqual(stopped, [true, true, null], 'Stop stands there while it hunts, and ends the hunt');
await run(() => pressAnyKeyApp.runtime.transport.play());
const rate = await clock(900);
assert.ok(rate > 700 && rate < 1200, `a tenth again, not ${rate}`);
// Both in one moment: a hunt that arrives before the view is left would pause the machine, and rightly.
const next = await page.getByRole('button', { name: 'Next line' }).elementHandle(), inside = await page.getByRole('tab', { name: 'Look inside' }).elementHandle();
assert.equal(await page.evaluate(([a, b]) => { a.click(); const hunting = !!pressAnyKeyApp.runtime.stopWhen; b.click(); return hunting; }, [next, inside]), true, 'the hunt was on');
assert.deepEqual(await run(() => [pressAnyKeyApp.runtime.stopWhen, pressAnyKeyApp.runtime.transport.playing, pressAnyKeyApp.runtime.transport.speedIndex]), [null, true, 4]);
await page.getByRole('tab', { name: 'Write your own' }).click();
done(`after Next line, Stop and Play: ${Math.round(rate)} cycles a second at a tenth; leaving the view gives the hunt up`);

// A line that is never left: said so, and forgotten as soon as something else runs.
// While the machine plays the panel changes at most every 400 to 460 ms, so the old words may stand that long and no longer.
const forgotten = () => page.waitForFunction(() => !/Still/.test(document.querySelector('.prog .doing p').textContent), null, { timeout: 600 });
await page.getByRole('radio', { name: 'Assembly', exact: true }).click();
await start.click();
await wait(4200); // the wall is built; it now jumps to itself on line 21
await page.getByRole('button', { name: 'Next line' }).click();
await page.waitForFunction(() => /Still on line 21/.test(document.querySelector('.prog .doing p').textContent), null, { timeout: 11000 });
assert.deepEqual(await run(() => [pressAnyKeyApp.runtime.transport.playing, pressAnyKeyApp.runtime.transport.speedIndex]), [false, 5]);
await run(() => pressAnyKeyApp.runtime.transport.play());
await forgotten();
await page.getByRole('radio', { name: 'Wick', exact: true }).click();
await start.click();
await forgotten();
await page.waitForFunction(() => look().line === 3); // say: a line that became many instructions, and the second is pressed below
await run(() => pressAnyKeyApp.runtime.transport.setSpeed(2));
await wait(200);
done('a line that is never left is named after 9 s, and forgotten at Play and at Run');
await run(() => pressAnyKeyApp.runtime.transport.pause()); // the list follows the line that runs
await wait(150);
const row = page.locator('.prog .became button').nth(1), address = (await row.locator('span').innerText()).trim();
await row.click();
await wait(100);
assert.equal(await run(() => document.querySelector('.prog').dataset.tab), 'watch');
assert.equal((await page.locator('.prog .r[data-cursor] .at').innerText()).trim(), address);
await page.screenshot({ path: 'shots/panels/line-inside.png' });
done(`an instruction of the line opens in the listing, at ${address}`);

// Another text is not the program that runs: nothing is lit, and the page says so.
await run(() => pressAnyKeyApp.panels.show('editor'));
await field.click();
await page.keyboard.type(' ');
await wait(50);
assert.equal((await run(() => look())).line, 0);
assert.match(await page.locator('.prog .doing p').innerText(), /You changed the text/);
done('changed text: nothing is lit');

// Mistakes stand beside their line, in both languages, and step aside for the caret.
const wrong = page.locator('.prog .wrong');
for (const [text, line, key] of [['let a = 1\na = 2;', 1, 'semicolon'], ['dot(1, 1);\nsya(0, 0, "HI");', 2, 'noWord'], ['let a = 1;\n\nsay(0, 0, "HI);', 3, 'quote']]) for (const lang of ['en', 'uk']) {
  await run((l) => pressAnyKeyApp.app.setLanguage(l), lang);
  await run(() => { const f = document.querySelector('.prog textarea'); f.focus(); f.select(); });
  await run((s) => document.execCommand('insertText', false, s), text);
  await field.press('Escape');
  await wait(520);
  const [box, area, said, words] = [await wrong.boundingBox(), await field.boundingBox(), await page.locator('.prog .check .all').textContent(), await wrong.innerText()];
  assert.equal(Math.round((box.y - area.y - 8) / 24), line, `${key}: right under line ${line}`);
  const fixed = PANEL_TEXT[lang]['prog.err.' + key].split('{')[0];
  assert.ok(words.startsWith(fixed) && said.includes(words) && said.includes(String(line)), `${lang}: ${words}`);
  if (key === 'noWord') await page.screenshot({ path: `shots/panels/line-mistake-${lang}.png` });
}
await run(() => pressAnyKeyApp.app.setLanguage('en'));
await run(() => { const f = document.querySelector('.prog textarea'); f.focus(); f.select(); document.execCommand('insertText', false, 'let a = 1\na = 2;'); });
await wait(520);
assert.equal(await wrong.evaluate((e) => getComputedStyle(e).visibility), 'hidden', 'the caret is on line 2, under the words');
assert.match(await page.locator('.prog .check').innerText(), /needs a ; at its end/);
done('mistakes beside their line in English and Ukrainian; out of the way when the caret is there');
assert.deepEqual(errors, []);
console.log('LINE OK');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]); // closing can hang in this WebKit
process.exit(0);
