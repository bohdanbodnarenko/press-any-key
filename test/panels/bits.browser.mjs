// "Look inside" > Instruction: the 32 bits stand in one row at every size, each in a cell wide enough to read, inside the panel.
// (The opening card's own .bits rule once reached in: 31 spaced digits and the 32nd alone in a second row, on a desk too.)
//   PAK_PAGE=<page> node test/panels/bits.browser.mjs
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';

const browser = await launch();
try {
  for (const [w, h, touch] of [[1440, 900, false], [1024, 768, false], [768, 1024, true], [844, 390, true], [390, 844, true], [320, 568, true]]) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1, reducedMotion: 'reduce' }), page = await context.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(PAGE);
    await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
    await page.keyboard.press('g', { delay: 60 }); await page.waitForTimeout(600);
    await page.evaluate(() => { const { runtime: r, panels } = pressAnyKeyApp; r.transport.pause(); r.rewindToKey(); r.key(103); panels.show('fields'); for (let i = 0; i < 4000 && !(r.gm.pc === r.program.labels.tour_index && r.gm.atInstructionBoundary); i++) r.stepPhase(); });
    await page.waitForTimeout(500);
    const row = await page.evaluate(() => {
      const cells = [...document.querySelectorAll('.prog .bits i')].map((e) => e.getBoundingClientRect()), panel = document.querySelector('.prog').getBoundingClientRect();
      return { bits: cells.length, rows: new Set(cells.map((r) => Math.round(r.top))).size, narrowest: Math.min(...cells.map((r) => r.width)), inside: cells.every((r) => r.left >= panel.left - 0.5 && r.right <= panel.right + 0.5), text: cells.length && document.querySelector('.prog .bits').textContent.replace(/\s/g, '') };
    });
    assert.equal(row.bits, 32, `${w}x${h}`);
    assert.equal(row.rows, 1, `${w}x${h}: the bits stand in ${row.rows} rows`);
    assert.ok(row.narrowest >= 7, `${w}x${h}: a cell of ${row.narrowest} px`);
    assert.ok(row.inside, `${w}x${h}: a bit outside the panel`);
    assert.match(row.text, /^[01]{32}$/);
    assert.deepEqual(errors, []);
    console.log(`ok  ${w}x${h}: 32 bits in one row, cells of ${Math.round(row.narrowest * 10) / 10} px and more`);
    await context.close();
  }
} finally { await browser.close(); }
