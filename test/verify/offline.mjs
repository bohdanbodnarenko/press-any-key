// The page from its file, with the network refused and counted: PAK_PAGE=index.html node test/verify/offline.mjs
// First a control: a page that does ask, to show that asking is seen. Then the page itself: a key, the whole
// tour by the keyboard, the game, the editor's program, both languages. It must ask for nothing.
import { launch, PAGE, SIZES, openPage, key, tourState, settled, startTour, findings } from './kit.mjs';

const { check, end } = findings('offline');
const NOWHERE = 'http://control.invalid/';
const browser = await launch();
const out = { page: PAGE, sizes: [] };
try {
  // ── the control ─────────────────────────────────────────────────────────────────────────────────
  const blank = await openPage(browser, SIZES[0], { url: 'about:blank' });
  await blank.evaluate(async (to) => {
    await fetch(to + 'fetch').catch(() => {});
    new Image().src = to + 'image.png';
    try { window.kept = new WebSocket('ws://control.invalid/socket'); } catch { /* counted before */ }
  }, NOWHERE);
  await blank.waitForTimeout(500);
  out.control = { asked: blank.asked, calls: await blank.calls() };
  check(blank.asked.some((a) => /fetch$/.test(a)) && blank.asked.some((a) => /image\.png$/.test(a)), 'control: a request that is made is counted', JSON.stringify(blank.asked));
  check(out.control.calls.some((c) => /^fetch/.test(c)), 'control: a call that is made is counted', JSON.stringify(out.control.calls));
  check([...blank.asked, ...out.control.calls].some((c) => /^websocket/i.test(c)), 'control: a socket that is opened is counted', JSON.stringify(out.control));
  await blank.context().close();
  // The same from inside the page: its own policy has to stop it, and that has to be seen too.
  const inside = await openPage(browser, SIZES[0]);
  await inside.evaluate(async (to) => { await fetch(to + 'inside').catch(() => {}); new Image().src = to + 'inside.png'; }, NOWHERE);
  await inside.waitForTimeout(500);
  out.inside = { asked: inside.asked, calls: await inside.calls() };
  check(out.inside.calls.filter((c) => /policy/.test(c)).length >= 2, 'control: the page\u2019s policy stops a fetch and an image', JSON.stringify(out.inside));
  await inside.context().close();

  // ── the page ────────────────────────────────────────────────────────────────────────────────────
  for (const [size, lang] of [[SIZES[0], 'en'], [SIZES[2], 'uk']]) {
    const name = `${size.name} ${lang}`, page = await openPage(browser, size, { lang });
    await startTour(page);
    const seen = [];
    const { count } = await tourState(page);
    for (let i = 0; i < count; i++) {
      await settled(page);
      const now = await tourState(page);
      seen.push(now.id);
      if (!check(now.active && now.index === i, `${name}: stop ${i + 1} is reached by PageDown`, JSON.stringify(now))) break;
      await page.keyboard.press('PageDown');
      if (i < count - 1) await page.waitForFunction((n) => pressAnyKeyApp.tour.index === n, i + 1).catch(() => {});
      await page.waitForTimeout(120);
    }
    check(new Set(seen).size === count && count >= 10, `${name}: ${count} different stops`, seen.join(' '));
    await page.waitForTimeout(1200);
    check(!(await tourState(page)).active, `${name}: PageDown at the last stop finishes the tour`);
    // The rest of what the page can do: another key, the other programs, the Program panel, the text version.
    await key(page, 'K');
    for (const program of ['game', 'automaton', 'monitor', 'boot']) {
      await page.evaluate((p) => { const { runtime } = pressAnyKeyApp; runtime.load(p); runtime.transport.setSpeed(5); runtime.transport.play(); }, program);
      await page.waitForTimeout(250);
      await key(page, 'a');
    }
    await page.evaluate(() => pressAnyKeyApp.panels.show('source'));
    await page.waitForTimeout(250);
    await page.evaluate(() => { pressAnyKeyApp.panels.hide(); pressAnyKeyApp.app.setLanguage('uk'); });
    await page.waitForTimeout(400);
    const calls = await page.calls();
    check(page.asked.length === 0, `${name}: no request was attempted`, page.asked.join(', '));
    check(calls.length === 0, `${name}: nothing in the page tried to ask`, calls.join(', '));
    check(page.problems.length === 0, `${name}: no page errors`, page.problems.join(' | '));
    out.sizes.push({ name, stops: seen, requests: page.asked.length, calls: calls.length, errors: page.problems.length });
    console.log(`${name}: ${seen.length} stops by keyboard, ${page.asked.length} requests, ${calls.length} calls, ${page.problems.length} page errors`);
    await page.context().close();
  }
} finally {
  await browser.close();
}
end(out);
