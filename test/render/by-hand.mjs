// A reader who moves the drawing by hand never ends over bare board: PAK_PAGE=build/name.html [PAK_ENGINE=chrome] node test/render/by-hand.mjs
// Real wheel, drags, keys and buttons on a desk, two fingers on a phone, over the places with the least in them: the lower part of the
// control block, the ground beside the processor's blocks, between the registers and the blocks, in the memories and between the caps.
// A second after each move the free window must hold a gate, a cap or a word. Then: two fingers are exact while they move and nothing
// jumps where the limit is met; and a gap can be crossed at the scale one is at.
import { strict as assert } from 'node:assert';
import { launch, PAGE, CHROME } from './engine.mjs';
const browser = await launch(), wrong = [], said = [];
const PLACES = { control: [650, 1500], ground: [500, 3200], between: [1050, 2380], ram: [3200, 380], rom: [2700, 200], caps: [3000, 1010], port: [600, 1760], edge: [3200, 3600] };
const open = async (options) => {
  const page = await (await browser.newContext({ deviceScaleFactor: 1, locale: 'en-US', ...options })).newPage();
  page.on('pageerror', (e) => wrong.push(e.message));
  await page.goto(PAGE);
  await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
  await page.evaluate(() => {
    const { app, runtime, scene } = window.pressAnyKeyApp, { netlist } = runtime, cam = app.camera;
    app.explore();
    window.holds = () => {
      const f = cam.free, a = cam.screenToWorld(f.x, f.y), b = cam.screenToWorld(f.x + f.w, f.y + f.h);
      for (let g = 0; g < netlist.nGates; g++) if (netlist.gX[g] + 3 > a.x && netlist.gX[g] + 1 < b.x && netlist.gY[g] + 3 > a.y && netlist.gY[g] + 1 < b.y) return 'gate';
      for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) {
        const p = cam.screenToWorld(f.x + (f.w * i) / 24, f.y + (f.h * j) / 24), hit = scene.pick(p.x, p.y, cam.s);
        if (hit && /^(key:|rom@|ram@)/.test(hit.id) && hit.bbox.h * cam.s < 1.6 * Math.min(f.w, f.h)) return hit.id;
        if (hit && hit.named) return hit.id;
      }
      return '';
    };
    window.at = (x, y, s) => { app.flyTo({ x, y, s }, { duration: 0 }); cam.onInput(); };
  });
  await page.waitForTimeout(700);
  return page;
};
const view = (page) => page.evaluate(() => { const c = window.pressAnyKeyApp.app.camera; return { x: c.x, y: c.y, s: c.s, moving: c.moving }; });
const check = async (page, what) => {
  await page.waitForTimeout(700);
  await page.waitForFunction(() => !window.pressAnyKeyApp.app.camera.moving);
  await page.waitForTimeout(700);
  await page.waitForFunction(() => !window.pressAnyKeyApp.app.camera.moving);
  const held = await page.evaluate(() => window.holds()), v = await view(page);
  if (!held) wrong.push(`${what}: nothing in the window at ${v.x.toFixed(0)}, ${v.y.toFixed(0)}, scale ${v.s.toFixed(1)}`);
  return v;
};
const at = (page, [x, y], s) => page.evaluate(([a, b, c]) => window.at(a, b, c), [x, y, s]);

async function desk() {
  const page = await open({ viewport: { width: 1440, height: 900 } });
  for (const [name, place] of Object.entries(PLACES)) {
    await at(page, place, 1);
    await page.mouse.move(720, 420);
    for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, -240); await page.waitForTimeout(16); }
    const v = await check(page, `wheel over ${name}`);
    said.push(`${name} ${v.s.toFixed(1)}`);
    await at(page, place, 0.7);
    for (let i = 0; i < 16; i++) { await page.keyboard.press('Alt+ArrowUp'); await page.waitForTimeout(30); }
    const k = await check(page, `keys over ${name}`);
    if (k.s < 8) wrong.push(`keys over ${name}: the button stops at ${k.s.toFixed(1)}`);
  }
  // A drag from the last gates of the control block down into the bare part, at a scale at which gates are read.
  for (const s of [9, 30]) {
    await at(page, [600, 1345], s);
    for (let i = 0; i < 4; i++) {
      await page.mouse.move(720, 760);
      await page.mouse.down();
      await page.mouse.move(720, 160, { steps: 6 });
      await page.mouse.up();
    }
    await check(page, `drag at ${s}`);
  }
  await at(page, [600, 1345], 12);
  await page.evaluate(() => document.querySelector('canvas').focus());
  await page.keyboard.down('ArrowDown');
  await page.waitForTimeout(900);
  await page.keyboard.up('ArrowDown');
  await check(page, 'arrow key');
  // The gap can be crossed: drags one after the other reach the video port, 300 units below, at the scale they began with.
  await at(page, [600, 1345], 12);
  const from = await view(page);
  for (let i = 0; i < 9; i++) { await page.mouse.move(720, 760); await page.mouse.down(); await page.mouse.move(720, 160, { steps: 4 }); await page.waitForTimeout(80); await page.mouse.up(); }
  const over = await view(page);
  if (Math.abs(over.s / from.s - 1) > 0.001 || over.y < from.y + 280) wrong.push(`the gap is not crossed: from ${from.y.toFixed(0)} to ${over.y.toFixed(0)}, scale ${from.s.toFixed(1)} to ${over.s.toFixed(1)}`);
  await page.context().close();
}

/** Two fingers, in Chrome by the protocol, else as pointer events: the point between them stays under them while the scale may still grow. */
async function phone() {
  const page = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const [name, place] of Object.entries(PLACES)) {
    await at(page, place, 2);
    const r = await page.evaluate(async () => {
      const { app } = window.pressAnyKeyApp, cam = app.camera, el = document.querySelector('canvas'), f = cam.free, cx = f.x + f.w * 0.6, cy = f.y + f.h * 0.4;
      const fire = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true, isPrimary: id === 11 }));
      const next = () => new Promise((r) => requestAnimationFrame(r));
      let d = 20, drift = 0, jump = 0, d0 = 20;
      fire('pointerdown', 11, cx - d, cy); fire('pointerdown', 12, cx + d, cy);
      const p0 = cam.screenToWorld(cx, cy);
      let s = cam.s;
      const move = async (to) => {
        d = to;
        fire('pointermove', 11, cx - d, cy); fire('pointermove', 12, cx + d, cy);
        await next();
        const p = cam.worldToScreen(p0.x, p0.y);
        drift = Math.max(drift, Math.hypot(p.x - cx, p.y - cy));
        jump = Math.max(jump, Math.abs(Math.log(cam.s / s)));
        s = cam.s;
      };
      for (let i = 0; i < 40; i++) await move(d * 1.05);
      const top = cam.s;
      for (let i = 0; i < 5; i++) await move(d / 1.05);
      const back = top / cam.s;
      fire('pointerup', 11, cx - d, cy); fire('pointerup', 12, cx + d, cy);
      return { drift, jump, top, back, d0 };
    });
    if (r.drift > 1.5 || r.jump > 0.06 || Math.abs(r.back - 1.05 ** 5) > 0.01) wrong.push(`two fingers over ${name}: ${JSON.stringify(r)}`);
    await check(page, `two fingers over ${name}`);
    // One finger, letting go over whatever is there.
    await page.evaluate(async () => {
      const el = document.querySelector('canvas'), fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 21, pointerType: 'touch', clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true, isPrimary: true }));
      for (let k = 0; k < 2; k++) { fire('pointerdown', 200, 500); for (let y = 500; y > 150; y -= 25) { fire('pointermove', 200, y); await new Promise((r) => requestAnimationFrame(r)); } fire('pointerup', 200, 150); }
    });
    await check(page, `one finger from ${name}`);
  }
  await page.context().close();
}
/** The canvas has 3 px to one of the page at most on a phone, and as many as the screen everywhere else. */
async function finest() {
  for (const [scale, touch, want] of [[1, true, 1], [2, true, 2], [2.625, true, 2.625], [3, true, 3], [3.5, true, 3], [4, true, 3], [2, false, 2], [4, false, 4]]) {
    const page = await open({ viewport: { width: 412, height: 915 }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch });
    const got = await page.evaluate(() => { const c = document.querySelector('#scene'), b = c.getBoundingClientRect(); return [c.width, c.height, b.width, b.height]; });
    if (String(got) !== String([Math.round(412 * want), Math.round(915 * want), 412, 915])) wrong.push(`canvas at device scale ${scale}${touch ? ' with touch' : ''}: ${got}`);
    await page.context().close();
  }
}
try { await Promise.all([desk(), phone(), finest()]); } finally { await browser.close(); }
console.log(`by hand${CHROME ? ' (Chrome)' : ''}: the wheel ends at ${said.join(', ')}`);
assert.deepEqual(wrong, []);
console.log('by hand: every move ends with something in the window');
