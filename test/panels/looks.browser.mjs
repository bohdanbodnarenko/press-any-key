// The three tabs and the game at three sizes in two languages: a picture of each in shots/panels/r6/, and a search
// for what a longer language breaks: words cut off, a button's text on two lines, a panel that scrolls sideways.
//   PAK_PAGE=<page> node test/panels/looks.browser.mjs [WxH] [en|uk]      without arguments: all six
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { launch, PAGE } from './engine.mjs';
import { PANEL_TEXT } from '../../src/panels/text.js';

mkdirSync('shots/panels/r6', { recursive: true });
const sizes = process.argv[2] ? [process.argv[2]] : ['1440x900', '1024x768', '390x844'], langs = process.argv[3] ? [process.argv[3]] : ['en', 'uk'];
const browser = await launch(), faults = [], errors = [];
const search = () => {
  const out = [], root = document.querySelector('.prog'), box = root.getBoundingClientRect();
  const seen = (e) => { const b = e.getBoundingClientRect(), s = getComputedStyle(e); return b.width > 2 && b.height > 2 && s.visibility !== 'hidden' && s.clipPath === 'none'; };
  const name = (e) => `${e.tagName.toLowerCase()}.${e.className} "${(e.innerText || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 50)}"`;
  if (seen(root)) for (const e of root.querySelectorAll('*')) {
    if (!seen(e) || e.closest('.sheet')) continue;
    const s = getComputedStyle(e), own = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (s.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1 && e.tagName !== 'INPUT') out.push(`${s.overflowX === 'hidden' ? 'cut' : 'scrolls sideways'} by ${e.scrollWidth - e.clientWidth}: ${name(e)}`);
    if (own && s.overflowY === 'hidden' && e.scrollHeight > e.clientHeight + 2) out.push(`cut below by ${e.scrollHeight - e.clientHeight}: ${name(e)}`);
    if (s.overflowY === 'auto' && e.scrollHeight > e.clientHeight + 1) out.push(`scrolls down by ${e.scrollHeight - e.clientHeight}: ${name(e)}`);
    const b = e.getBoundingClientRect();
    if (own && (b.right > box.right + 1 || b.left < box.left - 1) && !e.closest('.examples')) out.push(`outside the panel: ${name(e)}`);
    if (own && parseFloat(s.fontSize) < 12) out.push(`${s.fontSize}: ${name(e)}`);
  }
  for (const e of document.querySelectorAll('.prog button, .play button, .corner button')) {
    if (!seen(e) || e.matches('.tile, .step') || e.closest('.became, .doing ol, .explain')) continue;
    const r = document.createRange(); r.selectNodeContents(e);
    const ends = [...r.getClientRects()].filter((c) => c.width > 1).map((c) => c.bottom); // two fonts on one line end a few pixels apart
    if (Math.max(...ends) - Math.min(...ends) > 10 && e.innerText.trim() && !e.querySelector('svg')) out.push(`more than one line: ${name(e)}`);
  }
  if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
  const lines = root.querySelector('.lines'); // the listing begins and ends with a whole line
  if (seen(lines)) {
    const b = lines.getBoundingClientRect();
    for (const r of lines.querySelectorAll('.r')) { const c = r.getBoundingClientRect(), inside = Math.min(c.bottom, b.bottom) - Math.max(c.top, b.top); if (inside > 1 && inside < c.height - 1) out.push(`a line cut to ${Math.round(inside)} of ${Math.round(c.height)} px: ${name(r)}`); }
  }
  return out;
};
for (const size of sizes) for (const lang of langs) {
  const [w, h] = size.split('x').map(Number), phone = w < 700, T = PANEL_TEXT[lang];
  const page = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1 })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const wait = (ms) => page.waitForTimeout(ms), run = (f, a) => page.evaluate(f, a), press = (sel) => (phone ? page.locator(sel).tap() : page.locator(sel).click());
  const look = async (name) => {
    await page.screenshot({ path: `shots/panels/r6/${w}-${lang}-${name}.png` });
    for (const f of await run(search)) faults.push(`${size} ${lang} ${name}: ${f}`);
  };
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
  await run((l) => pressAnyKeyApp.app.setLanguage(l), lang);
  await page.keyboard.press('g'); await wait(700);
  await run(() => pressAnyKeyApp.panels.show('programs')); await wait(1800); await look('1programs');
  await run(() => pressAnyKeyApp.panels.show('source')); await wait(700); await look('2inside');
  if (phone) { await run(() => pressAnyKeyApp.panels.show('fields')); await wait(700); await look('2fields'); } // the names of the fields, one part at a time on a phone
  await run(() => pressAnyKeyApp.panels.show('editor')); await wait(700); await look('3write');
  await press('.prog .run'); await wait(900); await look('4running');
  assert.ok(await page.locator('.prog .send').isVisible() && (await page.locator('.prog .send').innerText()) === T['prog.send'], size + ' ' + lang + ': after a run the program can be sent');
  await run(() => pressAnyKeyApp.panels.show('programs')); await page.locator('.prog .tile[data-id="game"]').click(); await wait(1500);
  await look('5game');
  await page.context().close();
}
console.log(faults.join('\n') || 'nothing found');
assert.deepEqual(errors, []);
console.log(`LOOKS DONE: ${faults.length} to look at`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
