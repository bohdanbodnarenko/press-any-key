// A program that already runs is chosen again, from the shell's menu and from the panel: it starts from its beginning,
// its card with the keys comes back, and nothing on the page fails. PAK_PAGE=<page> node test/panels/again.browser.mjs [WxH] [en|uk]
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';

const sizes = process.argv[2] ? [process.argv[2]] : ['1440x900', '390x844'], lang = process.argv[3] || 'en';
const browser = await launch();
for (const size of sizes) {
  const [w, h] = size.split('x').map(Number), phone = w < 700, errors = [];
  const page = await (await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone })).newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(e.message));
  const wait = (ms) => page.waitForTimeout(ms), run = (f, a) => page.evaluate(f, a), press = (l) => (phone ? l.tap() : l.click());
  await page.goto(PAGE); await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
  await run((l) => pressAnyKeyApp.app.setLanguage(l), lang);
  await page.keyboard.press('g'); await wait(500); await page.keyboard.press('Escape'); await wait(500);
  const card = page.locator('.pad.panel'), now = () => run(() => ({ name: pressAnyKeyApp.runtime.program.name, cycle: pressAnyKeyApp.runtime.transport.status().cycle, playing: pressAnyKeyApp.runtime.transport.playing, focus: document.activeElement.id }));
  const ways = {
    // "Play something", or the corner's menu where that button is not in sight.
    menu: async () => {
      const own = page.locator('button.programs');
      await press(await own.isVisible() ? own : page.locator('.corner button[aria-haspopup="menu"]').last()); await wait(250);
      await press(page.locator('[role^="menuitem"]:visible').first());
    },
    panel: async () => { await run(() => pressAnyKeyApp.panels.show('programs')); await wait(250); await press(page.locator('.prog .tile[data-id="game"]')); },
  };
  for (const first of ['menu', 'panel']) for (const second of ['menu', 'panel']) {
    await run(() => pressAnyKeyApp.runtime.load('boot')); await wait(900);
    await ways[first](); await wait(1300);
    assert.ok(await card.isVisible(), `${size}: the game from the ${first} has its card`);
    await press(card.locator('header button')); await wait(400);
    assert.ok(!await card.isVisible(), 'the card closes');
    const before = await now();
    await ways[second](); await wait(700);
    const after = await now();
    assert.deepEqual(errors, [], `${size}: from the ${first}, then again from the ${second}`);
    assert.ok(await card.isVisible(), `${size}: chosen again from the ${second}, its card is back`);
    assert.ok(after.name === 'game' && after.playing && after.cycle < before.cycle, `${size}: it starts again: ${JSON.stringify([before, after])}`);
    assert.equal(after.focus, 'scene', 'the next key is the game\u2019s');
    // It can be played by the card's own keys. The registers hold: goal, moves left, tape, card.
    const game = () => run(() => { const x = pressAnyKeyApp.runtime.emu.x; return [x[21], x[22], x[19] & 15, x[26]].join(); });
    await wait(900); const fresh = await game();
    await press(card.locator('.rows button[data-code="100"]')); await wait(500);
    assert.notEqual(await game(), fresh, 'D plays a move');
  }
  // While the card is open: chosen again, it starts again.
  const before = await now(); await ways.panel(); await wait(400);
  assert.ok((await now()).cycle < before.cycle && await card.isVisible()); assert.deepEqual(errors, []);
  console.log(`ok  ${size}: the game chosen again from the menu and from the panel starts again, with its card, and can be played`);
  await page.context().close();
}
console.log('AGAIN OK');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
