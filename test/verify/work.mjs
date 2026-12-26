// The work inside a frame on the whole page, as a reader moves it: the opening with a key pressed, the wheel from the
// whole machine down to one transistor, and the whole tour by Page Down.
//   PAK_PAGE=copy.html [PAK_ENGINE=chrome] node test/verify/work.mjs
// "script" is the page's own frame callbacks. "with raster" is a second visit in which the drawing is read back at
// the end of every frame, so WebKit has painted it: an upper bound. In Chrome a read-back moves the canvas off the graphics card
// and would measure something else, so there the gaps between frames are given instead.
// Budget: 8 ms at p95, nothing over 50 ms. Exit 1 when it is missed.
import { launch, CHROME, ENGINE, SIZES, openPage, key, settled, findings } from './kit.mjs';

const { check, end } = findings('work');
const out = { rows: [] };

function probe() {
  const raf = window.requestAnimationFrame.bind(window), p = (window.__work = { on: false, flush: false, work: [], gaps: [] });
  let frame = 0, spent = 0, last = 0;
  const close = () => { // all callbacks of one frame are one piece of work
    if (p.flush) { const t = performance.now(); document.querySelector('#scene')?.getContext('2d').getImageData(0, 0, 1, 1); spent += performance.now() - t; }
    if (p.on) { p.work.push(spent); if (last) p.gaps.push(frame - last); }
    last = frame;
  };
  window.requestAnimationFrame = (fn) => raf((now) => {
    if (now !== frame) { frame = now; spent = 0; setTimeout(close, 0); }
    const t = performance.now();
    try { fn(now); } finally { spent += performance.now() - t; }
  });
}
const stats = (list) => { const s = [...list].sort((a, b) => a - b), at = (q) => +(s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0).toFixed(1); return { n: s.length, median: at(0.5), p95: at(0.95), worst: at(1) }; };

const browser = await launch();
try {
  for (const size of [{ ...SIZES[0], scale: 2 }, { ...SIZES[2], scale: 3 }]) for (const flush of CHROME ? [false] : [false, true]) {
    const page = await openPage(browser, size, { scale: size.scale, init: probe });
    const measure = async (what, act) => {
      await page.evaluate((f) => { const p = window.__work; p.flush = f; p.work = []; p.gaps = []; p.on = true; }, flush);
      await act();
      const r = await page.evaluate(() => { const p = window.__work; p.on = false; return { work: p.work, gaps: p.gaps }; });
      const w = stats(r.work), g = stats(r.gaps), kind = flush ? 'with raster' : 'script';
      out.rows.push({ size: size.name, what, kind, work: w, gaps: g });
      console.log(`${ENGINE}  ${size.name.padEnd(9)} ${what.padEnd(28)} ${kind.padEnd(11)} ${String(w.n).padStart(5)} frames  median ${w.median}  p95 ${w.p95}  worst ${w.worst} ms` + (CHROME ? `   gaps p95 ${g.p95}  worst ${g.worst} ms` : ''));
      check(w.n > 60, `${size.name} ${what}: enough frames were seen`, String(w.n));
      check(w.p95 <= 8 && w.worst <= 50, `${size.name} ${what}, ${kind}: 8 ms at p95 and nothing over 50`, JSON.stringify(w));
    };
    await measure('opening, with a key', async () => { await page.waitForTimeout(2500); await key(page, 'g'); await page.waitForTimeout(2500); });
    await page.evaluate(() => { pressAnyKeyApp.runtime.transport.play(); pressAnyKey.goHome(); });
    await page.waitForTimeout(1800);
    // A place on a transistor of the adder, under the pointer: the wheel zooms to it.
    const aim = async () => page.evaluate(() => { const b = pressAnyKeyApp.scene.places.adderBit(5), p = pressAnyKeyApp.app.camera.worldToScreen(b.x + b.w * 0.3, b.y + b.h * 0.3); return [p.x, p.y]; });
    const from = await page.evaluate(() => pressAnyKeyApp.app.camera.s);
    let to = 0;
    await measure('zoom, machine to transistor', async () => {
      if (size.phone) { // no wheel on a phone: the page's own flight
        await page.evaluate(() => { const b = pressAnyKeyApp.scene.places.adderBit(5); pressAnyKey.flyTo({ x: b.x + b.w * 0.3 - 3, y: b.y + b.h * 0.3 - 3, w: 6, h: 6 }); });
        await page.waitForTimeout(300);
        await page.waitForFunction(() => !pressAnyKeyApp.app.camera.moving);
      } else {
        const [x, y] = await aim();
        await page.mouse.move(x, y);
        for (let i = 0; i < 70 && (await page.evaluate(() => pressAnyKeyApp.app.camera.s)) < 60; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(35); }
      }
      await page.waitForTimeout(1200);
      to = await page.evaluate(() => pressAnyKeyApp.app.camera.s);
    });
    out.rows.at(-1).scale = [from, to];
    check(to > 40, `${size.name}: the zoom reached a transistor`, `scale ${from} to ${to}`);
    await page.keyboard.press('Home');
    await page.waitForTimeout(1500);
    await key(page, 'g');
    await page.waitForFunction(() => pressAnyKeyApp.tour.offer);
    await page.waitForTimeout(400);
    let count = 0;
    await measure('tour, every stop played', async () => {
      await page.evaluate(() => pressAnyKeyApp.tour.start());
      count = await page.evaluate(() => pressAnyKeyApp.tour.stops.length);
      for (let i = 0; i < count; i++) { await settled(page, 30000); if (i < count - 1) await page.keyboard.press('PageDown'); }
    });
    check(await page.evaluate((n) => pressAnyKeyApp.tour.index === n - 1, count), `${size.name}: the tour came to its last stop`);
    check(!page.problems.length, `${size.name}: no page errors`, page.problems.join(' | '));
    await page.context().close();
  }
} finally {
  await browser.close();
}
end(out);
