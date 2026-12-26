// Leaving the tour with the Escape key, from the deepest stop and from the first one: the whole machine is framed.
//   PAK_PAGE=build/tour.html node test/tour/leave.mjs
import { strict as assert } from 'node:assert';
import { launch, PAGE, SIZES } from './engine.mjs';
const browser = await launch();
try {
  for (const name of ['1440x900', '390x844']) {
    const size = SIZES.find((s) => s.name === name);
    const page = await (await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: !!size.phone, isMobile: !!size.phone })).newPage();
    await page.goto(PAGE);
    await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
    await page.waitForTimeout(500);
    await page.keyboard.press('g', { delay: 60 });
    await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
    for (const id of ['transistor', 'switch']) {
      await page.evaluate(async (to) => {
        const { tour } = window.pressAnyKeyApp;
        tour.start(); // begins at the first stop
        for (let n = 0; tour.stops[tour.index].id !== to || tour.busy; n++) { if (n > 600) throw new Error('stuck'); tour.next(); await new Promise((r) => setTimeout(r, 25)); }
      }, id);
      await page.waitForTimeout(900);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      await page.waitForFunction(() => !window.pressAnyKeyApp.app.camera.moving, null, { timeout: 5000 });
      const seen = await page.evaluate(() => {
        const { app: { camera: c }, scene: { home: b }, tour } = window.pressAnyKeyApp, a = c.worldToScreen(b.x, b.y), z = c.worldToScreen(b.x + b.w, b.y + b.h), f = c.free;
        return { active: tour.active, inside: a.x >= f.x - 1 && a.y >= f.y - 1 && z.x <= f.x + f.w + 1 && z.y <= f.y + f.h + 1, fills: Math.max((z.x - a.x) / f.w, (z.y - a.y) / f.h) };
      });
      console.log(`  ${name}, Escape at ${id}: ${JSON.stringify(seen)}`);
      assert.ok(!seen.active && seen.inside && seen.fills > 0.7, `${name} ${id}`);
      if (id === 'transistor') await page.screenshot({ path: `shots/tour/leave-${size.width}.png` });
    }
  }
  console.log('leave: Escape leaves the reader at the whole machine');
} finally { await browser.close(); }
