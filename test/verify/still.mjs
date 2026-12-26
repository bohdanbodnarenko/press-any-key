// The drawing is painted only when it can have changed (src/ui/still.js). The proof on the whole page: every frame that
// would be skipped is painted all the same and compared with the picture before it. One value that differs is something
// the decision does not know of. Paused, stepped, zoomed, a part selected, a panel, a language, a window turned, every stop
// of the tour. A place that never comes to rest fails too.
//   PAK_PAGE=copy.html [PAK_ENGINE=chrome] node test/verify/still.mjs [paused|first|second|last: that part alone]
import { launch, ENGINE, SIZES, openPage, key, settled, startTour, findings } from './kit.mjs';

const { check, end } = findings('still');
const out = { audit: [] }, only = process.argv[2];

function audit() {
  const canvas = document.querySelector('#scene'), ctx = canvas.getContext('2d'), { still } = pressAnyKeyApp.app, due = still.due;
  const a = (window.__audit = { compared: 0, wrong: [], where: '' });
  const look = () => new Uint8Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
  still.due = (now, dt, woken, sign) => {
    const step = due(now, dt, woken, sign);
    // Chrome moves a canvas that is read back off the graphics card, where edges come out a little different: so every picture is read back.
    if (step !== false) { queueMicrotask(() => ctx.getImageData(0, 0, 1, 1)); return step; }
    const old = look(), w = canvas.width;
    queueMicrotask(() => { // the page's frame is over, and nothing else has run
      const after = look();
      let n = 0, first = -1, most = 0;
      for (let i = 0; i < after.length; i++) if (after[i] !== old[i]) { n++; if (first < 0) first = i >> 2; most = Math.max(most, Math.abs(after[i] - old[i])); }
      a.compared++;
      if (n) a.wrong.push(`${a.where}: ${n} values by up to ${most}, first at ${first % w},${Math.floor(first / w)}`);
    });
    return dt;
  };
}
/** Until so many frames have been compared since it was called: a loaded Mac takes longer to come to rest. */
async function rested(page, where, least = 15, most = 15000) {
  const was = await page.evaluate((w) => { const a = window.__audit; a.where = w; return a.compared; }, where);
  await page.waitForFunction((n) => window.__audit.compared >= n, was + least, { timeout: most }).catch(() => {});
  return (await page.evaluate(() => window.__audit.compared)) - was;
}

const browser = await launch();
try {
  const paused = async (size) => {
    const page = await openPage(browser, size);
    page.setDefaultTimeout(40000);
    await page.waitForTimeout(1500);
    await page.evaluate(audit);
    const rest = async (where) => { const n = await rested(page, where); check(n >= 15, `${size.name}: comes to rest, ${where}`, String(n)); };
    const fly = (w) => page.evaluate((wide) => { const b = pressAnyKeyApp.scene.places.adderBit(5); return pressAnyKeyApp.app.flyTo({ x: b.x + b.w * 0.3 - wide / 2, y: b.y + b.h * 0.3 - wide / 2, w: wide, h: wide }).then(() => 1); }, w);
    await page.keyboard.press('Alt+Space');
    await rest('the opening, paused');
    await page.keyboard.press('Home');
    await rest('the whole machine');
    for (const wide of [400, 90, 24, 5]) { await fly(wide); await rest(`${wide} units wide`); }
    for (const unit of ['delay', 'phase', 'instr']) { await page.evaluate((u) => pressAnyKeyApp.runtime.transport.step(u), unit); await rest(`stepped by ${unit}`); }
    await page.evaluate(() => pressAnyKeyApp.runtime.transport.back('delay'));
    await rest('stepped back');
    await fly(60);
    const mid = [size.width / 2, size.height / 2];
    if (size.phone) await page.touchscreen.tap(...mid); else { await page.mouse.move(mid[0] + 40, mid[1] + 9); await rest('under the mouse'); await page.mouse.click(...mid); }
    await rest('a part selected');
    await page.evaluate(() => pressAnyKeyApp.app.setLanguage('uk'));
    await rest('in Ukrainian');
    await page.evaluate(() => pressAnyKeyApp.app.setLanguage('en'));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    await page.evaluate(() => pressAnyKeyApp.panels.show('source'));
    await rest('the program open');
    await page.setViewportSize({ width: size.height, height: size.width });
    await rest('the window turned');
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.evaluate(() => { pressAnyKeyApp.runtime.load('game'); pressAnyKeyApp.runtime.transport.pause(); });
    await rest('another program');
    await over(page, size, 'paused');
  };
  // The tour in three pages, the later ones opened by a link. Chrome in the large window leaves out the last stop: the view there takes it
  // two seconds a picture once the canvas is read back, with or without still.js, and the end never comes. WebKit reads it.
  const toured = async (size, from, to) => {
    const page = await openPage(browser, size, { hash: from > 1 ? `#;p=boot;k=103;t=${from}` : '' });
    page.setDefaultTimeout(60000);
    await page.waitForTimeout(1500);
    await page.evaluate(audit);
    if (from === 1) await startTour(page); else await page.waitForFunction(() => pressAnyKeyApp.tour.active);
    for (let i = from - 1; i < to; i++) {
      await settled(page, 60000);
      const n = await rested(page, `stop ${i + 1}`);
      check(n >= 15, `${size.name}: comes to rest, stop ${i + 1}`, String(n));
      if (i < to - 1) await page.keyboard.press('PageDown');
    }
    await over(page, size, `tour ${from}-${to}`);
  };
  const over = async (page, size, what) => {
    const a = await page.evaluate(() => window.__audit);
    check(!page.problems.length, `${size.name} ${what}: no page errors`, page.problems.join(' | '));
    check(!a.wrong.length, `${size.name} ${what}: no skipped frame would have been another picture`, a.wrong.slice(0, 12).join(' | ') + ` (${a.wrong.length})`);
    console.log(`${ENGINE}  ${size.name.padEnd(9)} ${what.padEnd(9)} ${a.compared} frames compared, ${a.wrong.length} different`);
    out.audit.push({ size: size.name, what, compared: a.compared, wrong: a.wrong });
    await page.context().close();
  };
  await Promise.all([SIZES[0], SIZES[2]].flatMap((size) => Object.entries({ paused: () => paused(size), first: () => toured(size, 1, 6), second: () => toured(size, 7, 10), last: () => (ENGINE === 'chrome' && !size.phone ? null : toured(size, 11, 11)) }).filter(([id]) => !only || id === only).map(([, go]) => go())));
} finally {
  await browser.close();
}
end(out);
