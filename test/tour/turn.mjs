// A window that changes its size keeps what the reader looked at, whatever else happens in that very frame.
//   PAK_PAGE=build/name.html [PAK_ENGINE=chrome] node test/tour/turn.mjs
// 390x844 with touch, turned while a card changes its size in every frame (so that one of the changes falls into the frame of the turn):
// after a drag the point in the middle of the free part stays there; turned in the middle of the flight to stops 5 and 8, once and back,
// and with the card of a part open, the drawing ends where the page puts it when nobody turns anything.
import { strict as assert } from 'node:assert';
import { launch, PAGE } from './engine.mjs';
const browser = await launch(), wrong = [], said = [];
const UP = { width: 390, height: 844 }, SIDE = { width: 844, height: 390 };
const phone = async () => {
  const page = await (await browser.newContext({ viewport: UP, deviceScaleFactor: 1, hasTouch: true, isMobile: true, locale: 'en-US' })).newPage();
  page.on('pageerror', (e) => wrong.push(e.message));
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  return page;
};
const middle = (page) => page.evaluate(() => { const c = window.pressAnyKeyApp.app.camera, f = c.free, p = c.screenToWorld(f.x + f.w / 2, f.y + f.h / 2); return { x: p.x, y: p.y, s: c.s }; });
const settled = async (page) => { await page.waitForFunction(() => !window.pressAnyKeyApp.app.camera.moving); await page.waitForTimeout(500); };
const explore = (page) => page.evaluate(() => window.pressAnyKeyApp.app.explore());

/** The reader has moved the drawing; it is turned while a card grows and shrinks. */
const drift = async () => {
  const page = await phone();
  await explore(page);
  await settled(page);
  await page.evaluate(() => {
    const { app } = window.pressAnyKeyApp, cam = app.camera;
    cam.onInput();
    cam.set({ x: 1500, y: 2700, s: 3 });
    app.invalidate();
  });
  await settled(page);
  await page.evaluate(() => {
    const el = document.querySelector('.bar'); // always there, and watched by the shell
    let i = 0;
    const step = () => { el.style.paddingTop = (i++ % 2) + 'px'; window.beat = requestAnimationFrame(step); };
    step();
  });
  let was = await middle(page), most = 0;
  for (let i = 0; i < 6; i++) {
    await page.setViewportSize(i % 2 ? UP : SIDE);
    await page.waitForTimeout(250);
    const now = await middle(page);
    most = Math.max(most, Math.hypot(now.x - was.x, now.y - was.y) * now.s);
    was = now;
  }
  said.push(`after a drag ${most.toFixed(1)} px`);
  if (most > 2) wrong.push(`turned after a drag: the middle moved by ${most.toFixed(1)} px`);
  await page.context().close();
};
const view = (page) => page.evaluate(() => { const c = window.pressAnyKeyApp.app.camera; return { x: c.x, y: c.y, s: c.s }; });
const same = (what, a, b) => {
  const off = Math.hypot(a.x - b.x, a.y - b.y) * b.s, scale = a.s / b.s;
  said.push(`${what} ${off.toFixed(1)} px`);
  if (off > 2 || Math.abs(scale - 1) > 0.005) wrong.push(`${what}: ${off.toFixed(1)} px off, scale ${scale.toFixed(3)}`);
};
const toStop = async (page, n) => {
  await page.keyboard.press('W', { delay: 60 });
  await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
  await page.evaluate(() => window.pressAnyKeyApp.tour.start());
  const go = async (to) => { while ((await page.evaluate((i) => { const { tour } = window.pressAnyKeyApp; if (tour.index < i) tour.next(); return tour.index; }, to)) < to) await page.waitForTimeout(30); };
  await go(n - 2);
  await settled(page);
  await go(n - 1);
};
/** `after` ms into the flight to a stop. Compared with the view the stop has in this window, with the card it has there. */
const stop = async (n, after, back) => {
  const page = await phone();
  await toStop(page, n);
  await page.waitForTimeout(after); // of a flight of 400 to 900 ms
  await page.setViewportSize(SIDE);
  if (back) { await page.waitForTimeout(150); await page.setViewportSize(UP); }
  await settled(page);
  await page.waitForTimeout(900);
  const got = await view(page), want = await page.evaluate((i) => {
    const { app, tour } = window.pressAnyKeyApp, goal = tour.stops[i].target, box = typeof goal === 'function' ? goal() : goal, v = app.camera.viewOf(box, tour.stops[i].pad);
    return { x: v.x, y: v.y, s: v.s };
  }, n - 1);
  same(`stop ${n} after ${after} ms${back ? ', back' : ''}`, got, want);
  await page.context().close();
};
/** The card of a part is open and the drawing stands as the reader left it. */
const part = async () => {
  const page = await phone();
  await explore(page);
  await settled(page);
  await page.evaluate(() => { const { app, scene } = window.pressAnyKeyApp, b = scene.places.alu; app.flyTo(b); app.select(scene.pick(b.x + b.w / 2, b.y + 20, 0.5)); });
  await settled(page);
  await page.setViewportSize(SIDE);
  await settled(page);
  await page.setViewportSize(UP);
  await settled(page);
  const got = await view(page);
  await page.evaluate(() => { const { app, scene } = window.pressAnyKeyApp; app.flyTo(scene.places.alu, { duration: 0 }); });
  await settled(page);
  same('with a part open', got, await view(page));
  await page.context().close();
};
try {
  const jobs = [drift, part, ...[5, 8].flatMap((n) => [120, 400].flatMap((ms) => [() => stop(n, ms, false), () => stop(n, ms, true)]))];
  await Promise.all([1, 2, 3].map(async () => { while (jobs.length) await jobs.shift()(); }));
} finally { await browser.close(); }
console.log('turn: ' + said.join('; '));
assert.deepEqual(wrong, []);
