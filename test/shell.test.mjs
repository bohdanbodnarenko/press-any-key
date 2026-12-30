// The feel and access tests of DIRECTION.md that a machine can judge, in headless WebKit.
//   node --test test/shell.test.mjs            builds build/shell.html (or PAK_PAGE), never index.html
//   node --test --test-name-pattern=motion test/shell.test.mjs    a part of it
// One browser. What measures motion runs alone; the rest runs four pages at a time.
import { test as each, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from '../build.mjs';
import { Camera, LabelFade, WheelSense } from '../src/ui/camera.js';
import { T } from '../src/ui/tokens.js';
import { STR } from '../src/strings.js';
import { TOUR_TEXT } from '../src/tour/text.js';
import { pack } from '../src/panels/send.js';
import { next } from './shard.mjs';
// PAK_SHARD=i/n: this process registers only its share of the tests (test/shard.mjs). Without it, all of them.
const test = (...of) => (next() ? each(...of) : undefined);

process.env.PAK_PAGE = process.env.PAK_PAGE || 'build/shell.html';
const { launch: launchWebKit, locate, open, SIZES, PAGE } = await import('./browser.mjs');
// PAK_ENGINE=chrome runs the same tests in the installed Chrome, headless.
const launch = process.env.PAK_ENGINE !== 'chrome' ? launchWebKit : () => createRequire(import.meta.url)(locate().pkg).chromium.launch({
  executablePath: process.env.PAK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, timeout: 30000, args: ['--disable-features=MacAppCodeSignClone'],
});
const [WIDE, TABLET, PHONE] = SIZES;
// Places in the drawing, asked from the page itself, so that the tests outlive the next layout.
let FREE; // the address of a view over the pixels of the screen, outside the tour
let AT; // screen: its middle; gates: a view of a few gates of the adder; gate: one of them; bit: x10, bit 5; end: the machine's far corner
let browser;
before(async () => {
  await build({ out: process.env.PAK_PAGE || 'build/test-page.html', quiet: true });
  browser = await launch();
  const page = await open(browser, WIDE, {});
  AT = await page.evaluate(async () => {
    while (!window.pressAnyKeyApp) await new Promise((r) => setTimeout(r, 20));
    const { scene, runtime: { netlist: n } } = pressAnyKeyApp, { screen, machine, adderBit } = scene.places, mid = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    const row = n.arrays.find((a) => a.id === 'registers'), { x, y, w, h } = adderBit(5);
    let bit = null, gate = null; // bit 5 is found by its wire's name, on whichever side bit 31 stands
    for (let i = 0; i < row.qNet.length; i++) if (n.netName(row.qNet[i]) === 'x10[5]') bit = { x: row.x + ((i % row.cols) + 0.5) * row.cw, y: row.y + (Math.floor(i / row.cols) + 0.5) * row.ch };
    for (let g = 0; g < n.nGates && !gate; g++) {
      if (n.gX[g] < x || n.gY[g] < y || n.gX[g] > x + w || n.gY[g] > y + h || !n.netName(n.gOut[g]).includes('@(')) continue;
      const hit = scene.pick(n.gX[g] + 2, n.gY[g] + 2, 12);
      if (hit && hit.kind === 'gate' && hit.id === g) gate = { x: n.gX[g] + 2, y: n.gY[g] + 2 };
    }
    return { screen: mid(screen), bit, gate, gates: { x: gate.x - 15, y: gate.y - 11, w: 30, h: 22 }, end: { x: machine.x + machine.w * 0.8, y: machine.y + machine.h * 0.95 } };
  });
  FREE = `#${Math.round(AT.screen.x)},${Math.round(AT.screen.y)},1.5`;
  await page.context().close();
});
// A browser that does not close holds up nobody: after ten seconds this says so and ends (which ends the browser too).
after(async () => {
  let limit;
  const late = new Promise((r) => { limit = setTimeout(r, 10000, true); });
  if (await Promise.race([browser?.close(), late])) { console.log('close timed out'); setTimeout(() => process.exit(), 1000); }
  clearTimeout(limit);
});

/** In the page: framed() -> the boxes on the screen of what the present view is there to show: the whole machine; at the tour's end
    the reader's letter in its frame and the count under it, as the tour says it painted them, which then have to be inside
    the free view too (the machine's screen is larger than the window there, on purpose); or, while
    the opening card stands before a closer view, the screen, the memories and the keyboard (on a phone the lines of the
    screen alone). lying(selector) -> the visible elements that lie over one of them. */
function sight() {
  globalThis.framed = () => {
    const { camera: c } = pressAnyKey, { scene, runtime } = pressAnyKeyApp, { places, home } = scene, card = document.querySelector('.intro');
    const close = card && card.offsetWidth > 0 && c.s > 1.1 * c.viewOf(home, 16).s, a = runtime.netlist.arrays.find((e) => e.id === 'vram');
    const { tour } = pressAnyKeyApp;
    if (tour.active && tour.ended) { // no picture, or half of one, is a fault and not an empty list
      const { letter, count } = tour.picture;
      return Object.entries({ letter, count }).map(([id, { x, y, w, h }]) => { if (!(w > 0 && h > 0)) throw new Error(`the ${id} at the end of the tour has no size`); return { id, end: true, l: x, t: y, r: x + w, b: y + h }; });
    }
    const parts = !close ? { machine: home } : innerWidth < 720 ? { lines: { x: a.x, y: a.y, w: a.cols * a.cw, h: a.rows * a.ch } } : { screen: places.screen, rom: places.rom, ram: places.ram, kbd: places.kbd };
    return Object.entries(parts).map(([id, b]) => { const p = c.worldToScreen(b.x, b.y), q = c.worldToScreen(b.x + b.w, b.y + b.h); return { id, l: p.x, t: p.y, r: q.x, b: q.y }; });
  };
  globalThis.lying = (selector) => { const boxes = framed(); const f = pressAnyKey.camera.free; return [...boxes.filter((m) => m.end && (m.l < f.x - 0.5 || m.t < f.y - 0.5 || m.r > f.x + f.w + 0.5 || m.b > f.y + f.h + 0.5)).map((m) => `the ${m.id} leaves the free view`), ...[...document.querySelectorAll(selector)].filter((e) => e.offsetWidth && getComputedStyle(e).opacity !== '0')
    .filter((e) => { const o = e.getBoundingClientRect(); return boxes.some((m) => o.left < m.r - 1 && o.right > m.l + 1 && o.top < m.b - 1 && o.bottom > m.t + 1); }).map((e) => e.className)]; };
}
/** Opens a page, runs fn, closes; fails on any page error. */
async function withPage(size, options, fn) {
  const page = await open(browser, size, options);
  page.setDefaultTimeout(10000); // long, because other work on this Mac can hold a page up for seconds
  try {
    await page.waitForTimeout(150);
    await page.evaluate(recorder);
    await page.evaluate(sight);
    const out = await fn(page);
    assert.deepEqual(page.problems, [], 'page errors');
    return out;
  } finally {
    await page.context().close();
  }
}

/** In the page: rec.start(px, py) samples the camera after every frame; rec.stop() returns the samples. */
function recorder() {
  const { camera: cam } = globalThis.pressAnyKey;
  let on = false, rows = [], anchor = null, at = null;
  const tick = () => {
    if (!on) return;
    const p = anchor && cam.worldToScreen(anchor.x, anchor.y);
    rows.push({ t: performance.now(), x: cam.x, y: cam.y, s: cam.s, moving: cam.moving, off: p ? Math.hypot(p.x - at.x, p.y - at.y) : 0 });
    requestAnimationFrame(tick);
  };
  globalThis.rec = {
    start(px, py) {
      rows = [];
      on = true;
      at = { x: px, y: py };
      anchor = px === undefined ? null : cam.screenToWorld(px, py);
      requestAnimationFrame(tick);
    },
    stop() { on = false; return rows; },
  };
}
/** Two more frames of the page: on a busy Mac a fixed wait can end before the page has drawn once. */
const drawn = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
/** From the opening: press a key, then take one of the card's two ways on. */
async function answer(page, way) {
  await page.keyboard.press('a', { delay: 60 });
  await page.locator('.intro .go .solid').waitFor();
  await page.locator(way === 'follow' ? '.intro .go .solid' : '.intro .go .btn:not(.solid)').click();
  await page.waitForTimeout(80);
  await settle(page);
}
/** On one's own at the whole machine: "Explore on my own" stays at the opening's view, "Whole machine" is the next press. */
async function alone(page) {
  await answer(page, 'explore');
  await page.evaluate(() => { pressAnyKey.goHome(); });
  await page.waitForTimeout(80);
  await settle(page);
}
/** In a hurry through the tour, to its end: the last card offers what to do next. */
async function toEnd(page) {
  await page.evaluate(async () => { const { tour } = pressAnyKeyApp; for (let i = 0; i < 90 && !tour.ended; i++) { tour.next(); await new Promise((r) => setTimeout(r, 25)); } });
  await page.locator('.card .choices').waitFor({ timeout: 3000 });
  await page.waitForTimeout(100);
  await settle(page);
}
/** In a hurry: while a stop of the tour is still playing, Next again finishes it. */
async function rested(page) {
  // Asked and pressed in one go: a stop that ends by itself in between would be left.
  for (let k = 0; k < 30 && await page.evaluate(() => { const { tour } = pressAnyKeyApp, { busy } = tour; if (busy) tour.next(); return busy; }); k++) await page.waitForTimeout(40);
  await page.waitForTimeout(60);
  await settle(page);
}
/** The camera has stood still for four frames: between a press and the flight it leads to there can be a still one or two. */
const settle = (page) => page.evaluate(async () => {
  const { camera } = globalThis.pressAnyKey, from = performance.now();
  for (let still = 0; still < 4; still = camera.moving ? 0 : still + 1) {
    await new Promise(requestAnimationFrame);
    if (performance.now() - from > 10000) throw new Error('the camera has been moving for ten seconds');
  }
});
const view = (page) => page.evaluate(() => { const c = globalThis.pressAnyKey.camera; return { x: c.x, y: c.y, s: c.s }; });
const crumbs = (page) => page.locator('.where button').allInnerTexts();
const frameOf = (rows) => rows.map((r, i) => (i ? r.t - rows[i - 1].t : 0)).slice(1).sort((a, b) => a - b)[Math.floor(rows.length / 2)] || 34;
const max = (list) => list.reduce((a, b) => Math.max(a, b), 0);

/** Scale moves one way only and never passes where it ends. */
function assertOneWay(rows, what) {
  const end = rows.at(-1).s, up = end > rows[0].s;
  for (let i = 1; i < rows.length; i++) {
    assert.ok(up ? rows[i].s >= rows[i - 1].s - 1e-9 : rows[i].s <= rows[i - 1].s + 1e-9, `${what}: scale reversed at sample ${i}`);
  }
}

describe('motion', { concurrency: 1 }, () => {
  test('zoom stays anchored under the pointer and settles without overshoot', async (c) => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const worst = {};
      for (const [name, px, py, dy] of [['wheel in', 1100, 250, -120], ['wheel out', 260, 640, 120]]) {
        await page.mouse.move(px, py);
        await page.evaluate(([x, y]) => rec.start(x, y), [px, py]);
        for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(40); }
        await settle(page);
        const rows = await page.evaluate(() => rec.stop());
        worst[name] = max(rows.map((r) => r.off));
        assert.ok(rows.at(-1).s !== rows[0].s, `${name} did not zoom`);
        assertOneWay(rows, name);
      }
      worst['trackpad pinch'] = await page.evaluate(async () => {
        const el = document.querySelector('#scene');
        rec.start(500, 300);
        for (let i = 0; i < 20; i++) {
          el.dispatchEvent(new WheelEvent('wheel', { deltaY: -6, ctrlKey: true, clientX: 500, clientY: 300, bubbles: true, cancelable: true }));
          await new Promise(requestAnimationFrame);
        }
        await new Promise((r) => setTimeout(r, 500));
        return Math.max(...rec.stop().map((r) => r.off));
      });
      worst['Safari gesture'] = await page.evaluate(async () => {
        const el = document.querySelector('#scene'), before = pressAnyKey.camera.s;
        const send = (type, scale) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clientX: 900, clientY: 600, scale }));
        rec.start(900, 600);
        send('gesturestart', 1);
        for (let i = 1; i <= 20; i++) { send('gesturechange', 1 - i * 0.03); await new Promise(requestAnimationFrame); }
        send('gestureend', 0.4);
        const rows = rec.stop();
        if (Math.abs(pressAnyKey.camera.s / before - 0.4) > 0.01) throw new Error('gesture scale not followed');
        return Math.max(...rows.map((r) => r.off));
      });
      for (const k in worst) {
        c.diagnostic(`anchor error, ${k}: ${worst[k].toExponential(1)} px`);
        assert.ok(worst[k] < 1, `${k}: ${worst[k]} px`);
      }
    });
  });

  test('two fingers: the points under them stay under them; one finger pans on', async (c) => {
    await withPage(PHONE, { hash: FREE }, async (page) => {
      const r = await page.evaluate(async () => {
        const el = document.querySelector('#scene'), cam = pressAnyKey.camera;
        const send = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: id === 11 }));
        send('pointerdown', 11, 150, 300);
        send('pointerdown', 12, 250, 300);
        const a = cam.screenToWorld(150, 300), b = cam.screenToWorld(250, 300);
        let off = 0;
        for (let i = 1; i <= 20; i++) {
          const ax = 150 - i * 3, bx = 250 + i * 2, y = 300 + i * 2;
          send('pointermove', 11, ax, y);
          send('pointermove', 12, bx, y);
          const p = cam.worldToScreen(a.x, a.y), q = cam.worldToScreen(b.x, b.y);
          off = Math.max(off, Math.hypot(p.x - ax, p.y - y), Math.hypot(q.x - bx, q.y - y));
          await new Promise(requestAnimationFrame);
        }
        const before = { ...cam.screenToWorld(90, 340) };
        send('pointerup', 12, 290, 340);
        const lift = cam.worldToScreen(before.x, before.y);
        send('pointermove', 11, 120, 340);
        const after = cam.worldToScreen(before.x, before.y);
        send('pointerup', 11, 120, 340);
        return { off, lift: Math.hypot(lift.x - 90, lift.y - 340), pan: after.x - 90 };
      });
      c.diagnostic(`pinch error ${r.off.toExponential(1)} px, jump on lifting a finger ${r.lift.toExponential(1)} px`);
      assert.ok(r.off < 1 && r.lift < 1);
      assert.ok(Math.abs(r.pan - 30) < 1, `remaining finger moved the drawing ${r.pan} px, expected 30`);
    });
  });

  test('flights take 400 to 900 ms and end exactly on target', async (c) => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const moves = [
        ['Home', () => page.keyboard.press('Home')],
        ['double-click a block', () => page.mouse.dblclick(720, 250)],
        ['Escape', () => page.keyboard.press('Escape')],
        ['far flight', () => page.evaluate((to) => { pressAnyKey.flyTo(to); }, AT.gates)],
      ];
      for (const [name, go] of moves) {
        await page.evaluate(() => rec.start());
        await go();
        await page.waitForTimeout(60);
        await settle(page);
        const rows = await page.evaluate(() => rec.stop());
        const flying = rows.filter((r) => r.moving), ms = flying.at(-1).t - flying[0].t, frame = frameOf(rows);
        c.diagnostic(`${name}: ${Math.round(ms)} ms (frame ${Math.round(frame)} ms)`);
        // Sampling misses up to a frame at each end; a dropped frame can add one.
        assert.ok(ms >= T.motion.camMin - 2 * frame && ms <= T.motion.camMax + 2 * frame, `${name}: ${ms} ms`);
      }
    });
  });

  test('a flight can be interrupted at any moment without a jump', async (c) => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const worst = await page.evaluate(async (AT) => {
        const el = document.querySelector('#scene'), { camera: cam } = pressAnyKey, out = {};
        const frames = async (n) => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); };
        const inputs = {
          press: () => el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, pointerType: 'mouse', button: 0, clientX: 700, clientY: 400, bubbles: true })),
          wheel: () => el.dispatchEvent(Object.defineProperty(new WheelEvent('wheel', { deltaY: -100, clientX: 700, clientY: 400, bubbles: true, cancelable: true }), 'wheelDeltaY', { value: 120 })), // a certain notch: it acts at once
          arrow: () => dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' })),
          flight: () => pressAnyKey.goHome(),
        };
        for (const name in inputs) for (const wait of [3, 7, 12]) {
          cam.set({ ...AT.screen, s: 0.5 });
          pressAnyKey.flyTo(AT.gates);
          await frames(wait);
          if (!cam.moving) throw new Error('flight over too soon');
          const a = cam.worldToScreen(cam.x, cam.y), at = { x: cam.x, y: cam.y, s: cam.s };
          inputs[name]();
          const b = cam.worldToScreen(at.x, at.y);
          out[name] = Math.max(out[name] || 0, Math.hypot(a.x - b.x, a.y - b.y) + Math.abs(cam.s / at.s - 1) * 1440);
          if (name === 'press') {
            await frames(3);
            if (cam.x !== at.x || cam.s !== at.s) throw new Error('pressing did not hold the drawing still');
          }
          el.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, pointerType: 'mouse', bubbles: true }));
          dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft' }));
          await frames(2);
        }
        return out;
      }, AT);
      c.diagnostic(`jump at the moment of input: ${JSON.stringify(worst)} px`);
      for (const k in worst) assert.ok(worst[k] < 1, `${k}: ${worst[k]} px`);
    });
  });

  test('leftover trackpad momentum does not cancel a flight, a new gesture does', async () => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const r = await page.evaluate(async () => {
        const el = document.querySelector('#scene'), { camera: cam } = pressAnyKey;
        const wheel = (dy) => el.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaX: 1, clientX: 700, clientY: 400, bubbles: true, cancelable: true }));
        const frame = () => new Promise(requestAnimationFrame);
        wheel(30); await frame(); wheel(28); await frame();
        pressAnyKey.goHome();
        for (const d of [25, 22, 19, 16]) { await frame(); wheel(d); }
        const kept = !!cam._fly;
        await new Promise((f) => setTimeout(f, 200));
        wheel(8);
        return { kept, taken: !cam._fly };
      });
      assert.deepEqual(r, { kept: true, taken: true });
    });
  });

  test('drag follows the pointer exactly, then glides with a 325 ms time constant', async (c) => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const r = await page.evaluate(async () => {
        const el = document.querySelector('#scene'), { camera: cam } = pressAnyKey;
        const send = (type, x) => el.dispatchEvent(new PointerEvent(type, { pointerId: 5, pointerType: 'mouse', button: 0, clientX: x, clientY: 400, bubbles: true }));
        send('pointerdown', 900);
        send('pointermove', 890);
        const hold = cam.screenToWorld(890, 400);
        let off = 0;
        for (let x = 870; x >= 650; x -= 20) {
          await new Promise(requestAnimationFrame);
          send('pointermove', x);
          off = Math.max(off, Math.abs(cam.worldToScreen(hold.x, hold.y).x - x));
        }
        send('pointerup', 650);
        const rows = [];
        const t0 = performance.now(), x0 = cam.x;
        while (cam.moving && performance.now() - t0 < 4000) {
          await new Promise(requestAnimationFrame);
          rows.push([performance.now() - t0, (cam.x - x0) * cam.s]);
        }
        return { off, rows };
      });
      const total = r.rows.at(-1)[1];
      const reached = r.rows.find(([, d]) => d >= total * (1 - Math.exp(-1)))[0];
      c.diagnostic(`drag error ${r.off.toExponential(1)} px; glide ${Math.round(total)} px, 63% after ${Math.round(reached)} ms`);
      assert.ok(r.off < 1);
      assert.ok(total > 60, 'no glide');
      assert.ok(reached > 325 - 60 && reached < 325 + 80, `63% after ${reached} ms`);
      for (let i = 1; i < r.rows.length; i++) assert.ok(r.rows[i][1] >= r.rows[i - 1][1] - 1e-6, 'glide reversed');
    });
  });

});

describe('shell', { concurrency: 4 }, () => {
  test('double-click goes down one level at a time, Escape comes up, Home and Alt+0 go home', async (c) => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const after = async (act) => { await act(); await page.waitForTimeout(60); await settle(page); await page.waitForTimeout(80); return view(page); };
      const key = (k) => after(() => page.keyboard.press(k));
      const top = await key('Home');
      assert.deepEqual(await crumbs(page), ['Whole machine']);
      // The middle of register x10, bit 5: processor, registers, one bit, one gate, its transistors.
      const trail = [], scales = [top.s];
      for (let i = 0; i < 5; i++) {
        const at = await page.evaluate(({ x, y }) => pressAnyKey.camera.worldToScreen(x, y), AT.bit);
        const { s } = await after(() => page.mouse.dblclick(at.x, at.y));
        scales.push(s);
        trail.push((await crumbs(page)).at(-1));
        assert.equal(await page.locator('.part').isVisible(), false, 'the panel of an earlier selection stayed');
      }
      c.diagnostic(`down: ${trail.join(' > ')}; scale ${scales.map((s) => s.toFixed(1)).join(' > ')}`);
      assert.deepEqual(trail.slice(0, 2), ['Processor', 'Registers']);
      assert.match(trail[2], /bit 5/);
      assert.match(trail[3], /gate/);
      assert.match(trail[4], /gate/);
      scales.slice(1).forEach((s, i) => assert.ok(s > scales[i], 'a double-click did not go closer'));
      assert.ok(scales[4] < T.lod.transistors * (1 - T.lod.fade) && scales[5] > T.lod.transistors, 'the gate comes before its transistors');
      const up = [];
      let last = scales.at(-1);
      for (let i = 0; i < 6; i++) {
        const { s } = await key('Escape');
        assert.ok(s <= last + 1e-9, 'Escape zoomed in');
        last = s;
        up.push((await crumbs(page)).at(-1));
      }
      c.diagnostic(`up: ${up.join(' > ')}`);
      assert.equal(up.at(-1), 'Whole machine');
      assert.ok(up.includes('Registers'));
      assert.ok(Math.abs((await view(page)).s - top.s) < 1e-6);
      await key('Alt+ArrowUp');
      assert.ok((await view(page)).s > top.s * 1.1, 'Alt+Up zooms in');
      assert.deepEqual(await key('Alt+Digit0'), top);
    });
  });

  test('typing is the machine\'s: every printable key, Space, Enter and Backspace, and none moves the page', async () => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      await page.waitForTimeout(400);
      const at = await view(page), keys = ['h', 'i', ' ', '0', '+', '-', 'Enter', 'q', 'x', 'Backspace'];
      for (const key of keys) await page.keyboard.press(key, { delay: 60 });
      await page.waitForTimeout(700);
      assert.deepEqual(await view(page), at, 'a typed key moved the drawing');
      assert.equal(await page.locator('.play').getAttribute('aria-label'), 'Pause', 'a typed key stopped time');
      assert.equal(await page.evaluate(() => pressAnyKeyApp.runtime.screenText()), 'hi 0+-\nq');
      assert.match(await page.locator('#scene-screen').textContent(), /hi 0\+-/, 'the screen in words');
      // A button reached with Tab keeps its own Space; letters still go to the machine.
      for (let i = 0; i < 12 && !(await page.evaluate(() => document.activeElement.classList.contains('play'))); i++) await page.keyboard.press('Tab');
      await page.keyboard.press('w', { delay: 60 });
      await page.waitForTimeout(150);
      assert.match(await page.evaluate(() => pressAnyKeyApp.runtime.screenText()), /qw$/);
      await page.keyboard.press(' ');
      await page.waitForTimeout(80);
      assert.equal(await page.locator('.play').getAttribute('aria-label'), 'Play');
      await page.keyboard.press('z');
      await page.waitForTimeout(150);
      assert.equal(await page.locator('.notice').innerText(), 'Paused. Press play and the machine will read your key.');
      await page.keyboard.press('Alt+Space');
      await page.waitForTimeout(400);
      assert.equal(await page.locator('.notice').isVisible(), false, 'the note stays after play');
      assert.match(await page.evaluate(() => pressAnyKeyApp.runtime.screenText()), /qwz$/, 'the key pressed while paused was lost');
    });
  });

  for (const size of SIZES) {
    test(`the opening: asked within a second, answered at once, ${size.name}`, async (c) => {
      const page = await open(browser, size, { hinted: false });
      page.setDefaultTimeout(4000);
      await page.evaluate(sight);
      // The prompt is there when its pixels are lit in the video memory: 11 letters are over a hundred.
      await page.waitForFunction(() => { const { runtime: rt } = pressAnyKeyApp; return rt.litPixels ? rt.litPixels() > 100 : rt.transport.status().cycle > 2769; }, null, { polling: 20 });
      const asked = await page.evaluate(() => performance.now());
      assert.equal(await page.locator('.intro h2').innerText(), 'Press any key');
      assert.equal(await page.locator('#scene-screen').textContent(), 'Its screen shows: Press any key');
      for (const q of ['.bar', '.where', '.zoom', '.hint']) assert.ok(await page.evaluate((s) => { const e = document.querySelector(s); return !e || !e.offsetWidth || getComputedStyle(e).opacity === '0'; }, q), `${q} competes with the opening`);
      const answered = await page.evaluate(async () => {
        dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA' }));
        const t0 = performance.now(), cap = document.querySelector('.intro .cap');
        while (cap.dataset.key === undefined && performance.now() - t0 < 500) await new Promise(requestAnimationFrame);
        const shown = performance.now() - t0;
        while (pressAnyKeyApp.runtime.screenText() !== 'a' && performance.now() - t0 < 2000) await new Promise(requestAnimationFrame);
        const drawn = performance.now() - t0;
        dispatchEvent(new KeyboardEvent('keyup', { key: 'a', code: 'KeyA' }));
        return { shown, drawn };
      });
      c.diagnostic(`asked ${Math.round(asked)} ms after opening (pages run side by side), cap answers in ${Math.round(answered.shown)} ms, letter on the screen in ${Math.round(answered.drawn)} ms`);
      assert.ok(answered.shown < 50 && answered.drawn < 300, JSON.stringify(answered));
      await page.locator('.intro .go .solid').waitFor({ timeout: 1500 });
      // What the page opens on is in sight and clear of the card and the corner buttons, in both languages: the whole
      // machine, or, where the view is closer, the screen, the memories and the keyboard (on a phone the screen alone).
      for (const lang of ['en', 'uk']) {
        await page.evaluate((l) => pressAnyKey.setLanguage(l), lang);
        await page.waitForTimeout(120);
        await settle(page);
        const r = await page.evaluate(() => {
          const parts = framed(), under = lying('.intro, .corner > *');
          const thin = [...document.querySelectorAll('.panel')].filter((e) => !/^rgb\(/.test(getComputedStyle(e).backgroundColor)).map((e) => e.className);
          return { under, thin, out: parts.filter((b) => b.l < -1 || b.t < -1 || b.r > innerWidth + 1 || b.b > innerHeight + 1).map((b) => b.id) };
        });
        assert.deepEqual(r, { under: [], thin: [], out: [] }, lang);
      }
      if (size.phone) {
        await page.locator('.intro .letters button').nth(1).tap();
        await page.waitForFunction(() => pressAnyKeyApp.runtime.screenText() === 'ak', null, { timeout: 1500 });
      }
      assert.deepEqual(page.problems, []);
      await page.context().close();
    });
  }

  test('a fast typist is not talked over: at most three announcements a second, and the last one names the last key', async (c) => {
    // The third page stands for a computer too slow for the pace: a frame may step gates for a tenth of a millisecond only.
    await Promise.all([[WIDE, 'en'], [PHONE, 'uk'], [WIDE, 'uk', 0.1]].map(([size, lang, budget]) => withPage(size, { lang }, async (page) => {
      await alone(page);
      const said = await page.evaluate(async (budget) => {
        const { runtime } = pressAnyKeyApp;
        if (budget) runtime.tickBudgetMs = budget;
        const { transport } = runtime, wait = (ms) => new Promise((r) => setTimeout(r, ms)), at = [];
        transport.setSpeed(transport.speeds.findIndex((s) => s.id === 'tenth' || s.labelKey.endsWith('tenth')));
        transport.play();
        await wait(1500);
        const watch = new MutationObserver((list) => { for (const e of new Set(list.map((m) => (m.target.nodeType === 1 ? m.target : m.target.parentElement)))) if (e && e.closest('.sr')) at.push({ t: performance.now(), e: e.closest('.sr'), words: e.textContent }); });
        watch.observe(document.body, { subtree: true, childList: true, characterData: true });
        for (const key of 'qwertyuo') { // eight in one second
          const code = 'Key' + key.toUpperCase(), all = { key, code, bubbles: true, cancelable: true };
          document.activeElement.dispatchEvent(new KeyboardEvent('keydown', all));
          await wait(50);
          document.activeElement.dispatchEvent(new KeyboardEvent('keyup', all));
          await wait(75);
        }
        // Not a time but a state: the last key is read and its letter is whole. Then the last words have two beats and a half.
        const end = performance.now(), whole = () => !runtime.pendingKeys && runtime.keyInfo.code === 111 && /That took|Тактів/.test(document.querySelector('.trip p').textContent);
        while (!whole() && performance.now() - end < 40000) await wait(30);
        const late = Math.round(performance.now() - end), done = whole();
        await wait(1000);
        const texts = [...new Set(at.map((x) => x.e))].map((e) => { const own = at.filter((x) => x.e === e); return { live: e.getAttribute('aria-live'), n: own.length, most: Math.max(...own.map((x) => own.filter((y) => y.t >= x.t && y.t < x.t + 1000).length)), last: own.at(-1).words }; });
        return { speed: transport.speeds[transport.speedIndex].id, late, done, texts, now: document.querySelector('.sr[aria-live]').textContent };
      }, budget);
      assert.ok(said.done, `${size.name}: the last letter is whole`);
      c.diagnostic(`${size.name}, ${lang}, ${said.speed}${budget ? ', a slow computer' : ''}, whole ${said.late} ms after the last key: ${said.texts.map((x) => `${x.live || 'silent'} ${x.n} times, at most ${x.most} a second, last "${x.last.slice(0, 60)}"`).join('; ')}`);
      assert.ok(said.texts.some((x) => x.live), 'the keys are spoken of');
      for (const x of said.texts) assert.ok(x.most <= 3, `${size.name}: ${x.most} a second: ${x.last}`);
      assert.match(said.now, /(^|[^a-z])o([^a-z]|$)/, `${size.name}: the last words name the last key`);
    })));
  });

  test('no word or number of the page is rewritten more than three times a second while the machine runs; a step shows at once', async (c) => {
    await Promise.all([[WIDE, 'part'], [WIDE, 'trip'], [WIDE, 'typing'], [PHONE, 'part']].map(([size, what]) => withPage(size, {}, async (page) => {
      await alone(page);
      await page.evaluate(() => {
        // Every visible change of a text, an attribute or a child, by the element it is in; moving bars do not flash.
        const seen = (globalThis.seen = new Map());
        new MutationObserver((list) => { const now = performance.now(), hit = new Set(list.filter((m) => m.type !== 'attributes' || /^(data-|class|d$|viewBox)/.test(m.attributeName)).map((m) => (m.target.nodeType === 1 ? m.target : m.target.parentElement)).filter((e) => e && !e.closest('.sr, canvas, html:not(:has(body)), .tip') && e !== document.documentElement && e.getClientRects().length)); for (const e of hit) seen.set(e, [...(seen.get(e) || []), now]); })
          .observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
      });
      const said = [];
      for (const id of await page.evaluate(() => pressAnyKeyApp.runtime.transport.speeds.map((s) => s.id))) {
        await page.evaluate((id) => { const { runtime: r } = pressAnyKeyApp; r.transport.setSpeed(r.transport.speeds.findIndex((s) => s.id === id)); r.transport.play(); }, id);
        if (what === 'part') await page.evaluate(() => { const { runtime: r, scene } = pressAnyKeyApp, b = r.netlist.arrays.find((e) => e.id === 'pc') || scene.places.pc; pressAnyKey.select(scene.pick(b.x + b.w * 0.95, b.y + b.h / 2, 8) || scene.pick(b.x + b.w / 2, b.y + b.h / 2, 0.2)); });
        else await page.keyboard.press('g', { delay: 60 });
        await page.waitForTimeout(700); // what the press itself brings
        await page.evaluate(() => seen.clear());
        if (what === 'typing' && !['delay', 'slow'].includes(id)) for (let i = 0; i < 24; i++) { await page.keyboard.press('qwerty'[i % 6], { delay: 30 }); await page.waitForTimeout(95); }
        else await page.waitForTimeout(3000);
        const worst = await page.evaluate(() => [...seen].map(([e, at]) => [Math.max(...at.map((t) => at.filter((u) => u >= t && u < t + 1000).length)), e.localName + '.' + e.className + ' ' + e.textContent.slice(0, 30)]).sort((a, b) => b[0] - a[0]).slice(0, 3));
        said.push(`${id} ${worst[0] ? worst[0].join(' ') : 'nothing'}`);
        assert.deepEqual(worst.filter(([n]) => n > 3), [], `${size.name}, ${what}, ${id}`);
        if (id === 'real') assert.ok(worst.length, 'the numbers go on');
      }
      c.diagnostic(`${size.name}, ${what}: ${said.join(' | ')}`);
      // Stopped, and one step on: the number is exact by the next frames.
      await page.evaluate(() => { const { runtime: r } = pressAnyKeyApp; r.transport.pause(); });
      await page.waitForTimeout(100);
      for (let i = 0; i < 4; i++) {
        const [shown, true_] = await page.evaluate(async () => { const { transport: x } = pressAnyKeyApp.runtime; dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', altKey: true })); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return [document.querySelector('.read').textContent.replace(/\D/g, ''), String(x.status().cycle)]; });
        assert.ok(shown.includes(true_), `step ${i}: "${shown}" and not ${true_}`);
      }
    })));
  });

  test('"Explore on my own" stays where the opening stood and says that there is more below; "Whole machine" goes out', async (c) => {
    await Promise.all([[WIDE, 'en'], [TABLET, 'uk'], [PHONE, 'en'], [PHONE, 'uk'], [{ ...PHONE, name: '320x640', width: 320, height: 640 }, 'uk'], [{ ...PHONE, name: '360x740', width: 360, height: 740 }, 'uk'], [WIDE, 'uk', true]].map(([size, lang, reduced]) => withPage(size, { lang, reduced, hinted: false }, async (page) => {
      const what = `${size.name}, ${lang}`;
      await page.keyboard.press('g', { delay: 60 });
      await page.locator('.intro .go .solid').waitFor();
      await page.waitForTimeout(500);
      const r = await page.evaluate(() => new Promise((done) => {
        const { camera: cam } = pressAnyKey, intro = document.querySelector('.intro'), rows = [], v0 = { x: cam.x, y: cam.y, s: cam.s };
        intro.querySelector('.go .btn:not(.solid)').click();
        const t0 = performance.now();
        requestAnimationFrame(function f() {
          rows.push({ off: Math.hypot(cam.x - v0.x, cam.y - v0.y) * cam.s + Math.abs(cam.s / v0.s - 1) * innerWidth, card: intro.offsetWidth > 0 });
          if (performance.now() - t0 < 1200) requestAnimationFrame(f); else done({ rows, s: v0.s });
        });
      }));
      assert.ok(Math.max(...r.rows.map((x) => x.off)) < 0.5, `${what}: the drawing moved ${Math.max(...r.rows.map((x) => x.off))} px`);
      // A card that lingers while it fades still has a place: the keyboard's focus and the layout take it for open.
      assert.ok(!r.rows.some((x) => x.card), `${what}: the closed card is still there`);
      for (const q of ['.bar', '.pill', '.zoom', '.where']) assert.equal(await page.evaluate((q) => +getComputedStyle(document.querySelector(q)).opacity, q), 1, `${what}: ${q}`);
      assert.equal(await page.evaluate(() => location.hash), '', `${what}: the page itself, a clean address`);
      const low = () => page.evaluate(() => { const { home: b } = pressAnyKeyApp.scene; return pressAnyKey.camera.worldToScreen(b.x, b.y + b.h).y - document.querySelector('.bar').getBoundingClientRect().top; });
      const hint = page.locator('.hint[data-on]');
      const below = await low(), words = (await hint.innerText()).replace(/\s+/g, ' ');
      assert.ok(words.includes(STR[lang][below > 60 ? 'hint.below' : 'hint.beyond']), `${what}: ${below.toFixed(0)} px below the bar's edge, "${words}"`);
      assert.ok(below > 60 || await page.evaluate(() => { const { home: b } = pressAnyKeyApp.scene, c = pressAnyKey.camera; return c.worldToScreen(b.x, 0).x < 0 && c.worldToScreen(b.x + b.w, 0).x > innerWidth; }), `${what}: the machine goes on that way`);
      assert.deepEqual(await overlaps(page), [], what);
      const box = await hint.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= size.width, `${what}: the hint is inside the window`);
      await page.screenshot({ path: `shots/shell/r9-alone-${size.name}-${lang}.png` });
      const home = page.locator('.zoom .btn').last();
      const step = await page.evaluate(() => { const e = document.querySelector('.where button'), r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) && r.width; });
      assert.ok(step >= 44, `${what}: the first step of the path can be pressed, ${step} px`);
      if (await home.isVisible()) await home.click(); else await page.locator('.where .btn, .where button').first().click();
      await page.waitForTimeout(80);
      await settle(page);
      assert.ok(await page.evaluate(() => { const c = pressAnyKey.camera; return Math.abs(c.s / c.viewOf(pressAnyKeyApp.scene.home, 16).s - 1) < 0.02; }), `${what}: the whole machine`);
      assert.deepEqual(await covering(page), [], what);
      const now = (await page.locator('.hint').allInnerTexts()).join();
      assert.ok(!now.includes(STR[lang]['hint.below']) && !now.includes(STR[lang]['hint.beyond']), `${what}: nothing is out of sight any more`);
      c.diagnostic(`${what}: ${below.toFixed(0)} px below the bar's edge, "${words}"`);
    })));
  });

  test('the card shows the key as a number and its eight bits, amber for the ones, and the view stays', async (c) => {
    await Promise.all([[WIDE, 'en'], [TABLET, 'uk'], [PHONE, 'en'], [PHONE, 'uk'], [{ ...PHONE, name: '320x640', width: 320, height: 640 }, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      const v0 = await view(page), row = page.locator('.intro .bits');
      assert.equal(await row.isVisible(), false, 'before the key there is nothing to show');
      for (const key of ['g', 'A', '7']) {
        await page.keyboard.press(key, { delay: 60 });
        await page.waitForTimeout(450);
        const r = await page.evaluate(() => {
          const accent = document.createElement('i'), el = document.querySelector('.intro .bits'), card = document.querySelector('.intro').getBoundingClientRect();
          accent.style.color = 'var(--accent)'; document.body.append(accent);
          const amber = getComputedStyle(accent).color; accent.remove();
          const inside = [el, ...el.querySelectorAll('*')].every((e) => { const b = e.getBoundingClientRect(); return b.left >= card.left && b.right <= card.right && b.top >= card.top && b.bottom <= card.bottom && e.scrollWidth <= e.clientWidth + 1; });
          return { bits: [...el.querySelectorAll('i')].map((e) => e.textContent).join(''), lit: [...el.querySelectorAll('i')].map((e) => +(getComputedStyle(e).backgroundColor === amber)).join(''), words: el.querySelector('span').textContent, label: el.getAttribute('aria-label'), px: Math.min(...[...el.querySelectorAll('i, span')].map((e) => parseFloat(getComputedStyle(e).fontSize))), inside, taken: pressAnyKeyApp.runtime.keySnapshot.code };
        });
        const code = key.charCodeAt(0), bits = code.toString(2).padStart(8, '0');
        assert.equal(r.taken, code, 'the key the machine has');
        assert.deepEqual([r.bits, r.lit], [bits, bits], `${size.name}: ${key}`);
        assert.ok(r.words.includes(key) && r.words.includes(String(code)) && r.label.startsWith(r.words) && r.label.endsWith([...bits].join(' ')), JSON.stringify(r));
        assert.ok(r.inside && r.px >= 12, `${size.name}, ${lang}: ${JSON.stringify(r)}`);
        if (key === 'g') await page.screenshot({ path: `shots/shell/r9-bits-${size.name}-${lang}.png` });
        if (key === 'g') { // the card points at nothing out of sight: a phone's names the amber on the machine's screen, and there it is
          const plain = (s) => s.replace(/\s+/g, ' ').trim(), [wide, small] = ['intro.offer.when', 'intro.offer.when.phone'].map((id) => plain(STR[lang][id].split('{ms}')[1]));
          assert.notEqual(wide, small);
          assert.ok(plain(await page.locator('.intro').innerText()).includes(size.phone ? small : wide), `${size.name}, ${lang}: the words of this size`);
          const cell = await page.evaluate(() => {
            const { camera: c } = pressAnyKey, p = pressAnyKeyApp.scene.places.pixel(0, 0), a = c.worldToScreen(p.x, p.y), b = c.worldToScreen(p.x + 8 * p.w, p.y + 8 * p.h);
            const scene = document.querySelector('#scene'), k = scene.width / innerWidth, d = scene.getContext('2d').getImageData(a.x * k, a.y * k, (b.x - a.x) * k, (b.y - a.y) * k).data;
            let amber = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i] > 80 && d[i] > 1.8 * d[i + 2]) amber++;
            return { amber: amber / (d.length / 4), inside: a.x >= 0 && b.x <= innerWidth && a.y >= document.querySelector('.corner').getBoundingClientRect().bottom && b.y <= document.querySelector('.intro').getBoundingClientRect().top };
          });
          if (size.phone) assert.ok(cell.inside && cell.amber > 0.5, `${size.name}, ${lang}: ${JSON.stringify(cell)}`);
        }
      }
      const v = await view(page);
      assert.ok(Math.abs(v.s / v0.s - 1) < 0.15, `${size.name}: the answer does not move the view away`);
      c.diagnostic(`${size.name}, ${lang}: scale ${v0.s.toFixed(3)} to ${v.s.toFixed(3)}`);
      await page.keyboard.press('Enter', { delay: 60 });
      await page.waitForTimeout(300);
      assert.equal(await row.isVisible(), false, 'a key without a shape shows no number');
    })));
  });

  test('zooming out ends at the whole machine, in its place, by every way of zooming', async (c) => {
    await Promise.all([[WIDE, 'wheel'], [TABLET, 'button'], [PHONE, 'pinch'], [WIDE, 'fingers']].map(([size, way]) => withPage(size, {}, async (page) => {
      await answer(page, 'explore');
      await page.evaluate(() => rec.start());
      if (way === 'button') for (let i = 0; i < 12; i++) { await page.locator('.zoom .btn').nth(await page.locator('.zoom .btn').count() - 2).click(); await page.waitForTimeout(60); }
      else await page.evaluate(async (way) => {
        const el = document.querySelector('#scene'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
        if (way === 'pinch') {
          const send = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, isPrimary: id === 11 }));
          for (let k = 0; k < 3; k++) {
            send('pointerdown', 11, 60, 250); send('pointerdown', 12, 330, 250);
            for (let i = 1; i <= 24; i++) { send('pointermove', 11, 60 + i * 5, 250); send('pointermove', 12, 330 - i * 5, 250); await wait(16); }
            send('pointerup', 12, 210, 250); send('pointermove', 11, 182, 251); send('pointerup', 11, 182, 251);
            await wait(60);
          }
        } else for (let i = 0; i < 60; i++) {
          el.dispatchEvent(new WheelEvent('wheel', way === 'wheel' ? { deltaY: 100, clientX: 500, clientY: 300, bubbles: true, cancelable: true } : { deltaY: 6.5, ctrlKey: true, clientX: 500, clientY: 300, bubbles: true, cancelable: true }));
          await wait(16);
        }
      }, way);
      await page.waitForTimeout(400);
      await settle(page);
      const rows = await page.evaluate(() => rec.stop()), r = await page.evaluate(() => { const c = pressAnyKey.camera, v = c.viewOf(pressAnyKeyApp.scene.home, 16); return { s: c.s, whole: v.s, off: Math.hypot(v.x - c.x, v.y - c.y) * v.s }; });
      const least = Math.min(...rows.map((x) => x.s));
      c.diagnostic(`${size.name}, ${way}: farthest ${(least / r.whole).toFixed(3)} of the whole machine, then ${r.off.toFixed(1)} px from its place`);
      assert.ok(least > r.whole * 0.97, `${way}: it went on to ${least / r.whole}`);
      assert.ok(Math.abs(r.s / r.whole - 1) < 0.01 && r.off < 2, `${way}: ${JSON.stringify(r)}`);
      assert.deepEqual(await covering(page), []);
    })));
  });

  test('when two fingers begin to move the drawing the page says so, once, and only if they had zoomed before', async () => {
    await Promise.all(['en', 'uk'].map((lang) => withPage(WIDE, { lang }, async (page) => {
      await alone(page);
      const scroll = (dx, dy) => page.evaluate(async ([dx, dy]) => {
        const s0 = pressAnyKey.camera.s;
        for (let i = 0; i < 8; i++) { document.querySelector('#scene').dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: dy, clientX: 700, clientY: 300, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 16)); }
        await new Promise((r) => setTimeout(r, 450));
        return pressAnyKey.camera.s / s0;
      }, [dx, dy]);
      const line = page.locator('.turn[data-on]', { hasText: STR[lang]['hint.fingers'] });
      assert.ok(await scroll(0, -7) > 1.02, 'a straight scroll zooms at first');
      assert.equal(await line.isVisible(), false);
      // The page notes itself when the line comes and goes, and when the reader scrolls: a slow computer must not decide this.
      await page.evaluate(() => {
        const el = document.querySelector('.turn'), at = (window.turnAt = { on: [], off: [], wheel: [] });
        new MutationObserver(() => { at[el.hasAttribute('data-on') ? 'on' : 'off'].push(performance.now()); }).observe(el, { attributes: true, attributeFilter: ['data-on'] });
        document.querySelector('#scene').addEventListener('wheel', () => at.wheel.push(performance.now()));
      });
      assert.ok(Math.abs(await scroll(3, -7) - 1) < 0.02, 'sideways: two fingers, and they move it');
      assert.equal(await line.isVisible(), true, `${lang}: said at the change`);
      assert.ok(Math.abs(await scroll(0, -7) - 1) < 0.02, 'from now on a straight one moves it too');
      assert.deepEqual(await overlaps(page), []);
      if (lang === 'en') await page.screenshot({ path: 'shots/shell/r9-fingers.png' });
      await line.waitFor({ state: 'hidden', timeout: 20000 });
      const { on, off, wheel } = await page.evaluate(() => window.turnAt);
      assert.deepEqual([on.length, off.length], [1, 1], 'it comes once and goes once');
      assert.ok(wheel.length === 16 && wheel[8] > on[0] && wheel[8] < off[0], 'the second scroll came while it stood');
      assert.ok(off[0] - on[0] >= 6900, `the next scroll does not wipe it away: it stood ${Math.round(off[0] - on[0])} ms`);
      await scroll(3, -7);
      assert.equal(await line.isVisible(), false, 'only once');
    })));
    await withPage(WIDE, {}, async (page) => {
      await alone(page);
      await page.evaluate(async () => { for (let i = 0; i < 8; i++) { document.querySelector('#scene').dispatchEvent(new WheelEvent('wheel', { deltaX: 3, deltaY: 7, clientX: 700, clientY: 300, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 16)); } });
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.turn[data-on]').isVisible(), false, 'nothing has changed for this reader');
    });
  });

  test('"Send your g" is there for a lone explorer, and a letter that came with a link can be passed on', async () => {
    const small = { ...PHONE, name: '320x640', width: 320, height: 640 };
    const between = [360, 375].map((width) => ({ ...PHONE, name: `${width}x740`, width, height: 740 }));
    await Promise.all([[WIDE, 'en'], [PHONE, 'en'], [PHONE, 'uk'], [small, 'en'], [small, 'uk'], ...between.map((size) => [size, 'uk'])].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      const what = `${size.name}, ${lang}`;
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.copied = x; } } }); });
      await answer(page, 'explore');
      const pass = page.locator('.pill .pass'), named = (id) => STR[lang][id].replace('{key}', 'a');
      for (const place of ['the opening\'s view', 'the whole machine']) {
        assert.equal(await pass.getAttribute('aria-label'), named('after.send'), `${what}: ${place}`);
        assert.equal((await pass.innerText()).trim(), size.width < 380 ? '' : named('after.send'));
        assert.ok(await page.evaluate(() => { const [p, z] = ['.pill', '.zoom'].map((q) => document.querySelector(q).getBoundingClientRect()); return p.right < z.left || p.bottom < z.top || p.top > z.bottom; }), `${what}: beside the zoom`);
        assert.deepEqual(await overlaps(page), [], what);
        await page.evaluate(() => { pressAnyKey.goHome(); });
        await page.waitForTimeout(80);
        await settle(page);
      }
      assert.deepEqual(await covering(page), [], what);
      await pass.click();
      await page.waitForTimeout(150);
      assert.match(await page.evaluate(() => window.copied || ''), /k=97|k~97|97/, `${what}: the link holds the key`);
      assert.ok((await page.locator('.pill .pass span, .sent').allInnerTexts()).join(' ').includes(STR[lang]['send.copied']), `${what}: and says that it was copied`);
      assert.deepEqual(await overlaps(page), [], what);
      await page.screenshot({ path: `shots/shell/r9-send-${size.name}-${lang}.png` });
    })));
  });

  test('paused, the time bar and the drawing name the same instruction: held, or next', async (c) => {
    await Promise.all([[WIDE, 'en'], [WIDE, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await alone(page);
      const said = await page.evaluate(async ([next, last]) => {
        const { runtime: { transport, netlist }, scene } = pressAnyKeyApp, b = netlist.blockList.find((e) => e.id === 'ir'), frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await pressAnyKey.flyTo({ x: b.x - b.w / 4, y: b.y - 1100, w: b.w * 1.5, h: 2250 }); // where the name of the part has room for "last: ..."
        await new Promise((r) => setTimeout(r, 1200));
        let texts = new Set();
        const draw = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { texts.add(String(text)); return draw.call(this, text, ...rest); };
        transport.pause();
        const bad = [], kinds = {};
        let steps = 0, coming = '';
        const look = async (kind) => {
          texts = new Set(); transport.step(kind); steps++; await frames();
          const bar = document.querySelector('.read .note').textContent, { state } = transport.status(), on = [...texts];
          if (bar.startsWith(next)) {
            const held = on.find((x) => x.startsWith(last)), word = on.some((x) => /^0x[0-9a-f]{8}$/.test(x));
            if (!held && !word) bad.push([steps, state, bar, 'the drawing says neither the last nor its bare word', on.slice(0, 40)]);
            if (kind === 'instr' && held && coming && held.slice(last.length) !== coming) bad.push([steps, state, held, 'the last one was', coming]);
            coming = bar.slice(next.length);
            kinds.next = (kinds.next || 0) + 1;
          } else {
            if (!on.includes(bar)) bad.push([steps, state, bar, 'the drawing says', on.filter((x) => x.startsWith(last) || /^[a-z]+ .*(,|\()/.test(x))]);
            kinds.held = (kinds.held || 0) + 1;
          }
        };
        for (let i = 0; i < 60; i++) await look('phase');
        transport.step('instr'); coming = '';
        for (let i = 0; i < 200; i++) await look('instr');
        return { bad: bad.slice(0, 5), n: bad.length, kinds, steps };
      }, [STR[lang]['time.next'].split('{')[0], lang === 'en' ? 'last: ' : 'щойно: ']);
      c.diagnostic(`${lang}: ${said.steps} pauses, ${JSON.stringify(said.kinds)}`);
      assert.equal(said.n, 0, JSON.stringify(said.bad));
      assert.ok(said.kinds.next > 100 && said.kinds.held > 20, JSON.stringify(said.kinds));
    })));
  });

  test('stepping by gate, the cycle number changes once and by one, though the counter\'s wires pass through other numbers', async (c) => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const r = await page.evaluate(async () => {
        const { runtime } = pressAnyKeyApp, { transport: x, gm } = runtime, frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        x.pause();
        runtime.runUntil(() => gm.cyc % 16 === 15, 400);
        const from = gm.cyc, rows = [], shown = () => Number(document.querySelector('.read .cycle').textContent.replace(/\D/g, ''));
        let rests = 0;
        for (let i = 0; i < 900 && rests < 6; i++) { // on until the wires have carried the new number for six steps
          x.step('delay'); await frames();
          rows.push({ time: gm.time, wires: gm.cyc, shown: shown() });
          rests = gm.cyc === from + 1 ? rests + 1 : 0;
        }
        const back = [];
        for (const row of rows.slice(0, -1).reverse().slice(0, 40)) { x.back('delay'); await frames(); back.push([gm.time - row.time, shown() - row.shown]); }
        const half = rows.findIndex((row) => row.wires !== from && row.wires !== from + 1);
        while (half >= 0 && gm.time < rows[half].time) x.step('delay');
        while (half >= 0 && gm.time > rows[half].time) x.back('delay');
        await new Promise((r) => setTimeout(r, 900));
        return { from, rows, back, wires: gm.cyc, hash: location.hash };
      });
      const shown = [...new Set(r.rows.map((x) => x.shown))], wires = [...new Set(r.rows.map((x) => x.wires))];
      c.diagnostic(`${r.rows.length} steps by gate; the wires: ${wires.join(', ')}; the page: ${shown.join(', ')}; address ${r.hash}`);
      assert.ok(wires.length > 2, 'the wires did pass through other numbers, or this proves nothing');
      assert.deepEqual(shown, [r.from, r.from + 1]);
      assert.equal(r.rows.filter((x, i) => i && x.shown !== r.rows[i - 1].shown).length, 1, 'and it changes once');
      assert.ok(r.back.length > 10 && r.back.every(([dt, dn]) => dt === 0 && dn === 0), `the same moment has the same number on the way back: ${JSON.stringify(r.back)}`);
      assert.ok(r.wires !== r.from && r.wires !== r.from + 1, 'the machine stands in the middle of the change');
      assert.match(r.hash, new RegExp(`;c=${r.from + 1}$`), 'and the link to this moment has the finished number');
    });
  });

  test('a key of another layout: the card says what the keyboard sent and what the machine took', async () => {
    // [event.key, event.code, shift, what the machine takes]
    const KEYS = [['п', 'KeyG', false, 'g'], ['П', 'KeyG', true, 'G'], ['ж', 'Semicolon', false, ';'], ['ψ', 'KeyC', false, 'c'], ['g', 'KeyG', false, '']];
    const down = (page, [key, code, shiftKey], type = 'keydown') => page.evaluate(([key, code, shiftKey, type]) => { document.activeElement.dispatchEvent(new KeyboardEvent(type, { key, code, shiftKey, bubbles: true, cancelable: true })); }, [key, code, shiftKey, type]);
    await Promise.all([[WIDE, 'en'], [WIDE, 'uk'], [PHONE, 'uk'], [{ ...PHONE, name: '320x640', width: 320, height: 640 }, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      const what = `${size.name}, ${lang}`, typed = page.locator('.intro .typed');
      assert.equal(await typed.isVisible(), false, `${what}: nothing before a key`);
      for (const k of KEYS) {
        await down(page, k);
        await page.waitForTimeout(60);
        await down(page, k, 'keyup');
        await page.locator('.intro .go .solid').waitFor();
        await drawn(page);
        if (!k[3]) { assert.equal(await typed.isVisible(), false, `${what}: the same character needs no words`); continue; }
        assert.equal(await typed.innerText(), STR[lang]['intro.typed'].replace('{typed}', k[0]).replace('{key}', k[3]), what);
        assert.match(await page.locator('.intro .cap b').innerText(), new RegExp(`^${k[3]}$`));
        await settle(page);
        assert.deepEqual(await overlaps(page), [], what);
        const fits = await page.evaluate(() => { const c = document.querySelector('.intro').getBoundingClientRect(); return [...document.querySelectorAll('.intro .typed, .intro .go .btn')].every((e) => { const b = e.getBoundingClientRect(); return b.left >= c.left && b.right <= c.right && b.bottom <= c.bottom; }) && c.bottom <= innerHeight && c.top >= 0; });
        assert.ok(fits, `${what}, ${k[0]}: all of it is inside the card and the window`);
        if (k[0] === 'п') await page.screenshot({ path: `shots/shell/r10-typed-${size.name}-${lang}.png` });
      }
      // The same letter from the page's own keys, after a key of another layout: nothing was sent by a keyboard.
      await down(page, KEYS[0]); await down(page, KEYS[0], 'keyup');
      await typed.waitFor();
      await page.evaluate(() => { document.querySelector('.intro .cap').click(); });
      await page.waitForTimeout(300);
      if (size.phone) assert.equal(await typed.isVisible(), false, `${what}: a tap is not a keyboard`);
    })));
  });

  test('the same step by gate says the same count and marks the same gates, forward and back', async (c) => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      await page.locator('.play').click();
      await page.locator('.units button').nth(2).click();
      const read = async (k) => {
        await page.keyboard.press(k);
        await page.waitForTimeout(40);
        await drawn(page);
        return page.evaluate(() => { const far = pressAnyKeyApp.scene.lastSwitched(); return { at: pressAnyKeyApp.runtime.transport.status().time, words: document.querySelector('.went').innerText.trim(), marked: far ? far.count : -1 }; });
      };
      const first = new Map();
      for (let i = 0; i < 24; i++) { const r = await read('Alt+ArrowRight'); first.set(r.at, r); }
      let same = 0;
      for (const k of ['Left', 'Left', 'Right', 'Left', 'Left', 'Left', 'Left', 'Right', 'Right', 'Left', 'Left', 'Left', 'Left', 'Left', 'Left', 'Left', 'Right']) {
        const r = await read('Alt+Arrow' + k), was = first.get(r.at);
        assert.ok(was, `${k}: a moment that was not there on the way: ${r.at}`);
        assert.deepEqual(r, was, k);
        assert.ok(r.words, 'it says what switched');
        same++;
      }
      c.diagnostic(`${same} times the same: ${[...first.values()].slice(0, 4).map((r) => `${r.words} (${r.marked} marked)`).join(' | ')}`);
    });
  });

  test('the machine is back in its place when a card is closed, and stands clear of the offers after "Come back up"', async () => {
    await Promise.all(SIZES.map((size) => withPage(size, {}, async (page) => {
      const box = () => page.evaluate(() => { const { x, y, w, h } = pressAnyKeyApp.scene.home, c = pressAnyKey.camera, p = c.worldToScreen(x, y), q = c.worldToScreen(x + w, y + h); return [p.x, p.y, q.x, q.y]; });
      await alone(page);
      const was = await box();
      const at = await page.evaluate(() => { const b = pressAnyKeyApp.runtime.netlist.blockList.find((e) => e.id === 'regs'), p = pressAnyKey.camera.worldToScreen(b.x + b.w / 2, b.y + b.h / 2); return [p.x, p.y]; });
      await page.mouse.click(...at);
      await page.locator('.part').waitFor();
      await page.waitForTimeout(500);
      await page.evaluate(() => pressAnyKey.goHome()); // beside the card, where there is room
      await settle(page);
      await page.locator('.part .icon').first().click();
      await page.waitForTimeout(400);
      await settle(page);
      assert.ok((await box()).every((v, i) => Math.abs(v - was[i]) < 1.5), `${size.name}: ${await box()}, before ${was}`);
      await page.locator('.pill .dive').click();
      await page.locator('.up button').click({ timeout: 25000 });
      await page.locator('.after').waitFor({ timeout: 9000 });
      await page.waitForTimeout(400);
      await settle(page);
      assert.deepEqual(await covering(page), [], `${size.name}: over the machine after the way up`);
    })));
  });

  test('"Send your g" on the last card of the tour: the words stand on the card, not over the machine', async () => {
    await Promise.all(SIZES.flatMap((size) => ['en', 'uk'].map((lang) => withPage(size, { lang }, async (page) => {
      await answer(page, 'follow');
      await toEnd(page);
      await page.locator('.card .choices button').nth(2).click();
      await page.locator('.sent').waitFor();
      await page.waitForTimeout(400);
      await settle(page);
      assert.equal(await page.locator('.card .sent').count(), 1);
      assert.deepEqual(await covering(page), [], `${size.name} ${lang}`);
      assert.deepEqual(await overlaps(page), [], `${size.name} ${lang}`);
      assert.ok(await page.evaluate(() => { const c = document.querySelector('.card'); return c.scrollHeight <= c.clientHeight + 1; }), `${size.name} ${lang}: the card has to be scrolled`);
      await page.locator('.card .sent .icon').click();
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.sent').isVisible(), false);
    }))));
  });

  test('the legend painted beside the transistors can be read in the page too, in both languages, and only there', async () => {
    await Promise.all(['en', 'uk'].map((lang) => withPage(WIDE, { lang }, async (page) => {
      await alone(page);
      const said = () => page.evaluate(() => {
        const ids = document.querySelector('#scene').getAttribute('aria-describedby').split(' '), e = document.querySelector('#scene-legend');
        return { all: ids.every((id) => document.getElementById(id)), described: ids.includes('scene-legend'), live: !!e.closest('[aria-live]'), hidden: !!e.closest('[aria-hidden="true"], [hidden]'), words: e.textContent };
      });
      const look = async (at, s) => {
        await page.evaluate(([to, k]) => { pressAnyKey.camera.set({ ...to, s: k }); pressAnyKey.invalidate(); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }, [at, s]);
        return said();
      };
      const whole = { all: true, described: true, live: false, hidden: false, words: '' };
      assert.deepEqual(await said(), whole, `${lang}: the whole machine`);
      assert.deepEqual(await look(AT.gate, 90), { ...whole, words: `${STR[lang]['cmos.path']}. ${TOUR_TEXT[lang]['tour.notGates.transistor']}` }, `${lang}: at the transistors`);
      assert.deepEqual(await look(AT.gate, 6), whole, `${lang}: at the gates`);
    })));
  });

  test('on a phone the whole machine names the way to its keys: the button opens the drawn keyboard, and a drawn cap types', async () => {
    const small = { name: '320x640', width: 320, height: 640, scale: 2, phone: true };
    await Promise.all([PHONE, small, { ...PHONE, name: '360x740', width: 360, height: 740 }].flatMap((size) => ['en', 'uk'].map((lang) => withPage(size, { lang, hinted: false }, async (page) => {
      const what = `${size.name} ${lang}`, button = page.locator('.zoom .another');
      await alone(page);
      assert.equal(await page.locator('.hint').isVisible() && await button.isVisible(), false, `${what}: one line of advice at a time`);
      await button.waitFor({ timeout: 15000 });
      await page.waitForTimeout(500);
      await settle(page);
      assert.equal(await button.innerText(), STR[lang]['keys.another']);
      assert.deepEqual(await overlaps(page), [], what);
      assert.deepEqual(await covering(page), [], `${what}: over the machine`);
      assert.ok((await button.boundingBox()).height >= 44, what);
      // Beside it the other buttons keep their places when it goes.
      const places = () => page.locator('.pill .btn, .zoom .btn:not(.another)').evaluateAll((all) => all.filter((e) => e.offsetWidth).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top].map(Math.round); }));
      const before = await places();
      await button.click();
      await page.waitForTimeout(150);
      await settle(page);
      assert.equal(await button.isVisible(), false, `${what}: at the keys it has nothing left to do`);
      assert.deepEqual(await places(), before, what);
      const capK = () => page.evaluate(() => {
        const { places: { kbd: b }, keyAt } = pressAnyKeyApp.scene, c = pressAnyKey.camera;
        let l = 1e9, t = 1e9, r = -1e9, d = -1e9;
        for (let y = b.y; y < b.y + b.h; y += 2) for (let x = b.x; x < b.x + b.w; x += 2) if (keyAt(x, y, c.s) === 107) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); d = Math.max(d, y); }
        const p = c.worldToScreen((l + r) / 2, (t + d) / 2);
        return [p.x, p.y];
      });
      const at = await capK();
      assert.ok(at[0] > 0 && at[0] < size.width && at[1] > 0 && at[1] < size.height, `${what}: the cap k can be read and is in the window, ${at}`);
      await page.mouse.click(...at);
      await page.waitForFunction(() => pressAnyKeyApp.runtime.keySnapshot.code === 107);
      await page.waitForFunction(() => /ak/.test(document.querySelector('#scene-screen').textContent)); // the machine itself has drawn it
      await page.evaluate(() => pressAnyKey.goHome());
      await settle(page);
      await button.waitFor();
      // After the tour its button has a longer name: that has to fit beside the way to the keys too.
      await page.evaluate(async () => { const { tour } = pressAnyKeyApp; tour.start(); for (let i = 0; i < 90 && !tour.ended; i++) { tour.next(); await new Promise((r) => setTimeout(r, 25)); } });
      // Where the tour's last card asks for another key it offers the way itself, in the row of the dive: no higher than without it.
      const more = page.locator('.card .choices .another'), dive = page.locator('.card .choices .solid');
      await page.waitForTimeout(300);
      await settle(page);
      assert.equal(await more.innerText(), STR[lang]['keys.another']);
      const [a, b, card] = [await more.boundingBox(), await dive.boundingBox(), await page.locator('.card').boundingBox()];
      assert.ok(Math.abs(a.y - b.y) < 1 && a.x >= b.x + b.width && a.x + a.width <= card.x + card.width - 8 && a.height >= 44, `${what}: ${JSON.stringify([a, b])}`);
      await columns(page, what, size === PHONE);
      assert.deepEqual(await covering(page), [], `${what}: the last card over the letter`);
      // On the smallest phone the sentence makes room for the picture. Its title stays, and a screen reader still has every word.
      const words = await page.evaluate(() => { const [h, p] = document.querySelector('.card .said').children, high = (e) => e.getBoundingClientRect().height; return { title: h.tagName + (high(h) > 12), body: high(p) > 12, text: p.textContent.length, read: getComputedStyle(p).display !== 'none' && getComputedStyle(p).visibility === 'visible', letter: pressAnyKeyApp.tour.picture.letter.h }; });
      assert.ok(words.title === 'H2true' && words.body === !(size.width < 340) && words.text > 40 && words.read && words.letter >= 96, `${what}: ${JSON.stringify(words)}`);
      assert.ok(await page.evaluate(() => { const c = document.querySelector('.card'); return c.scrollHeight <= c.clientHeight + 1; }), `${what}: the card has to be scrolled`);
      const typed = await page.evaluate(() => pressAnyKeyApp.runtime.typed);
      await more.click();
      await page.waitForTimeout(200);
      await settle(page);
      assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.active), false, what);
      const [px, py] = await capK();
      await page.mouse.click(px, py);
      await page.waitForFunction((was) => pressAnyKeyApp.runtime.typed.length > was.length && /k$/.test(pressAnyKeyApp.runtime.typed), typed);
      await page.evaluate(() => pressAnyKey.goHome());
      await settle(page);
      await button.waitFor();
      await page.waitForTimeout(400);
      await settle(page);
      assert.equal(await page.locator('.pill .btn').first().innerText(), STR[lang]['tour.restart']);
      assert.deepEqual(await overlaps(page), [], `${what}: after the tour`);
      assert.deepEqual(await covering(page), [], `${what}: over the machine after the tour`);
      // Not in the tour, and not on a wide window, where the reader has keys.
      await page.evaluate(() => pressAnyKeyApp.tour.start());
      await page.waitForTimeout(200);
      assert.equal(await button.isVisible(), false, `${what}: in the tour`);
    }))));
    await withPage(WIDE, {}, async (page) => {
      await alone(page);
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.zoom .another').isVisible(), false);
    });
  });

  test('a key press changes the picture by the next frame', async () => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const moved = await page.evaluate(async () => {
        const { camera: cam } = pressAnyKey, out = {};
        for (const [key, more] of [['ArrowRight', {}], ['ArrowUp', { altKey: true, code: 'ArrowUp' }], ['Home', {}]]) {
          const was = [cam.x, cam.s].join();
          dispatchEvent(new KeyboardEvent('keydown', { key, ...more }));
          await new Promise(requestAnimationFrame); // registered after the app's own frame: runs after it
          out[key] = [cam.x, cam.s].join() !== was;
          dispatchEvent(new KeyboardEvent('keyup', { key, ...more }));
          await new Promise((r) => setTimeout(r, 900));
        }
        return out;
      });
      assert.deepEqual(moved, { ArrowRight: true, ArrowUp: true, Home: true });
    });
  });

  test('the link holds the place, the program and, before any key, the moment', async () => {
    const first = await withPage(WIDE, { hash: FREE }, async (page) => {
      await page.mouse.move(700, 300);
      await page.mouse.wheel(0, -240);
      await settle(page);
      await page.keyboard.press('Alt+Space');
      await page.keyboard.press('Alt+ArrowRight');
      await page.waitForTimeout(700);
      const state = () => { const { transport, gm } = pressAnyKeyApp.runtime, s = transport.status(); return { cycle: s.cycle, pc: s.pc, all: JSON.stringify(gm.getArch()) }; };
      const out = { hash: await page.evaluate(() => location.hash), view: await view(page), state: await page.evaluate(state) };
      await page.keyboard.press('a');
      await page.keyboard.press('Alt+Space');
      await page.waitForTimeout(300);
      await page.keyboard.press('Alt+Space');
      await page.waitForTimeout(700);
      assert.doesNotMatch(await page.evaluate(() => location.hash), /c=/, 'after a key the moment cannot be promised');
      return out;
    });
    assert.match(first.hash, /;p=boot;c=\d+$/);
    await withPage(WIDE, { hash: first.hash }, async (page) => {
      const now = await view(page);
      assert.ok(Math.abs(now.x - first.view.x) * now.s < 0.5 && Math.abs(now.y - first.view.y) * now.s < 0.5, 'place');
      assert.ok(Math.abs(now.s / first.view.s - 1) < 1e-3, 'scale');
      const state = await page.evaluate(() => { const { transport, gm } = pressAnyKeyApp.runtime, s = transport.status(); return { cycle: s.cycle, pc: s.pc, all: JSON.stringify(gm.getArch()) }; });
      assert.deepEqual(state, first.state, 'the same moment');
      assert.equal(await page.locator('.play').getAttribute('aria-label'), 'Play', 'and it stands still');
      assert.equal(await page.locator('.card').isVisible(), false, 'a link opens its view, not the tour');
      assert.equal(await page.locator('.intro').isVisible(), false, 'nor the opening');
    });
  });

  test('reduced motion: moves are cuts under a short fade, no glide', async (c) => {
    await withPage(WIDE, { hash: FREE, reduced: true }, async (page) => {
      const r = await page.evaluate(async () => {
        const { camera: cam } = pressAnyKey, veil = document.querySelector('#veil');
        const opacity = () => +getComputedStyle(veil).opacity;
        pressAnyKey.goHome();
        const arrived = !cam.moving, start = opacity(), t0 = performance.now(), length = Math.max(0, ...veil.getAnimations().map((a) => a.effect.getComputedTiming().endTime));
        let slowest = 0; // ms, the longest frame meanwhile: an end can be seen no sooner than at a frame, and the fade begins with one
        for (let at = t0; opacity() > 0 && at - t0 < 1000;) { await new Promise(requestAnimationFrame); const now = performance.now(); slowest = Math.max(slowest, now - at); at = now; }
        const fade = performance.now() - t0;
        const s = cam.s;
        dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', altKey: true }));
        const zoomed = cam.s > s && !cam.moving;
        cam.fling(3000, 0);
        return { arrived, start, fade, length, slowest, zoomed, glide: cam.moving };
      });
      c.diagnostic(`cross-fade of ${r.length} ms, seen to end after ${Math.round(r.fade)} ms, longest frame ${Math.round(r.slowest)} ms`);
      assert.ok(r.arrived && r.start > 0.9 && r.zoomed && !r.glide, JSON.stringify(r));
      assert.ok(r.length >= 80 && r.length <= 200, `the fade is ${r.length} ms long`);
      assert.ok(r.fade >= 80 && r.fade <= Math.max(200, r.length + 2 * r.slowest), `seen to end after ${r.fade} ms, longest frame ${r.slowest} ms`);
    });
  });

  test('a page that is loaded again in the middle of the tour goes on at the same stop, with the same key', async (c) => {
    const facts = () => ({ stop: pressAnyKeyApp.tour.index, title: document.querySelector('.card h2').textContent, facts: document.querySelector('.card .facts').innerText, time: pressAnyKeyApp.runtime.gm.time - pressAnyKeyApp.runtime.keyInfo.appliedTime, playing: pressAnyKeyApp.runtime.transport.playing });
    const quiet = (page) => page.waitForFunction(() => pressAnyKeyApp.tour.active && !pressAnyKeyApp.tour.busy && !pressAnyKey.camera.moving, null, { timeout: 20000 });
    await Promise.all([[WIDE, 'en'], [PHONE, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await page.keyboard.press('k', { delay: 60 });
      await page.locator('.intro .go .solid').click();
      for (const n of [2, 5, 7, 10]) { // stops, from 0
        await page.evaluate(async (n) => { const { tour } = pressAnyKeyApp; while (tour.index < n) { tour.next(); await new Promise((r) => setTimeout(r, 30)); } if (tour.busy) tour.next(); }, n);
        await quiet(page);
        await page.waitForFunction((n) => new RegExp(`;k=107;t=${n + 1}$`).test(location.hash), n, { timeout: 5000 });
        const before = await page.evaluate(facts), at = await view(page);
        await page.reload();
        await page.waitForFunction(() => globalThis.pressAnyKeyApp && pressAnyKeyApp.tour && pressAnyKeyApp.tour.active, null, { timeout: 15000 });
        await quiet(page);
        const after = await page.evaluate(facts), now = await view(page);
        c.diagnostic(`${size.name} ${lang}: ${before.title} -> ${after.title}, ${before.time} -> ${after.time}`);
        if (n < 10) assert.deepEqual(after, before, `${size.name}: stop ${n + 1}`); else assert.equal(after.stop, 10);
        if (n < 10) assert.ok(Math.abs(now.s / at.s - 1) < 0.01 && Math.hypot(now.x - at.x, now.y - at.y) * now.s < 8, `${size.name}, stop ${n + 1}: the same view, to a few px (the walk there made room for the time bar on its way): ${JSON.stringify([at, now])}`);
        assert.equal(await page.locator('.intro').isVisible(), false);
        assert.equal(await page.locator('.card').isVisible(), true);
      }
      // Left, the address is the page's own again: loading it brings the opening, not the tour.
      await page.evaluate(() => { pressAnyKeyApp.tour.exit(); });
      await page.waitForFunction(() => !/;t=|;k=/.test(location.hash), null, { timeout: 5000 });
    })));
    // Nonsense stops and keys open the page, not an error.
    for (const hash of ['#;p=boot;k=107;t=99', '#;p=boot;k=32;t=3', '#;p=boot;k=107;t=x']) await withPage(WIDE, { hash }, async (page) => {
      await page.waitForTimeout(1500);
      const r = await page.evaluate(() => ({ active: pressAnyKeyApp.tour.active, index: pressAnyKeyApp.tour.index }));
      assert.deepEqual(r, hash.endsWith('99') ? { active: true, index: 10 } : { active: false, index: 0 }, hash);
    });
  });

  /** Through the eleven stops, each at rest. */
  async function throughTour(page, look) {
    await page.keyboard.press('k', { delay: 60 });
    await page.locator('.intro .go .solid').click();
    for (let i = 0; i < 11; i++) {
      await page.evaluate((i) => { const { tour } = pressAnyKeyApp; if (tour.index < i) tour.next(); if (tour.busy) tour.next(); }, i);
      await page.waitForFunction((i) => pressAnyKeyApp.tour.index === i && !pressAnyKeyApp.tour.busy && !pressAnyKey.camera.moving, i);
      await drawn(page);
      await look(i);
    }
  }

  test('the name of the part one is in stays readable while the tour dims all around the lit part', async (c) => {
    await Promise.all([[WIDE, 'en'], [PHONE, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await answer(page, 'follow');
      await page.evaluate(async () => { const { tour } = pressAnyKeyApp; for (let i = 0; i < 90 && (tour.index < 6 || tour.busy); i++) { tour.next(); await new Promise((r) => setTimeout(r, 25)); } });
      await settle(page);
      await page.waitForFunction(() => { const b = pressAnyKeyApp.scene.pinnedBox; return b && b.a === 1; });
      await page.waitForTimeout(400); // the veil has come
      const r = await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => {
        const box = pressAnyKeyApp.scene.pinnedBox, from = document.querySelector('#scene'), k = from.width / innerWidth;
        const g = Object.assign(document.createElement('canvas'), { width: Math.floor(box.w * k), height: Math.floor(box.h * k) }).getContext('2d');
        g.drawImage(from, -Math.ceil(box.x * k), -Math.ceil(box.y * k));
        const d = g.getImageData(0, 0, g.canvas.width, g.canvas.height).data, lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), all = [];
        for (let i = 0; i < d.length; i += 4) all.push(0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]));
        all.sort((p, q) => p - q); // the ground is the most of the box, the word its brightest part
        done((all[Math.floor(all.length * 0.99)] + 0.05) / (all[all.length >> 1] + 0.05));
      })));
      c.diagnostic(`${size.name} ${lang}: ${r.toFixed(2)}:1`);
      assert.ok(r >= 4.5, `${size.name} ${lang}: ${r.toFixed(2)}:1`);
    })));
  });

  test('an upright tablet is laid out as a phone: the card below, the drawing across the whole window', async () => {
    // Playwright's WebKit takes touches and still reports no touch points. A tablet reports five, and the page goes by that.
    const init = () => { Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => 5 }); };
    const jobs = [[820, 1180, 'en'], [768, 1024, 'uk']].map(([width, height, lang]) => withPage({ width, height, scale: 1, phone: true, name: `${width}x${height}` }, { lang, init }, async (page) => {
      const what = `${width}x${height}, ${lang}`;
      await throughTour(page, async (i) => {
        const r = await page.evaluate(() => { const c = document.querySelector('.card'), b = c.getBoundingClientRect(); return { size: document.documentElement.dataset.size, w: b.width, low: innerHeight - b.bottom, whole: c.scrollHeight <= c.clientHeight + 1, free: pressAnyKey.camera.free }; });
        assert.equal(r.size, 'narrow');
        assert.ok(r.w > width - 20 && r.whole, `${what}, stop ${i + 1}: the card is as wide as the window and shows all it says: ${JSON.stringify(r)}`);
        assert.ok(r.free.w > width - 20 && r.free.h > height * 0.5, `${what}, stop ${i + 1}: the drawing has ${JSON.stringify(r.free)}`);
        assert.deepEqual(await overlaps(page), [], `${what}, stop ${i + 1}`);
      });
      await page.evaluate(() => { pressAnyKeyApp.tour.exit(); });
      await settle(page);
      assert.deepEqual(await overlaps(page), [], `${what}: the whole machine`);
      assert.deepEqual(await covering(page), [], `${what}: the whole machine`);
    }));
    // A computer's window of the same shape keeps its own layout: there are no fingers, and a keyboard is there.
    jobs.push(withPage({ width: 820, height: 1180, scale: 1, name: '820x1180, no touch' }, {}, async (page) => { assert.equal(await page.evaluate(() => document.documentElement.dataset.size), 'compact'); assert.deepEqual(await overlaps(page), []); }));
    // Turned on its side it is a small laptop again.
    jobs.push(withPage({ width: 1024, height: 768, scale: 1, phone: true, name: '1024x768 touch' }, { init }, async (page) => { assert.notEqual(await page.evaluate(() => document.documentElement.dataset.size), 'narrow'); }));
    await Promise.all(jobs);
  });

  test('a phone held sideways: the buttons of the tour keep their place, every stop begins at its first word, and the machine can be seen', async (c) => {
    await Promise.all([[844, 390, 'en'], [844, 390, 'uk'], [667, 375, 'uk']].map(([width, height, lang]) => withPage({ width, height, scale: 1, phone: true, name: `${width}x${height}` }, { lang }, async (page) => {
      const what = `${width}x${height}, ${lang}`, rows = new Set();
      await throughTour(page, async (i) => {
        const r = await page.evaluate(() => {
          const c = document.querySelector('.card'), b = c.getBoundingClientRect(), all = [...c.querySelectorAll('.go .btn')].filter((e) => e.offsetWidth).map((e) => e.getBoundingClientRect()), top = c.scrollTop;
          const cut = [...c.querySelectorAll('.go .btn')].filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent), over = all.some((p, i) => all.some((q, j) => j > i && p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1));
          c.scrollTop = 1e4; // read to the end: the last word stands above the buttons
          const last = [...c.querySelectorAll('.said, .facts')].filter((e) => e.offsetHeight).at(-1).getBoundingClientRect().bottom, go = c.querySelector('.go').getBoundingClientRect().top;
          return { top, cut, over, inside: all.every((q) => q.left >= b.left && q.right <= b.right && q.bottom <= b.bottom && q.top >= b.top), row: Math.round(Math.max(...all.map((q) => q.bottom))), last, go, free: pressAnyKey.camera.free, bar: document.querySelector('.bar').offsetWidth };
        });
        const at = `${what}, stop ${i + 1}: ${JSON.stringify(r)}`;
        assert.equal(r.top, 0, at);
        assert.ok(r.inside && !r.over && !r.cut.length, at);
        assert.ok(r.last <= r.go + 1, at);
        assert.equal(r.bar, 0, at);
        rows.add(r.row);
        assert.deepEqual(await overlaps(page), [], at);
        if (i === 0) c.diagnostic(`${what}: free ${Object.values(r.free).map(Math.round)}`);
      });
      assert.equal(rows.size, 1, `${what}: one row for all stops: ${[...rows]}`);
      await page.evaluate(() => { const { tour } = pressAnyKeyApp; if (!tour.ended) tour.next(); });
      await page.waitForFunction(() => pressAnyKeyApp.tour.ended, null, { timeout: 12000 });
      await page.waitForTimeout(100);
      await settle(page);
      await columns(page, what, false);
      assert.deepEqual(await page.evaluate(() => { const go = document.querySelector('.card .go').getBoundingClientRect().top; return [...document.querySelectorAll('.card .choices button')].filter((e) => e.offsetWidth && e.getBoundingClientRect().bottom > go).map((e) => e.textContent); }), [], `${what}: every offer stands whole above "Back"`);
      await page.evaluate(() => { pressAnyKeyApp.tour.exit(); });
      await settle(page);
      const m = await page.evaluate(() => { const { camera: cam } = pressAnyKey, a = pressAnyKeyApp.scene.home; return { high: a.h * cam.s, free: cam.free.h }; });
      c.diagnostic(`${what}: the whole machine is ${Math.round(m.high)} px high`);
      assert.ok(m.high > height * 0.45, `${what}: the whole machine: ${JSON.stringify(m)}`);
      assert.deepEqual(await overlaps(page), [], what);
      assert.deepEqual(await covering(page), [], what);
      // The bar and its buttons stand whole at every speed, also while the machine stands still.
      for (const id of await page.evaluate(() => pressAnyKeyApp.runtime.transport.speeds.map((s) => s.id))) for (const play of [true, false]) {
        await page.evaluate(([id, play]) => { const { transport: x } = pressAnyKeyApp.runtime; x.setSpeed(x.speeds.findIndex((s) => s.id === id)); if (play) x.play(); else x.pause(); }, [id, play]);
        await drawn(page);
        await page.waitForTimeout(80);
        assert.deepEqual(await overlaps(page), [], `${what}: ${id}, ${play ? 'playing' : 'paused'}`);
        assert.deepEqual(await page.evaluate(() => { const r = [...document.querySelectorAll('.bar > *')].filter((e) => e.offsetWidth).map((e) => [e.className, e.getBoundingClientRect()]), b = document.querySelector('.bar').getBoundingClientRect(); return [...r.slice(1).filter(([, q], i) => q.left < r[i][1].right - 1).map(([n]) => n + ' over its neighbour'), ...r.filter(([, q]) => q.left < b.left || q.right > b.right).map(([n]) => n + ' out of the bar')]; }), [], `${what}: ${id}`);
      }
    })));
    await Promise.all([[844, 390, 'en'], [667, 375, 'uk']].map(([width, height, lang]) => withPage({ width, height, scale: 1, phone: true, name: `${width}x${height}` }, { lang, hinted: false }, async (page) => {
      await answer(page, 'explore');
      await page.waitForTimeout(400);
      await settle(page);
      assert.deepEqual(await overlaps(page), [], `${width}x${height}, ${lang}: on one's own, with the hint`);
      assert.deepEqual(await covering(page), [], `${width}x${height}, ${lang}: on one's own, with the hint`);
    })));
  });

  test('small words: the copied link is said where it can be seen, no two buttons that do different things share a name, and the way back says where it ends', async () => {
    await Promise.all([[PHONE, 'en'], [PHONE, 'uk'], [WIDE, 'uk'], [{ ...PHONE, name: '360x740', width: 360, height: 740 }, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } }); });
      const what = `${size.name}, ${lang}`, say = (k) => STR[lang][k];
      await answer(page, 'follow');
      await toEnd(page);
      // "Slow time down", and on to the end of it: then the offers stand over the drawing.
      await page.locator('.choices button').nth(1).click();
      await page.waitForFunction((begins) => { const e = document.querySelector('.trip'); return e.offsetHeight && e.querySelector('p').textContent.startsWith(begins); }, say('trip.on').split('{n}')[0].replace('{key}', 'a'));
      await page.evaluate(() => { const { transport: x } = pressAnyKeyApp.runtime; x.setSpeed(x.speeds.findIndex((s) => s.id === 'cycle')); }); // no need to watch all of it
      await page.locator('.after').waitFor();
      await page.locator('.after button', { hasText: say('after.send').split('{')[0].trim() }).click();
      await drawn(page);
      const seen = await page.evaluate((words) => [...document.querySelectorAll('.notes *, .pill *')].some((e) => { if (e.children.length || e.textContent !== words) return false; const r = e.getBoundingClientRect(); e.style.pointerEvents = 'auto'; /* the notes let the pointer through: without this no point ever finds them */ const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); e.style.pointerEvents = ''; return r.width > 0 && e.scrollWidth <= e.clientWidth + 1 && top === e; }), say('send.copied'));
      assert.ok(seen, `${what}: "${say('send.copied')}" can be seen`);
      assert.deepEqual(await overlaps(page), [], what);
      await page.evaluate(() => { const { transport: x } = pressAnyKeyApp.runtime; x.pause(); for (let i = 0; i < 400 && x.canBack; i++) x.back('instr'); });
      await drawn(page);
      const cut = () => [...document.querySelectorAll('.pill button, .pill button span')].filter((e) => e.offsetWidth && (e.scrollWidth > e.clientWidth + 1 && e.clientWidth || e.getBoundingClientRect().right > innerWidth || e.offsetHeight > 60)).map((e) => e.textContent);
      assert.deepEqual(await page.evaluate(cut), [], `${what}: every word of the pill fits`);
      const names = await page.evaluate(() => [...document.querySelectorAll('button')].filter((e) => e.offsetWidth && !e.closest('.where')).map((e) => e.getAttribute('aria-label') || e.textContent.trim())); // the path's first rung leads where "Whole machine" leads: one name for one thing
      assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], `${what}: every name once`);
      assert.ok(names.some((n) => n === `${say('time.back')}. ${say('time.back.none')}`), `${what}: ${names.join(' | ')}`);
      const word = await page.locator('.programs').evaluate((e) => [...e.querySelectorAll('span')].filter((x) => x.offsetWidth).map((x) => x.textContent)[0]);
      assert.ok(say('play.open.name').includes(word) || !size.phone, `${what}: the name holds the word on the button: ${word}`);
      // Left in the middle, the tour offers the way back, and that word fits too.
      await page.evaluate(() => { const { tour } = pressAnyKeyApp; tour.start(); });
      await rested(page);
      await page.evaluate(() => pressAnyKeyApp.tour.next());
      await rested(page);
      await page.evaluate(() => pressAnyKeyApp.tour.exit());
      await settle(page);
      assert.equal(await page.locator('.pill button').first().textContent(), say('tour.resume'), what);
      assert.deepEqual(await page.evaluate(cut), [], `${what}: every word of the pill fits`);
      assert.deepEqual(await overlaps(page), [], what);
    })));
  });

  test('a program from a link: its card lies over nothing, on a phone too; a damaged link leaves the opening as it is', async () => {
    const words = { en: 'say(1, 1, "OLENA");\nsay(6, 3, "OLENA");', uk: 'say(1, 1, "OLENA");\nsay(6, 3, "OLENA");' };
    /** In the page: what the card lies over, or null while there is none. */
    const under = () => {
      const card = document.querySelector('.came');
      if (!card.offsetWidth) return null;
      const c = card.getBoundingClientRect(), out = [], { camera: cam } = pressAnyKey, { runtime } = pressAnyKeyApp, a = runtime.netlist.arrays.find((e) => e.id === 'vram');
      const p = cam.worldToScreen(a.x, a.y), q = cam.worldToScreen(a.x + a.cols * a.cw, a.y + a.rows * a.ch), boxes = [['the screen of the machine', { left: p.x, top: p.y, right: q.x, bottom: q.y }]];
      for (const e of document.querySelectorAll('.intro, .panel, .bar, .pill, .zoom, .near button, .notes .btn, .hint')) if (e.offsetWidth && !card.contains(e) && !e.contains(card) && getComputedStyle(e).opacity !== '0') boxes.push([e.className, e.getBoundingClientRect()]);
      for (const [name, b] of boxes) if (c.left < b.right - 1 && c.right > b.left + 1 && c.top < b.bottom - 1 && c.bottom > b.top + 1) out.push(`${name} ${[b.left, b.top, b.right, b.bottom].map(Math.round)} under ${[c.left, c.top, c.right, c.bottom].map(Math.round)}`);
      if (c.left < 0 || c.top < 0 || c.right > innerWidth || c.bottom > innerHeight) out.push('out of the window');
      return out;
    };
    for (const lang of ['en', 'uk']) await Promise.all(SIZES.map(async (size) => {
      const at = `${size.name} ${lang}`;
      await withPage(size, { lang, hash: `#;p=own;w=${pack('lantern', words[lang]).packed}` }, async (page) => {
        await page.locator('.came').waitFor();
        await settle(page);
        assert.deepEqual(await page.evaluate(under), [], `${at}: while the program waits to begin`);
        await page.waitForFunction(() => pressAnyKeyApp.runtime.emu.vram.some(Boolean), null, { timeout: 8000 });
        await settle(page);
        assert.deepEqual(await page.evaluate(under), [], `${at}: with the picture drawn`);
        assert.equal(await page.locator('.intro').isVisible(), false, `${at}: no opening card`);
        assert.equal(await page.evaluate(() => { const { runtime } = pressAnyKeyApp, a = runtime.netlist.arrays.find((e) => e.id === 'vram'), c = pressAnyKey.camera, f = c.free, p = c.worldToScreen(a.x, a.y), q = c.worldToScreen(a.x + a.cols * a.cw, a.y + a.rows * a.ch); return p.x >= f.x - 1 && p.y >= f.y - 1 && q.x <= f.x + f.w + 1 && q.y <= f.y + f.h + 1; }), true, `${at}: the whole screen is in sight`);
        // "Press a key of your own" brings the opening back, and the card goes.
        await page.locator('.came div .btn').first().click();
        await page.locator('.intro').waitFor();
        assert.equal(await page.evaluate(under), null, at);
      });
      await withPage(size, { lang, hash: '#;p=own;w=w!!!' }, async (page) => {
        await page.locator('.came').waitFor();
        await settle(page);
        assert.equal(await page.locator('.intro').isVisible(), true, `${at}: a damaged link leaves the opening card`);
        assert.deepEqual(await page.evaluate(under), [], `${at}: the words about the damaged link`);
      });
    }));
  });

  test('reduced motion: every move of the drawing is over within 200 ms, the way out of the opening and the stops of the tour too', async (c) => {
    /** In the page: does something, and says for how long the drawing changes after it. A rest of 60 ms ends a change. */
    const watched = ([what, span]) => new Promise((done) => {
      const scene = document.querySelector('#scene'), veil = document.querySelector('#veil'), W = 180, H = Math.round(W * innerHeight / innerWidth);
      const g = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
      const { tour } = pressAnyKeyApp, press = (key, extra) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...extra }));
      const acts = { explore: () => [...document.querySelectorAll('.intro button')].find((b) => b.classList.contains('explore') || /Explore/.test(b.textContent)).click(), next: () => tour.next(), start: () => tour.start(),
        in: () => press('Enter', { altKey: true }), nearer: () => press('ArrowUp', { altKey: true }), aside: () => press('ArrowRight'), out: () => press('Escape'), home: () => press('Home') };
      const look = () => {
        const o = +getComputedStyle(veil).opacity;
        g.globalAlpha = 1; g.drawImage(scene, 0, 0, W, H);
        if (o > 0) { g.globalAlpha = o; g.drawImage(veil, 0, 0, W, H); }
        return g.getImageData(0, 0, W, H).data;
      };
      let was = look(), runs = [], last = 0, longest = 0;
      const from = performance.now();
      acts[what]();
      requestAnimationFrame(function f() {
        const now = performance.now() - from, d = look();
        longest = Math.max(longest, now - last);
        last = now;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - was[i]) + Math.abs(d[i + 1] - was[i + 1]) + Math.abs(d[i + 2] - was[i + 2]) > 24) n++;
        was = d;
        if (n > 4) { const run = runs[runs.length - 1]; if (run && now - run[1] < 60 + longest) run[1] = now; else runs.push([now, now]); }
        if (now < span) requestAnimationFrame(f); else done({ runs, longest });
      });
    });
    await Promise.all(SIZES.map((size) => withPage(size, { reduced: true }, async (page) => {
      const all = [], wrong = [];
      const measure = async (what, name = what) => {
        const r = await page.evaluate(watched, [what, 900]);
        const took = Math.max(0, ...r.runs.map(([a, b]) => b - a));
        all.push(took);
        if (took > 200 + 20 /* a change can only be seen at the next frame */) wrong.push(`${name}: ${took.toFixed(0)} ms, ${JSON.stringify(r.runs.map((x) => x.map(Math.round)))}, longest frame ${r.longest.toFixed(0)}`);
        if (!r.runs.length && what !== 'next') wrong.push(`${name}: nothing changed`);
      };
      await page.evaluate(() => pressAnyKeyApp.runtime.transport.pause());
      await page.waitForTimeout(400);
      const stood = await view(page);
      await page.evaluate(() => document.querySelector('.intro .go .btn:not(.solid)').click());
      await page.waitForTimeout(300);
      assert.deepEqual(await view(page), stood, `${size.name}: on one's own nothing moves unasked`);
      await measure('home', 'out to the whole machine');
      for (const what of ['in', 'nearer', 'aside', 'out', 'home']) await measure(what);
      await page.evaluate(() => pressAnyKeyApp.runtime.transport.play());
      await page.keyboard.press('g', { delay: 60 });
      await page.waitForFunction(() => pressAnyKeyApp.tour.offer);
      await page.waitForTimeout(400);
      await measure('start', 'start of the tour');
      const stops = await page.evaluate(() => pressAnyKeyApp.tour.stops.length);
      for (let i = 1; i < stops; i++) await measure('next', `stop ${i} to ${i + 1}`);
      c.diagnostic(`${size.name}: ${all.length} moves, the longest ${Math.max(...all).toFixed(0)} ms`);
      assert.deepEqual(wrong, [], size.name);
    })));
  });

  for (const size of SIZES) {
    test(`every control can be reached with Tab and is named, ${size.name}`, async (c) => {
      await withPage(size, { phone: false }, async (page) => {
        await page.mouse.click(size.width / 2, size.height * 0.3); // opens the part panel
        await page.waitForTimeout(400);
        const all = () => page.evaluate(() => [...document.querySelectorAll('button, canvas[tabindex]')].filter((e) => e.offsetWidth && !e.closest('dialog, [role=menu]'))
          .map((e) => { e.dataset.n ||= String(Math.random()); return [e.dataset.n, (e.getAttribute('aria-label') || e.textContent).trim()]; }));
        // The first Tab brings out the rest of the controls, and the view makes room for them: only then are they counted.
        await page.keyboard.press('Tab');
        await page.waitForTimeout(400);
        await settle(page);
        const want = await all(), got = new Set();
        await page.evaluate(() => document.activeElement?.blur());
        for (let i = 0, first = null; i < 60; i++) {
          await page.keyboard.press('Tab');
          const n = await page.evaluate(() => document.activeElement?.dataset.n);
          if (n && n === first) break;
          first ??= n;
          got.add(n);
        }
        const missed = want.filter(([n]) => !got.has(n)).map(([, name]) => name);
        c.diagnostic(`${want.length} controls`);
        assert.deepEqual(missed, []);
        assert.ok(want.every(([, name]) => name), 'a control has no name');
      });
    });

    test(`no text under 12 px and no small targets, ${size.name}`, async (c) => {
      for (const lang of ['en', 'uk']) await withPage(size, { lang, phone: false }, async (page) => {
        const check = () => page.evaluate(() => {
          const small = [], tight = [], cut = [];
          let least = 99;
          const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            const e = n.parentElement;
            if (!n.textContent.trim() || !e.offsetWidth || e.closest('script, noscript, .sr')) continue;
            const px = parseFloat(getComputedStyle(e).fontSize);
            least = Math.min(least, px);
            if (px < 12) small.push(n.textContent);
          }
          for (const e of document.querySelectorAll('button')) {
            if (!e.offsetWidth) continue;
            if (e.offsetHeight < 44 || e.offsetWidth < 44) tight.push(`${e.getAttribute('aria-label') || e.textContent} ${e.offsetWidth}x${e.offsetHeight}`);
            const r = e.getBoundingClientRect();
            if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) cut.push(e.getAttribute('aria-label') || e.textContent);
          }
          return { small, tight, cut, least };
        });
        const states = {
          opening: () => {},
          tour: () => answer(page, 'follow'),
          part: async () => { await page.locator('.leave').click(); await page.waitForTimeout(100); await page.keyboard.press('Home'); await page.waitForTimeout(100); await settle(page); await page.mouse.click(size.width / 2, size.height * 0.35); },
          menu: () => page.locator('.speed').click(),
        };
        for (const name in states) {
          await states[name]();
          await page.waitForTimeout(350);
          const r = await check();
          assert.deepEqual({ small: r.small, tight: r.tight, cut: r.cut }, { small: [], tight: [], cut: [] }, `${lang}, ${name}`);
          if (name === 'part') c.diagnostic(`${lang}: smallest text ${r.least} px`);
        }
      });
    });

    test(`the tour never covers what it explains and panels do not collide, ${size.name}`, async () => {
      await Promise.all(['en', 'uk'].map((lang) => withPage(size, { lang }, async (page) => {
        await answer(page, 'follow');
        await rested(page);
        const stops = await page.evaluate(() => pressAnyKeyApp.tour.stops.length);
        for (let i = 0; i < stops; i++) {
          const r = await page.evaluate((k) => {
            const { camera: cam } = pressAnyKey, box = (e) => e.getBoundingClientRect();
            const shown = ['.card', '.bar', '.where', '.corner', '.zoom'].map((q) => [q, document.querySelector(q)]).filter(([, e]) => e.offsetWidth).map(([q, e]) => [q, box(e)]);
            const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
            const clash = [];
            shown.forEach(([p, a], x) => shown.slice(x + 1).forEach(([q, b]) => { if (hit(a, b)) clash.push(p + ' over ' + q); }));
            const f = cam.free, c = cam.worldToScreen(cam.x, cam.y);
            const parts = [...document.querySelectorAll('.card .btn, .card .facts > *, .card .said')].filter((e) => e.offsetWidth).map((e) => [e.className || e.textContent, box(e)]);
            parts.forEach(([p, a], x) => parts.slice(x + 1).forEach(([q, b]) => { if (hit(a, b)) clash.push(p + ' over ' + q + ' in the card'); }));
            return { k, clash, free: f, centre: c, panels: shown.filter(([, b]) => hit(b, { left: f.x + 1, right: f.x + f.w - 1, top: f.y + 1, bottom: f.y + f.h - 1 })).map(([q]) => q) };
          }, i);
          assert.deepEqual(r.clash, [], `${lang}, stop ${i + 1}`);
          assert.deepEqual(r.panels, [], `${lang}, stop ${i + 1}: a panel is inside the free view`);
          assert.ok(r.free.h > size.height * (size.phone ? 0.25 : 0.4) && r.free.w > size.width * 0.35, `${lang}, stop ${i + 1}: too little room for the drawing, ${Math.round(r.free.w)}x${Math.round(r.free.h)}`);
          // The last stop comes to its end by itself after some seconds, and a busy Mac can take as long to get here: then there is no Next any more.
          if (i < stops - 1) await page.locator('.card .next').click();
          else assert.equal(await page.evaluate(() => { const e = document.querySelector('.card .next'), { tour } = pressAnyKeyApp; if (e.offsetWidth) { e.click(); return 'pressed'; } return tour.ended ? 'pressed' : 'neither Next nor the end'; }), 'pressed', lang);
          await rested(page);
        }
        // The last card turns into the offer by itself; here Next has asked for its end at once.
        await page.waitForFunction(() => pressAnyKeyApp.tour.ended, null, { timeout: 12000 });
        await page.waitForTimeout(100);
        await settle(page);
        assert.equal(await page.locator('.card .next').isVisible(), false);
        assert.equal(await page.locator('.card .go button').first().isVisible(), true, 'the way back stays');
        assert.equal(await page.locator('.card .choices button:visible').count(), size.phone ? 6 : 5);
        await columns(page, `${size.name} ${lang}`, size !== TABLET);
        assert.deepEqual(await overlaps(page), []);
        assert.deepEqual(await covering(page), [], `${lang}: the offer covers the letter`);
        await page.locator('.card .leave').click();
        await page.waitForTimeout(100);
        assert.equal(await page.locator('.card').isVisible(), false, 'the last card closes the tour');
        assert.equal(await page.locator('.after').isVisible(), false, 'and it is not offered twice');
        assert.equal(await page.locator('.pill').isVisible(), true);
        assert.equal(await page.locator('.pill button').first().innerText(), STR[lang]['tour.restart'], 'a finished tour is not resumed');
        // Entering a stop closes a docked panel, at every width.
        await page.locator('.corner .extra button').first().click();
        assert.equal(await page.locator('.side').first().isVisible(), true);
        await page.evaluate(() => pressAnyKeyApp.tour.start());
        await page.waitForTimeout(120);
        await drawn(page);
        assert.equal(await page.locator('.side').first().isVisible(), false, 'the panel stayed over the tour');
        assert.equal(await page.locator('.card').isVisible(), true);
      })));
    });
  }

  /** The offers on the last card stand in two columns with one gap for all rows, and every label is whole: on one line, but for a key with a long name. */
  const columns = async (page, what, equal) => {
    const [now, long] = await page.evaluate(() => {
      const all = [...document.querySelectorAll('.card .choices button')].filter((e) => e.offsetWidth);
      const read = () => {
        const rows = new Map(), cut = [], wrapped = [];
        for (const e of all) {
          const b = e.getBoundingClientRect(), range = document.createRange();
          range.selectNodeContents(e);
          const lines = [...range.getClientRects()].filter((q) => q.width), top = Math.round(b.top);
          if (lines.some((q) => q.left < b.left + 2 || q.right > b.right - 2 || q.top < b.top || q.bottom > b.bottom)) cut.push(e.textContent);
          if (new Set(lines.map((q) => Math.round(q.top))).size > 1) wrapped.push(e.textContent);
          rows.set(top, [...(rows.get(top) || []), [b.left, b.right]]);
        }
        const pairs = [...rows.values()].filter((row) => row.length > 1).map((row) => row.sort((p, q) => p[0] - q[0]));
        return { pairs, cut, wrapped, most: Math.max(...[...rows.values()].map((row) => row.length)) };
      };
      const now = read(), send = all.find((e) => !e.matches('.solid, .another')), was = [...send.childNodes];
      send.textContent = 'Send your “Backspace”';
      const long = read();
      send.replaceChildren(...was);
      return [now, long];
    });
    for (const r of [now, long]) {
      assert.ok(r.pairs.length >= 2 && r.most === 2, `${what}: ${JSON.stringify(r)}`);
      for (const [a, b] of r.pairs) assert.ok(Math.abs(a[1] - r.pairs[0][0][1]) < 1 && Math.abs(b[0] - r.pairs[0][1][0]) < 1, `${what}: the gap jumps, ${JSON.stringify(r.pairs)}`);
      assert.deepEqual(r.cut, [], `${what}: cut`);
    }
    assert.deepEqual(now.wrapped, [], `${what}: on two lines`);
    const [[a, b]] = now.pairs;
    if (equal) assert.ok(Math.abs((a[1] - a[0]) - (b[1] - b[0])) < 1, `${what}: unequal columns, ${JSON.stringify(now.pairs)}`);
  };

  /** The controls on the page that lie over each other, by class. */
  const overlaps = (page) => page.evaluate(() => {
    const all = [...document.querySelectorAll('.where, .corner > *, .zoom, .bar, .pill, .pad, .card, .part, .side, .intro, .near, .notes > *')]
      .filter((e) => e.offsetWidth && getComputedStyle(e).opacity !== '0').map((e) => [e.className, e.getBoundingClientRect()]);
    const out = all.filter(([, r]) => r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5).map(([n]) => n + ' leaves the window');
    // Nothing may stick out of its own box either.
    for (const e of document.querySelectorAll('.bar, .pill, .corner > *, .notes > *')) if (e.offsetWidth && e.scrollWidth > e.clientWidth + 1) out.push(e.className + ' is too small for its words');
    const vals = document.querySelector('.read .vals'), bar = document.querySelector('.bar').getBoundingClientRect();
    if (vals.offsetWidth) for (const e of vals.querySelectorAll('b')) if (getComputedStyle(e).visibility === 'visible' && e.getBoundingClientRect().right > bar.right + 0.5) out.push('the bar is too small for ' + e.className);
    all.forEach(([p, a], i) => all.slice(i + 1).forEach(([q, b]) => {
      if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) out.push(p + ' over ' + q);
    }));
    return out;
  });
  /** The whole machine, and nothing standing over it. */
  const covering = (page) => page.evaluate(() => lying('.where, .corner > *, .zoom, .bar, .pill, .notes > *, .card[data-ended]'));

  for (const size of [...SIZES, { name: '1200x800', width: 1200, height: 800, scale: 1 }]) {
    test(`no control lies over another or over the whole machine, both languages, ${size.name}`, async () => {
      await Promise.all(['en', 'uk'].map((lang) => withPage(size, { lang, hinted: false }, async (page) => {
        const clear = async (what, whole = true) => {
          await page.waitForTimeout(320);
          await settle(page);
          assert.deepEqual(await overlaps(page), [], `${lang}, ${what}`);
          if (whole) assert.deepEqual(await covering(page), [], `${lang}, ${what}: over the machine`);
        };
        await alone(page);
        assert.equal(await page.locator('.hint').isVisible(), true);
        await clear('gesture hint');
        await page.locator('.play').click();
        await page.evaluate(() => { const { transport } = pressAnyKeyApp.runtime; for (let i = 0; i < 3; i++) transport.step('delay'); });
        await page.keyboard.press('k', { delay: 40 });
        await clear('paused, a key waits');
        await page.evaluate(() => pressAnyKeyApp.runtime.transport.setSpeed(1));
        await page.locator('.play').click();
        await clear('slow motion');
        await page.locator('.corner .extra button').click();
        await clear('program panel', !size.phone);
        await page.keyboard.press('Home');
        await page.evaluate(() => pressAnyKeyApp.panels.hide());
        await page.evaluate(() => { const { camera: c } = pressAnyKey, p = c.worldToScreen(900, 1500); pressAnyKey.select(pressAnyKeyApp.scene.pick(900, 1500, c.s), p); });
        await clear('part card', false);
      })));
    });
  }

  for (const size of SIZES) {
    test(`a stop of the tour closes the part card and the panel, ${size.name}`, async () => {
      await withPage(size, {}, async (page) => {
        const look = () => page.evaluate(() => { const v = (q) => { const e = document.querySelector(q); return !!e && e.offsetWidth > 0; }; return { card: v('.card'), part: v('.part'), side: v('.side') }; });
        const part = async () => {
          await page.evaluate(() => pressAnyKey.select(pressAnyKeyApp.scene.pick(900, 600, pressAnyKey.camera.s)));
          await page.waitForTimeout(350);
        };
        await page.keyboard.press('a', { delay: 60 });
        await page.locator('.intro .go .solid').waitFor();
        await part();
        assert.equal((await look()).part, !size.phone, 'a phone keeps the opening card alone');
        await page.evaluate(() => pressAnyKeyApp.tour.start());
        await page.waitForTimeout(150);
        assert.deepEqual(await look(), { card: true, part: false, side: false }, 'starting the tour');
        await rested(page);
        await part();
        assert.equal((await look()).card, true, 'a tapped part never hides the tour card');
        await page.evaluate(() => pressAnyKeyApp.tour.next());
        await page.waitForTimeout(150);
        assert.deepEqual(await look(), { card: true, part: false, side: false }, 'the next stop');
        await rested(page);
        // A phone's tour has no button for the program; a panel opened in another way still steps aside.
        if (size.phone) await page.evaluate(() => pressAnyKeyApp.panels.show('source')); else await page.locator('.corner .extra button').click();
        await page.waitForTimeout(150);
        const open = await look();
        assert.equal(open.side, true);
        assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.active), open.card, 'a tour that goes on shows its card');
        await page.evaluate(() => (pressAnyKeyApp.tour.active ? pressAnyKeyApp.tour.next() : pressAnyKeyApp.tour.resume()));
        await page.waitForTimeout(150);
        assert.deepEqual(await look(), { card: true, part: false, side: false }, 'going on with the tour');
      });
    });
  }

  for (const size of SIZES) {
    test(`the first picture: the machine's screen is there at once and does not change when the machine arrives, ${size.name}`, async (c) => {
      // In the page, once per animation frame: the two canvases as they lie over each other.
      const film = () => {
        const frames = (globalThis.film = []);
        const tick = () => {
          // Until the opening is over, however long this Mac takes for it, and half a second more.
          if (globalThis.filmed) return;
          requestAnimationFrame(tick);
          const own = document.querySelector('#scene'), first = [...document.querySelectorAll('main > canvas')].find((e) => !e.id), top = first || own;
          if (!top) return;
          const o = document.createElement('canvas');
          o.width = top.width;
          o.height = top.height;
          const x = o.getContext('2d', { willReadFrequently: true });
          if (own) x.drawImage(own, 0, 0);
          if (first) { x.globalAlpha = +getComputedStyle(first).opacity; x.drawImage(first, 0, 0); }
          frames.push({ t: performance.now(), own: !!own, first: !!first, data: x.getImageData(0, 0, o.width, o.height).data });
          const alone = frames.findIndex((f) => f.own && !f.first);
          if (alone >= 0 && frames.length > alone + 3 && performance.now() > frames[alone].t + 500) globalThis.filmed = true;
        };
        requestAnimationFrame(tick);
      };
      const page = await open(browser, size, { init: film, scale: 1 });
      await page.waitForFunction(() => globalThis.filmed, null, { timeout: 20000 });
      const r = await page.evaluate(() => {
        const { camera: cam } = pressAnyKey, a = pressAnyKeyApp.runtime.netlist.arrays.find((e) => e.id === 'vram');
        const p = cam.worldToScreen(a.x, a.y), q = cam.worldToScreen(a.x + a.cols * a.cw, a.y + a.rows * a.ch), end = film.at(-1).data;
        let worst = 0, lit = 0;
        for (const f of film) {
          for (let y = Math.ceil(p.y); y < Math.floor(q.y); y++) for (let x = Math.ceil(p.x); x < Math.floor(q.x); x++) {
            const i = (y * innerWidth + x) * 4;
            for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(f.data[i + k] - end[i + k]));
            if (f === film[0] && f.data[i] > 200) lit++;
          }
        }
        return { frames: film.length, worst, lit, alone: film.filter((f) => !f.own).length, both: film.filter((f) => f.own && f.first).length, firstAt: Math.round(film[0].t) };
      });
      c.diagnostic(`${r.frames} frames: ${r.alone} before the machine, ${r.both} in the fade; first at ${r.firstAt} ms; largest change of a colour in the screen ${r.worst} of 255`);
      assert.ok(r.alone > 0 && r.both > 0, JSON.stringify(r));
      assert.ok(r.lit > 100, 'the words are lit in the first frame');
      assert.ok(r.worst <= 1, `the screen changed by ${r.worst}`);
      assert.deepEqual(page.problems, []);
      await page.context().close();
    });
  }

  test('the big key brings out keys to press, by mouse and by keyboard, and a click on one presses it', async () => {
    await withPage(WIDE, {}, async (page) => {
      const cap = page.locator('.intro .cap'), row = page.locator('.intro .letters'), said = () => page.evaluate(() => pressAnyKeyApp.runtime.typed);
      assert.equal(await row.isVisible(), false);
      assert.match(await cap.getAttribute('aria-label'), /show keys to press/);
      await cap.click();
      assert.equal(await row.isVisible(), true);
      assert.equal(await said(), '', 'the first click only shows the keys');
      await row.locator('button').nth(1).click();
      await page.waitForFunction(() => pressAnyKeyApp.runtime.typed === 'k', null, { timeout: 1500 });
      await cap.click();
      await page.waitForFunction(() => pressAnyKeyApp.runtime.typed === 'kk', null, { timeout: 1500 });
    });
    await withPage(WIDE, {}, async (page) => {
      for (let i = 0; i < 12 && !(await page.evaluate(() => document.activeElement.classList.contains('cap'))); i++) await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement.parentElement.className), 'letters', 'the focus goes to the first letter');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => pressAnyKeyApp.runtime.typed === 'a', null, { timeout: 1500 });
    });
    await withPage({ ...WIDE, width: 690 }, {}, async (page) => assert.equal(await page.locator('.intro .letters').isVisible(), true, 'a small window shows them at once'));
  });

  test('a gate step says what switched, and the clock is explained', async (c) => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const count = page.locator('.read .count');
      await page.locator('.play').click();
      assert.equal(await count.isVisible(), false, 'no count for longer steps');
      await page.locator('.units button').nth(2).click();
      const seen = [];
      for (let i = 0; i < 3; i++) { await page.keyboard.press('Alt+ArrowRight'); await page.waitForTimeout(80); await drawn(page); seen.push(await count.textContent()); }
      assert.equal(new Set(seen).size, 3, seen.join(' | '));
      for (const s of seen) assert.match(s, /^(clock half [12]|between halves) · \d+ of \d+$/);
      assert.doesNotMatch(await page.locator('.bar').innerText(), /φ/, 'a sign without its name');
      // What switched, in words, counted here a second time; the words are a way there.
      const went = page.locator('.went');
      for (let i = 0; i < 6; i++) {
        await page.evaluate(() => { window.was = pressAnyKeyApp.runtime.getVal().slice(); });
        await page.keyboard.press('Alt+ArrowRight');
        await page.waitForTimeout(80);
        await drawn(page);
        const r = await page.evaluate(() => { const { runtime } = pressAnyKeyApp, v = runtime.getVal(); let n = 0; for (let i = 0; i < v.length; i++) if (v[i] !== window.was[i] && runtime.netlist.driver[i] >= 0) n++; return { n, words: document.querySelector('.went').innerText.trim() }; });
        if (r.n) assert.match(r.words, new RegExp(`^${r.n} gates? switched(, most of them)? in: \\S`)); else assert.match(r.words, /^No gate/);
        c.diagnostic(r.words);
      }
      assert.deepEqual(await overlaps(page), []);
      for (let i = 0; i < 9 && !(await went.locator('button').isVisible()); i++) { await page.keyboard.press('Alt+ArrowRight'); await page.waitForTimeout(80); }
      const far = (await view(page)).s;
      await went.locator('button').click();
      await page.waitForTimeout(100);
      await settle(page);
      assert.ok((await view(page)).s > far * 1.5, 'the words lead there');
      const place = (await went.innerText()).split(': ')[1];
      assert.ok((await crumbs(page)).some((x) => x.includes(place)), `${place}: ${await crumbs(page)}`);
      // One gate alone opens its card: the reader is not left to look for it among a hundred.
      let one = '';
      for (let i = 0; i < 400 && !/^1 gate/.test(one); i++) { await page.keyboard.press('Alt+ArrowRight'); await page.waitForTimeout(25); one = (await went.innerText()).trim(); }
      assert.match(one, /^1 gate switched in/);
      await went.locator('button').click();
      await page.waitForTimeout(100);
      await settle(page);
      await page.locator('.part').waitFor();
      const gate = await page.evaluate(() => { const { runtime, scene } = pressAnyKeyApp, net = runtime.inspector.current.net, g = runtime.netlist.driver[net], cam = pressAnyKey.camera, p = cam.worldToScreen(runtime.netlist.gX[g], runtime.netlist.gY[g]), f = cam.free; return { on: scene.lastSwitched().count, x: p.x - f.x, y: p.y - f.y, w: f.w, h: f.h, px: 4 * cam.s, sentence: runtime.inspector.current.sentence }; });
      c.diagnostic(`${one}: ${JSON.stringify(gate)}`);
      assert.ok(gate.on === 1 && gate.px > 20 && gate.x > 0 && gate.y > 0 && gate.x + gate.px < gate.w && gate.y + gate.px < gate.h, JSON.stringify(gate));
      await page.screenshot({ path: 'shots/shell/r7-gate.png' });
      await page.locator('.units button').nth(0).click();
      await page.keyboard.press('Alt+ArrowRight');
      await page.waitForTimeout(80);
      assert.equal(await went.isVisible(), false, 'only after a step by gate');
      assert.match(await page.locator('.phases').getAttribute('aria-label'), /four parts: first half, a gap, second half, a gap/);
      await page.locator('.phases').hover();
      await page.waitForTimeout(600);
      assert.match(await page.locator('.tip[data-on]').innerText(), /four parts/);
    });
  });

  test('the bar keeps its size, whatever it says, and so does the drawing', async (c) => {
    await Promise.all([WIDE, TABLET, PHONE].map((size, k) => withPage(size, { lang: k ? 'uk' : 'en' }, async (page) => {
      await alone(page);
      await page.locator('.play').click();
      await page.waitForTimeout(150);
      await settle(page);
      const look = () => page.evaluate(() => { const b = document.querySelector('.bar'), v = pressAnyKey.camera; return [v.s, v.x, v.y, b.offsetWidth, document.documentElement.dataset.size === 'narrow' ? 0 : b.offsetHeight].map((n) => Math.round(n * 1000) / 1000).join(); });
      await page.locator('.hint[data-on]').waitFor({ state: 'hidden', timeout: 12000 }).catch(() => {});
      const was = await look();
      for (const u of [0, 1, 2]) {
        if (size !== PHONE) await page.locator('.units button').nth(u).click();
        else { await page.locator('.pick.unit').click(); await page.locator('.menu button').nth(u).click(); }
        for (let i = 0; i < 4; i++) {
          await page.keyboard.press('Alt+ArrowRight');
          await page.waitForTimeout(120);
          await settle(page);
          assert.equal(await look(), was, `unit ${u}, step ${i}`);
        }
      }
      const cut = await page.evaluate(() => { const e = document.querySelector('.went :not([hidden])'); return Math.max(e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight); });
      assert.ok(cut <= 0, `${size.name}: the line is cut by ${cut} px: ${await page.locator('.went').innerText()}`);
      await page.screenshot({ path: `shots/shell/r7-bar-${size.name}.png` });
    })));
  });

  test('a tap on a lit bit answers at every distance; the path names what is in the middle, at once', async (c) => {
    await withPage(WIDE, {}, async (page) => {
      await alone(page);
      const bit = await page.evaluate(() => { const { netlist: n, accent } = pressAnyKeyApp.runtime, a = n.arrays.find((e) => e.id === 'registers'), mid = (i) => ({ x: a.x + ((i % a.cols) + 0.5) * a.cw, y: a.y + (Math.floor(i / a.cols) + 0.5) * a.ch });
        // Between the gates of some cells runs a wire of another part, drawn from about 7 px a unit: a tap there is a tap on the wire.
        const clear = (i) => [4, 7, 9, 14, 20, 34].every((s) => { const p = mid(i), hit = pressAnyKeyApp.scene.pick(p.x, p.y, s); return !hit || hit.kind !== 'net'; });
        const i = a.qNet.findIndex((net, i) => accent[net] && clear(i)); return { x: a.x + ((i % a.cols) + 0.5) * a.cw, y: a.y + (Math.floor(i / a.cols) + 0.5) * a.ch, name: n.netName(a.qNet[i]) }; });
      await page.evaluate(() => {
        // In every frame: the last name of the path, and whether that block holds the middle of the free view.
        window.wrong = []; window.frames = 0;
        const blocks = []; const walk = (b) => { blocks.push(b.bbox || b); (b.children || []).forEach(walk); }; walk(pressAnyKeyApp.runtime.netlist.blocks);
        const look = () => {
          const cam = pressAnyKey.camera, f = cam.free, p = cam.screenToWorld(f.x + f.w / 2, f.y + f.h / 2), names = [...document.querySelectorAll('.where button')].map((e) => e.innerText);
          const chain = pressAnyKeyApp.scene.path(p.x, p.y).map((e) => e.label);
          frames++;
          for (const n of names) if (!chain.includes(n) && !/\d|^[A-Z]{2,}/.test(n) && /* a bit or a gate, which has a level of its own */ wrong.length < 9) wrong.push([cam.s.toFixed(2), names.join('>'), chain.join('>')].join(' | '));
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      const at = () => page.evaluate((b) => { const p = pressAnyKey.camera.worldToScreen(b.x, b.y); return [p.x, p.y, pressAnyKey.camera.s]; }, bit), said = [];
      const notch = process.env.PAK_ENGINE === 'chrome' ? 60 * WIDE.scale : 60;
      for (let i = 0; i < 12; i++) {
        const [x, y, before] = await at();
        await page.mouse.move(x, y);
        // One notch of a mouse is 60 px or more on the page. Chrome hands a step on divided by the pixel density: sent as 60 it
        // came as 30 at 2x, which is a trackpad's step, and the drawing was moved instead of made larger.
        for (let k = 0; k < 3; k++) { await page.mouse.wheel(0, -notch); await page.waitForTimeout(30); }
        await page.waitForTimeout(100);
        await settle(page);
        const [u, v, s] = await at();
        assert.ok(s > before * 1.1, `the wheel makes the drawing larger: ${before} to ${s}`);
        await page.mouse.click(u, v);
        await page.waitForTimeout(300); // longer than a double tap waits
        await settle(page);
        const words = await page.locator('.part').isVisible() ? await page.locator('.part').innerText() : '';
        said.push(`${s.toFixed(2)} ${words.split('\n')[0].slice(0, 40)}`);
        assert.ok(words, `no card at ${s} px per unit`);
        if (s >= 0.6) assert.match(words, /register/, `${bit.name} at ${s}: ${words}`);
        await page.locator('.part .close, .part button.icon').first().click();
        await page.waitForTimeout(260);
        await settle(page);
      }
      c.diagnostic(said.join(' / '));
      const { wrong, frames } = await page.evaluate(() => ({ wrong, frames }));
      c.diagnostic(`${frames} frames`);
      assert.deepEqual(wrong, []);
    });
  });

  test('alone with the machine: the dive is on offer, and the drawing keeps its size while words come and go', async (c) => {
    await Promise.all([[WIDE, 'en'], [TABLET, 'uk'], [{ name: '1200x800', width: 1200, height: 800, scale: 1 }, 'uk']].map(([size, lang]) => withPage(size, { lang, hinted: false }, async (page) => {
      await alone(page);
      assert.equal(await page.locator('.pill .dive').innerText(), STR[lang]['after.dive'].replace('{key}', 'a'));
      await page.waitForTimeout(300);
      await settle(page);
      await page.evaluate(() => { window.sizes = new Set(); const f = () => { const c = pressAnyKey.camera; sizes.add([c.s.toFixed(4), c.x.toFixed(1), c.y.toFixed(1)].join()); requestAnimationFrame(f); }; f(); });
      const speed = (id) => page.evaluate((id) => { const { transport: x } = pressAnyKeyApp.runtime; x.setSpeed(x.speeds.findIndex((s) => s.id === id)); x.play(); }, id);
      for (const id of ['tenth', 'slow', 'real']) {
        await speed(id);
        for (const k of 'hello') { await page.keyboard.press(k, { delay: 40 }); await page.waitForTimeout(250); }
      }
      await page.waitForTimeout(6500); // the hint goes
      const sizes = await page.evaluate(() => [...window.sizes]);
      c.diagnostic(`${size.name}: ${sizes.length} view(s), ${sizes[0]}`);
      assert.deepEqual(sizes, sizes.slice(0, 1), 'the drawing moved');
      assert.deepEqual(await covering(page), []);
    })));
  });

  test('a slow phone: the click after a tap on a letter presses nothing that came out under the finger', async () => {
    await Promise.all(['en', 'uk'].map((lang) => withPage(PHONE, { lang, hasTouch: true }, async (page) => {
      const spots = () => page.evaluate(() => [...document.querySelectorAll('.letters button, .intro .go button')].filter((e) => e.offsetWidth).map((e) => { const r = e.getBoundingClientRect(); return { key: !!e.closest('.letters'), text: e.innerText, x: r.x, y: r.y, r: r.right, b: r.bottom }; }));
      const keys = (await spots()).filter((e) => e.key);
      assert.equal(keys.length, 6);
      // The finger goes down and up on "k"; the click comes late, wherever the finger still is.
      const k = keys[1], x = (k.x + k.r) / 2, y = (k.y + k.b) / 2;
      await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y), o = { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 5, pointerType: 'touch', isPrimary: true }; e.dispatchEvent(new PointerEvent('pointerdown', o)); setTimeout(() => e.dispatchEvent(new PointerEvent('pointerup', o)), 60); }, [x, y]);
      await page.locator('.intro .go .solid').waitFor();
      await page.waitForTimeout(400);
      const out = (await spots()).filter((e) => !e.key), hit = out.filter((b) => keys.some((q) => b.x < q.r && b.r > q.x && b.y < q.b && b.b > q.y));
      assert.equal(out.length, 2);
      assert.deepEqual(hit, [], 'a button came where a key has been');
      await page.evaluate(() => { for (const b of document.querySelectorAll('.intro .go button')) b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.intro .go .solid').isVisible(), true, 'the late click took the offer away');
      assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.active), false);
      await page.locator('.intro .go .btn:not(.solid)').click();
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.intro').isVisible(), false, 'a tap of its own still works');
    })));
  });

  test('a key typed into the machine leaves no ring on a button', async () => {
    const outlined = (page) => page.evaluate(() => { const e = document.activeElement; return e.matches('button') && getComputedStyle(e).outlineStyle !== 'none' ? e.innerText || e.className : ''; });
    await withPage(WIDE, {}, async (page) => {
      await answer(page, 'follow');
      await page.locator('.card .next').focus();
      await page.locator('.card .leave').click(); // the pill comes, and must not take the focus
      await page.waitForTimeout(200);
      for (const key of ['k', 'Shift', 'Enter']) { await page.keyboard.press(key); assert.equal(await outlined(page), '', key); }
      await page.locator('.play').focus();
      await page.evaluate(() => dispatchEvent(new PointerEvent('pointerdown')));
      await page.keyboard.press('k');
      assert.equal(await outlined(page), '');
      await page.keyboard.press('Tab');
      assert.notEqual(await outlined(page), '', 'the Tab key brings the ring back');
    });
  });

  test('on the opening card every Tab stop can be seen', async () => {
    await Promise.all([WIDE, PHONE].map((size) => withPage(size, { phone: false }, async (page) => {
      const stops = [];
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Tab');
        const at = await page.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(); return e === document.body ? null
          : { name: e.id || e.getAttribute('aria-label') || e.innerText, seen: getComputedStyle(e).outlineStyle !== 'none' && r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, again: e.dataset.met === '1' || (e.dataset.met = '1', false) }; });
        if (!at || at.again) break;
        stops.push(at);
      }
      assert.ok(stops.length > 8, `${size.name}: ${stops.length} stops`);
      assert.deepEqual(stops.filter((x) => !x.seen).map((x) => x.name), [], size.name);
    })));
  });

  test('without a mouse: a ring goes from part to part, opens the card, zooms, and is spoken', async (c) => {
    await Promise.all([[WIDE, 'en'], [TABLET, 'uk'], [PHONE, 'en']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await alone(page);
      const key = async (k) => { await page.keyboard.press(k); await page.waitForTimeout(120); await settle(page); };
      const words = () => page.locator('[aria-live=polite]').allInnerTexts().then((x) => x.join(' ').trim());
      const said = async () => { await page.waitForTimeout(420); return words(); }; // what is called out comes no sooner than 400 ms after the last words
      const card = page.locator('.part'), typed = () => page.evaluate(() => pressAnyKeyApp.runtime.typed);
      const amount = await typed();
      const name = lang === 'en' ? /(.+)\. Enter opens its card\./ : /(.+)\. Enter відкриває картку\./;
      const onDrawing = () => page.evaluate(() => document.activeElement.id === 'scene');
      // The drawing already has the focus: the first Tab shows the ring, the second leaves, and Shift+Tab comes back to it.
      await key('Tab');
      assert.ok((await onDrawing()) && name.test(await said()), `${size.name}: one Tab brings the ring: "${await said()}"`);
      await key('Tab');
      assert.equal(await onDrawing(), false, `${size.name}: the next Tab goes on`);
      await key('Shift+Tab');
      assert.equal(await onDrawing(), true, `${size.name}: and Shift+Tab comes back`);
      await page.waitForTimeout(200);
      // From wherever the ring stands, the arrow least used there: in the end every block of the machine has been reached.
      const names = [], used = new Map(), blocks = ['processor', 'vram', 'kbd', 'rom', 'ram'].map((id) => STR[lang]['block.' + id]);
      for (let k = ''; names.length < 30 && blocks.some((b) => !names.includes(b)); k = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].sort((a, b) => (used.get(names.at(-1) + a) || 0) - (used.get(names.at(-1) + b) || 0))[0]) {
        if (k) { used.set(names.at(-1) + k, (used.get(names.at(-1) + k) || 0) + 1); await key(k); }
        const m = name.exec(await said());
        assert.ok(m, `${size.name} ${k}: "${await said()}"`);
        names.push(m[1]);
      }
      c.diagnostic(`${size.name}: ${names.join(' > ')}`);
      assert.deepEqual(blocks.filter((b) => !names.includes(b)), [], `${size.name}: not reached with ${names.join(' > ')}`);
      const at = name.exec(await said())[1];
      await key('Enter');
      await page.waitForTimeout(500);
      assert.equal(await card.isVisible(), true, `${size.name}: Enter opens the card`);
      assert.ok((await card.textContent()).includes(at), `the card is about ${at}: ${await card.textContent()}`);
      await key('Escape');
      assert.equal(await card.isVisible(), false, 'Escape closes it');
      await key('Space');
      await page.waitForTimeout(500);
      assert.equal(await card.isVisible(), true, 'Space opens it');
      await key('ArrowRight');
      assert.equal(await card.isVisible(), true, 'the card follows the ring');
      await key('Escape');
      const s = (await view(page)).s;
      await key('+');
      const near = (await view(page)).s;
      assert.ok(near > s * 1.2, 'plus zooms in');
      await key('-');
      assert.ok((await view(page)).s < near / 1.2, 'minus zooms out');
      assert.equal(await typed(), amount, 'none of these keys was typed');
      // Down to the gates: the ring stands on cells and gates there.
      for (let i = 0; i < 8; i++) await key('+');
      await key('ArrowRight');
      await key('ArrowRight');
      await key('Enter');
      await page.waitForTimeout(500);
      assert.equal(await card.isVisible(), true, 'a card close up');
      await key('Escape');
      // Typing is sacred: a letter goes to the machine, and then Enter and Space do too.
      await key('b');
      await key('Space');
      await page.waitForFunction((was) => pressAnyKeyApp.runtime.typed === was + 'b ', amount, { timeout: 3000 });
      assert.equal(await card.isVisible(), false);
    })));
  });

  test('the menu: the tour as text, every shortcut of the handlers, what is simulated', async () => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const more = page.locator('.corner button[aria-haspopup=menu]'), items = page.locator('.menu [role=menuitem]');
      const stops = await page.evaluate(() => pressAnyKeyVerify.tour.stops.length);
      for (const [i, want] of [[0, stops], [1, 17], [2, 4]]) {
        await more.click();
        assert.equal(await items.count(), 5); // after the programs: writing one, the three papers, and the first steps
        const name = await items.nth(i + 1).innerText();
        await items.nth(i + 1).click();
        assert.equal(await page.locator('dialog h2').innerText(), name);
        const lines = await page.locator(i === 1 ? 'dialog dt' : 'dialog li').count();
        assert.equal(lines, want, name);
        assert.doesNotMatch(await page.locator('dialog').innerText(), /\b(keys|gesture|real|menu)\.\w/, 'a string is missing');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('dialog').isVisible(), false);
        assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-haspopup')), 'menu', 'the focus goes back');
      }
    });
  });

  test('dive into the letter and back up; the way back to the key when lost', async (c) => {
    await Promise.all([[WIDE, 'en'], [TABLET, 'uk'], [PHONE, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await alone(page);
      const button = (name) => page.locator('.notes button:visible', { hasText: name });
      const up = button(lang === 'en' ? 'Come back up' : 'Виринути'), near = page.locator('.near button:visible', { hasText: lang === 'en' ? 'Back to your a' : 'Назад до клавіші a' });
      assert.equal(await near.count(), 0, 'not at the whole machine');
      const home = (await view(page)).s;
      // A double-click on the letter dives into it; one beside it is the usual step closer.
      const letter = () => page.evaluate(() => { const v = pressAnyKeyApp.netlist?.arrays || pressAnyKeyApp.runtime.netlist.arrays, a = v.find((e) => e.id === 'vram'), p = pressAnyKey.camera.worldToScreen(a.x + 3 * a.cw, a.y + 3 * a.ch); return [p.x, p.y]; });
      await page.mouse.dblclick(...await letter());
      await page.waitForTimeout(1500);
      assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.diving), 'down');
      assert.equal(await page.locator('.part').isVisible(), false);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      await settle(page);
      await page.waitForFunction(() => !pressAnyKeyApp.tour.diving, null, { timeout: 5000 }); // Escape ends it
      await page.locator('.after').waitFor(); // the offers come, and on a phone the machine moves up for them
      await page.waitForTimeout(100);
      await settle(page);
      await page.mouse.dblclick(...await letter());
      await up.waitFor({ timeout: 16000 });
      const deep = (await view(page)).s;
      c.diagnostic(`${size.name}: the dive ends at ${deep.toFixed(0)} px per unit, from ${home.toFixed(2)}`);
      assert.ok(deep > 30 * home, String(deep));
      assert.deepEqual(await overlaps(page), []);
      if (size === WIDE) await page.screenshot({ path: 'shots/shell/r6-dive.png' });
      await up.click();
      await page.waitForFunction(() => !pressAnyKeyApp.tour.diving, null, { timeout: 8000 });
      await page.waitForTimeout(100);
      await settle(page);
      assert.ok(Math.abs((await view(page)).s / home - 1) < 0.1, 'the whole machine again');
      assert.equal(await up.count(), 0);
      // Lost somewhere the key never was: one press shows the key on the screen, the machine running, and no
      // stop of the tour the reader declined.
      await page.evaluate(() => { const r = pressAnyKeyApp.scene.places.rom; pressAnyKey.flyTo({ x: r.x + r.w * 0.4, y: r.y + r.h * 0.4, w: 20, h: 12 }); });
      await page.waitForTimeout(100);
      await settle(page);
      await near.waitFor({ timeout: 1500 });
      assert.deepEqual(await overlaps(page), []);
      if (size === PHONE) await page.screenshot({ path: 'shots/shell/r6-near.png' });
      await page.evaluate(() => pressAnyKeyApp.runtime.transport.pause());
      // At the edge of the view on the side of the screen, with an arrow that way.
      const way = await page.evaluate(() => { const r = document.querySelector('.near').getBoundingClientRect(), f = pressAnyKey.camera.free, turn = parseFloat(document.querySelector('.near svg').style.rotate); const notes = document.querySelector('[data-beside] .notes'), l = Math.max(f.x, notes && notes.offsetHeight ? notes.getBoundingClientRect().right : 0); return { turn, left: r.x - l, right: f.x + f.w - r.right, top: r.y - f.y, bottom: f.y + f.h - r.bottom }; });
      assert.ok(Math.min(way.left, way.top) < 80 && Math.min(way.left, way.top, way.right, way.bottom) > 0 && (way.turn < -90 || way.turn > 90), `${size.name}: ${JSON.stringify(way)}`);
      await near.click();
      await page.waitForTimeout(100);
      await settle(page);
      const seen = await page.evaluate(() => {
        const { tour, scene, netlist, runtime } = pressAnyKeyApp, { transport } = runtime, cam = pressAnyKey.camera, f = cam.free, a = (netlist || runtime.netlist).arrays.find((e) => e.id === 'vram');
        const p = cam.worldToScreen(a.x, a.y), q = cam.worldToScreen(a.x + 8 * a.cw, a.y + 8 * a.ch);
        return { active: tour.active, playing: transport.playing, screen: !!scene.places.screen, inside: p.x >= f.x && p.y >= f.y && q.x <= f.x + f.w && q.y <= f.y + f.h, wide: q.x - p.x };
      });
      assert.deepEqual([seen.active, seen.playing, seen.screen, seen.inside], [false, true, true, true], JSON.stringify(seen));
      c.diagnostic(`${size.name}: the letter is ${seen.wide.toFixed(0)} px wide`);
      if (size === WIDE) await page.screenshot({ path: 'shots/shell/r7-near.png' });
      await near.waitFor({ state: 'hidden', timeout: 1500 }); // the key is in view: nothing to go back to
    })));
  });

  test('panels, cards and menus open and close without one error of the page', async (c) => {
    await Promise.all(SIZES.map((size) => withPage(size, {}, async (page) => {
      await alone(page);
      const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
      const act = async (what) => { await page.evaluate(what); await frames(); };
      for (let round = 0; round < 3; round++) {
        for (const id of ['source', 'watch', 'editor']) { await page.evaluate((id) => pressAnyKeyApp.panels.show(id), id); await frames(); }
        await act(() => pressAnyKeyApp.runtime.loadSource('own', 'loop: j loop'));
        await act(() => pressAnyKeyApp.panels.hide());
        await act(() => { pressAnyKeyApp.runtime.load('game'); pressAnyKeyApp.panels.show('source'); });
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await act(() => pressAnyKeyApp.runtime.load('boot'));
        await act(() => pressAnyKeyApp.tour.start());
        await act(() => pressAnyKeyApp.panels.show('editor'));
        await act(() => pressAnyKeyApp.panels.hide());
        await act(() => pressAnyKeyApp.tour.exit());
        await page.locator('.corner .icon').click();
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: size.width - 40 * (round % 2), height: size.height });
        await frames();
      }
      c.diagnostic(`${size.name}: ${page.problems.length} errors`);
      assert.deepEqual(page.problems, [], size.name);
    })));
  });

  test('a tip on the tour\'s card stands beside it, not over its words; its end and the dive\'s end are spoken', async () => {
    await Promise.all([[WIDE, 'en'], [TABLET, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await answer(page, 'follow');
      await page.keyboard.press('PageDown');
      await page.waitForTimeout(300);
      await page.locator('.card .next').focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await page.waitForTimeout(300);
      const [tip, words] = await page.evaluate(() => ['.tip[data-on]', '.card'].map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && [r.left, r.top, r.right, r.bottom].map(Math.round); }));
      assert.ok(tip, 'the tip is out');
      assert.ok(tip[0] >= words[2] || tip[1] >= words[3] || tip[2] <= words[0] || tip[3] <= words[1], `${size.name}: tip ${tip}, card ${words}`);
      assert.ok(tip[2] <= size.width && tip[3] <= size.height && tip[1] >= 0, `${size.name}: ${tip}`);
      const said = () => page.locator('#end-words').textContent();
      assert.equal(await said(), '');
      await toEnd(page);
      await page.waitForFunction(() => pressAnyKeyApp.tour.counted && document.querySelector('#end-words').textContent === pressAnyKeyApp.tour.counted, null, { timeout: 4000 });
      await page.locator('.card .choices button').first().click();
      await page.locator('.up button').waitFor({ timeout: 16000 });
      await page.waitForFunction(() => pressAnyKeyApp.tour.holding && document.querySelector('#end-words').textContent === pressAnyKeyApp.tour.holding, null, { timeout: 4000 });
      await page.locator('.up button').click();
      await page.locator('.after').waitFor({ timeout: 8000 });
      assert.equal(await said(), '', 'and not said again later');
    })));
  });

  test('the last card turns into the offer: five things to do next, no "Finish"', async () => {
    const finish = async (page) => {
      await answer(page, 'follow');
      await toEnd(page);
      assert.deepEqual(await page.locator('.card .choices button:visible').allInnerTexts(), ['Dive into your “a”', 'Slow time down', 'Send your “a”', 'Play the game', 'Write your own', ...(page.viewportSize().width < 720 ? ['Press another key'] : [])]);
      assert.equal(await page.locator('.card .next').isVisible(), false, 'no Finish');
      const look = await page.locator('.choices button').evaluateAll((all) => all.slice(0, 5).map((e) => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)'));
      assert.deepEqual(look, [true, false, false, false, false], 'one bright button');
      // The camera rests on the reader's letter: whole, large, in the middle of the free view from side to side, the count under it.
      assert.deepEqual(await covering(page), [], 'the letter and its count');
      const end = await page.evaluate(() => { const { free: f } = pressAnyKey.camera, { letter: a, count: b } = pressAnyKeyApp.tour.picture; return { off: a.x + a.w / 2 - f.x - f.w / 2, under: b.y - a.y - a.h, high: a.h / innerHeight, letter: a, count: b }; });
      assert.ok(Math.abs(end.off) < 2 && end.under > -1 && end.high > 0.2, JSON.stringify(end));
    };
    const gone = (page) => page.locator('.after').isVisible().then((v) => assert.equal(v, false));
    await Promise.all([
      withPage(WIDE, {}, async (page) => {
        await finish(page);
        assert.deepEqual(await covering(page), [], 'the line lies over the machine');
        await page.locator('.choices button').nth(1).click();
        assert.equal(await page.evaluate(() => { const { transport: x } = pressAnyKeyApp.runtime; return x.speeds[x.speedIndex].id + x.playing; }), 'instrtrue');
        await gone(page);
      }),
      withPage(PHONE, {}, async (page) => {
        await finish(page);
        assert.deepEqual(await overlaps(page), []);
        await page.locator('.choices button').nth(3).click();
        assert.equal(await page.evaluate(() => pressAnyKeyApp.runtime.program.name), 'game');
        assert.equal(await page.locator('.pad').isVisible(), true, 'the game shows its keys');
        await gone(page);
      }),
      withPage(TABLET, {}, async (page) => {
        await finish(page);
        await page.locator('.choices button').nth(4).click();
        assert.equal(await page.locator('#prog-write').isVisible(), true);
        await gone(page);
      }),
      withPage(WIDE, {}, async (page) => {
        // The last stop asks for another key: that key ends the tour, and no words about the old one follow.
        await answer(page, 'follow');
        await page.evaluate(async () => { const { tour } = pressAnyKeyApp; for (let i = 0; i < 80 && !tour.finished; i++) { tour.next(); await new Promise((r) => setTimeout(r, 25)); } });
        await page.keyboard.press('k', { delay: 60 });
        await page.waitForTimeout(400);
        assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.active), false);
        await gone(page);
        assert.match(await page.evaluate(() => pressAnyKeyApp.runtime.typed), /k$/);
      }),
      withPage(WIDE, {}, async (page) => {
        // The dive from the card: nothing but the drawing on the way, and everything again at the bottom.
        await finish(page);
        await page.locator('.choices button').first().click();
        await page.waitForTimeout(1500);
        const seen = () => page.evaluate(() => [...document.querySelectorAll('.where, .corner, .zoom, .bar, .pill, .card, .notes')].filter((e) => e.offsetWidth && getComputedStyle(e).visibility === 'visible').map((e) => e.className));
        assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.diving), 'down');
        assert.deepEqual(await seen(), []);
        await page.locator('.notes button', { hasText: 'Come back up' }).waitFor({ timeout: 16000 });
        await page.waitForTimeout(300);
        assert.deepEqual((await seen()).map((c) => c.split(' ')[0]), ['notes'], 'the way back and nothing else');
        // Back at the top everything is offered again, and stays.
        await page.locator('.up button').click();
        await page.locator('.after').waitFor({ timeout: 6000 });
        await settle(page);
        assert.deepEqual(await page.locator('.after button:visible').allInnerTexts(), ['Dive into your “a”', 'Slow time down', 'Send your “a”', 'Play the game', 'Write your own']);
        assert.deepEqual(await covering(page), []);
        assert.deepEqual(await overlaps(page), []);
        await page.waitForTimeout(8500);
        assert.equal(await page.locator('.after').isVisible(), true, 'the offers stay');
        await page.keyboard.press('k', { delay: 60 });
        await page.waitForTimeout(300);
        assert.equal(await page.locator('.after button').first().innerText(), 'Dive into your “k”', 'they are about the last key');
      }),
      withPage(WIDE, {}, async (page) => {
        await finish(page);
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(200);
        assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.active), false);
        assert.equal(await page.locator('.pill button').first().innerText(), 'Take the tour again');
        await gone(page);
      }),
    ]);
  });

  test('slow time: the chip sends the last key across the machine again, and a pressed key never looks frozen', async (c) => {
    const line = (page) => page.evaluate(() => { const e = document.querySelector('.trip'); return e.hidden ? '' : e.querySelector('p').textContent; });
    const amber = (page) => page.evaluate(() => { const { accent } = pressAnyKeyApp.runtime; let n = 0; for (const a of accent) n += a; return n; });
    const speed = (page, id) => page.evaluate((id) => { const { transport: x } = pressAnyKeyApp.runtime; x.setSpeed(x.speeds.findIndex((s) => s.id === id)); x.play(); }, id);
    await Promise.all([...[WIDE, PHONE].flatMap((size) => ['en', 'uk'].map((lang) => withPage(size, { lang }, async (page) => {
      await answer(page, 'follow');
      await toEnd(page);
      const before = await page.evaluate(() => pressAnyKeyApp.runtime.typed);
      const t0 = Date.now();
      await page.locator('.choices button').nth(1).click();
      await page.waitForTimeout(400);
      assert.match(await line(page), lang === 'en' ? /^Your a: tick \d+ of \d+$/ : /^Ваша клавіша a: такт \d+ із \d+$/);
      assert.ok(await amber(page) >= 8, 'amber leaves the keyboard at once');
      assert.deepEqual(await overlaps(page), []);
      await settle(page);
      assert.deepEqual(await covering(page), [], 'the line lies over the machine');
      if (size.phone && lang === 'uk') return;
      await page.waitForFunction(() => /That took|Тактів/.test(document.querySelector('.trip p').textContent), null, { timeout: 30000 });
      const took = (Date.now() - t0) / 1000;
      c.diagnostic(`${size.name} ${lang}: the letter took ${took.toFixed(1)} s; "${await line(page)}"`);
      assert.ok(took > 8 && took < 28, `${took} s`);
      // A second later the machine runs at its own speed again, and the offers are there.
      await page.locator('.after').waitFor({ timeout: 3000 });
      assert.equal(await page.evaluate(() => { const x = pressAnyKeyApp.runtime.transport; return x.speeds[x.speedIndex].id + x.playing; }), 'realtrue');
      assert.match(await page.locator('.after p').innerText(), lang === 'en' ? /^That took \d+ ticks/ : /^Тактів/);
      await settle(page);
      assert.deepEqual(await covering(page), [], 'the offers lie over the machine');
      assert.equal(await page.evaluate(() => pressAnyKeyApp.runtime.typed), before, 'the same letter, once');
      assert.deepEqual(await overlaps(page), []);
    }))),
    withPage(TABLET, {}, async (page) => {
      await alone(page);
      for (const id of ['slow', 'delay']) {
        await speed(page, id);
        await page.keyboard.press('k', { delay: 40 });
        await drawn(page);
        assert.match(await line(page), /^Your k/, id);
        for (const [label, want] of [[/it is read/, 'readCycle'], [/first dot/, 'pixelCycle'], [/until it is drawn/, '']]) {
          assert.match(await page.locator('.trip .btn').innerText(), label);
          assert.deepEqual(await overlaps(page), [], id);
          await page.locator('.trip .btn').click();
          await drawn(page); // at once is the next frame, however long a busy computer takes for it
          if (want) assert.ok(await page.evaluate((w) => pressAnyKeyApp.runtime.keyInfo[w] >= 0, want), want);
        }
        assert.match(await line(page), /^That took \d+ ticks/);
      }
      assert.match(await page.evaluate(() => pressAnyKeyApp.runtime.typed), /kk$/);
      await speed(page, 'real');
      await page.waitForTimeout(100);
      assert.equal(await line(page), '', 'nothing to say at real time');
    }),
    withPage(TABLET, {}, async (page) => {
      // A program that draws no letter: the key is announced until it is read.
      await alone(page);
      await page.evaluate(() => pressAnyKeyApp.runtime.load('game'));
      await speed(page, 'slow');
      await page.keyboard.press('d', { delay: 40 });
      await page.waitForTimeout(100);
      assert.match(await line(page), /^Your d waits/);
      await page.locator('.trip .btn').click();
      await drawn(page);
      assert.equal(await line(page), 'The program has read your d.');
    })]);
  });

  test('send your letter: the link is copied, and opens the page with that letter arriving by itself', async () => {
    await Promise.all([WIDE, PHONE].map((size) => withPage(size, {}, async (page) => {
      const lang = size.phone ? 'uk' : 'en';
      await page.keyboard.press('g', { delay: 60 });
      await page.locator('.intro .go .solid').click();
      await toEnd(page);
      const send = page.locator('.choices button').nth(2);
      await send.waitFor({ timeout: 1000 });
      assert.equal(await send.innerText(), 'Send your “g”');
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { window.copied = s; } } }));
      await send.click();
      await page.waitForTimeout(50);
      assert.equal(await send.innerText(), 'Link copied');
      const url = await page.evaluate(() => window.copied);
      assert.match(url, /^file:.*#;p=boot;k=103$/);
      assert.equal(await page.locator('.sent p:visible').innerText(), 'This link works only on this computer until the page is online.');
      // Without any clipboard the link stands in the page, ready to be copied by hand; never in the browser's own box.
      await page.waitForTimeout(2050);
      await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('no'); }; document.execCommand = () => false; window.prompt = () => { window.asked = true; }; });
      await send.click();
      await page.waitForTimeout(50);
      assert.equal(await page.evaluate(() => window.asked), undefined);
      assert.equal(await page.locator('.sent input').inputValue(), url);
      assert.deepEqual(await page.locator('.sent > div > :visible').evaluateAll((all) => all.map((e) => e.innerText || e.localName)), ['Copy this link:', 'input', 'This link works only on this computer until the page is online.'], 'the colon points at the link');
      assert.equal(await page.evaluate(() => { const e = document.activeElement; return e.value.slice(e.selectionStart, e.selectionEnd); }), url);
      await page.locator('.sent button').click();
      assert.equal(await page.locator('.sent').isVisible(), false);
      await withPage(size, { lang, hash: url.slice(url.indexOf('#')) }, async (other) => {
        await other.waitForTimeout(700);
        const line = await other.locator('.trip p').first().innerText();
        assert.match(line, lang === 'en' ? /^Someone sent you this g: tick \d+ of \d+$/ : /^Вам надіслали g: такт \d+ із \d+$/);
        assert.equal(await other.locator('.intro').isVisible(), false);
        await settle(other);
        assert.deepEqual(await overlaps(other), []);
        assert.deepEqual(await covering(other), []);
        await other.locator('.after').waitFor({ timeout: 32000 });
        const r = await other.evaluate(() => { const { runtime } = pressAnyKeyApp, x = runtime.transport; return { typed: runtime.typed, speed: x.speeds[x.speedIndex].id, playing: x.playing, words: document.querySelector('.after p').textContent, buttons: [...document.querySelectorAll('.after button')].filter((b) => b.offsetWidth).length }; });
        assert.deepEqual({ ...r, words: 0 }, { typed: 'g', speed: 'real', playing: true, words: 0, buttons: size.phone ? 6 : 5 });
        // The receiver is the one most likely to pass it on: the letter first, and after a key of their own that one.
        const on = other.locator('.after button', { hasText: STR[lang]['after.sendOn'].replace('{key}', STR[lang]['after.key'].replace('{key}', 'g')) });
        await other.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (s) => { window.copied = s; } } }));
        await on.click();
        await other.waitForTimeout(60);
        assert.match(await other.evaluate(() => window.copied), /;k=103$/);
        await other.locator('.sent button').click();
        assert.match(r.words, lang === 'en' ? /^This g came with the link/ : /^Клавіша g прийшла/);
        assert.deepEqual(await overlaps(other), []);
        await other.keyboard.press('h', { delay: 60 });
        await other.waitForTimeout(150);
        assert.equal(await other.evaluate(() => pressAnyKeyApp.runtime.typed), 'gh');
        await other.waitForTimeout(2300); // "Link copied" has had its time
        assert.ok((await other.locator('.after button').allInnerTexts()).includes(STR[lang]['after.send'].replace('{key}', STR[lang]['after.key'].replace('{key}', 'h'))), 'their own letter is sent, not passed on');
      });
    })));
  });

  test('a key with no shape after a letter, or Backspace first: the card speaks of a "?" only when there is one', async () => {
    await Promise.all([['en', ['a', 'Enter'], false], ['uk', ['a', 'Backspace'], false], ['uk', ['Backspace'], true], ['en', ['?', 'Enter'], false]].map(([lang, keys, drew]) => withPage(PHONE, { lang }, async (page) => {
      for (const key of keys) { await page.keyboard.press(key, { delay: 60 }); await page.waitForTimeout(300); }
      const body = await page.locator('.intro .said p').textContent(), text = await page.evaluate(() => pressAnyKeyApp.runtime.screenText());
      assert.equal(body, STR[lang][drew ? 'intro.noShape.drew' : 'intro.noShape.body'], `${keys} on "${text}"`);
      if (drew) assert.match(text, /\?$/);
      assert.deepEqual(await overlaps(page), []);
    })));
  });

  test('a key with no shape: the card says so and asks for a letter, and "Take the tour" is never dead', async () => {
    const card = (page) => page.evaluate(() => ({ open: !document.querySelector('.intro').hidden, title: document.querySelector('.intro h2').textContent, body: document.querySelector('.intro .said p').textContent,
      follow: document.querySelector('.intro .go .solid').offsetWidth > 0, letters: document.querySelector('.letters').offsetWidth > 0, tour: pressAnyKeyApp.tour.active }));
    const jobs = [];
    for (const size of SIZES) for (const lang of ['en', 'uk']) jobs.push(withPage(size, { lang }, async (page) => {
      const say = (k, key) => STR[lang][k].replace('{key}', key);
      // The first one brings a "?" to the machine's screen, and the card says so. The second takes it away: nothing to say then.
      for (const [key, drew] of [['Enter', true], ['Backspace', false]]) {
        await page.keyboard.press(key, { delay: 60 });
        await page.waitForTimeout(250);
        assert.equal(await page.evaluate(() => pressAnyKeyApp.runtime.screenText().includes('?')), drew, `${lang} ${size.name}, ${key}: the "?" on the screen`);
        assert.deepEqual(await card(page), { open: true, title: say('intro.noShape.title', key), body: STR[lang][drew ? 'intro.noShape.drew' : 'intro.noShape.body'], follow: false, letters: true, tour: false }, `${lang} ${size.name}`);
        assert.deepEqual(await overlaps(page), []);
        assert.deepEqual(await covering(page), []);
      }
      // On alone, then the tour after all: it asks for a key, and the next letter can be followed.
      await page.keyboard.press('Alt+ArrowUp');
      await page.locator('.intro .go .btn:not(.solid)').click();
      await page.waitForTimeout(80);
      await page.locator('.play').click(); // even while time stands still
      await page.locator('.pill button').first().click();
      await page.waitForTimeout(100);
      const asked = await card(page);
      assert.deepEqual([asked.open, asked.title, asked.follow, asked.letters], [true, STR[lang]['intro.ask.title'], false, true]);
      await page.locator('.letters .btn').nth(1).click();
      await page.locator('.intro .go .solid').click();
      await page.waitForTimeout(150);
      assert.equal((await card(page)).tour, true, 'the tour started');
    }));
    await Promise.all(jobs);
    // The game has the machine: the tour brings its own program back first.
    await withPage(WIDE, {}, async (page) => {
      await alone(page);
      await page.evaluate(() => { pressAnyKeyApp.runtime.load('game'); pressAnyKeyApp.runtime.transport.play(); });
      await page.waitForTimeout(100);
      await page.locator('.pill button').first().click();
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => pressAnyKeyApp.runtime.program.name), 'boot');
      await page.keyboard.press('g', { delay: 60 });
      await page.locator('.intro .go .solid').click();
      await page.waitForTimeout(150);
      assert.equal((await card(page)).tour, true);
    });
  });

  test('during the tour the bar keeps quiet; a phone shows it at the carry only, and zoom buttons once the drawing was moved', async () => {
    await Promise.all(SIZES.map((size) => withPage(size, {}, async (page) => {
      const seen = () => page.evaluate(() => { const v = (q) => { const e = document.querySelector(q); return !!e && e.offsetWidth > 0; }; return { read: v('.read'), bar: v('.bar'), zoom: v('.zoom') }; });
      await answer(page, 'follow');
      await rested(page);
      const ids = await page.evaluate(() => pressAnyKeyApp.tour.stops.map((s) => s.id));
      for (const id of ids) {
        assert.deepEqual(await seen(), { read: false, bar: !size.phone || id === 'carry', zoom: !size.phone }, `${size.name} ${id}`);
        if (id === ids.at(-1)) break;
        assert.equal(await page.locator('.again').isVisible(), id === 'carry', id + ': watch again');
        if (id === 'carry') {
          await page.locator('.again').click();
          await page.waitForFunction(() => pressAnyKeyApp.tour.busy && !document.querySelector('.again').offsetWidth);
          await rested(page);
          assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.stops[pressAnyKeyApp.tour.index].id), 'carry', 'it played the same stop');
          assert.equal(await page.locator('.again').isVisible(), true);
        }
        if (id === 'gate' && size.phone) {
          await page.evaluate(() => { const { camera: c } = pressAnyKey; c.onInput(); c.panBy(40, 0); });
          await page.waitForTimeout(60);
          assert.equal((await seen()).zoom, true);
          assert.deepEqual(await overlaps(page), []);
          await page.locator('.notes .btn').first().click(); // back to this step
          await settle(page);
          assert.equal((await seen()).zoom, false);
        }
        await page.locator('.card .solid').click();
        await rested(page);
      }
      await toEnd(page);
      await page.locator('.card .leave').click();
      await page.waitForTimeout(100);
      assert.deepEqual(await seen(), { read: true, bar: true, zoom: true }, 'after the tour');
    })));
  });

  test('phone: a tap on the small keyboard opens it and types nothing; a tap on the large one types', async () => {
    await withPage(PHONE, { hasTouch: true }, async (page) => {
      await alone(page);
      const at = () => page.evaluate(() => { const { places, keyAt } = pressAnyKeyApp.scene, b = places.kbd, c = pressAnyKey.camera; for (let y = b.y; y < b.y + b.h; y += 2) for (let x = b.x; x < b.x + b.w; x += 2) if (keyAt(x + 4, y + 4) === 104) { const p = c.worldToScreen(x + 8, y + 8); return [p.x, p.y]; } return null; });
      const typed = () => page.evaluate(() => pressAnyKeyApp.runtime.typed);
      const before = await typed();
      await page.touchscreen.tap(...await at());
      await page.waitForTimeout(100);
      await settle(page);
      assert.equal(await typed(), before, 'nothing was typed');
      assert.match((await crumbs(page)).at(-1), /Keyboard/);
      await page.touchscreen.tap(...await at());
      await page.waitForTimeout(250);
      assert.equal(await typed(), before + 'h');
    });
  });

  test('the drawn keyboard: small caps open it, large ones type on release, a drag from one pans and types nothing', async (c) => {
    await Promise.all([WIDE, TABLET, PHONE].map(async (size) => {
      await withPage(size, { hasTouch: size.phone }, async (page) => {
        await alone(page);
        const at = (code) => page.evaluate((code) => { const { places, keyAt } = pressAnyKeyApp.scene, b = places.kbd, c = pressAnyKey.camera; let l = 1e9, t = 1e9, r = -1e9, d = -1e9; for (let y = b.y; y < b.y + b.h; y += 2) for (let x = b.x; x < b.x + b.w; x += 2) if (keyAt(x, y) === code) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); d = Math.max(d, y); } const p = c.worldToScreen((l + r) / 2, (t + d) / 2); return [p.x, p.y]; }, code); // its middle
        const typed = () => page.evaluate(() => pressAnyKeyApp.runtime.typed);
        const H = 104;
        // Where the caps show their letters in the whole machine already, a press types there and moves nothing.
        const readable = await page.evaluate(([x, y]) => { const c = pressAnyKey.camera, p = c.screenToWorld(x, y); return !!pressAnyKeyApp.scene.keyAt(p.x, p.y, c.s); }, await at(H));
        c.diagnostic(`${size.name}: caps ${readable ? 'readable' : 'too small'} in the whole machine`);
        if (readable) {
          const from = await view(page), had = await typed();
          await page.mouse.click(...await at(H));
          await page.waitForTimeout(450);
          assert.equal(await typed(), had + 'h');
          assert.deepEqual(await view(page), from);
          await page.setViewportSize({ width: TABLET.width, height: TABLET.height }); // there they are small in the whole machine
          await page.waitForTimeout(150);
          await settle(page);
          assert.equal(await page.evaluate(([x, y]) => { const c = pressAnyKey.camera, p = c.screenToWorld(x, y); return !!pressAnyKeyApp.scene.keyAt(p.x, p.y, c.s); }, await at(H)), false);
        }
        const before = await typed();
        if (size.phone) await page.touchscreen.tap(...await at(H)); else { await page.mouse.move(...await at(H)); await page.mouse.down(); await page.mouse.up(); }
        await page.waitForTimeout(450);
        await settle(page);
        assert.equal(await typed(), before, `${size.name}: a small cap typed`);
        assert.match((await crumbs(page)).at(-1), /Keyboard/);
        assert.equal(await page.locator('.part').isVisible(), false);
        const cap = await page.evaluate(() => { const { places, pick } = pressAnyKeyApp.scene, b = places.kbd, s = pressAnyKey.camera.s, k = pick(b.x + b.w / 2, b.y + b.h / 2, s); return [k.bbox.w * s, k.bbox.h * s]; });
        c.diagnostic(`${size.name}: caps ${cap.map((v) => v.toFixed(1)).join(' x ')} px`);
        assert.ok(cap[0] >= 27, `${size.name}: ${cap}`);
        // A press types when it is let go, not before.
        const [x, y] = await at(H);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.waitForTimeout(150);
        assert.equal(await typed(), before, 'typed before the release');
        await page.mouse.up();
        await page.waitForTimeout(200);
        assert.equal(await typed(), before + 'h');
        // Twice quickly is two letters, not a zoom.
        const still = await view(page);
        await page.mouse.dblclick(x, y);
        await page.waitForTimeout(300);
        assert.equal(await typed(), before + 'hhh');
        assert.deepEqual(await view(page), still);
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let i = 1; i < 9; i++) await page.mouse.move(x - i * 8, y - i * 3);
        await page.mouse.up();
        await page.waitForTimeout(250);
        assert.equal(await typed(), before + 'hhh', 'a drag typed');
        assert.notEqual((await view(page)).x, still.x, 'a drag pans');
      });
    }));
  });

  test('real time close up: nothing is said over the drawing', async () => {
    await withPage(WIDE, {}, async (page) => {
      await alone(page);
      await page.evaluate((at) => pressAnyKey.flyTo({ ...at, s: 12 }), AT.gate);
      await page.waitForTimeout(4500);
      assert.equal(await page.locator('.notice').isVisible(), false);
    });
  });

  test('the breadcrumb names "Arithmetic and logic" at every scale inside it', async () => {
    await withPage(WIDE, {}, async (page) => {
      await alone(page);
      const missing = await page.evaluate(async () => {
        const { camera: cam } = pressAnyKey, { scene } = pressAnyKeyApp, out = [], alu = scene.places.block('alu');
        for (const id of ['adder', 'alu.flags', 'shifter', 'logic', 'compare']) {
          const b = scene.places.block(id);
          for (let s = 1.2; s < 60; s *= 1.25) {
            const f = cam.free;
            cam.set({ x: b.x + b.w / 2 - (f.x + f.w / 2 - innerWidth / 2) / s, y: b.y + b.h / 2 - (f.y + f.h / 2 - innerHeight / 2) / s, s });
            pressAnyKey.invalidate();
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            // Inside: the view shows no more than the block across, or a part of the block is named.
            const names = [...document.querySelectorAll('.where li')].map((e) => e.textContent), inside = f.w / s < alu.w * 1.6 || names.length > 2;
            if (inside && !names.includes('Arithmetic and logic')) out.push(`${id} ${s.toFixed(1)}: ${names.join(' > ')}`);
          }
        }
        return out;
      });
      assert.deepEqual(missing, []);
    });
  });

  test('phone: the part card is two lines with "More"', async () => {
    await Promise.all(['en', 'uk'].map((lang) => withPage(PHONE, { lang, hasTouch: true }, async (page) => {
      await alone(page);
      const pick = (id) => page.evaluate((id) => { const { scene } = pressAnyKeyApp, r = scene.places[id]; pressAnyKey.select(scene.pick(r.x + r.w / 2, r.y + r.h / 2, pressAnyKey.camera.s)); }, id);
      const more = page.locator('.part .more'), high = () => page.locator('.part').boundingBox().then((b) => b.height);
      for (const id of ['screen', 'rom']) {
        await pick(id);
        await page.waitForTimeout(500);
        assert.ok(await high() < 130, `${lang} ${id}: ${await high()} px`);
        assert.equal(await more.isVisible(), true);
        assert.equal(await page.locator('.part .doing').isVisible(), false);
        assert.deepEqual(await overlaps(page), []);
        await more.click();
        await page.waitForTimeout(100);
        assert.equal(await page.locator('.part details').isVisible(), true);
        assert.equal(await more.isVisible(), false);
        assert.deepEqual(await overlaps(page), []);
      }
    })));
  });

  test('Esc in a game puts its card away and says that the game goes on', async () => {
    await Promise.all([[WIDE, 'en'], [PHONE, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await alone(page);
      await page.evaluate(() => pressAnyKeyApp.runtime.load('game'));
      await page.locator('.pad').waitFor();
      await page.waitForTimeout(300);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.pad').isVisible(), false);
      assert.match(await page.locator('.notice').innerText(), lang === 'en' ? /goes on.*Play something/ : /працює далі.*Грати/);
      assert.deepEqual(await overlaps(page), []);
      await page.waitForTimeout(5400);
      assert.equal(await page.locator('.notice').isVisible(), false, 'it leaves by itself');
      // Said again, it leaves at the first key for the program: who plays has read it.
      await page.evaluate(() => pressAnyKeyApp.runtime.load('boot'));
      await page.waitForTimeout(100);
      await page.evaluate(() => pressAnyKeyApp.runtime.load('game'));
      await page.locator('.pad').waitFor();
      await page.waitForTimeout(300);
      await page.keyboard.press('Escape');
      await page.locator('.notice').waitFor();
      await page.keyboard.press('d', { delay: 60 });
      await page.waitForTimeout(400);
      assert.equal(await page.locator('.notice').isVisible(), false, 'a key ends it');
    })));
  });

  test('a letter that another program has wiped is no longer offered', async () => {
    await Promise.all([[WIDE, 'en'], [PHONE, 'uk']].map(([size, lang]) => withPage(size, { lang }, async (page) => {
      await alone(page);
      const button = page.locator('.pill .dive'), load = async (name) => { await page.evaluate((n) => { const { runtime: r } = pressAnyKeyApp; if (n === 'own') r.loadSource('own', 'loop: j loop'); else r.load(n); }, name); await page.waitForTimeout(400); };
      const near = async () => { await page.evaluate(({ x, y }) => pressAnyKey.flyTo({ x: x - 60, y: y - 40, w: 120, h: 80 }), AT.end); // far from the screen
        await settle(page); await page.waitForTimeout(200); return page.locator('.near').isVisible(); };
      assert.equal(await button.isVisible(), true);
      assert.equal(await near(), true);
      for (const name of ['own', 'boot']) { // the same program again has no letter either, until a key is pressed
        await load(name);
        assert.equal(await button.isVisible(), false, `${size.name} ${name}: the dive`);
        assert.equal(await near(), false, `${size.name} ${name}: the way back to it`);
      }
      await page.keyboard.press('w', { delay: 60 });
      await page.waitForFunction((words) => [...document.querySelectorAll('.pill .dive')].some((e) => e.offsetWidth && e.innerText === words), STR[lang]['after.dive'].replace('{key}', 'w'), { timeout: 4000 });
    })));
  });

  test('asked again from another program: the page as it first was, and the next key is followed', async () => {
    await Promise.all(SIZES.map((size) => withPage(size, {}, async (page) => {
      const card = () => page.evaluate(() => ({ open: !document.querySelector('.intro').hidden, title: document.querySelector('.intro h2').textContent, program: pressAnyKeyApp.runtime.program.name, playing: pressAnyKeyApp.runtime.transport.playing }));
      const fresh = await card(), from = await view(page);
      await alone(page);
      await page.evaluate(() => { const { runtime: r, panels } = pressAnyKeyApp; panels.show('editor'); r.loadSource('own', 'loop: j loop'); });
      await page.waitForTimeout(300);
      await page.evaluate(() => (pressAnyKeyApp.app || pressAnyKey).askAgain());
      await page.waitForTimeout(100);
      await settle(page);
      assert.deepEqual(await card(), fresh);
      assert.equal(await page.locator('.side').isVisible(), false);
      const now = await view(page);
      assert.ok(now.s / from.s > 0.8 && now.s / from.s < 1.25, `${size.name}: ${from.s} and then ${now.s}`);
      await page.keyboard.press('g', { delay: 60 });
      await page.locator('.intro .go .solid').click();
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => pressAnyKeyApp.tour.active), true);
    })));
  });

  test('the reader\'s own program keeps its panel on a phone; an open panel never covers the drawn keys', async (c) => {
    await withPage(PHONE, {}, async (page) => {
      await alone(page);
      await page.evaluate(() => { pressAnyKeyApp.panels.show('editor'); pressAnyKeyApp.runtime.loadSource('own', 'loop: j loop'); });
      await page.waitForTimeout(400);
      assert.equal(await page.locator('.side').isVisible(), true);
      await page.evaluate(() => pressAnyKeyApp.runtime.load('game'));
      await page.waitForTimeout(400);
      assert.equal(await page.locator('.side').isVisible(), false);
    });
    // On a wide window it opens no card about itself, and the whole machine stands clear beside the panel.
    await Promise.all([WIDE, TABLET].map((size) => withPage(size, {}, async (page) => {
      await alone(page);
      await page.evaluate(() => { pressAnyKeyApp.panels.show('editor'); pressAnyKeyApp.runtime.loadSource('own', 'loop: j loop'); });
      await page.waitForTimeout(400);
      await settle(page);
      assert.equal(await page.locator('.side').isVisible(), true);
      assert.equal(await page.locator('.pad').isVisible() || await page.locator('.part').isVisible(), false, 'no card that says nothing');
      assert.deepEqual(await overlaps(page), [], size.name);
      const [machine, free] = await page.evaluate(() => { const c = pressAnyKey.camera, b = pressAnyKeyApp.scene.home, p = c.worldToScreen(b.x, b.y), q = c.worldToScreen(b.x + b.w, b.y + b.h), f = c.free; return [[p.x, p.y, q.x, q.y], [f.x, f.y, f.x + f.w, f.y + f.h]].map((l) => l.map(Math.round)); });
      c.diagnostic(`${size.name}: beside the panel the machine is ${machine[2] - machine[0]} x ${machine[3] - machine[1]} px`);
      assert.ok(machine[2] - machine[0] >= 400, `${size.name}: a machine of ${machine[2] - machine[0]} px cannot be read`);
      assert.ok(machine[0] >= free[0] && machine[1] >= free[1] && machine[2] <= free[2] && machine[3] <= free[3], `${size.name}: machine ${machine}, free ${free}`);
      assert.deepEqual(await covering(page), [], size.name);
    })));
    await Promise.all([WIDE, { name: '1200x800', width: 1200, height: 800, scale: 1 }].map((size) => withPage(size, {}, async (page) => {
      await alone(page);
      await page.evaluate(() => { pressAnyKeyApp.runtime.load('game'); pressAnyKeyApp.panels.show('source'); });
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.side').isVisible() && await page.locator('.pad').isVisible(), true);
      assert.equal(await page.locator('.side').evaluate((e) => e.offsetWidth), T.size.side, 'the program panel keeps its width');
      assert.deepEqual(await overlaps(page), [], size.name);
    })));
  });

  test('phone: the way into the tour stays with a part card open; the card goes when its part is out of sight', async () => {
    await withPage(PHONE, { hasTouch: true }, async (page) => {
      const pick = () => page.evaluate(() => { const { scene } = pressAnyKeyApp, r = scene.places.screen; pressAnyKey.select(scene.pick(r.x + r.w / 2, r.y + r.h / 2, pressAnyKey.camera.s)); });
      await page.keyboard.press('g', { delay: 60 });
      await pick();
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.part').isVisible(), false, 'one card at a time: the opening is there');
      await page.locator('.intro .go .btn:not(.solid)').click();
      await page.waitForTimeout(400);
      await pick();
      await page.waitForTimeout(700);
      await settle(page);
      assert.equal(await page.locator('.part').isVisible(), true);
      assert.equal(await page.locator('.pill .btn').first().isVisible(), true, 'Take the tour');
      assert.deepEqual(await overlaps(page), []);
      await page.evaluate((at) => pressAnyKey.flyTo({ ...at, s: 8 }), AT.end);
      await page.waitForTimeout(100);
      await settle(page);
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.part').isVisible(), false, 'the card describes something out of sight');
      await page.keyboard.press('Home');
      await page.waitForTimeout(700);
      await pick();
      await page.waitForTimeout(500);
      await page.locator('.pill .btn').first().click();
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.card').isVisible(), true, 'the tour starts from there');
    });
  });

  test('phone: anywhere on the small keyboard opens it: where it is first in sight, after the tour, and with a double tap', async () => {
    // A corner of the block (its name), and the space beside the lowest row of keys.
    const spots = [[0.05, 0.05], [0.05, 0.9]];
    const run = (before, spot, taps = 1) => withPage(PHONE, { hasTouch: true }, async (page) => {
      await before(page);
      const typed = await page.evaluate(() => pressAnyKeyApp.runtime.typed);
      const [x, y] = await page.evaluate(([u, v]) => { const b = pressAnyKeyApp.scene.places.kbd, p = pressAnyKey.camera.worldToScreen(b.x + b.w * u, b.y + b.h * v); return [p.x, p.y]; }, spot);
      assert.ok(x > 0 && x < PHONE.width && y > 0 && y < PHONE.height, `a finger can reach it: ${x}, ${y}`);
      for (let i = 0; i < taps; i++) await page.touchscreen.tap(x, y);
      await page.waitForTimeout(500); // longer than the wait for a second tap
      await settle(page);
      assert.equal(await page.evaluate(() => pressAnyKeyApp.runtime.typed), typed, 'nothing was typed');
      assert.equal(await page.locator('.part').isVisible(), false, 'no part card');
      // Every cap is in the free view; the block's own margins need not be.
      const seen = await page.evaluate(() => { const c = pressAnyKey.camera, { places: { kbd: b }, keyAt } = pressAnyKeyApp.scene, f = c.free, xs = []; for (let x = b.x; x < b.x + b.w; x++) if (keyAt(x, b.y + b.h / 2)) xs.push(x); const p = c.worldToScreen(xs[0], b.y), q = c.worldToScreen(xs.at(-1), b.y + b.h); return { wide: (q.x - p.x) / f.w, inside: p.x >= f.x && p.y >= f.y && q.x <= f.x + f.w && q.y <= f.y + f.h }; });
      assert.ok(seen.wide > 0.9 && seen.inside, `${spot} x${taps}: ${JSON.stringify(seen)}`);
    });
    const opening = async (page) => {
      // The opening may be too close to show the keyboard: then it is first seen with the whole machine.
      const inSight = await page.evaluate(() => { const { places: { kbd: b } } = pressAnyKeyApp.scene, c = pressAnyKey.camera, p = c.worldToScreen(b.x, b.y), q = c.worldToScreen(b.x + b.w, b.y + b.h), card = document.querySelector('.intro').getBoundingClientRect(); return p.x >= 0 && q.x <= innerWidth && p.y >= 0 && q.y <= card.top; });
      if (!inSight) await alone(page);
    }, finished = async (page) => {
      // The tour ends on the machine's screen; its keys come in sight with the whole machine, when the last card is closed.
      await answer(page, 'follow');
      await toEnd(page);
      await page.locator('.card .leave').click();
      await page.waitForTimeout(100);
      await settle(page);
    };
    await Promise.all([run(opening, spots[0]), run(opening, spots[1]), run(finished, spots[0]), run(opening, spots[1], 2)]);
  });

  test('phone: the name of every block, a bit, a pixel and a gate is whole in the breadcrumb', async (c) => {
    await Promise.all(['en', 'uk'].map((lang) => withPage(PHONE, { lang }, async (page) => {
      await alone(page);
      const r = await page.evaluate(async () => {
        const { camera: cam } = pressAnyKey, { scene, runtime } = pressAnyKeyApp, all = [], out = { cut: [], names: [], other: [] };
        const walk = (b) => { all.push({ id: b.id, box: { x: b.x, y: b.y, w: b.w, h: b.h } }); (b.children || []).forEach(walk); };
        (runtime.netlist.blocks.children || []).forEach(walk);
        for (const id of ['registers', 'vram']) { const a = runtime.netlist.arrays.find((e) => e.id === id); all.push({ id: id + ' bit', box: { x: a.x + (a.cols - 1) * a.cw, y: a.y + (a.rows - 1) * a.ch, w: a.cw, h: a.ch } }); }
        all.push({ id: 'gate', box: { x: runtime.netlist.gX[4000], y: runtime.netlist.gY[4000], w: 4, h: 4 } });
        for (const { id, box } of all) {
          cam.set(box);
          pressAnyKey.invalidate();
          await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
          const nav = document.querySelector('.where').getBoundingClientRect(), last = [...document.querySelectorAll('.where li span')].pop(), range = document.createRange();
          range.selectNodeContents(last);
          const t = range.getBoundingClientRect(); // of the words themselves
          out.names.push(id + ': ' + last.textContent);
          if (t.left < nav.left || t.right > nav.right || t.top < nav.top || t.bottom > nav.bottom) out.cut.push(id + ': ' + last.textContent);
        }
        return out;
      });
      c.diagnostic(`${lang}: ${r.names.join(' | ')}`);
      assert.deepEqual(r.cut, [], lang);
      const flags = r.names.find((n) => n.startsWith('alu.flags:'));
      assert.equal(flags, 'alu.flags: ' + STR[lang]['block.alu.flags']);
    })));
  });

  test('play: every program is one step from the home view, fills the view with its screen, and has keys to press', async () => {
    await Promise.all([...SIZES, ...[720, 860, 1200].map((width) => ({ name: width + 'x800', width, height: 800, scale: 1 }))].flatMap((size) => ['en', 'uk'].map((lang) => withPage(size, { lang, hasTouch: size.phone }, async (page) => {
      await alone(page);
      assert.deepEqual(await overlaps(page), [], `${lang} ${size.name}: home`);
      const text = () => page.evaluate(() => pressAnyKeyApp.runtime.screenText());
      const pixels = () => page.evaluate(() => { const { runtime } = pressAnyKeyApp, val = runtime.getVal(); return Array.from(runtime.netlist.arrays.find((e) => e.id === 'vram').qNet, (n) => val[n]).join(''); });
      for (const [i, id] of ['game', 'monitor', 'automaton'].entries()) {
        await page.locator('.programs').click();
        await page.locator('.menu .btn').nth(i).click();
        await page.waitForTimeout(350);
        await settle(page);
        const r = await page.evaluate(() => {
          const { camera: c } = pressAnyKey, { runtime } = pressAnyKeyApp, a = runtime.netlist.arrays.find((e) => e.id === 'vram'), p = c.worldToScreen(a.x, a.y), q = c.worldToScreen(a.x + a.cols * a.cw, a.y + a.rows * a.ch), f = c.free;
          return { name: runtime.program.name, playing: runtime.transport.playing, whole: p.x >= f.x - 1 && p.y >= f.y - 1 && q.x <= f.x + f.w + 1 && q.y <= f.y + f.h + 1, fill: Math.max((q.x - p.x) / f.w, (q.y - p.y) / f.h), focus: document.activeElement.id };
        });
        assert.ok(r.name === id && r.playing && r.whole && r.fill > 0.9 && r.focus === 'scene', `${lang} ${size.name} ${JSON.stringify(r)}`);
        assert.deepEqual(await overlaps(page), [], `${lang} ${size.name}: ${id}`);
        assert.ok((await page.locator('.pad p').innerText()).length > 20, 'how to play');
        const keys = page.locator('.pad .rows .btn');
        if (id === 'monitor' && size.phone) {
          for (const k of ['h', 'i']) await keys.filter({ hasText: new RegExp(`^${k}$`) }).click();
          await page.waitForTimeout(200);
          assert.equal(await text(), 'hi');
        } else assert.equal(await keys.first().isVisible(), id !== 'monitor');
        if (id === 'game') {
          const before = await pixels();
          await keys.nth(1).click();
          await page.waitForTimeout(400);
          assert.notEqual(await pixels(), before, 'the key changed the screen');
          // A physical key lights the same cap.
          await page.keyboard.down('a');
          await page.waitForTimeout(60);
          assert.equal(await page.locator('.pad [data-down]').innerText(), 'A');
          await page.keyboard.up('a');
        }
      }
      // Back to the start: the tour asks for a key on its own program.
      await page.evaluate(() => pressAnyKeyApp.runtime.load('boot'));
      await page.waitForTimeout(100);
      await settle(page);
      assert.equal(await page.locator('.pad').isVisible(), false);
      assert.deepEqual(await covering(page), []);
    }))));
  });

  test('the text version holds every stop with its numbers, and prints without the page around it', async () => {
    await Promise.all(['en', 'uk'].map((lang) => withPage(TABLET, { lang }, async (page) => {
      await alone(page);
      const items = page.locator('.menu .btn');
      await page.locator('.corner > .panel:last-child .btn').click();
      assert.deepEqual(await items.allInnerTexts(), [...['play.game', 'play.monitor', 'play.automaton', 'play.write', 'menu.text', 'menu.keys', 'menu.real'].map((k) => STR[lang][k]), `${STR[lang]['steps.title']} · ${STR[lang]['steps.count'].replace('{n}', 1).replace('{total}', 5)}`]);
      await items.nth(4).click();
      const r = await page.evaluate(() => { const v = pressAnyKeyApp.tour.textVersion(), li = [...document.querySelectorAll('dialog ol li')]; return { stops: v.length, shown: li.length, facts: v.filter((s) => s.facts && s.facts.length).length, lists: document.querySelectorAll('dialog ol .facts').length, words: li.every((e, i) => e.textContent.includes(v[i].title) && e.textContent.includes(v[i].body) && e.textContent.includes(v[i].note)) }; });
      assert.ok(r.stops === 11 && r.shown === 11 && r.words && r.lists === r.facts, JSON.stringify(r));
      await page.emulateMedia({ media: 'print' });
      const p = await page.evaluate(() => {
        dispatchEvent(new Event('beforeprint'));
        const e = document.querySelector('.print'), out = { shown: getComputedStyle(e).display, page: getComputedStyle(document.querySelector('main')).display, items: e.querySelectorAll('li').length, flows: getComputedStyle(document.body).overflow === 'visible' && document.documentElement.scrollHeight >= e.scrollHeight };
        dispatchEvent(new Event('afterprint'));
        return { ...out, left: document.querySelectorAll('.print').length };
      });
      assert.deepEqual(p, { shown: 'block', page: 'none', items: 11, flows: true, left: 0 });
      // The words are there as well while the game is in the machine.
      await page.emulateMedia({ media: 'screen' });
      await page.keyboard.press('Escape');
      await page.evaluate(() => pressAnyKeyApp.runtime.load('game'));
      await page.waitForTimeout(200);
      await page.locator('.corner > .panel:last-child .btn').click();
      await items.nth(4).click();
      assert.equal(await page.locator('dialog ol li').count(), 11, 'with the game loaded');
    })));
  });

  test('Escape closes what is open before it moves the drawing, and cards are spoken when they change', async () => {
    await withPage(WIDE, {}, async (page) => {
      const spoken = () => page.locator('#card-words').textContent();
      const esc = async (gone) => { const at = await view(page); await page.keyboard.press('Escape'); await page.waitForTimeout(60); assert.equal(await page.locator(gone).first().isVisible(), false, gone); return at; };
      await answer(page, 'follow');
      await rested(page);
      assert.match(await spoken(), /Step 1 of 11.*A switch closes/s);
      await page.locator('.card .solid').click();
      await rested(page);
      assert.match(await spoken(), /Step 2 of 11/);
      await esc('.card');
      assert.equal(await page.locator('.pill button').first().innerText(), 'Resume tour');
      await page.evaluate(() => pressAnyKey.goHome());
      await settle(page);
      await page.evaluate(() => pressAnyKey.select(pressAnyKeyApp.scene.pick(900, 600, pressAnyKey.camera.s)));
      await page.waitForTimeout(800);
      await settle(page);
      assert.equal(await spoken().then((s) => s.length > 20 && !/Step/.test(s)), true, 'the part is spoken');
      // The whole machine had made room for the card: it goes back to the middle, and nowhere else.
      await esc('.part');
      await page.waitForTimeout(300);
      await settle(page);
      const back = await view(page);
      await page.evaluate(() => pressAnyKey.goHome());
      await settle(page);
      const all = await view(page);
      assert.ok(['x', 'y'].every((k) => Math.abs(back[k] - all[k]) * all.s < 1) && Math.abs(back.s / all.s - 1) < 0.002, `closing the part: ${JSON.stringify(back)}, the whole machine: ${JSON.stringify(all)}`);
      // Any other view belongs to the reader: closing a card does not move it.
      await page.mouse.move(700, 400);
      for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
      await page.waitForTimeout(300);
      await settle(page);
      await page.evaluate(() => { const { camera: c } = pressAnyKey, p = c.screenToWorld(700, 400); pressAnyKey.select(pressAnyKeyApp.scene.pick(p.x, p.y, c.s)); });
      await page.locator('.part').waitFor();
      await page.waitForTimeout(500);
      await settle(page);
      assert.ok((await view(page)).s > all.s * 1.5, 'the reader has gone nearer');
      const at = await esc('.part');
      await page.waitForTimeout(300);
      await settle(page);
      assert.deepEqual(await view(page), at, 'closing the part moved the drawing');
      await page.locator('.corner .extra button').click();
      await page.waitForTimeout(100);
      await esc('.side');
      await page.locator('.programs').click();
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.menu').isVisible(), false);
      await page.locator('.programs').click();
      await page.locator('.menu .btn').first().click();
      await page.waitForTimeout(300);
      await settle(page);
      assert.match(await spoken(), /Signal Loom/);
      await esc('.pad');
    });
  });

  test('names in the breadcrumb: "Whole machine" first, and none is cut at any width', async (c) => {
    await Promise.all(SIZES.flatMap((size) => ['en', 'uk'].map((lang) => withPage(size, { lang }, async (page) => {
      await alone(page);
      assert.deepEqual(await crumbs(page), [STR[lang]['nav.home']]);
      const places = await page.evaluate(() => Object.entries(pressAnyKeyApp.scene.places).filter(([, p]) => p && p.w > 0).map(([id]) => id));
      for (const id of places) {
        const cut = await page.evaluate(async (k) => {
          const { camera: cam } = pressAnyKey;
          cam.set(pressAnyKeyApp.scene.places[k]);
          pressAnyKey.invalidate();
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const nav = document.querySelector('.where').getBoundingClientRect();
          return [...document.querySelectorAll('.where li span')].filter((e) => { const r = e.getBoundingClientRect(); return e.scrollWidth > e.clientWidth + 1 || r.right > nav.right || r.top < nav.top || r.bottom > nav.bottom; }).map((e) => e.textContent);
        }, id);
        assert.deepEqual(cut, [], `${lang} ${size.name} ${id}`);
      }
      if (size.phone && lang === 'en') c.diagnostic(`${places.length} places at each width`);
    }))));
  });

  test('the part card: plain words first, the engine\'s names under Details', async () => {
    await withPage(WIDE, {}, async (page) => {
      await alone(page);
      await page.evaluate((at) => { pressAnyKey.camera.set({ ...at, s: 12 }); pressAnyKey.select(pressAnyKeyApp.scene.pick(at.x, at.y, 12)); }, AT.gate);
      await page.waitForTimeout(400);
      const shown = () => page.locator('.part').innerText();
      assert.doesNotMatch(await shown(), /@|AOI|Logic gate/);
      await page.locator('.part summary').click();
      assert.match(await shown(), /@\(/);
      assert.equal((await shown()).match(/@\(/g).length, 1, 'the name is said once');
      // An instruction in program memory: its numbers, and a way to the listing once there is one.
      const look = () => page.evaluate(() => { const { scene } = pressAnyKeyApp, r = scene.places.rom; pressAnyKey.select(scene.pick(r.x + r.w * 0.4, r.y + r.h * 0.5, 3)); return pressAnyKeyApp.runtime.inspector.current; });
      const now = await look(), offer = page.locator('.part .offer');
      await page.waitForTimeout(400);
      assert.equal(now.offer.action, 'program');
      for (const [k, v] of now.details) assert.ok((await shown()).includes(k) && (await shown()).includes(v), `${k} ${v}`);
      if (!(await page.evaluate(() => !!pressAnyKeyApp.panels.inside))) {
        assert.equal(await offer.isVisible(), false, 'a button that would do nothing');
        await page.evaluate(() => pressAnyKeyApp.app.setWays({ program: (o) => { window.asked = o.address; } }));
        await look();
        await page.waitForTimeout(400);
        await offer.click();
        assert.equal(await page.evaluate(() => window.asked), now.offer.address);
      } else {
        await offer.click();
        await page.waitForTimeout(300);
        assert.equal(await page.locator('.side').isVisible(), true);
      }
    });
  });

  test('the offer says how long this very key took; the tour, which replays it on a machine just switched on, is a few ticks off at most', async () => {
    await withPage(WIDE, {}, async (page) => {
      await page.keyboard.press('a', { delay: 60 });
      await page.locator('.intro .go .solid').waitFor();
      const own = Number(/(\d+) ticks/.exec(await page.evaluate(() => pressAnyKeyApp.tour.offer.body))[1]);
      const [, n, ms] = /needed (\d+) ticks of its clock to put it on the screen: about (\d+) thousandths of a second/.exec(await page.locator('.intro .said p').innerText()).map(Number);
      assert.ok(Math.abs(n - own) <= 12, `${n} and ${own}`); // a round or two of the program's waiting loop
      assert.equal(ms, Math.round(n / 10));
    });
  });

  test('time bar: Alt keys, step, step back, speed menu by keyboard', async () => {
    await withPage(TABLET, { hash: FREE }, async (page) => {
      const cycle = async () => Number((await page.locator('.read .cycle').innerText()).replace(/\D/g, ''));
      const playing = () => page.locator('.play').getAttribute('aria-label').then((s) => s === 'Pause');
      const press = async (key) => { await page.keyboard.press(key); await page.waitForTimeout(120); };
      assert.equal(await playing(), true, 'the machine runs from the start');
      await press('Alt+Space');
      assert.equal(await playing(), false);
      const at = await cycle();
      assert.ok(at >= 1, 'time did not run');
      assert.equal(await page.locator('.bar .icon').first().getAttribute('aria-disabled'), 'false', 'step back works right after pausing');
      await press('Alt+ArrowLeft');
      const before = await cycle();
      assert.ok(before < at, `back: ${at} -> ${before}`);
      await press('Alt+ArrowRight');
      await press('Alt+ArrowRight');
      const next = await cycle();
      assert.ok(next > before, `forward: ${before} -> ${next}`);
      await page.locator('.bar .icon').nth(1).click(); // a mouse click must not capture Space
      await press(' ');
      assert.equal(await playing(), false, 'Space after clicking a button is the machine\'s');
      for (let i = 0; i < 8 && !(await page.evaluate(() => document.activeElement.classList.contains('speed'))); i++) await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.menu [role=menuitemradio]').count(), 4, 'four speeds');
      await page.keyboard.press('ArrowUp');
      await press('Enter');
      assert.doesNotMatch(await page.locator('.speed').getAttribute('aria-label'), /Real time/);
      assert.equal(await page.evaluate(() => document.activeElement.classList.contains('speed')), true, 'focus returns to the button');
    });
  });

  test('a machine that wants every key leaves the browser its own', async () => {
    await withPage(WIDE, { hash: FREE }, async (page) => {
      const rest = await page.evaluate(() => {
        globalThis.keys = [];
        pressAnyKey.setKeyHandler((e) => { keys.push(e.type + ' ' + e.key); return true; });
        return document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', metaKey: true, cancelable: true, bubbles: true }));
      });
      assert.equal(rest, true, 'Cmd+R is not prevented');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BUTTON');
      await page.keyboard.press('q');
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => keys), ['keydown q', 'keyup q']);
      await page.keyboard.down('w');
      await page.evaluate(() => dispatchEvent(new Event('blur')));
      assert.equal((await page.evaluate(() => keys)).at(-1), 'keyup w', 'a key held while the window loses focus is let go');
    });
  });

  test('leaving and resuming the tour keeps the place', async () => {
    await withPage(WIDE, {}, async (page) => {
      await answer(page, 'follow');
      await rested(page);
      await page.locator('.card .solid').click();
      await rested(page);
      await page.locator('.leave').click();
      await page.waitForTimeout(100);
      assert.equal(await page.locator('.pill button').first().innerText(), 'Resume tour');
      await page.locator('.pill button').first().click();
      await page.waitForTimeout(100);
      assert.match(await page.locator('.card .at').innerText(), /Step 2 of 11/);
    });
  });

  test('double-click works where the panel opens, with mouse and touch', async () => {
    for (const [size, x, y] of [[WIDE, 1250, 200], [TABLET, 700, 200], [PHONE, 200, 400]]) {
      await withPage(size, { hash: FREE }, async (page) => {
        const s = (await view(page)).s;
        if (size.phone) { await page.touchscreen.tap(x, y); await page.waitForTimeout(90); await page.touchscreen.tap(x, y); } else await page.mouse.dblclick(x, y);
        await page.waitForTimeout(60);
        await settle(page);
        assert.ok((await view(page)).s > s * 2, `${size.name}: no zoom`);
        await page.waitForTimeout(400);
        assert.equal(await page.locator('.part').isVisible(), false, 'the earlier selection is let go');
        await page.mouse.click(x, y); // one click opens the panel, and its button closes it
        await page.locator('.part .sentence').first().waitFor();
        await page.waitForTimeout(400);
        await page.locator('.part .btn').first().click();
        await page.waitForTimeout(60);
        assert.equal(await page.locator('.part').isVisible(), false);
      });
    }
  });

  test('the free view is right after opening a link and after a resize', async () => {
    await withPage(WIDE, { hinted: false }, async (page) => {
      await alone(page);
      const check = async () => {
        const r = await page.evaluate(() => {
          const f = pressAnyKey.camera.free;
          return { f, w: innerWidth, h: innerHeight, x: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--free-x')) };
        });
        assert.ok(r.f.w > r.w * 0.78 && r.f.h > r.h * 0.6, JSON.stringify(r));
        assert.ok(Math.abs(r.x - (r.f.x + r.f.w / 2)) < 0.5, `hint at ${r.x}, free centre ${r.f.x + r.f.w / 2}`);
      };
      await check();
      const hint = await page.locator('.hint').boundingBox();
      assert.ok(hint.x > 0 && hint.x + hint.width < 1440, 'the hint is on the page');
      await page.setViewportSize({ width: 1100, height: 700 });
      await page.waitForTimeout(150);
      await check();
      await page.keyboard.press('Home');
      await page.waitForTimeout(60);
      await settle(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(150);
      const off = await page.evaluate(() => { // what was framed stays framed
        const { camera: cam } = pressAnyKey, at = cam.viewOf(pressAnyKeyApp.scene.home, 16);
        return Math.abs(cam.s / at.s - 1);
      });
      assert.ok(off < 1e-6, 'home was not refitted');
    });
  });

  test('the bar does not move as the numbers change, at any width', async () => {
    for (const lang of ['en', 'uk']) await withPage(WIDE, { hash: FREE, lang }, async (page) => {
      for (const width of [1024, 1100, 1159, 1160, 1440, 1023, 1000, 720]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(80);
        const r = await page.evaluate(() => {
          const q = (s) => document.querySelector(s), put = (n, v) => { q('.read .' + n).textContent = v; };
          const at = () => ['.bar', '.read .phase', '.read .pc'].map((s) => q(s).getBoundingClientRect().left);
          put('cycle', '0'); put('phase', 'clock half 1'); const a = at();
          put('cycle', '12\u2009345\u2009678'); put('phase', 'between halves'); const b = at(), box = q('.bar').getBoundingClientRect();
          // No group may be squeezed: its last control would lie over its neighbour.
          const tight = [...document.querySelectorAll('.bar > *')].filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.className} ${e.scrollWidth} > ${e.clientWidth}`);
          const c = [...document.querySelectorAll('.bar button, .bar .read')].filter((e) => e.offsetWidth).map((e) => e.getBoundingClientRect());
          for (const p of c) for (const q of c) if (p !== q && p.left < q.left && p.right > q.left + 1 && p.top < q.bottom && q.top < p.bottom) tight.push(`${p.right} over ${q.left}`);
          return { tight, a, b, left: box.left, right: innerWidth - box.right, over: q('.bar').scrollWidth - q('.bar').clientWidth };
        });
        r.a.forEach((v, i) => assert.ok(Math.abs(v - r.b[i]) < 0.5, `${lang} ${width}: moved ${v} -> ${r.b[i]}`));
        assert.deepEqual(r.tight, [], `${lang} ${width}`);
        assert.ok(r.left >= 7 && r.right >= 7 && r.over <= 0, `${lang} ${width}: bar does not fit ${JSON.stringify(r)}`);
      }
    });
  });

  test('the page is one file and asks for nothing', async (c) => {
    const { PAGE } = await import('./browser.mjs'), took = [];
    // The first picture is the first thing painted. How soon the machine is ready depends on what else this
    // Mac is doing; tools/verify measures that against its limit, here it is only told.
    for (let i = 0; i < 3 && !(took.at(-1) < 1000); i++) {
      const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
      const page = await context.newPage(), asked = [];
      page.on('request', (r) => asked.push(r.url()));
      await page.goto(PAGE);
      const ready = await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now()), 50))));
      // The browser writes the time of the paint down when the picture has reached the screen: on a busy Mac that is later than the paint itself.
      const paint = await (await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime, null, { timeout: 5000 })).jsonValue();
      await context.close();
      assert.equal(asked.length, 1);
      assert.ok(paint > 0, 'the browser names its first paint');
      took.push(paint);
      c.diagnostic(`first picture after ${Math.round(paint)} ms, ready after ${Math.round(ready)} ms`);
    }
    assert.ok(Math.min(...took) < 1000, `first picture after ${took} ms`);
  });
});

describe('without a browser', () => {
  test('motion is the same at 30, 60 and 120 frames a second', () => {
    const run = (dt) => {
      const cam = new Camera({ bounds: { x: 0, y: 0, w: 1000, h: 600 } });
      cam.setViewport(1440, 900);
      cam.set({ x: 500, y: 300, s: 1 });
      cam.zoomAt(200, 200, 4);
      cam.fling(-800, 300);
      for (let t = 0; t < 0.2 - 1e-9; t += dt) cam.update(dt);
      return cam.s;
    };
    const ref = run(1 / 120);
    for (const fps of [30, 60]) assert.ok(Math.abs(run(1 / fps) / ref - 1) < 1e-6);
  });

  test('labels do not flicker at a threshold', () => {
    const f = new LabelFade(10);
    f.step(9, 0.016);
    let flips = 0, was = f.on;
    for (let i = 0; i < 200; i++) { f.step(10 * (1 + 0.08 * Math.sin(i)), 0.016); if (f.on !== was) { flips++; was = f.on; } }
    assert.equal(flips, 0);
    f.step(11.2, 0.016);
    assert.equal(f.on, true);
    f.step(9.5, 0.016);
    assert.equal(f.on, true);
    f.step(8.9, 0.016);
    assert.equal(f.on, false);
  });

  test('wheel events are told apart: what is in doubt zooms, fingers show themselves', () => {
    let clock = 0;
    const from = (w, events, gap = 16) => { clock += 1000; return events.map((e, i) => w.read({ deltaX: 0, deltaMode: 0, ctrlKey: false, shiftKey: false, timeStamp: clock + i * gap, ...e }).device).join(' '); };
    const read = (...gestures) => { const w = new WheelSense(); return gestures.map((g) => from(w, g)).at(-1); };
    const pan = [{ deltaY: 6, deltaX: -2, wheelDeltaY: -18 }], pinch = [{ deltaY: -0.62, ctrlKey: true, wheelDeltaY: 120 }];
    const soft = [1, 3, 14, 40].map((d) => ({ deltaY: d, wheelDeltaY: -3 * d })); // straight down: two fingers, or a smooth wheel
    const near = [0.909, 3.636, 7.27].map((d) => ({ deltaY: d, wheelDeltaY: -Math.round(3.3 * d) })); // the same on a page at 110%
    assert.equal(read(soft), 'mouse mouse mouse mouse');
    assert.equal(read(pan, soft), 'pad pad pad pad');
    assert.equal(read(pinch, soft), 'pad pad pad pad');
    assert.equal(read(pan, near), 'pad pad pad', 'a pan does not become a zoom halfway');
    assert.equal(read([{ deltaY: 3, wheelDeltaY: -9 }, { deltaY: 9, deltaX: 1, wheelDeltaY: -27 }, { deltaY: 12, wheelDeltaY: -36 }]), 'mouse pad pad');
    const notches = { 'Windows': { deltaY: 100, wheelDeltaY: -120 }, 'Windows, page at 200%': { deltaY: 50, wheelDeltaY: -120 }, 'half a step': { deltaY: 50 }, 'a whole turn in 4 px': { deltaY: 4, wheelDeltaY: -120 },
      'Firefox, lines': { deltaY: 3, deltaMode: 1 }, 'macOS, slow': { deltaY: 4.000244140625, wheelDeltaY: -12 }, 'macOS, page at 110%': { deltaY: 4.000244140625 / 1.1, wheelDeltaY: -12 }, 'macOS, faster': { deltaY: 48.00048828125, wheelDeltaY: -144 } };
    for (const name in notches) {
      assert.equal(read([notches[name]]), 'mouse', name);
      if (name !== 'half a step') assert.equal(read(pan, [notches[name]]), 'mouse', `${name}, after the trackpad was used`);
    }
    assert.equal(read(pan, [notches.Windows], soft), 'pad pad pad pad', 'a trackpad once seen is not forgotten in this visit');
    // What is certain never waits; what is in doubt waits for the first 30 ms of a scroll, no longer.
    const waits = (events, before = []) => { const w = new WheelSense(); from(w, before); clock += 1000; return events.map((e, i) => +w.read({ deltaX: 0, deltaMode: 0, timeStamp: clock + i * 16, ...e }).doubt).join(''); };
    for (const name in notches) if (name !== 'half a step') assert.equal(waits([notches[name]]), '0', name);
    assert.equal(waits(soft), '1100');
    assert.equal(waits(soft, pan), '0000');
    assert.equal(waits([soft[0], { deltaY: 6, deltaX: 1 }, soft[1]]), '100');
    // Firefox gives lines only to a page that asks for the unit first.
    const asked = [], step = new Proxy({ deltaX: 0, deltaY: 3, deltaMode: 1, timeStamp: 1 }, { get: (o, k) => { asked.push(k); return o[k]; } });
    new WheelSense().read(step);
    assert.equal(asked[0], 'deltaMode');
  });

  test('a wheel zooms and two fingers move the drawing, at pixel density 1 and 2', async (c) => {
    await Promise.all([1, 2].map((scale) => withPage({ ...WIDE, scale }, { hash: FREE }, async (page) => {
      /** In the page: sends steps, waits for the rest; how much larger the drawing got, and how far the place under the pointer went. */
      const send = (steps) => page.evaluate(async ([steps, view]) => {
        const { camera: cam } = pressAnyKey, el = document.querySelector('#scene'), at = { x: 500, y: 350 };
        await new Promise((r) => setTimeout(r, 220)); // the gesture before is over
        cam.set(view);
        const mark = cam.screenToWorld(at.x, at.y);
        for (const { wheelDeltaY, wait = 16, ...d } of steps) {
          const e = new WheelEvent('wheel', { clientX: at.x, clientY: at.y, bubbles: true, cancelable: true, ...d });
          Object.defineProperty(e, 'wheelDeltaY', { value: wheelDeltaY ?? 0 });
          el.dispatchEvent(e);
          await new Promise((r) => setTimeout(r, wait));
        }
        for (let still = 0, i = 0; still < 4 && i < 200; i++) { await new Promise(requestAnimationFrame); still = cam.moving ? 0 : still + 1; }
        const p = cam.worldToScreen(mark.x, mark.y);
        return { larger: cam.s / view.s, moved: Math.hypot(p.x - at.x, p.y - at.y) };
      }, [steps, { ...AT.screen, s: 1.5 }]);
      const larger = async (name, steps, least = 1.05, most = 1.6) => {
        const r = await send(steps);
        assert.ok(r.larger > least && r.larger < most && r.moved < 1, `${name} at ${scale}x: ${JSON.stringify(r)}`);
        return r.larger;
      };
      const moved = async (name, steps, far) => {
        const r = await send(steps);
        assert.ok(Math.abs(r.larger - 1) < 1e-6 && Math.abs(r.moved - far) < 2, `${name} at ${scale}x: ${JSON.stringify(r)}, wanted ${far} px`);
      };
      const smooth = [1, 4, 10, 18, 22, 18, 12, 8, 4, 2, 1].map((d) => ({ deltaY: -d, wheelDeltaY: 3 * d }));
      const got = {
        100: await larger('a notch of 100', [{ deltaY: -100, wheelDeltaY: 120 }]),
        50: await larger('a notch of 50', [{ deltaY: -50 }]),
        25: await larger('a notch of 25, halved twice', [{ deltaY: -25, wheelDeltaY: 60 }], 1.04),
        4: await larger('4 px with a whole turn', [{ deltaY: -4, wheelDeltaY: 120 }]),
        mac: await larger('a slow notch of a mouse on macOS', [{ deltaY: -4.000244140625, wheelDeltaY: 12 }]),
        lines: await larger('three lines', [{ deltaY: -3, deltaMode: 1 }]),
        smooth: await larger('a smooth wheel, one notch in small steps', smooth),
      };
      // The browser's own event, with the numbers the browser gives it.
      const before = await page.evaluate((view) => { pressAnyKey.camera.set(view); return pressAnyKey.camera.s; }, { ...AT.screen, s: 1.5 });
      await page.waitForTimeout(220);
      await page.mouse.move(500, 350);
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(100);
      await settle(page);
      got.real = await page.evaluate(() => pressAnyKey.camera.s) / before;
      assert.ok(got.real > 1.05 && got.real < 1.6, `the browser's own step of 100 at ${scale}x: ${got.real}`);
      // The very first scroll with two fingers: the sideways part comes with the second step, and nothing has zoomed by then.
      await moved('two fingers, askew from the second step on', [[1, 0], [6, 1], [20, 2], [12, 0], [5, 1]].map(([y, x]) => ({ deltaY: -y, deltaX: x, wheelDeltaY: 3 * y, wait: 8 })), Math.hypot(44, 4));
      await moved('two fingers, a little askew', [[2, 1], [9, 2], [20, 3], [12, 0], [5, 1]].map(([y, x]) => ({ deltaY: -y, deltaX: x, wheelDeltaY: 3 * y })), Math.hypot(48, 7));
      await moved('two fingers straight on, after that', smooth, 100);
      await larger('a notch of 100 after the trackpad', [{ deltaY: -100, wheelDeltaY: 120 }]);
      got.pinch = await larger('a pinch', [0.4, 1.2, 2.6, 3.1, 2.2, 0.8].map((d) => ({ deltaY: -d, ctrlKey: true, wheelDeltaY: 120 })));
      await moved('two fingers after a pinch', smooth, 100);
      await larger('a mouse on macOS after a pinch', [{ deltaY: -4.000244140625, wheelDeltaY: 12 }]);
      await moved('Shift and the wheel', [{ deltaY: -100, wheelDeltaY: 120, shiftKey: true }], 100);
      c.diagnostic(`${scale}x, larger by: ${Object.entries(got).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')}`);
    })));
  });

  test('text colours meet AA on the panel and the ground', () => {
    const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    for (const fg of ['text', 'text2']) for (const bg of ['ground', 'panelSolid']) assert.ok(ratio(T.color[fg], T.color[bg]) >= 4.5, `${fg} on ${bg}`);
    assert.ok(ratio(T.color.text, T.color.ink2) >= 4.5, 'text on a raised button');
  });

  test('the first picture has the real board\'s geometry and the real machine\'s screen', async () => {
    const [{ screenOnly, firstScreen }, { createRuntime }, { programSource }] = await Promise.all(['../src/ui/first.js', '../src/runtime.js', '../programs/load.mjs'].map((f) => import(f)));
    const source = programSource('boot'), rt = createRuntime({ programs: { boot: { source } }, start: 'boot' }), small = screenOnly();
    const box = ({ x, y, w, h }) => ({ x, y, w, h }), shape = ({ qNet, ...rest }) => rest, find = (n) => n.arrays.find((a) => a.id === 'vram');
    assert.deepEqual(shape(find(small)), shape(find(rt.netlist)));
    assert.deepEqual(box(small.blocks), box(rt.netlist.blocks));
    assert.deepEqual(box(small.blocks.children[0]), box(rt.netlist.blocks.children.find((b) => b.id === 'vram')));
    assert.deepEqual(firstScreen(source), rt.emu.vram);
  });

  test('both languages have the same strings', () => {
    const shell = (l) => Object.keys(STR[l]).sort();
    assert.deepEqual(shell('uk'), shell('en'));
  });
});
