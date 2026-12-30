// The page's language, in a browser. It opens in the language of the reader's device: the first of the device's languages
// that the page speaks, English when it speaks none. A language button changes it. That choice is kept only while it
// differs from the device's language: pressing the device's own language hands the choice back to the device, and so does a
// device that comes to agree. A device whose language is changed is followed, also while the page is open. A link carries
// no language, and a window that remembers nothing speaks the device's language every time.
//   PAK_PAGE=<page> [PAK_ENGINE=chrome] node test/ui/lang.browser.mjs
import assert from 'node:assert/strict';
import { launch, PAGE } from '../panels/engine.mjs';
import { STR } from '../../src/strings.js';
import { TOUR_TEXT } from '../../src/tour/text.js';

const browser = await launch();
let checks = 0;
const same = (a, b, what) => { assert.deepEqual(a, b, what); checks++; };
const errors = [];

/** In the page: the language it speaks, by five signs, and what the browser keeps of a choice. */
function look() {
  let kept = 'refused';
  try { kept = localStorage.getItem('press-any-key.lang'); } catch { /* a window that remembers nothing */ }
  const heading = document.querySelector('.intro h2'), shown = heading && heading.offsetWidth > 0;
  return {
    lang: document.documentElement.lang, title: document.title, drawing: document.querySelector('#scene').getAttribute('aria-label'),
    pressed: [...document.querySelectorAll('.corner button[lang]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.lang).join(),
    heading: shown ? heading.textContent : null, kept,
  };
}
/** What a page that speaks `id` shows; `kept` is the reader's choice in the browser's storage, null when there is none. */
const speaks = (id, kept = null, card = true) => ({ lang: id, title: STR[id]['app.title'], drawing: STR[id]['canvas.label'], pressed: id, heading: card ? TOUR_TEXT[id]['tour.intro.title'] : null, kept });

/**
 * A window. With `locale` the browser itself names the device's language, as on a real device. With `tags` the test
 * names the device's languages, and can change them later with device(): they are kept beside the page's own values.
 */
async function open({ locale, tags, size = '1280x800', hash = '', before } = {}) {
  const [w, h] = size.split('x').map(Number), phone = Math.min(w, h) < 500;
  const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, ...(locale ? { locale } : {}) });
  if (tags) await context.addInitScript((first) => {
    const list = () => { try { return (localStorage.getItem('test.device') || first).split(','); } catch { return first.split(','); } };
    Object.defineProperty(Navigator.prototype, 'languages', { configurable: true, get: list });
    Object.defineProperty(Navigator.prototype, 'language', { configurable: true, get: () => list()[0] });
  }, tags.join(','));
  if (before) await context.addInitScript(before);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const go = async () => { await page.goto(PAGE + hash); await page.waitForFunction(() => window.pressAnyKeyApp?.panels); await page.waitForTimeout(250); };
  await go();
  return {
    page, go, see: () => page.evaluate(look), close: () => context.close(),
    /** The button of a language, as a reader presses it. */
    pick: async (id) => { const b = page.locator(`.corner button[lang="${id}"]`); await (phone ? b.tap() : b.click()); await page.waitForTimeout(250); },
    /** The device gets other languages; with `tell` the browser says so to the open page, as it does when the setting is changed. */
    device: async (next, tell = false) => {
      await page.evaluate(([v, t]) => { localStorage.setItem('test.device', v); if (t) dispatchEvent(new Event('languagechange')); }, [next.join(','), tell]);
      await page.waitForTimeout(250);
    },
  };
}

// ── as the browser itself names the device's language ──
for (const [locale, id] of [['uk-UA', 'uk'], ['en-US', 'en'], ['en-GB', 'en'], ['de-DE', 'en']]) {
  for (const size of ['1280x800', '390x844']) {
    const w = await open({ locale, size });
    same(await w.see(), speaks(id), `a device in ${locale}, ${size}: the page opens in "${id}" and keeps nothing`);
    await w.close();
  }
}
console.log('  ok  the device\'s language, as the browser names it');

// ── a device with several languages: the first one the page speaks ──
for (const [tags, id] of [[['uk-UA', 'en-US'], 'uk'], [['en-US', 'uk-UA'], 'en'], [['pl-PL', 'uk-UA', 'en-US'], 'uk'], [['pl-PL', 'en-GB', 'uk-UA'], 'en'], [['ru-UA', 'uk'], 'uk'], [['fr-FR', 'de-DE'], 'en']]) {
  const w = await open({ tags });
  same(await w.see(), speaks(id), `a device with ${tags.join(', ')}: "${id}"`);
  await w.close();
}
console.log('  ok  the first of the device\'s languages that the page speaks');

// ── the reader's own choice, at a desk and on a phone ──
for (const size of ['1280x800', '390x844']) {
  const w = await open({ tags: ['en-US'], size }), at = `${size}, an English device`;
  same(await w.see(), speaks('en'), `${at}: English, nothing kept`);
  await w.pick('uk');
  same(await w.see(), speaks('uk', 'uk'), `${at}: the reader presses UK: Ukrainian, and the choice is kept`);
  await w.go();
  same(await w.see(), speaks('uk', 'uk'), `${at}: on the next visit the choice wins over the device`);
  await w.pick('en');
  same(await w.see(), speaks('en'), `${at}: the reader presses EN, the device's own language: English, and nothing is kept any more`);
  await w.go();
  same(await w.see(), speaks('en'), `${at}: the next visit is English by the device`);
  // The device comes to agree with a choice, and later changes again.
  await w.pick('uk');
  await w.device(['uk-UA', 'en-US']);
  await w.go();
  same(await w.see(), speaks('uk'), `${at} that became Ukrainian: Ukrainian, and the choice, now the device's own, is dropped`);
  await w.device(['en-US']);
  await w.go();
  same(await w.see(), speaks('en'), `${at} again: the page follows the device, no old choice holds it`);
  await w.close();
}
console.log('  ok  a choice is kept only while it differs from the device\'s language');

// ── the device's language is changed while the page is open ──
{
  const w = await open({ tags: ['en-US'] });
  await w.device(['uk-UA', 'en-US'], true);
  same(await w.see(), speaks('uk'), 'the device becomes Ukrainian while the page is open: the page follows, nothing kept');
  await w.device(['en-US'], true);
  same(await w.see(), speaks('en'), 'and English again: followed again');
  await w.pick('uk');
  await w.device(['de-DE', 'en-US'], true);
  same(await w.see(), speaks('uk', 'uk'), 'the reader chose Ukrainian; the device changes to German and English: the choice stays');
  await w.device(['uk-UA'], true);
  same(await w.see(), speaks('uk'), 'the device becomes Ukrainian: still Ukrainian, and the choice is dropped');
  await w.device(['en-US'], true);
  same(await w.see(), speaks('en'), 'the device becomes English: followed, as nothing is chosen any more');
  // The opening card is gone: every word of the page follows all the same.
  await w.page.keyboard.press('g', { delay: 60 });
  await w.page.locator('.intro .go .solid').waitFor();
  await w.page.locator('.intro .go .btn:not(.solid)').click();
  await w.page.waitForTimeout(900);
  await w.device(['uk-UA'], true);
  same(await w.see(), speaks('uk', null, false), 'past the opening card too');
  await w.close();
}
console.log('  ok  a change of the device\'s language while the page is open');

// ── what an earlier visit left in the browser ──
for (const [kept, tags, id, then, why] of [
  ['en', ['uk-UA'], 'en', 'en', 'a choice of English on a Ukrainian device is a choice: kept'],
  ['uk', ['en-US'], 'uk', 'uk', 'a choice of Ukrainian on an English device is a choice: kept'],
  ['uk', ['uk-UA'], 'uk', null, 'a kept language that is the device\'s own is no choice: dropped'],
  ['xx', ['uk-UA'], 'uk', null, 'a kept value that is no language of the page: the device\'s language, and the value is dropped'],
  ['', ['uk-UA'], 'uk', null, 'an empty kept value: the device\'s language'],
]) {
  const w = await open({ tags, before: `if (!sessionStorage.getItem('test.once')) { sessionStorage.setItem('test.once', '1'); localStorage.setItem('press-any-key.lang', ${JSON.stringify(kept)}); }` });
  same(await w.see(), speaks(id, then), `kept "${kept}", device ${tags.join()}: ${why}`);
  await w.close();
}
console.log('  ok  what an earlier visit kept');

// ── a link carries no language: it opens in the language of the one who opens it ──
for (const [locale, id] of [['uk-UA', 'uk'], ['en-US', 'en']]) {
  const w = await open({ locale, hash: '#1460.4,1379.5,17' });
  const s = await w.see();
  same([s.lang, s.title, s.pressed, s.kept], [id, STR[id]['app.title'], id, null], `a link to a place, opened on a device in ${locale}: "${id}"`);
  await w.close();
}
console.log('  ok  a link opens in the language of the one who opens it');

// ── a window that remembers nothing ──
{
  const w = await open({ locale: 'uk-UA', before: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('refused'); } }); } });
  same(await w.see(), speaks('uk', 'refused'), 'nothing remembered: the device\'s language');
  await w.pick('en');
  same(await w.see(), speaks('en', 'refused'), 'nothing remembered: a pressed language holds for as long as the page is open');
  await w.go();
  same(await w.see(), speaks('uk', 'refused'), 'nothing remembered: the next visit speaks the device\'s language again');
  await w.close();
}
console.log('  ok  a window that remembers nothing');

same(errors, [], 'nothing failed on any page');
await browser.close();
console.log(`the page's language in a browser: ${checks} checks, 0 failures (${process.env.PAK_ENGINE === 'chrome' ? 'Chrome' : 'WebKit'})`);
