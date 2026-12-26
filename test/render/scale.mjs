// The canvas is as fine as the screen says, but on a touch screen never finer than 3 device pixels to one of the page:
// at 4 a picture takes about one and a half times as long to paint. The first picture (src/ui/first.js) and the app
// (fitCanvas in src/ui/app.js) must agree, or the canvas changes its size when the app takes over.
//   PAK_PAGE=<page> [PAK_ENGINE=chrome] node test/render/scale.mjs
import assert from 'node:assert/strict';
import { launch, PAGE } from '../tour/engine.mjs';

const browser = await launch();
let touched = 0;
try {
  for (const [w, h, scale, touch] of [[1440, 900, 1, false], [1440, 900, 2, false], [640, 400, 4, false], [390, 844, 2, true], [390, 844, 3, true], [412, 915, 3.5, true], [412, 915, 4, true]]) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch, reducedMotion: 'reduce' }), page = await context.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // Every size any canvas ever has, from the first picture on.
    await page.addInitScript(() => { window.canvasSizes = new Set(); const look = () => { document.querySelectorAll('canvas').forEach((c) => canvasSizes.add(c.width + 'x' + c.height)); requestAnimationFrame(look); }; new MutationObserver(look).observe(document, { childList: true, subtree: true }); requestAnimationFrame(look); });
    await page.goto(PAGE);
    await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
    await page.keyboard.press('g', { delay: 60 }); await page.waitForTimeout(700);
    const seen = await page.evaluate(() => ({ coarse: matchMedia('(pointer: coarse)').matches, scene: [document.querySelector('#scene').width, document.querySelector('#scene').height], wide: innerWidth, high: innerHeight, all: [...canvasSizes] }));
    const limit = seen.coarse ? Math.min(scale, 3) : scale, want = [Math.round(seen.wide * limit), Math.round(seen.high * limit)];
    assert.deepEqual(seen.scene, want, `${w}x${h} at scale ${scale}${touch ? ', touch' : ''}: the canvas is ${seen.scene}`);
    const full = seen.all.map((s) => s.split('x').map(Number)).filter(([a]) => a >= seen.wide); // canvases as wide as the window: the first picture and the app's
    assert.ok(full.every(([a, b]) => a === want[0] && b === want[1]), `${w}x${h} at scale ${scale}: the canvas changed its size, ${seen.all.join(' ')}`);
    assert.deepEqual(errors, []);
    if (seen.coarse && scale > 3) touched++;
    console.log(`ok  ${w}x${h} at scale ${scale}${touch ? ', touch' : ''}${touch && !seen.coarse ? ' (this engine reports no coarse pointer: the limit is not tried here)' : ''}: canvas ${seen.scene.join('x')}, one size from the first picture on`);
    await context.close();
  }
} finally { await browser.close(); }
console.log(touched ? `SCALE OK, the limit of 3 seen at work ${touched} times` : 'SCALE OK (the limit of 3 was not tried: no coarse pointer in this engine)');
