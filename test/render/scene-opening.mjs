// The opening as a visitor meets it, untouched, old beside new. PAGES=old.html,new.html PAK_PAGE=new.html node test/render/scene-opening.mjs
// Prints the scale it opens at and the mean light (0 to 255) of the screen, of the processor and of the whole window. shots/scene/opening-<size>.png
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launch, open } from './engine.mjs';
const SIZE = { desk: { width: 1440, height: 900, scale: 1 }, phone: { width: 390, height: 844, scale: 2, phone: true } };
setTimeout(() => { console.log('four minutes: stopped'); process.exit(1); }, 240000).unref();
const browser = await launch(), close = (it) => Promise.race([it.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
for (const [size, s] of Object.entries(SIZE)) {
  const shots = [];
  for (const path of process.env.PAGES.split(',')) {
    const page = await open(browser, s, {});
    await page.goto(pathToFileURL(resolve(path)).href);
    await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene?.live);
    await page.waitForTimeout(4000);
    const png = (await page.screenshot({ scale: 'device' })).toString('base64');
    const light = await page.evaluate(async (png) => {
      const { x, y, s } = pressAnyKeyApp.app.camera, n = pressAnyKeyApp.runtime.netlist, img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d'); c.drawImage(img, 0, 0); const k = img.width / innerWidth;
      const of = (b) => { const l = Math.max(0, ((b.x - x) * s + innerWidth / 2) * k), t = Math.max(0, ((b.y - y) * s + innerHeight / 2) * k), r = Math.min(img.width, ((b.x + b.w - x) * s + innerWidth / 2) * k), d = Math.min(img.height, ((b.y + b.h - y) * s + innerHeight / 2) * k); if (r - l < 2 || d - t < 2) return null; const p = c.getImageData(l, t, r - l, d - t).data; let sum = 0; for (let i = 0; i < p.length; i += 4) sum += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]; return +(sum / (p.length / 4)).toFixed(1); };
      const box = (id) => n.blockList.find((b) => b.id === id);
      return { scale: +s.toFixed(3), screen: of(box('vram')), processor: box('processor') ? of(box('processor')) : null, window: of({ x: x - innerWidth / 2 / s, y: y - innerHeight / 2 / s, w: innerWidth / s, h: innerHeight / s }) };
    }, png);
    console.log(size, path, JSON.stringify(light), page.problems.length ? page.problems : '');
    shots.push(png); await close(page);
  }
  const wide = s.width * s.scale, sheet = await browser.newPage({ viewport: { width: shots.length * (wide + 10) + 10, height: 600 }, deviceScaleFactor: 1 });
  await sheet.setContent(`<body style="margin:10px;background:#444;display:flex;gap:10px;font:16px monospace;color:#fff">${shots.map((p, i) => `<div>${i ? 'new' : 'old'}<img style="width:${wide}px;display:block" src="data:image/png;base64,${p}"></div>`).join('')}`);
  await sheet.waitForTimeout(400); await sheet.screenshot({ path: `shots/scene/opening-${size}.png`, fullPage: true }); await close(sheet);
  console.log(`shots/scene/opening-${size}.png`);
}
await close(browser); process.exit(0);
