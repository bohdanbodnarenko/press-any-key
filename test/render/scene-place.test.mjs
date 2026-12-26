// The breadcrumb names the place at every zoom: PAK_PAGE=build/scene.html node test/render/scene-place.test.mjs
// 1. Zoom at the adder and at the registers with the wheel, the pointer well below the middle, so that the middle of the view
//    crosses the gaps between blocks. From scale 3 on the breadcrumb must go deeper than "Processor" wherever the
//    middle lies in a part of the processor. In a gap it names no neighbour (src/ui/app.js, trail).
// 2. On a phone, in both languages, the last name must be whole for every block.
import assert from 'node:assert/strict';
import { launch, open } from '../browser.mjs';
const browser = await launch();
const crumbs = () => [...document.querySelectorAll('nav.where li')].map((l) => l.textContent.trim() || '…');
const put = (page, x, y, s) => page.evaluate(({ x, y, s }) => {
  const { app } = pressAnyKeyApp, c = app.camera, f = c.free;
  c.stop?.(); Object.assign(c, { x: x - (f.x + f.w / 2 - innerWidth / 2) / s, y: y - (f.y + f.h / 2 - innerHeight / 2) / s, s }); app.invalidate();
  return new Promise((ok) => setTimeout(ok, 60));
}, { x, y, s });
{
  const page = await open(browser, { width: 1440, height: 900, scale: 1 }, { hash: '#2200,2700,1' });
  await page.waitForTimeout(800);
  for (const [name, x, y, want] of [['adder', 3056, 2640.5, /Adder|Arithmetic/], ['registers', 2228, 1800, /Registers/]]) {
    await page.keyboard.press('Home');
    await page.waitForTimeout(1300);
    const at = await page.evaluate(({ x, y }) => pressAnyKeyApp.app.camera.worldToScreen(x, y), { x, y });
    await page.mouse.move(at.x, at.y);
    const seen = [];
    for (let i = 0; i < 34; i++) {
      await page.mouse.wheel(0, -90);
      await page.waitForTimeout(90);
      const [s, within] = await page.evaluate(() => {
        const { app, runtime: { netlist: n } } = pressAnyKeyApp, c = app.camera, f = c.free, p = c.screenToWorld(f.x + f.w / 2, f.y + f.h / 2);
        return [c.s, n.blockList.some((b) => !['machine', 'processor'].includes(b.id) && p.x >= b.x && p.y >= b.y && p.x <= b.x + b.w && p.y <= b.y + b.h)];
      });
      seen.push([s, await page.evaluate(crumbs), within]);
    }
    const deep = seen.filter(([s]) => s >= 3), poor = deep.filter(([, c, within]) => within && c.length < 3);
    console.log(name, deep.map(([s, c]) => s.toFixed(1) + ' ' + c[c.length - 1]).join(' | '));
    assert.ok(deep.length > 5, 'the zoom went past scale 3');
    assert.equal(poor.length, 0, `${name}: only "${poor[0]?.[1].join(' > ')}" at scale ${poor[0]?.[0]}`);
    assert.ok(want.test(deep.at(-1)[1].join(' > ')), deep.at(-1)[1].join(' > '));
  }
  assert.deepEqual(page.problems, []);
}
for (const lang of ['en', 'uk']) {
  const page = await open(browser, { width: 390, height: 844, scale: 2, phone: true }, { lang, hash: '#3056,2640,3' });
  await page.waitForTimeout(800);
  const blocks = await page.evaluate(() => pressAnyKeyApp.runtime.netlist.blockList.map(({ id, x, y, w, h }) => ({ id, x: x + w / 2, y: y + h / 2 })));
  const cut = [];
  for (const { id, x, y } of blocks) for (const s of [3, 6, 20]) {
    await put(page, x, y, s);
    const bad = await page.evaluate(() => {
      const li = [...document.querySelectorAll('nav.where li')].at(-1), e = li.querySelector('span') || li.firstChild, b = e.getBoundingClientRect();
      const out = e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' || b.right > innerWidth || e.scrollHeight > e.parentElement.clientHeight + 1;
      return out ? e.textContent : '';
    });
    if (bad) cut.push(`${id} ${s}: ${bad}`);
  }
  console.log(lang, 'phone:', blocks.length * 3, 'places, last name cut at', cut.length, cut.slice(0, 5).join('; '));
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/crumb-${lang}.png` });
  assert.deepEqual(cut, []);
}
await browser.close();
console.log('ok');
