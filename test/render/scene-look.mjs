// Shots of the circuit levels: node test/render/scene-look.mjs --out <prefix> name:x,y,s [name:x,y,s ...]
// PAK_PAGE=build/scene.html chooses the page. SETUP=<js> runs once before the shots (async allowed).
// SIZE=1440x900  DPR=2  UI=1 keeps the shell's panels in the picture.
import { launch, PAGE } from './engine.mjs';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pictureOut } from './out.mjs';

const [picture, views] = pictureOut(true);
if (!picture) { console.error('--out <prefix> is needed'); process.exit(2); }
mkdirSync(dirname(picture('x')), { recursive: true });
const [width, height] = (process.env.SIZE || '1440x900').split('x').map(Number);
const browser = await launch();
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: +(process.env.DPR || 2) });
await context.addInitScript(() => { try { localStorage.setItem('press-any-key.hinted', '1'); } catch { /* private */ } });
const page = await context.newPage();
page.on('pageerror', (e) => console.log('PAGE ERROR', e.stack || String(e)));
page.on('console', (m) => { if (m.type() !== 'debug') console.log('[' + m.type() + ']', m.text()); });
await page.goto(PAGE);
await page.waitForFunction(() => !!globalThis.pressAnyKeyApp);
await page.waitForTimeout(+(process.env.BOOT || 1500));
if (!process.env.UI) await page.addStyleTag({ content: 'body > *:not(canvas):not(:has(canvas)), body *:not(canvas):not(:has(canvas)) { visibility: hidden !important; }' });
const setup = process.env.SETUP;
if (setup) console.log('setup =>', JSON.stringify(await page.evaluate(`(async () => { const { app, runtime, scene } = pressAnyKeyApp; ${setup} })()`)));
for (const view of views) {
  const [name, at] = view.split(':');
  const [x, y, s] = at.split(',').map(Number);
  await page.evaluate(({ x, y, s }) => {
    const cam = pressAnyKeyApp.app.camera;
    cam.flyTo({ x, y, s }, { duration: 0 });
    Object.assign(cam, { x, y, s });
    pressAnyKeyApp.app.invalidate();
  }, { x, y, s });
  await page.waitForTimeout(220);
  await page.screenshot({ path: picture(name) });
}
await browser.close();
