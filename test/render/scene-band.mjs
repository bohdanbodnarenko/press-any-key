// The band between the whole machine and the cells, before and after, side by side at full resolution.
//   PAGES=build/tmp/a.html,build/tmp/b.html PAK_PAGE=build/tmp/a.html PAK_ENGINE=chrome node test/render/scene-band.mjs
// AT=memio,0.5,0.5 (block and shares of it)  SCALES=0.3,0.5,0.8,1,1.3,2  SIZE=desk,phone  SPEED=5  NAME=band  CROP=1 (whole windows: 0)
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { CHROME, launch, open } from './engine.mjs';
import { places } from './places.mjs';
const SIZE = { desk: { width: 1440, height: 900, scale: 2 }, phone: { width: 390, height: 844, scale: 3, phone: true } };
const pages = process.env.PAGES.split(','), scales = (process.env.SCALES || '0.3,0.5,0.8,1,1.3,2').split(',').map(Number);
const [block, u, v] = (process.env.AT || 'memio,0.5,0.5').split(','), crop = process.env.CROP !== '0', DIR = 'shots/scene/';
mkdirSync(DIR, { recursive: true });
setTimeout(() => { console.log('six minutes: stopped'); process.exit(1); }, 360000).unref();
const browser = await launch(), close = (it) => Promise.race([it.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
for (const size of (process.env.SIZE || 'desk').split(',')) {
  const { width: w, height: h, scale: dpr } = SIZE[size], shots = scales.map(() => []);
  for (const path of pages) {
    const page = await open(browser, SIZE[size], {});
    await page.goto(pathToFileURL(resolve(path)).href);
    await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene?.live);
    await page.waitForTimeout(1500);
    await page.keyboard.press('a', { delay: 60 });
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: /on my own/i }).click({ timeout: 2500 }).catch(() => {});
    await places(page);
    await page.evaluate((speed) => { const { runtime, scene } = pressAnyKeyApp; scene.prepare(); runtime.transport.setSpeed(speed); runtime.transport.play(); }, +(process.env.SPEED || 5));
    for (const [i, s] of scales.entries()) {
      await page.evaluate(([b, u, v, s]) => { const [x, y] = placeOf(b, u, v); return pressAnyKeyApp.app.flyTo({ x, y, s }, { duration: 0 }); }, [block, +u, +v, s]);
      await page.waitForTimeout(900);
      const clip = crop && size === 'desk' ? { x: w / 2 - 300, y: h / 2 - 200, width: 600, height: 400 } : undefined;
      shots[i].push((await page.screenshot({ scale: 'device', clip })).toString('base64'));
    }
    if (page.problems.length) console.log(path, page.problems.slice(0, 3));
    await close(page);
  }
  const wide = size === 'phone' ? 390 : crop ? 1200 : 1440;
  for (let from = 0; from < scales.length; from += 3) {
    const sheet = await browser.newPage({ viewport: { width: (size === 'phone' ? 3 * pages.length : pages.length) * (wide + 10) + 10, height: 600 }, deviceScaleFactor: 1 });
    await sheet.setContent(`<body style="margin:10px;background:#444;display:grid;grid-template-columns:repeat(${size === 'phone' ? 3 * pages.length : pages.length},${wide}px);gap:10px;font:16px monospace;color:#fff">${scales.slice(from, from + 3).flatMap((s, k) => shots[from + k].map((png, p) => `<div>${s} ${p ? 'after' : 'before'}<img style="width:100%;display:block" src="data:image/png;base64,${png}"></div>`)).join('')}`);
    await sheet.waitForTimeout(400);
    const name = `${DIR}${process.env.NAME || 'band'}-${size}-${from / 3 + 1}${CHROME ? '-chrome' : ''}.png`;
    await sheet.screenshot({ path: name, fullPage: true });
    console.log(name);
    await close(sheet);
  }
}
await close(browser);
process.exit(0);
