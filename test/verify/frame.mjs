// Is the subject of every stop of the tour in the free part of the picture? Three sizes, a different key at each.
//   PAK_PAGE=page.html node test/verify/frame.mjs
// It asks the page for the box each stop looks at (target) and the part it lights (focus), and works out where the
// camera puts them. The three sizes go side by side: nothing here depends on how long a thing takes.
import { join } from 'node:path';
import { launch, SIZES, OUT, openPage, startTour, settled, findings } from './kit.mjs';

const { list, check, end } = findings('frame');
const out = { stops: [], late: [] };
const KEYS = { '1440x900': 'g', '1024x768': 'W', '390x844': '7' };

/** In the page: how the stop's boxes lie in the free view. */
function lie() {
  const { app, tour } = pressAnyKeyApp, cam = app.camera, stop = tour.stops[tour.index], f = cam.free;
  const read = (v) => (typeof v === 'function' ? v() : v);
  const on = (b) => {
    if (!b || !(b.w > 0) || !(b.h > 0)) return null;
    const p = cam.worldToScreen(b.x, b.y), w = b.w * cam.s, h = b.h * cam.s;
    const across = Math.max(0, Math.min(p.x + w, f.x + f.w) - Math.max(p.x, f.x)), down = Math.max(0, Math.min(p.y + h, f.y + f.h) - Math.max(p.y, f.y));
    return { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(w), h: Math.round(h),
      seen: +((across * down) / (w * h)).toFixed(3), // how much of the box is in the free view
      fills: +((across * down) / (f.w * f.h)).toFixed(3), // how much of the free view the box takes
      off: +Math.max(Math.abs(p.x + w / 2 - f.x - f.w / 2) / f.w, Math.abs(p.y + h / 2 - f.y - f.h / 2) / f.h).toFixed(3) }; // its middle from the middle
  };
  return { id: stop.id, index: tour.index, s: +cam.s.toFixed(3), free: [f.x, f.y, f.w, f.h].map(Math.round), target: on(read(stop.target)), focus: on(read(stop.focus)) };
}

const browser = await launch();
try {
  await Promise.all(SIZES.map(async (size) => {
    const page = await openPage(browser, size), at = `${size.name} "${KEYS[size.name]}"`;
    await startTour(page, KEYS[size.name]);
    const count = await page.evaluate(() => pressAnyKeyApp.tour.stops.length);
    for (let i = 0; i < count; i++) {
      await settled(page, 30000);
      const before = list.length, first = await page.evaluate(lie);
      await page.waitForTimeout(900); // a camera that rests between two moves is not there yet
      const r = await page.evaluate(lie), where = `${at} stop ${i + 1} ${r.id}`;
      if (Math.abs(Math.log(r.s / first.s)) > 0.02) out.late.push(`${where}: the camera went on, from scale ${first.s} to ${r.s}`);
      out.stops.push({ size: size.name, key: KEYS[size.name], ...r });
      check(r.index === i, `${where}: is the stop that was asked for`, `it is ${r.index + 1}`);
      if (check(!!r.target, `${where}: says what it looks at`)) {
        check(r.target.off < 0.1, `${where}: its subject is in the middle`, JSON.stringify(r.target));
        check(r.target.seen > 0.95 || r.target.fills > 0.95, `${where}: its subject is not cut`, JSON.stringify(r.target));
        check(Math.max(r.target.w / r.free[2], r.target.h / r.free[3]) > 0.3, `${where}: its subject is large enough to see`, JSON.stringify(r.target));
      }
      if (r.focus) check(r.focus.seen > 0.5 || r.focus.fills > 0.05, `${where}: the lit part is in the picture`, JSON.stringify(r.focus));
      if (list.length > before) await page.screenshot({ path: join(OUT, `frame-${size.name}-${r.id}.png`) });
      if (i < count - 1) {
        await page.keyboard.press('PageDown');
        await page.waitForFunction((n) => pressAnyKeyApp.tour.index === n, i + 1).catch(() => {});
      }
    }
    check(!page.problems.length, `${at}: no page errors`, page.problems.join(' | '));
    await page.context().close();
  }));
} finally {
  await browser.close();
}
for (const r of out.stops) console.log(`${r.size.padEnd(9)} ${String(r.index + 1).padStart(2)} ${r.id.padEnd(11)} scale ${String(r.s).padStart(8)}  subject ${r.target ? `${r.target.w}x${r.target.h}, ${Math.round(r.target.seen * 100)}% in view, off centre ${Math.round(r.target.off * 100)}%` : 'none'}`);
for (const l of out.late) console.log('note  ' + l);
end(out);
