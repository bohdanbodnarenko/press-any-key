// The panel by keyboard alone: every control can be reached, shows its ring and has a name; Tab leaves the text field;
// Escape closes the panel and gives the focus back; keys pressed on a control do not reach the machine.
//   PAK_PAGE=<page> [PAK_ENGINE=chrome] node test/panels/keys.browser.mjs [WxH] [en|uk]
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';
import { PANEL_TEXT } from '../../src/panels/text.js';

const [w, h] = (process.argv[2] || '1440x900').split('x').map(Number), lang = process.argv[3] || 'en', T = PANEL_TEXT[lang];
const browser = await launch(), page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage(), errors = [], faults = [];
page.on('pageerror', (e) => errors.push(e.message));
const run = (f, a) => page.evaluate(f, a), wait = (ms) => page.waitForTimeout(ms), done = (s) => console.log('ok  ' + s);
const press = async (key, ms = 60) => { await page.keyboard.press(key); await wait(ms); };
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
await run((l) => pressAnyKeyApp.app.setLanguage(l), lang);
await press('g', 700); await press('Escape', 300);

/** The focused thing, as a reader meets it. */
const here = () => run(() => {
  const e = document.activeElement, b = e.getBoundingClientRect(), s = getComputedStyle(e);
  const by = (e.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)?.textContent || '').join(' ').trim();
  const name = (e.getAttribute('aria-label') || by || (e.labels && e.labels[0]?.textContent) || (e.matches('textarea, input') ? '' : e.innerText) || '').trim().replace(/\s+/g, ' ');
  if (!e.dataset.t) e.dataset.t = String((window.count5 = (window.count5 || 0) + 1));
  // What lies over its middle must be itself.
  const row = e.closest('.prog .tools'), clear = !row || row.scrollWidth <= row.clientWidth || b.right <= row.getBoundingClientRect().right - 31; // not under the faded edge
  const top = document.elementFromPoint(b.x + b.width / 2, b.y + Math.min(b.height / 2, 12));
  return { id: e.dataset.t, tag: e.localName, cls: e.className, name, inside: !!e.closest('.prog'), field: e.matches('textarea'),
    ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 1 && s.outlineColor !== 'rgba(0, 0, 0, 0)' || !!e.matches('.sheet textarea'),
    seen: b.width > 1 && b.height > 1 && b.x >= -1 && b.right <= innerWidth + 1 && b.y >= -1 && b.bottom <= innerHeight + 1 && (e === top || e.contains(top)) && clear };
});
/** Every control of the panel one could use now. */
const controls = () => run(() => [...document.querySelectorAll('.prog :is(button, textarea, input, [tabindex])')].filter((e) => { const b = e.getBoundingClientRect(), s = getComputedStyle(e); return b.width > 1 && b.height > 1 && s.visibility !== 'hidden' && !e.disabled && !e.hidden; })
  .map((e) => { if (!e.dataset.t) e.dataset.t = String((window.count5 = (window.count5 || 0) + 1)); return [e.dataset.t, `${e.localName}.${e.className} "${(e.getAttribute('aria-label') || e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`]; }));
const opener = page.locator('.corner .extra button').first();

// The way in: Tab until the Program button, Enter.
let steps = 0;
while (!(await opener.evaluate((e) => e === document.activeElement)) && steps++ < 40) await press('Tab', 30);
assert.ok(steps < 40, 'the Program button is reached with Tab');
const keyBefore = await run(() => pressAnyKeyApp.runtime.keySnapshot);
await press('Enter', 600);
assert.ok(await page.locator('.prog').isVisible());
const openTab = () => run(() => { const e = document.activeElement; return e.matches('.prog [role="tab"][aria-selected="true"]') ? e.id : ''; });
assert.equal(await openTab(), 'prog-tab-programs', 'Enter on the button opens the panel with the focus on its first tab');
await press('Escape', 400);
assert.ok(!await page.locator('.prog').isVisible() && await opener.evaluate((e) => e === document.activeElement), 'Escape closes it; the focus is on the button again');
await press(' ', 600);
assert.equal(await openTab(), 'prog-tab-programs', 'Space does the same');
await press('ArrowRight', 200);
assert.equal(await openTab(), 'prog-tab-watch');
await page.locator('.prog .shut').focus(); await press('Enter', 400);
await press('Enter', 600);
assert.equal(await openTab(), 'prog-tab-watch', 'opened again as it was left, the focus on the open tab');
// With a click the focus is not moved into the panel.
await page.locator('.prog .shut').click(); await wait(300); await opener.click(); await wait(500);
assert.equal(await openTab(), '');
done(`the Program button after ${steps} times Tab; Enter and Space open the panel with the focus on its open tab, Escape and the cross bring it back`);

for (const [tab, make] of [['programs'], ['source'], ['editor'], ['editor', 'ran']]) {
  await run((x) => pressAnyKeyApp.panels.show(x), tab); await wait(300);
  if (make) { await page.locator('.prog textarea').focus(); await press('Escape'); assert.match((await here()).cls, /run/); await press('Enter', 700); }
  await run(() => pressAnyKeyApp.runtime.transport.pause());
  await wait(100);
  await opener.focus();
  const want = new Map(await controls()), met = new Map(), path = [];
  for (let i = 0; i < 80; i++) {
    await press('Tab', 25);
    let at = await here();
    if (!at.inside) { if (met.size) break; continue; }
    const groups = [];
    // Inside a group one goes on with the arrows.
    for (let k = 0; k < 40; k++) {
      if (!met.has(at.id)) {
        met.set(at.id, at);
        if (!at.name) faults.push(`${tab}: no name: ${at.tag}.${at.cls}`);
        if (!at.ring) faults.push(`${tab}: no ring: ${at.tag}.${at.cls} ${at.name.slice(0, 30)}`);
        if (!at.seen) faults.push(`${tab}: out of sight or covered: ${at.tag}.${at.cls} ${at.name.slice(0, 30)}`);
      } else if (k) break;
      if (at.field || /lines/.test(at.cls)) break;
      const was = at.id;
      if (/\btab\b/.test(await run(() => document.activeElement.getAttribute('role') || ''))) { groups.push('tabs'); break; } // moving in the tabs turns the page
      await press('ArrowDown', 15);
      at = await here();
      if (!at.inside || at.id === was) break;
    }
    if (path.length > 60) break;
    path.push(at.name.slice(0, 18) || at.cls);
  }
  const missed = [...want].filter(([id]) => !met.has(id)).map(([, name]) => name).filter((n) => !/role="tab"/.test(n));
  console.log(`    ${tab}${make ? ' after Run' : ''}: ${met.size} of ${want.size} controls met; not met: ${missed.join('; ') || 'none'}`);
}
// The three tabs are one stop; the arrows go from one to the next and turn the page.
await run(() => pressAnyKeyApp.panels.show('programs')); await page.locator('.prog [role="tab"][aria-selected="true"]').focus();
const turned = [];
for (let i = 0; i < 3; i++) { turned.push((await here()).name); assert.ok((await here()).ring); await press('ArrowRight', 150); }
assert.deepEqual(turned, ['programs', 'watch', 'write'].map((x) => T['prog.tab.' + x]));
done('the arrows walk the tabs: ' + turned.join(', '));
// The field does not hold Tab.
await run(() => pressAnyKeyApp.panels.show('editor')); await wait(200);
const field = page.locator('.prog textarea'), text = await field.inputValue();
await field.focus(); await press('Tab');
assert.ok(!(await here()).field && (await field.inputValue()) === text, 'Tab leaves the field and types nothing');
await field.focus(); await press('Shift+Tab');
assert.ok(!(await here()).field && (await field.inputValue()) === text);
await field.focus(); await press('Escape');
assert.match((await here()).cls, /run/, 'Escape goes to Run');
done('Tab and Shift+Tab leave the text field, Escape goes to Run');
await press('Escape', 400);
assert.ok(!await page.locator('.prog').isVisible(), 'the second Escape closes the panel');
const back = await opener.evaluate((e) => e === document.activeElement);
if (!back) faults.push('Escape closes the panel, but the focus is on ' + JSON.stringify(await here()));
else done('a second Escape closes the panel; the focus is on the Program button');
// By its own button too.
await opener.focus(); await press('Enter', 400);
await page.locator('.prog .shut').focus(); await press('Enter', 400);
if (!await opener.evaluate((e) => e === document.activeElement)) faults.push('the close button leaves the focus on ' + JSON.stringify(await here()));

// The game: Enter and Space on a control of the page belong to the control, not to the machine.
await run(() => pressAnyKeyApp.panels.show('programs')); await page.locator('.prog .tile[data-id="game"]').focus();
await press('Enter', 1500);
assert.equal(await run(() => pressAnyKeyApp.runtime.program.name), 'game');
await run(() => pressAnyKeyApp.runtime.transport.play());
const game = () => run(() => { const x = pressAnyKeyApp.runtime.emu.x; return [x[21], x[22], x[19] & 15, x[26]].join(); }); // goal, moves left, tape, card
const fresh = await game();
await opener.focus(); await press('Enter', 500); // opens the panel
await press('Tab', 30); await press('Tab', 300);
assert.equal(await game(), fresh, 'opening the panel and walking through it plays no move and deals no card');
await page.locator('.prog .shut').focus(); await press(' ', 500);
assert.equal(await game(), fresh, 'Space on a control is not a key of the game');
assert.ok(!await page.locator('.prog').isVisible());
await run(() => document.getElementById('scene').focus()); await press('d', 500);
assert.notEqual(await game(), fresh, 'D on the drawing is a move');
done('in the game, Enter and Space on the panel’s controls play nothing; D does');
console.log(faults.map((f) => 'FAULT ' + f).join('\n') || 'no faults');
assert.deepEqual(errors, []);
console.log(`KEYS ${faults.length ? 'WITH FAULTS' : 'OK'} ${w}x${h} ${lang}`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(faults.length ? 1 : 0);
