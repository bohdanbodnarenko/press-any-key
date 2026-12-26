// A place of the breadcrumb and the whole machine, old beside new, whole windows at full resolution.
// PAGES=old.html,new.html PAK_PAGE=new.html PAK_ENGINE=chrome node test/render/scene-position.mjs   NAME=position SIZE=desk|phone SCALES=0.19,0.22,0.25,0.275 (about the processor; none: its breadcrumb place and Home)   CROP=700,450 (only the middle, at two pixels to one)
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { CHROME, launch, open } from './engine.mjs';
const size = process.env.SIZE === 'phone' ? { width: 390, height: 844, scale: 2, phone: true } : { width: 1440, height: 900, scale: 2 };
const steps = process.env.SCALES ? process.env.SCALES.split(',').map(Number) : ['processor', 'machine'], rows = steps.map(() => []);
setTimeout(() => { console.log('two minutes: stopped'); process.exit(1); }, 120000).unref();
const crop = process.env.CROP?.split(',').map(Number), clip = crop && { x: (size.width - crop[0]) / 2, y: (size.height - crop[1]) / 2, width: crop[0], height: crop[1] };
const browser = await launch();
for (const path of process.env.PAGES.split(',')) {
  const page = await open(browser, size, {});
  await page.goto(pathToFileURL(resolve(path)).href);
  await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene?.live);
  await page.waitForTimeout(1500);
  await page.keyboard.press('a', { delay: 60 }); await page.waitForTimeout(900);
  await page.getByRole('button', { name: /on my own/i }).click({ timeout: 2500 }).catch(() => {});
  for (const [i, step] of steps.entries()) {
    const s = await page.evaluate(async (step) => {
      const { app, runtime, scene } = pressAnyKeyApp, all = runtime.netlist.blockList, box = all.find((b) => b.id === 'processor'); scene.prepare();
      const whole = { x: Math.min(...all.map((b) => b.x)), y: Math.min(...all.map((b) => b.y)) }; whole.w = Math.max(...all.map((b) => b.x + b.w)) - whole.x; whole.h = Math.max(...all.map((b) => b.y + b.h)) - whole.y;
      await app.flyTo(step === 'machine' ? whole : step === 'processor' ? { x: box.x, y: box.y, w: box.w, h: box.h } : { x: box.x + box.w / 2, y: box.y + box.h / 2, s: step }, { duration: 0 });
      return app.camera.s;
    }, step);
    await page.waitForTimeout(1000);
    rows[i].push([s, (await page.screenshot({ scale: 'device', clip })).toString('base64')]);
  }
  if (page.problems.length) console.log(path, page.problems.slice(0, 3));
}
const wide = crop ? crop[0] : size.width * (size.phone ? 1 : 0.95), sheet = await browser.newPage({ viewport: { width: Math.ceil(2 * (wide + 10) + 10), height: 600 }, deviceScaleFactor: crop ? 2 : 1 });
await sheet.setContent(`<body style="margin:10px;background:#444;display:grid;grid-template-columns:repeat(2,${wide}px);gap:10px;font:16px monospace;color:#fff">${rows.flatMap((r, i) => r.map(([s, png], k) => `<div>${steps[i]} at ${s.toFixed(3)}, ${k ? 'new' : 'old'}<img style="width:100%;display:block" src="data:image/png;base64,${png}"></div>`)).join('')}`);
await sheet.waitForTimeout(400);
const name = `shots/scene/${process.env.NAME || 'position'}${size.phone ? '-phone' : ''}${CHROME ? '-chrome' : ''}.png`;
await sheet.screenshot({ path: name, fullPage: true }); console.log(name); process.exit(0);
