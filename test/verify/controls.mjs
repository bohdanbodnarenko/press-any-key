// Every way of moving and asking that README.md names, tried with a mouse and with a finger.
//   PAK_PAGE=build/x.html node test/verify/controls.mjs
// Works in both engines (PAK_ENGINE=chrome). Nothing here is a real device: the wheel, the trackpad and the pinch are
// events made by this script with the numbers a device sends.
import { launch, SIZES, openPage, key, findings } from './kit.mjs';

const { check, end } = findings('controls');
const browser = await launch(), done = [];
const see = (page) => page.evaluate(() => { const { app, runtime, panels, tour } = pressAnyKeyApp, c = app.camera; return { x: c.x, y: c.y, s: c.s, part: !!document.querySelector('.part:not([hidden])'), said: document.querySelector('.part:not([hidden])')?.innerText.replace(/\s+/g, ' ').slice(0, 160), typed: runtime.typed, program: runtime.program.name, panel: panels.visible, tour: tour.active, playing: runtime.transport.playing }; });
const explore = async (page) => { await key(page, 'a'); await page.waitForFunction(() => pressAnyKeyApp.tour.offer); await page.waitForTimeout(300); await page.evaluate(() => pressAnyKeyApp.app.explore()); await page.waitForTimeout(900); };
const middle = (page) => page.evaluate(() => { const f = pressAnyKeyApp.app.camera.free; return [Math.round(f.x + f.w / 2), Math.round(f.y + f.h / 2)]; });
const to = async (page, x, y, s) => { await page.evaluate((v) => pressAnyKeyApp.app.flyTo(v), { x, y, s }); await page.waitForTimeout(1200); };
async function attempt(page, what, act, did, wait = 700) {
  const a = await see(page);
  try { await act(); } catch (e) { check(false, what, e.message.split('\n')[0]); return; }
  await page.waitForTimeout(wait);
  const b = await see(page), ok = did(a, b);
  done.push(`${what}: ${ok ? 'works' : 'DOES NOT WORK'}`);
  check(ok, what, JSON.stringify({ a, b }));
}

{ // a mouse
  const page = await openPage(browser, SIZES[0]);
  await explore(page);
  const [x, y] = await middle(page), adder = await page.evaluate(() => { const a = pressAnyKeyApp.scene.places.adder; return { x: a.x + a.w / 2, y: a.y + a.h / 2 }; });
  await to(page, adder.x, adder.y, 2);
  await attempt(page, 'mouse: dragging moves the drawing', async () => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 150, y - 60, { steps: 6 }); await page.mouse.up(); }, (a, b) => Math.abs(b.x - a.x) > 20 && Math.abs(b.s / a.s - 1) < 0.01);
  await attempt(page, 'mouse: the wheel zooms in', async () => { await page.mouse.move(x, y); for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120); }, (a, b) => b.s > a.s * 1.1);
  await attempt(page, 'mouse: the wheel zooms out', async () => { for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120); }, (a, b) => b.s < a.s * 0.95);
  await attempt(page, 'trackpad: a pinch zooms', () => page.evaluate(([px, py]) => {
    const c = document.querySelector('#scene'), send = (type, scale) => c.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: px, clientY: py }));
    send('gesturestart', 1); for (let k = 1.1; k < 2; k += 0.1) send('gesturechange', k); send('gestureend', 2);
  }, [x, y]), (a, b) => b.s > a.s * 1.5);
  await to(page, adder.x, adder.y, 1);
  await attempt(page, 'mouse: a double click goes one level in', () => page.mouse.dblclick(x, y), (a, b) => b.s > a.s * 1.3, 1200);
  await page.keyboard.press('Escape');
  await to(page, adder.x, adder.y, 12);
  await attempt(page, 'mouse: a click on a part says what it is and what it does now', () => page.mouse.click(x, y), (a, b) => !a.part && b.part && b.said.length > 40);
  done.push('the card said: ' + (await see(page)).said);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await page.waitForTimeout(1200);
  const board = await page.evaluate(() => { const k = pressAnyKeyApp.scene.places.kbd; return pressAnyKeyApp.app.camera.worldToScreen(k.x + k.w / 2, k.y + k.h / 2); });
  // The page's rule (src/ui/app.js, press and opensKeys): caps large enough to read are keys, so two clicks type two letters; smaller ones open the keyboard.
  await attempt(page, 'mouse: a double click on the drawn keyboard types twice, or brings it close when its letters are too small', () => page.mouse.dblclick(board.x, board.y), (a, b) => (b.s === a.s && b.typed.length === a.typed.length + 2) || (b.s > a.s * 1.3 && b.typed === a.typed), 1500);
  { const v = await see(page); done.push(`after it: scale ${v.s.toFixed(3)}, typed "${v.typed}"`); }
  const cap = await page.evaluate(() => { const { app, scene } = pressAnyKeyApp, k = scene.places.kbd, c = app.camera; for (let v = k.y; v < k.y + k.h; v += 2) for (let u = k.x; u < k.x + k.w; u += 2) { const hit = (a, b) => scene.keyAt(a, b, c.s); if (hit(u, v) === 103 && hit(u + 4, v + 4) === 103) return c.worldToScreen(u + 4, v + 4); } return null; });
  if (check(!!cap, 'mouse: the drawn G key is in the picture')) await attempt(page, 'mouse: a click on a drawn key presses it', () => page.mouse.click(cap.x, cap.y), (a, b) => b.typed !== a.typed, 1200);
  // what to play with
  const buttons = () => page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetWidth).map((b) => (b.getAttribute('aria-label') || b.innerText).trim().replace(/\s+/g, ' ')));
  done.push('buttons in the free view: ' + (await buttons()).join(' | '));
  await attempt(page, 'mouse: "Play something" opens a menu and starts the game', async () => { await page.getByRole('button', { name: /^Play something/ }).first().click(); await page.waitForTimeout(300); await page.locator('.menu:not([hidden])').getByText(/Signal Loom/).first().click(); }, (a, b) => b.program === 'game', 1200);
  await attempt(page, 'mouse: "Program" opens the panel', () => page.getByRole('button', { name: 'Program', exact: true }).click(), (a, b) => !a.panel && b.panel);
  await page.screenshot({ path: 'verify-logs/page/controls-panel.png' });
  check(!page.problems.length, 'mouse: no page errors', page.problems.join(' | '));
  await page.context().close();
}
{ // the wheel rule: a notch zooms; a straight scroll zooms until two fingers have shown themselves, then it moves the drawing
  const wheel = (page, steps) => page.evaluate(async ([list]) => {
    const c = document.querySelector('#scene'), f = pressAnyKeyApp.app.camera.free;
    for (const [dx, dy, turn, ctrl] of list) {
      const e = new WheelEvent('wheel', { deltaX: dx, deltaY: dy, deltaMode: 0, ctrlKey: !!ctrl, clientX: f.x + f.w / 2, clientY: f.y + f.h / 2, bubbles: true, cancelable: true });
      Object.defineProperty(e, 'wheelDeltaY', { value: turn });
      c.dispatchEvent(e);
      await new Promise((r) => setTimeout(r, 12));
    }
  }, [steps]);
  const times = (n, step) => Array.from({ length: n }, () => step);
  const zoomed = (a, b) => b.s > a.s * 1.05, moved = (a, b) => Math.abs(b.s / a.s - 1) < 0.002 && Math.hypot(b.x - a.x, b.y - a.y) * a.s > 20;
  const fresh = async () => { const page = await openPage(browser, SIZES[0], { scale: 2 }); await explore(page); const a = await page.evaluate(() => { const v = pressAnyKeyApp.scene.places.adder; return { x: v.x + v.w / 2, y: v.y + v.h / 2 }; }); await to(page, a.x, a.y, 2); return page; };
  let page = await fresh();
  await attempt(page, 'wheel rule: a full notch (120) zooms', () => wheel(page, times(3, [0, -120, 120])), zoomed);
  await attempt(page, 'wheel rule: a slow notch of a mouse on a Mac (4.000244 px) zooms', () => wheel(page, times(3, [0, -4.000244, 12])), zoomed);
  await attempt(page, 'wheel rule: the first straight scroll of two fingers zooms', () => wheel(page, times(12, [0, -7, 21])), zoomed);
  await attempt(page, 'wheel rule: a sideways scroll moves the drawing', () => wheel(page, times(12, [6, -7, 21])), moved);
  await attempt(page, 'wheel rule: from then on a straight scroll moves it too', () => wheel(page, times(12, [0, -7, 21])), moved);
  await attempt(page, 'wheel rule: a notch of a mouse still zooms', () => wheel(page, times(3, [0, -120, 120])), zoomed);
  await page.context().close();
  page = await fresh();
  await attempt(page, 'wheel rule: a pinch as Chrome sends it (ctrl) zooms', () => wheel(page, times(12, [0, -3.5, 120, true])), zoomed);
  await attempt(page, 'wheel rule: after a pinch a straight scroll moves the drawing', () => wheel(page, times(12, [0, -7, 21])), moved);
  check(!page.problems.length, 'wheel rule: no page errors', page.problems.join(' | '));
  await page.context().close();
}
{ // the keys of README.md's table, one by one
  const page = await openPage(browser, SIZES[0]);
  await explore(page);
  await page.waitForTimeout(1200);
  const press = (k) => () => page.keyboard.press(k), now = () => page.evaluate(() => { const { runtime, tour } = pressAnyKeyApp, s = runtime.transport.status(); return { at: `${s.cycle} ${s.elapsed} ${s.phase}`, playing: runtime.transport.playing, tour: tour.active, stop: tour.index }; });
  const time = async (what, act, did, wait = 500) => { const a = await now(); await act(); await page.waitForTimeout(wait); const b = await now(), ok = did(a, b); done.push(`${what}: ${ok ? 'works' : 'DOES NOT WORK'}`); check(ok, what, JSON.stringify({ a, b })); };
  for (const [name, k] of [['a letter', 'h'], ['a digit', '5'], ['a sign', '?'], ['Space', 'Space'], ['Enter', 'Enter'], ['Backspace', 'Backspace']]) await attempt(page, `key: ${name} goes into the machine`, () => page.keyboard.press(k, { delay: 60 }), (a, b) => b.typed !== a.typed, 400);
  await attempt(page, 'key: Option+up zooms in', press('Alt+ArrowUp'), (a, b) => b.s > a.s * 1.1);
  await attempt(page, 'key: Option+down zooms out', press('Alt+ArrowDown'), (a, b) => b.s < a.s * 0.95);
  await attempt(page, 'key: Option+Enter goes one level in', press('Alt+Enter'), (a, b) => b.s > a.s * 1.2, 1300);
  await attempt(page, 'key: Esc goes one level out', press('Escape'), (a, b) => b.s < a.s * 0.9, 1300);
  for (const k of ['Home', 'Alt+Digit0']) { await page.keyboard.press('Alt+Enter'); await page.waitForTimeout(1300); await attempt(page, `key: ${k} shows the whole machine`, press(k), (a, b) => b.s < a.s * 0.9, 1300); }
  await page.keyboard.press('Alt+ArrowUp');
  await page.waitForTimeout(500);
  await attempt(page, 'key: Shift with an arrow moves the drawing', press('Shift+ArrowRight'), (a, b) => Math.abs(b.x - a.x) > 1);
  await time('key: Option+Space stops time', press('Alt+Space'), (a, b) => a.playing && !b.playing);
  await time('key: Option+right steps forward', press('Alt+ArrowRight'), (a, b) => a.at !== b.at && !b.playing);
  await time('key: Option+left steps back', press('Alt+ArrowLeft'), (a, b) => a.at !== b.at && !b.playing);
  await time('key: Option+Space starts it again', press('Alt+Space'), (a, b) => !a.playing && b.playing);
  await page.evaluate(() => pressAnyKeyApp.tour.start());
  await page.waitForFunction(() => pressAnyKeyApp.tour.active && !pressAnyKeyApp.tour.busy);
  await page.waitForTimeout(500);
  await time('key: Page Down goes to the next stop', press('PageDown'), (a, b) => b.stop === a.stop + 1);
  await page.waitForFunction(() => !pressAnyKeyApp.tour.busy);
  await page.waitForTimeout(500);
  await time('key: Page Up goes to the previous stop', press('PageUp'), (a, b) => b.stop === a.stop - 1);
  await time('key: Esc leaves the tour', press('Escape'), (a, b) => a.tour && !b.tour, 1300);
  check(!page.problems.length, 'keys of the table: no page errors', page.problems.join(' | '));
  await page.context().close();
}
{ // the buttons of README.md's table, the plain arrows after a click, the speeds
  const page = await openPage(browser, SIZES[0]);
  await explore(page);
  const push = (name) => () => page.getByRole('button', { name }).first().click();
  const now = () => page.evaluate(() => { const { runtime, tour } = pressAnyKeyApp, s = runtime.transport.status(); return { at: `${s.cycle} ${s.elapsed} ${s.phase}`, playing: runtime.transport.playing, tour: tour.active, busy: tour.busy, stop: tour.index }; });
  const time = async (what, act, did, wait = 600) => { const a = await now(); await act(); await page.waitForTimeout(wait); const b = await now(), ok = did(a, b); done.push(`${what}: ${ok ? 'works' : 'DOES NOT WORK'}`); check(ok, what, JSON.stringify({ a, b })); };
  const [x, y] = await middle(page), adder = await page.evaluate(() => { const v = pressAnyKeyApp.scene.places.adder; return { x: v.x + v.w / 2, y: v.y + v.h / 2 }; });
  await to(page, adder.x, adder.y, 12);
  await page.mouse.click(x, y);
  await page.waitForTimeout(900);
  await attempt(page, 'after a click on the drawing a plain arrow moves it', () => page.keyboard.press('ArrowRight', { delay: 200 }), (a, b) => Math.abs(b.x - a.x) > 0.5 && b.typed === a.typed);
  await page.keyboard.press('Escape');
  await attempt(page, 'button: "Whole machine" shows it all', push('Whole machine'), (a, b) => b.s < a.s * 0.5, 1500);
  await time('button: Pause stops time', push(/^Pause/), (a, b) => a.playing && !b.playing);
  await time('button: Step forward', push(/^Step forward/), (a, b) => a.at !== b.at && !b.playing);
  await time('button: Step back', push(/^Step back/), (a, b) => a.at !== b.at && !b.playing);
  await push(/^Speed/)();
  await page.waitForTimeout(400);
  const speeds = await page.evaluate(() => [...document.querySelectorAll('.menu:not([hidden]) [role^=menuitem], .menu:not([hidden]) button')].map((e) => e.innerText.trim().replace(/\s+/g, ' ')).filter((s, i, all) => s && all.indexOf(s) === i));
  done.push('speeds offered: ' + speeds.join(' | '));
  check(speeds.length === 4, 'the speed button has four speeds', speeds.join(' | '));
  await page.keyboard.press('Escape');
  await page.evaluate(() => pressAnyKeyApp.tour.start());
  await page.waitForFunction(() => pressAnyKeyApp.tour.active && !pressAnyKeyApp.tour.busy);
  await page.waitForTimeout(500);
  await time('button: Next', push('Next'), (a, b) => b.stop === a.stop + 1);
  await page.waitForFunction(() => !pressAnyKeyApp.tour.busy);
  await page.waitForTimeout(500);
  await time('button: Back', push('Back'), (a, b) => b.stop === a.stop - 1);
  check(!page.problems.length, 'buttons: no page errors', page.problems.join(' | '));
  await page.context().close();
}
{ // no mouse at all: Tab to the drawing, a ring on a part, its card
  const page = await openPage(browser, SIZES[0]);
  await explore(page);
  const onDrawing = () => page.evaluate(() => document.activeElement?.id === 'scene');
  for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); if (await onDrawing()) break; }
  check(await onDrawing(), 'keys: Tab reaches the drawing');
  const cards = [];
  for (const k of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) { // at the edge of the machine an arrow has nowhere to go, so all four are tried
    await page.keyboard.press(k);
    await page.waitForTimeout(300);
    await attempt(page, `keys: ${k}, then Enter opens the card of a part`, () => page.keyboard.press('Enter'), (a, b) => b.part && b.said.length > 40, 500);
    cards.push((await see(page)).said);
    await attempt(page, `keys: Escape closes it`, () => page.keyboard.press('Escape'), (a, b) => a.part && !b.part, 400);
  }
  check(new Set(cards).size > 1, 'keys: the arrows go to different parts', cards.join(' | '));
  done.push(`the four arrows opened ${new Set(cards).size} different cards`);
  await attempt(page, 'keys: Shift with an arrow moves the drawing', () => page.keyboard.press('Shift+ArrowRight'), (a, b) => Math.abs(b.x - a.x) > 1);
  await attempt(page, 'keys: a letter still goes to the machine', () => key(page, 'k'), (a, b) => b.typed !== a.typed);
  check(!page.problems.length, 'keys: no page errors', page.problems.join(' | '));
  await page.context().close();
}
{ // a finger
  const page = await openPage(browser, SIZES[2]);
  await explore(page);
  const [x, y] = await middle(page), adder = await page.evaluate(() => { const a = pressAnyKeyApp.scene.places.adder; return { x: a.x + a.w / 2, y: a.y + a.h / 2 }; });
  await to(page, adder.x, adder.y, 12);
  await attempt(page, 'finger: a tap on a part opens its card', () => page.touchscreen.tap(x, y), (a, b) => !a.part && b.part);
  await page.keyboard.press('Escape');
  await to(page, adder.x, adder.y, 4);
  const fingers = (paths) => page.evaluate(async ([list]) => { // each path: [x, y] from, [x, y] to
    const c = document.querySelector('#scene'), N = 10;
    const send = (type, i, p) => c.dispatchEvent(new PointerEvent(type, { pointerId: 50 + i, pointerType: 'touch', isPrimary: i === 0, clientX: p[0], clientY: p[1], button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true }));
    list.forEach((l, i) => send('pointerdown', i, l[0]));
    for (let k = 1; k <= N; k++) { list.forEach((l, i) => send('pointermove', i, [l[0][0] + ((l[1][0] - l[0][0]) * k) / N, l[0][1] + ((l[1][1] - l[0][1]) * k) / N])); await new Promise((r) => setTimeout(r, 20)); }
    list.forEach((l, i) => send('pointerup', i, l[1]));
  }, [paths]);
  await attempt(page, 'finger: a drag moves the drawing', () => fingers([[[x, y], [x - 90, y - 30]]]), (a, b) => Math.abs(b.x - a.x) > 5 && Math.abs(b.s / a.s - 1) < 0.01, 1200);
  await attempt(page, 'fingers: a pinch zooms', () => fingers([[[x - 30, y], [x - 90, y]], [[x + 30, y], [x + 90, y]]]), (a, b) => b.s > a.s * 1.5, 1200);
  await to(page, adder.x, adder.y, 1);
  await attempt(page, 'finger: a double tap goes one level in', async () => { await page.touchscreen.tap(x, y); await page.waitForTimeout(80); await page.touchscreen.tap(x, y); }, (a, b) => b.s > a.s * 1.3, 1200);
  check(!page.problems.length, 'finger: no page errors', page.problems.join(' | '));
  await page.context().close();
}
await browser.close();
for (const line of done) console.log(line);
end({ done });
