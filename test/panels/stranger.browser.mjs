// A stranger at the editor: from a fresh page to one's own word on the machine's screen, doing only what the page says.
//   PAK_PAGE=<page> [PAK_ENGINE=chrome] node test/panels/stranger.browser.mjs [WxH] [en|uk]
// It measures the way, not a person: how many presses, what is written at each step, what a likely slip is answered with.
import { mkdirSync } from 'node:fs';
import { launch, PAGE } from './engine.mjs';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { STR } from '../../src/strings.js';


const [w, h] = (process.argv[2] || '1440x900').split('x').map(Number), lang = process.argv[3] || 'en', phone = w < 700, T = PANEL_TEXT[lang];
mkdirSync('shots/panels/r6/stranger', { recursive: true });
const browser = await launch(), page = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1, locale: lang === 'uk' ? 'uk-UA' : 'en-US' })).newPage();
page.setDefaultTimeout(6000);
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const wait = (ms) => page.waitForTimeout(ms), run = (f, a) => page.evaluate(f, a), press = (l) => (phone ? l.tap() : l.click());
let n = 0;
const look = async (name) => { await page.screenshot({ path: `shots/panels/r6/stranger/${w}-${lang}-${++n}-${name}.png` }); };
const said = () => run(() => [...document.querySelectorAll('.prog :is(.go, .doing p, .check, .wrong)')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2 && getComputedStyle(e).visibility !== 'hidden'; }).map((e) => `${e.className || 'doing'}: ${e.innerText.trim()}`).filter((s) => !/: $/.test(s)));
/** The screen's letters as a picture of 128 x 64 dots, for the eye. */
const lit = () => run(() => [...pressAnyKeyApp.runtime.gm.vram].filter(Boolean).length + ' lit bytes, mode ' + pressAnyKeyApp.runtime.mode);

await page.goto(PAGE); await page.waitForFunction(() => window.pressAnyKeyApp?.panels); await wait(1500);
if (lang === 'uk') await run(() => pressAnyKeyApp.app.setLanguage('uk'));
await look('arrival');
if (phone) await page.locator('button:text-is("a"):visible').first().tap(); else await page.keyboard.press('g');
await wait(2500); await look('after-first-key');
console.log('buttons in sight:', JSON.stringify(await run(() => [...document.querySelectorAll('button')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 2 && b.height > 2 && b.x >= 0 && b.right <= innerWidth && b.y >= 0 && b.bottom <= innerHeight && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); }).map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40)))));
await press(page.getByRole('button', { name: STR[lang]['tour.leave'], exact: true })); await wait(1500); await look('on-my-own');
const t0 = Date.now();
await press(page.getByRole('button', { name: T['prog.open'], exact: true }).first()); await wait(500); await look('panel');
console.log('panel opens on:', await run(() => document.querySelector('.prog [role="tab"][aria-selected="true"]').innerText));
await press(page.getByRole('tab', { name: T['prog.tab.write'] })); await wait(700); await look('write');
console.log('it says:', JSON.stringify(await said()));
const word = page.locator('.prog .sheet .here'), spot = await word.boundingBox(), field = page.locator('.prog textarea');
const picked = () => run(() => { const f = document.querySelector('.prog textarea'); return { focus: document.activeElement === f, marked: f.value.slice(f.selectionStart, f.selectionEnd) }; });
console.log('the word is marked for typing over at once:', JSON.stringify(await picked()));
/** What people do to change a word: press on it, twice with a mouse; then type. */
const change = async (text, how) => {
  await press(page.getByRole('radio', { name: T['prog.edit.lantern'], exact: true }));
  await press(page.locator('.prog .tools .chip', { hasText: T['prog.edit.example.word'] }).first()); await wait(400);
  const at = [spot.x + spot.width / 2, spot.y + spot.height / 2];
  if (how === 'at once') { /* it is marked already */ } else if (phone) await page.touchscreen.tap(...at); else if (how === 'twice') await page.mouse.dblclick(...at); else await page.mouse.click(...at);
  await wait(350);
  const p = await picked();
  await page.keyboard.type(text); await wait(700);
  return { how, before: p, line3: (await field.inputValue()).split('\n')[2] };
};
for (const [text, how] of [['ANNA', 'twice'], ['ANNA', 'once'], ['Christopher', 'twice'], ['Богдан', 'twice'], ['I ♥ NY', 'twice'], ['"ANNA"', 'twice']]) {
  if (phone && how === 'once') continue;
  const r = await change(text, phone ? 'tap' : how);
  console.log(`\n${text}, ${r.how}: marked ${JSON.stringify(r.before)}; line 3 is ${r.line3}`);
  console.log('   it says:', JSON.stringify(await said()));
  await press(page.locator('.prog .run')); await wait(2600);
  console.log('   after Run:', JSON.stringify(await said()), await lit());
  await look('ran-' + n);
  await run(() => { document.activeElement.blur?.(); });
}
console.log(`\nfrom the Program button to here ${Math.round((Date.now() - t0) / 1000)} s of the test's time; page errors: ${errors.length}`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
