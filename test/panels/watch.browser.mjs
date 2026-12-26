// The Program panel in headless WebKit: node build.mjs --out build/panels.html
// PAK_PAGE=build/panels.html node test/panels/watch.browser.mjs
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';

const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack || e)));
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
const run = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => page.waitForTimeout(ms);
const done = (what) => console.log('ok  ' + what);

// Closed when the page opens; the button opens it.
assert.equal(await run(() => pressAnyKeyApp.panels.visible), false);
await page.keyboard.press('a');
await wait(500);
await page.keyboard.press('Tab'); // the opening hides every extra control until one is asked for
await wait(400);
await page.getByRole('button', { name: 'Program', exact: true }).click();
await wait(200);
assert.equal(await run(() => pressAnyKeyApp.panels.visible), true);
done('closed at first, opened by its button');
await page.getByRole('tab', { name: 'Look inside' }).click();

// At every stop of a slow walk the panel says what the wires say.
const wrong = await run(async () => {
  const { runtime: r, panels } = pressAnyKeyApp, el = panels.element, bad = [];
  r.transport.pause();
  const settle = () => new Promise((ok) => queueMicrotask(() => queueMicrotask(ok)));
  for (let i = 0; i < 400; i++) {
    r.stepPhase();
    await settle();
    const now = el.querySelector('.r[data-now] .at'), state = r.gm.state;
    const val = r.getVal();
    // The two-phase latches: from the second phase on, sb already holds what comes next.
    const at = r.gm.state === 0 ? r.gm.pc : null;
    if (at !== null && r.gm.phaseIndex < 1 && (!now || parseInt(now.textContent, 16) !== at)) bad.push(['line', i, at, now && now.textContent]);
    const live = el.querySelector('.word header .quiet').textContent;
    if (live.startsWith('live')) {
      const shown = [...el.querySelectorAll('.bits i')].map((c) => c.textContent).join('');
      let wires = '';
      for (let b = 31; b >= 0; b--) wires += val[r.probes.ir[b]];
      if (shown !== wires) bad.push(['bits', i, shown, wires]);
    }
    if (el.querySelectorAll('.cy[data-now]').length !== 1) bad.push(['cycle', i, state]);
  }
  return bad;
});
assert.deepEqual(wrong, []);
done('400 phases: line, bits and the current cycle follow the machine');

// Hovering a field lights its wire in the drawing.
const field = page.locator('.prog .f').nth(2);
await run(() => { const { scene } = pressAnyKeyApp, set = scene.setSelection; scene.setSelection = (p) => { window.asked = p && p.id; set(p); }; });
await field.hover();
const wire = await run(() => { const lit = [...document.querySelectorAll('.prog .bits i[data-lit]')].pop(); return [window.asked, pressAnyKeyApp.runtime.probes.ir[+lit.dataset.b]]; });
assert.equal(wire[0], wire[1], 'the drawing is asked for the field\u2019s own wire');
const lit = await run(() => ({ cells: document.querySelectorAll('.prog .bits i[data-lit]').length, row: document.querySelectorAll('.prog .f[data-lit]').length }));
assert.ok(lit.cells > 0 && lit.row === 1, JSON.stringify(lit));
await page.screenshot({ path: 'shots/panels/hover.png' });
await page.mouse.move(400, 60);
assert.equal(await run(() => document.querySelectorAll('.prog [data-lit]').length), 0);
done('hover lights a field and its bits, and lets go');

// Run to here: arrives before the line runs.
const goal = await run(() => pressAnyKeyApp.runtime.program.labels.tour_store);
await run(() => pressAnyKeyApp.panels.show('source'));
await run(() => { const { runtime: r } = pressAnyKeyApp; r.rewindToKey(); r.key(97); });
const rowOf = (a) => page.locator('.prog .r', { has: page.locator('.at', { hasText: new RegExp('^' + a.toString(16).padStart(3, '0') + '$') }) }).last();
await run((a) => { const e = [...document.querySelectorAll('.prog .r')].find((r) => parseInt(r.querySelector('.at')?.textContent, 16) === a); e.scrollIntoView({ block: 'center' }); }, goal);
await rowOf(goal).locator('.at').click();
await page.screenshot({ path: 'shots/panels/run-offer.png' });
await page.getByRole('button', { name: 'Run to here' }).click();
await page.waitForFunction(() => !pressAnyKeyApp.runtime.transport.playing, null, { timeout: 12000 });
await wait(100);
assert.equal(await run(() => pressAnyKeyApp.runtime.gm.pc), goal);
assert.match(await page.locator('.prog .said').innerText(), /Stopped at/);
done('run to a line stops there: ' + (await page.locator('.prog .said').innerText()).trim());

// A line that never comes: given up, in words, and the machine stays usable.
const never = await run(() => pressAnyKeyApp.runtime.program.labels[Object.keys(pressAnyKeyApp.runtime.program.labels).find((k) => pressAnyKeyApp.runtime.program.labels[k] === 0)] ?? 0);
await run(() => { document.querySelector('.prog .lines').scrollTop = 0; });
await rowOf(never).locator('.at').click();
await page.getByRole('button', { name: 'Run to here' }).click();
await wait(8600);
assert.equal(await run(() => pressAnyKeyApp.runtime.transport.playing || !!pressAnyKeyApp.runtime.stopWhen), false);
console.log('    ' + (await page.locator('.prog .said').innerText()).trim());
done('a line that never comes is given up after 8 s');

// The same by keyboard alone: to the first instruction, which does not come again; stopped by hand.
await page.locator('.prog .lines').focus();
await page.keyboard.press('Home');
const down = await run(() => {
  const rows = [...document.querySelectorAll('.prog .r')].filter((r) => r.dataset.k !== 'blank');
  return rows.findIndex((r) => r.dataset.k === 'code');
});
for (let i = 0; i < down; i++) await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
const asked = await run(() => ({ text: document.querySelector('.prog .said').innerText, waiting: !!pressAnyKeyApp.runtime.stopWhen }));
assert.ok(asked.waiting && /Running to/.test(asked.text), JSON.stringify(asked));
await page.getByRole('button', { name: 'Stop', exact: true }).click();
await wait(50);
assert.equal(await run(() => !!pressAnyKeyApp.runtime.stopWhen || pressAnyKeyApp.runtime.transport.playing), false);
done('keyboard alone: Home, down, Enter, Enter runs to a line; Stop stops');

// (The programs and their cards: play.browser.mjs.) Tabs: arrows move between the three views.
await page.getByRole('tab', { name: 'Look inside' }).focus();
await page.keyboard.press('ArrowRight');
assert.equal(await run(() => document.querySelector('.prog').dataset.tab), 'write');
await page.keyboard.press('ArrowRight');
assert.equal(await run(() => document.querySelector('.prog').dataset.tab), 'programs');
done('arrow keys move between the views');

// The tour: its words stay clear of the panel.
await run(() => { pressAnyKeyApp.runtime.load('boot'); });
await wait(300);
await run(() => pressAnyKeyApp.tour.start ? pressAnyKeyApp.tour.start() : null);
await wait(2500);
await run(() => pressAnyKeyApp.panels.show('fields'));
await wait(300);
await page.screenshot({ path: 'shots/panels/tour.png' });
assert.equal(await run(() => pressAnyKeyApp.tour.active), true);
assert.equal(await page.locator('.prog .tabs').isVisible(), false, 'during the tour only the program itself');
const during = await run(() => { pressAnyKeyApp.panels.show('programs'); document.querySelector('.prog .tile[data-id="game"]').click(); return pressAnyKeyApp.runtime.program.name; });
assert.equal(during, 'boot', 'the tour keeps its program');
done('the tour keeps its program; the panel steps back');
// Begun while the panel shows the cards or the editor: the panel turns to the program itself.
for (const part of ['programs', 'editor']) {
  await run((p) => { pressAnyKeyApp.tour.exit(); pressAnyKeyApp.panels.show(p); }, part);
  await wait(300);
  await run(() => { pressAnyKeyApp.tour.start(); });
  await wait(1500);
  await run(() => { const { panels } = pressAnyKeyApp; if (!panels.visible) panels.toggle(); }); // the tour may have closed it; its button opens it again
  await wait(100);
  assert.deepEqual(await run(() => [pressAnyKeyApp.tour.active, pressAnyKeyApp.panels.visible, document.querySelector('.prog').dataset.tab]), [true, true, 'watch'], part);
}
done('a tour begun over the cards or the editor shows the listing');

// The comments of the machine's own programs speak the page's language, and the reader stays at the same line.
await run(() => { pressAnyKeyApp.tour.exit(); pressAnyKeyApp.runtime.load('game'); pressAnyKeyApp.runtime.transport.pause(); pressAnyKeyApp.panels.show('source'); });
await wait(500);
const comments = () => page.locator('.prog .r .c').allInnerTexts();
const inEnglish = await comments(), codeOf = () => page.locator('.prog .r .m').allInnerTexts(), code = await codeOf();
assert.ok(inEnglish.some((c) => c.includes('Signal Loom.')) && !inEnglish.some((c) => /[а-яіїєґ]/i.test(c)));
const target = page.locator('.prog .r[data-k="code"]').nth(40), where = await target.locator('.at').innerText();
await target.scrollIntoViewIfNeeded(); await target.click(); await wait(300);
await run(() => pressAnyKeyApp.app.setLanguage('uk')); await wait(500);
const inUkrainian = await comments();
assert.ok(inUkrainian.length > 20 && inUkrainian.every((c) => /[а-яіїєґ]/i.test(c) || /^# (\d+ \S|[\w ,.-]{1,12})$/.test(c)), 'not in Ukrainian: ' + inUkrainian.find((c) => !/[а-яіїєґ]/i.test(c)));
assert.deepEqual(await codeOf(), code, 'the program itself is the same');
assert.equal(await page.locator('.prog .r[aria-selected="true"] .at').innerText(), where, 'still at the same line');
await page.screenshot({ path: 'shots/panels/comments-uk.png' });
await run(() => pressAnyKeyApp.app.setLanguage('en')); await wait(300);
assert.deepEqual(await comments(), inEnglish);
done('the comments of the listing in Ukrainian and back, at the same line');

assert.deepEqual(errors, []);
console.log('PANEL IN WEBKIT OK');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]); // closing can hang in this WebKit
process.exit(0);
