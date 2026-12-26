// The large sheets in the built page, at four sizes in both languages: no words cut or on top of each
// other, nothing under the card or the time bar, and one digit size for all of them. Takes a picture of each.
//   PAK_PAGE=build/tour.html node test/tour/sheets.mjs [out-prefix] [size name]
import { strict as assert } from 'node:assert';
import { launch, PAGE, SIZES } from './engine.mjs';
const [out = 'shots/tour/s', only] = process.argv.slice(2);
const SHEETS = ['read', 'load', 'fetch', 'add', 'carry', 'store'];
const browser = await launch(), wrong = [];
try {
  for (const size of [...SIZES, { name: '320x640', width: 320, height: 640, phone: true }].filter((s) => !only || s.name === only)) for (const lang of ['en', 'uk']) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, reducedMotion: 'reduce', hasTouch: !!size.phone, isMobile: !!size.phone });
    const page = await context.newPage();
    page.on('pageerror', (e) => (/ResizeObserver loop/.test(e) ? console.log('  note: ' + e) : wrong.push(String(e)))); // a notice about the shell's layout(): nothing is lost
    await page.goto(PAGE);
    await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
    await page.waitForTimeout(400);
    const button = page.locator('.corner button', { hasText: lang.toUpperCase() }).first();
    if ((await page.evaluate(() => document.documentElement.lang)) !== lang) await button.click({ timeout: 4000 });
    await page.evaluate(() => document.activeElement.blur());
    await page.mouse.move(size.width / 2, size.height / 2); // its tip goes
    await page.keyboard.press('g', { delay: 60 });
    await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
    // Every text the tour writes on the canvas, with its place in the window.
    await page.evaluate(() => {
      const { tour } = window.pressAnyKeyApp, own = tour.draw, proto = CanvasRenderingContext2D.prototype, fill = proto.fillText;
      window.said = [];
      let on = false;
      tour.draw = (...a) => { on = true; window.said = []; own(...a); on = false; };
      proto.fillText = function (text, x, y, most = Infinity) {
        if (on) {
          const m = this.getTransform(), k = m.a / devicePixelRatio, full = this.measureText(text).width, wide = Math.min(full, most) * k, px = parseFloat(this.font) * k;
          const at = m.e / devicePixelRatio + x * k - (this.textAlign === 'center' ? wide / 2 : 0), base = m.f / devicePixelRatio + y * k;
          window.said.push({ text: String(text), l: at, r: at + wide, t: base - px * 0.75, b: base, px, close: Math.min(1, most / full) });
        }
        return fill.apply(this, arguments);
      };
      tour.start();
    });
    const sizes = {};
    const ids = await page.evaluate(() => window.pressAnyKeyApp.tour.stops.map((stop) => stop.id));
    for (const [i, id] of ids.entries()) {
      if (i) await page.evaluate(() => window.pressAnyKeyApp.tour.next());
      await page.waitForFunction(() => !window.pressAnyKeyApp.tour.busy);
      if (!SHEETS.includes(id)) continue;
      await page.waitForTimeout(320);
      const seen = await page.evaluate(() => {
        const { tour } = window.pressAnyKeyApp, cam = window.pressAnyKey.camera, f = tour.stops[tour.index].focus(), a = cam.worldToScreen(f.x, f.y);
        const rects = ['.card', '.bar', '.where', '.corner', '.zoom'].map((q) => [q, document.querySelector(q)]).filter(([, e]) => e && e.offsetWidth && getComputedStyle(e).opacity !== '0').map(([q, e]) => { const r = e.getBoundingClientRect(); return { q, l: r.left, r: r.right, t: r.top, b: r.bottom }; });
        return { lang: document.documentElement.lang, box: { l: a.x, t: a.y, r: a.x + f.w * cam.s, b: a.y + f.h * cam.s }, rects, said: window.said };
      });
      const what = `${size.name} ${lang} ${id}`, hit = (a, b) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
      if (seen.lang !== lang) wrong.push(`${what}: the page is in ${seen.lang}`);
      for (const r of seen.rects) if (hit(seen.box, r)) wrong.push(`${what}: the sheet is under ${r.q}`);
      const words = seen.said.filter((w) => w.text.length > 1);
      for (const w of seen.said) {
        if (w.l < Math.max(0, seen.box.l - 3) || w.r > Math.min(size.width, seen.box.r + 3)) wrong.push(`${what}: cut: "${w.text}" ${Math.round(w.l)}..${Math.round(w.r)} of ${Math.round(seen.box.l)}..${Math.round(seen.box.r)}`);
        if (w.close < 0.9) wrong.push(`${what}: set too close, ${w.close.toFixed(2)}: "${w.text}"`);
        if (w.px < 11.9) wrong.push(`${what}: ${w.px.toFixed(1)} px: "${w.text}"`);
        for (const o of words) if (o !== w && hit(o, w)) wrong.push(`${what}: "${w.text}" lies on "${o.text}"`);
      }
      sizes[id] = Math.max(...seen.said.filter((w) => /^[01]$/.test(w.text)).map((w) => +w.px.toFixed(1)));
      await page.screenshot({ path: `${out}-${size.width}-${lang}-${i + 1}.png` });
    }
    console.log(`${size.name} ${lang}: digits ${JSON.stringify(sizes)}`);
    if (new Set(Object.values(sizes)).size > 1) wrong.push(`${size.name} ${lang}: digits of different sizes`);
    await context.close();
  }
  if (wrong.length) console.log('wrong:', wrong); // written before the browser is closed
} finally { await browser.close(); }
assert.deepEqual([...new Set(wrong)], []);
console.log('sheets: nothing is cut or on top of each other, and nothing is covered');
