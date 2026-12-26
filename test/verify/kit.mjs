// What the page checks of ./verify.sh share: a page whose every request is refused and counted, the tour by
// the keyboard, and a list of findings that decides the exit code.
// Headless WebKit, or with PAK_ENGINE=chrome the installed Chrome: headless, a temporary profile, and only on a copy named by PAK_PAGE.
import { launch, PAGE, ROOT, CHROME } from '../render/engine.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export { launch, PAGE, ROOT, CHROME };
export const SIZES = [{ name: '1440x900', width: 1440, height: 900 }, { name: '1024x768', width: 1024, height: 768 }, { name: '390x844', width: 390, height: 844, phone: true }];
export const OUT = join(ROOT, 'verify-logs/page');
export const ENGINE = CHROME ? 'chrome' : 'webkit';

/** Runs before the page: every way out of a page is counted at the call, before a policy or a route stops it. */
function watchCalls() {
  const calls = (window.__calls = []);
  const note = (what, to) => calls.push(`${what} ${String(to?.url ?? to).slice(0, 120)}`);
  const wrap = (owner, name, what = name) => { const was = owner?.[name]; if (typeof was === 'function') owner[name] = function (...a) { note(what, a[0]); return was.apply(this, a); }; };
  wrap(window, 'fetch');
  wrap(navigator, 'sendBeacon');
  wrap(window, 'open');
  const { open } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) { note('XMLHttpRequest', url); return open.call(this, method, url, ...rest); };
  for (const name of ['WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'RTCPeerConnection']) {
    if (window[name]) window[name] = new Proxy(window[name], { construct(target, args) { note(name, args[0]); return Reflect.construct(target, args); } });
  }
  addEventListener('securitypolicyviolation', (e) => note('stopped by the page\u2019s policy: ' + e.effectiveDirective, e.blockedURI));
}

/**
 * page.asked: requests that reached the network layer, the page's own file left out, all refused.
 * page.calls(): calls inside the page. page.problems: page errors and console errors.
 */
export async function openPage(browser, size, { lang = 'en', reduced = false, hash = '', hinted = true, scale = 1, url = PAGE, init } = {}) {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: scale, isMobile: !!size.phone, hasTouch: !!size.phone,
    locale: lang === 'uk' ? 'uk-UA' : 'en-US', reducedMotion: reduced ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
  const asked = [], own = PAGE.split('#')[0];
  await context.addInitScript(watchCalls);
  if (init) await context.addInitScript(init);
  if (hinted) await context.addInitScript(() => { try { localStorage.setItem('press-any-key.hinted', '1'); } catch { /* private */ } });
  const page = await context.newPage();
  page.on('request', (r) => { const u = r.url(); if (u.split('#')[0] !== own && !/^(data|blob|about):/.test(u)) asked.push(`${r.resourceType()} ${u.slice(0, 160)}`); });
  await context.route((u) => !['file:', 'data:', 'blob:', 'about:'].includes(u.protocol), (route) => route.abort());
  await context.routeWebSocket(/.*/, (socket) => { asked.push('websocket ' + socket.url()); socket.close(); });
  page.asked = asked;
  page.calls = () => page.evaluate(() => window.__calls.slice());
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.problems.push(m.text()); });
  page.setDefaultTimeout(6000);
  await page.goto(url + hash);
  if (url === PAGE) {
    await page.waitForFunction(() => !!window.pressAnyKeyApp);
    await page.waitForTimeout(400);
  }
  return page;
}

export const key = async (page, k) => { await page.keyboard.down(k); await page.waitForTimeout(60); await page.keyboard.up(k); };
export const tourState = (page) => page.evaluate(() => { const { tour } = pressAnyKeyApp; return { active: tour.active, index: tour.index, busy: !!tour.busy, id: tour.stops[tour.index]?.id, count: tour.stops.length }; });
/** The stop has played, the camera stands still, and fades that end have ended. */
export async function settled(page, limit = 15000) {
  await page.waitForFunction(() => { const { tour, app } = pressAnyKeyApp; return !tour.busy && !app.camera.moving; }, null, { timeout: limit });
  // The last stop goes on by itself: the camera draws back and the count runs up. Pressed before that is done, Next only skips it.
  await page.waitForFunction(() => { const { tour } = pressAnyKeyApp; return !tour.active || tour.index < tour.stops.length - 1 || !('ended' in tour) || tour.ended; }, null, { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(350);
}
/** A letter and Alt+Enter: the reader's way into the tour. */
export async function startTour(page, letter = 'g') {
  await key(page, letter);
  await page.waitForFunction(() => pressAnyKeyApp.tour.offer);
  await page.waitForTimeout(300);
  await page.keyboard.press('Alt+Enter');
  await page.waitForFunction(() => pressAnyKeyApp.tour.active);
}

export function findings(name) {
  const list = [];
  let checks = 0;
  return {
    list,
    /** ok, or a line in the report. Never throws: one fault must not hide the next. */
    check(ok, what, more = '') { checks++; if (!ok) { list.push({ what, more }); console.log(`FAIL  ${what}${more ? ': ' + more : ''}`); } return !!ok; },
    end(data = {}) {
      mkdirSync(OUT, { recursive: true });
      writeFileSync(join(OUT, `${name}${CHROME ? '-chrome' : ''}.json`), JSON.stringify({ name, engine: ENGINE, page: PAGE, at: new Date().toISOString(), ok: !list.length, checks, failures: list, ...data }, null, 1));
      console.log(`${name}: ${checks} checks, ${list.length} failures`);
      if (list.length) process.exitCode = 1;
    },
  };
}
