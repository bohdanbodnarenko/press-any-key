// A program inside a link, from the button to the friend's page: PAK_PAGE=<page> node test/panels/send.browser.mjs [WxH] [en|uk]
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { STR } from '../../src/strings.js';
import { EXAMPLES, example } from '../../src/panels/source.js';
import { pack, unpack, LINK_BYTES } from '../../src/panels/send.js';

// Text in, the same text out; every example fits.
for (const lang of ['en', 'uk']) for (const l of Object.keys(EXAMPLES)) for (const id of EXAMPLES[l]) {
  const source = example(l, id, (k) => PANEL_TEXT[lang][k]), { packed, bytes } = pack(l, source);
  assert.ok(packed, `${lang} ${id}: ${bytes} bytes`);
  assert.match(packed, /^[\w-]+$/); assert.deepEqual(unpack(packed), { language: l, source });
}
assert.equal(pack('lantern', 'x'.repeat(LINK_BYTES + 1)).packed, null);
for (const bad of ['', 'w', 'x123', 'w!!!', 'w' + 'A'.repeat(9999), 'w_w']) assert.equal(unpack(bad), null, bad);

const [w, h] = (process.argv[2] || '1440x900').split('x').map(Number), lang = process.argv[3] || 'en', T = { ...STR[lang], ...PANEL_TEXT[lang] }, phone = w < 700;
const browser = await launch(), errors = [];
const done = (s) => console.log('ok  ' + s);
const fresh = async (hash = '', clip = true) => {
  const page = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 2 : 1, locale: lang === 'uk' ? 'uk-UA' : 'en-US' })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((ok) => { window.copied = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { if (!ok) throw new Error('no'); window.copied = s; } } }); if (!ok) { const d = document.execCommand.bind(document); document.execCommand = (c, ...a) => (c === 'copy' ? false : d(c, ...a)); } }, clip);
  // Every frame of the page, so that a slow computer cannot make the test miss the pause.
  await page.addInitScript(() => { window.frames5 = []; const look = () => { const r = window.pressAnyKeyApp?.runtime; if (r && r.program.name === 'own') frames5.push([performance.now(), r.transport.playing, r.emu.cyc, r.emu.vram.some(Boolean)]); requestAnimationFrame(look); }; requestAnimationFrame(look); });
  await page.goto(PAGE + hash);
  await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
  return page;
};
const shot = (p, n) => p.screenshot({ path: `shots/panels/r5-send-${w}-${lang}-${n}.png` });
const press = async (p, sel) => { await (phone ? p.locator(sel).tap() : p.locator(sel).click()); await p.waitForTimeout(150); };
const type = async (p, text) => { await p.evaluate((s) => { const f = document.querySelector('.prog textarea'); f.focus(); f.select(); document.execCommand('insertText', false, s); f.blur(); }, text); await p.waitForTimeout(500); };
const screen = (p) => p.evaluate(() => [...pressAnyKeyApp.runtime.emu.vram]);
/** Does the card lie over the machine's own letters, or over the opening card? The page is asked where they are. */
const over = (p) => p.evaluate(() => {
  const { app, runtime } = pressAnyKeyApp, c = document.querySelector('.came').getBoundingClientRect(), out = [];
  const b = runtime.netlist.blockList.find((x) => x.id === 'vram'), cells = runtime.netlist.arrays.find((a) => a.x >= b.x && a.x < b.x + b.w && a.y >= b.y && a.y < b.y + b.h && a.cols === 128) || { x: b.x, y: b.y, cols: 1, cw: b.w, ch: b.h, qNet: [0] };
  const rows = Math.ceil(cells.qNet.length / cells.cols), at = (x, y) => app.camera.worldToScreen(x, y), z = at(cells.x + cells.cols * cells.cw, cells.y + rows * cells.ch), a = at(cells.x, cells.y);
  const hit = (l, t, r, d) => c.left < r && c.right > l && c.top < d && c.bottom > t;
  if (hit(a.x, a.y, z.x, z.y)) out.push(`the screen ${[a.x, a.y, z.x, z.y].map(Math.round)}, the card ${[c.left, c.top, c.right, c.bottom].map(Math.round)}`);
  const i = document.querySelector('.intro').getBoundingClientRect();
  if (i.width && hit(i.left, i.top, i.right, i.bottom)) out.push('the opening card');
  return out;
});
const seen = (p, sel) => p.locator(sel).isVisible();

// The sender.
const NAME = 'let line = 0;\nwhile (line < 8) {\n  say(line, line, "OLENA");\n  line = line + 1;\n}';
const me = await fresh();
await me.keyboard.press('g'); await me.waitForTimeout(600);
await me.evaluate((l) => { pressAnyKeyApp.app.setLanguage(l); pressAnyKeyApp.panels.show('editor'); }, lang);
await type(me, NAME);
assert.ok(!await seen(me, '.prog .send'), 'only what has been run is sent');
await press(me, '.prog .run'); await me.waitForTimeout(500);
assert.ok(await seen(me, '.prog .send'));
await shot(me, '1offer');
await me.waitForFunction(() => pressAnyKeyApp.runtime.emu.cyc > 60000);
const drawn = await screen(me);
await press(me, '.prog .send');
const link = await me.evaluate(() => window.copied);
assert.ok(link.startsWith(PAGE + '#;p=own;w=w'), link);
const said = await me.locator('.prog .check').innerText();
assert.ok(said.includes(T['send.copied']) && said.includes(T['send.local']), said);
await shot(me, '2copied');
await type(me, NAME.replace('OLENA', 'IVAN'));
assert.ok(!await seen(me, '.prog .send'), 'changed text is not the program that ran');
await type(me, '// ' + 'long '.repeat(400) + '\n' + NAME);
await press(me, '.prog .run'); await me.waitForTimeout(300);
await press(me, '.prog .send');
assert.ok((await me.locator('.prog .check').innerText()).startsWith(T['prog.send.long'].split('{')[0]));
await me.context().close();
done(`a link of ${link.length - PAGE.length} characters after the address; a long program is told so`);

const shy = await fresh('', false);
await shy.keyboard.press('g'); await shy.waitForTimeout(600);
await shy.evaluate((l) => { pressAnyKeyApp.app.setLanguage(l); pressAnyKeyApp.panels.show('editor'); }, lang);
await type(shy, NAME); await press(shy, '.prog .run'); await shy.waitForTimeout(300); await press(shy, '.prog .send');
assert.equal(await shy.locator('.prog .link').inputValue(), link, 'without a clipboard the link stands there to be copied by hand');
assert.ok(await shy.evaluate(() => document.querySelector('.prog .check').clientWidth > 0.8 * document.querySelector('.prog .foot').clientWidth), 'the words have a line of their own');
assert.ok((await shy.locator('.prog .check').innerText()).trim().endsWith(T['send.copy']), 'the words that ask for the copying stand next to the link');
await shot(shy, '3byhand');
await shy.context().close();
done('without a clipboard: the link in a field');

// The friend.
const hash = link.slice(PAGE.length), friend = await fresh(hash);
await friend.evaluate((l) => pressAnyKeyApp.app.setLanguage(l), lang);
await friend.waitForFunction(() => pressAnyKeyApp.runtime.emu.cyc > 9000, null, { polling: 10 });
const half = await screen(friend); assert.ok(half.some(Boolean) && half.join() !== drawn.join(), 'it is being drawn');
await shot(friend, '4half');
await friend.waitForFunction(() => pressAnyKeyApp.runtime.emu.cyc > 60000);
assert.deepEqual(await screen(friend), drawn, 'the same picture');
const still = await friend.evaluate(() => frames5.filter((f) => !f[1]));
assert.ok(still.length > 1 && still.every((f) => f[2] === 0 && !f[3]), 'it waits at its first instruction, the screen empty: ' + JSON.stringify(still.slice(0, 5)));
const rest = still[still.length - 1][0] - still[0][0];
assert.ok(rest > 600 && rest < 2500, `the view has time to come to the screen: ${rest.toFixed(0)} ms`);
assert.equal(await friend.locator('.came p').innerText(), T['prog.came']);
assert.ok(!await seen(friend, '.intro'), 'the opening card is away');
await shot(friend, '5done');
assert.deepEqual(await over(friend), [], 'the card covers nothing');
assert.ok((await friend.evaluate(() => location.hash)).includes(hash.slice(1)), 'the address still holds it: ' + await friend.evaluate(() => location.hash.slice(0, 60)));
assert.deepEqual(await friend.evaluate(() => Object.keys(localStorage).filter((k) => /source|mine/.test(k))), [], 'nothing stored');
await press(friend, '.came div button:nth-of-type(2)'); await friend.waitForTimeout(500);
assert.equal(await friend.locator('.prog textarea').inputValue(), NAME);
assert.equal(await friend.locator('.prog .edit > .go').textContent().then((s) => s.replace(/\u00a0/g, ' ')), T['prog.edit.about.sent']);
await shot(friend, '6read');
await friend.context().close();
const other = await fresh(hash); await other.waitForTimeout(1500);
await press(other, '.came div button:nth-of-type(1)'); await other.waitForTimeout(700);
assert.deepEqual(await other.evaluate(() => [pressAnyKeyApp.runtime.program.name, pressAnyKeyApp.runtime.transport.playing, document.querySelector('.came').hidden, /w=/.test(location.hash)]), ['boot', true, true, false]);
assert.ok(await seen(other, '.intro'), 'the opening card asks for a key again');
await shot(other, '7again');
await other.keyboard.press('h'); await other.waitForTimeout(700);
assert.equal(await other.evaluate(() => pressAnyKeyApp.runtime.keySnapshot?.code), 104, 'the next key is theirs');
await shot(other, '7usual');
await other.context().close();
done('the friend sees it drawn from the first instruction, reads it, or goes on with a key of their own');

// A friend who has a text of their own here loses nothing, and a broken link is refused.
const has = await fresh();
await has.keyboard.press('g'); await has.waitForTimeout(500);
await has.evaluate((l) => { pressAnyKeyApp.app.setLanguage(l); pressAnyKeyApp.panels.show('editor'); }, lang);
await type(has, 'say(1, 1, "MINE");');
await has.goto('about:blank'); await has.goto(PAGE + hash);
await has.waitForFunction(() => window.pressAnyKeyApp?.panels?.received());
await has.waitForTimeout(1300);
await press(has, '.came div button:nth-of-type(2)'); await has.waitForTimeout(400);
await press(has, '.prog .tools .back');
assert.equal(await has.locator('.prog textarea').inputValue(), 'say(1, 1, "MINE");');
await has.context().close();
const whole = pack('lantern', 'say(1, 1, "HI");').packed;
for (const [bad, says] of [[pack('lantern', 'say(1, 1, "HI)').packed, 'not'], [whole.slice(0, -3), 'cut'], [whole.slice(0, 3), 'cut'], ['x123', 'not']]) {
  const p = await fresh('#;p=own;w=' + bad); await p.evaluate((l) => pressAnyKeyApp.app.setLanguage(l), lang); await p.waitForTimeout(400);
  assert.equal(await p.locator('.came p').innerText(), T['prog.came.' + says]);
  assert.equal(await p.evaluate(() => pressAnyKeyApp.runtime.program.name), 'boot');
  await shot(p, '8refused');
assert.deepEqual(await over(p), [], 'nor when it refuses');
  await press(p, '.came header button');
  assert.ok(!await seen(p, '.came'));
  await p.context().close();
}
done('the friend\'s own text is kept; a program that does not compile is refused in one line, a link without its end is called incomplete');
assert.deepEqual(errors, []);
console.log(`SEND OK ${w}x${h} ${lang}`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
