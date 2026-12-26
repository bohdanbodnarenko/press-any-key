// Does any point of the picture flash more than three times a second while the machine plays by itself?
//   PAK_PAGE=build/name.html node test/render/flash.mjs [--out file.json]     exit 1 when a view is over the limit
//   ONLY=<regexp on "view speed">, SECONDS=2 (a row that comes near the limit is watched 3 s more), STOPS=read,add
// The whole run takes about six minutes: the machine is listened to once per speed, and all the views of that speed use what was heard.
//   PAK_ENGINE=chrome runs it in the installed Chrome, headless
// "page" is the median time of the page's own drawing in a frame, "reading" that of this test: a low rate with a small "page" is the test's
// own work or a busy computer, not the page's.
// The measure is the one of review/3/01-flash.mjs and 19-homemap.mjs. Every pixel of the central 800 x 500 of the page's own canvas is
// read in every frame. A large change moves the relative luminance by 0.1 or more from the last extreme, the darker side below 0.8,
// fades included. Two opposite ones are one flash; seven or more changes within any second are over three. For every place over the
// limit it says where it is on the page and in the machine. A row proves nothing when the window holds no gate and no cell, when nothing
// in it switched, when the camera moved, or when there were fewer than 50 pictures a second: such a row is run once more, and then it is
// "NOT MEASURED" and the exit code is 1.
import { launch, open } from './engine.mjs';
import { jsonOut } from './out.mjs';
const save = jsonOut(), rows = [];
const LIMIT = 3, SLOW = 50, SECONDS = Number(process.env.SECONDS || 2), W = 800, H = 500;
const SPEEDS = ['one gate', 'slow', 'four a second', 'a hundredth', 'a tenth', 'real time'];
// A view is a block and a scale, not a place: the machine plays at the row's speed and is listened to, and the row then watches the place in that
// block where the outputs switched most often, all switches counted: a clock-like wire counts for more than one that moved once. So it moves with the board and never looks at a still corner. No block: the whole machine.
const VIEWS = { // block, scale, speeds, typing
  'even 0.23': ['alu', 0.23, [3, 4, 5]], 'even 0.275': ['alu', 0.275, [3, 4, 5]], 'even 0.275 typing': ['alu', 0.275, [4, 5], true], // where the crisp lines take over from the copper
  'opening 0.4': ['memio', 0.4, [3, 4, 5]], 'opening 0.4 typing': ['memio', 0.4, [4, 5], true], // the scale the page opens on, without its card
  'band 0.8': ['control', 0.8, [3, 4, 5]], 'band 1.3': ['alu', 1.3, [3, 4, 5]], 'band 0.8 typing': ['memio', 0.8, [4, 5], true],
  'any 17': ['processor', 17, [0]], 'adder 17': ['adder', 17, [1, 2, 3, 4, 5]], 'adder 5': ['adder', 5, [2, 3, 4, 5]],
  'registers 17 typing': ['regs', 17, [2, 4, 5], true], 'registers 5 typing': ['regs', 5, [2, 4, 5], true],
  'control 9': ['control', 9, [2, 3, 4, 5]], 'control 5': ['control', 5, [2, 4]], 'screen 0.6 typing': ['vram', 0.6, [4, 5], true],
  'transistors 90': ['adder', 90, [1, 2, 4]], 'any transistors 90': ['processor', 90, [1, 2, 4]], 'clocked transistors 90': ['control', 90, [2, 4]],
  'readings 0.38': ['pc', 0.38, [1, 2, 3, 4, 5]], 'machine': [null, 0, [1, 2, 3, 4, 5]], 'machine typing': [null, 0, [4, 5], true],
};
// The program panel open beside the whole machine; for the editor its program is running. The whole window is watched.
const PANELS = { 'panel inside': 'source', 'panel programs': 'programs', 'panel editor': 'editor' }, PANEL_SPEEDS = [2, 3, 4, 5];
// The stops of the tour, framed and lit by the tour, with the machine set playing there; the whole window is watched.
const STOPS = (process.env.STOPS || 'read,load,fetch,add,carry,gate,store').split(','), STOP_SPEEDS = [4, 5], SLOW_STOPS = ['fetch', 'carry']; // these two also in slow motion and at four instructions a second

const PROGRAMS = { 'screen game': ['game', 'aadda'], 'screen pattern': ['automaton', 'rsnr'] };

/** In the page: listen for `ms` to how often every wire switches. */
function listen(ms) {
  return new Promise((done) => {
    const { runtime } = pressAnyKeyApp, was = runtime.getVal().slice(), heard = (window.flashHeard = new Uint16Array(was.length)), end = performance.now() + ms;
    window.flashFrom = runtime.gm.time;
    requestAnimationFrame(function look() {
      const val = runtime.getVal();
      for (let i = 0; i < was.length; i++) if (val[i] !== was[i]) { heard[i]++; was[i] = val[i]; }
      if (performance.now() < end) requestAnimationFrame(look); else done();
    });
  });
}
/** In the page: the middle of the w x h world units of `block` in which gates and cells switched most often while it listened. */
function busiest([id, w, h]) {
  const { netlist: n } = pressAnyKeyApp.runtime, b = n.blockList.find((block) => block.id === id), heard = window.flashHeard, live = [];
  const add = (x, y, times) => { if (times && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) live.push([x, y, times]); };
  for (let i = 0; i < n.nGates; i++) add(n.gX[i] + 2, n.gY[i] + 2, heard[n.gOut[i]]);
  for (const p of n.arrays) p.qNet.forEach((net, i) => add(p.x + (i % p.cols + 0.5) * p.cw, p.y + (Math.floor(i / p.cols) + 0.5) * p.ch, heard[net]));
  live.sort((a, b) => b[2] - a[2]);
  let best = null, most = 0;
  for (const [x, y] of live.slice(0, 1500)) {
    let count = 0;
    for (const q of live) if (Math.abs(q[0] - x) * 2 < w && Math.abs(q[1] - y) * 2 < h) count += q[2];
    if (count > most) { most = count; best = [x, y]; }
  }
  return best;
}
/** In the page: at the speeds that go by gate delays a change runs through the machine like a wave, and where it was heard it does not come
    again for a long time. So the machine goes back to where the listening began, and the row watches the very moment that was heard. */
function again() {
  const { gm, transport } = pressAnyKeyApp.runtime;
  while (gm.time > window.flashFrom && transport.canBack) transport.back('delay');
  transport.play();
  return gm.time <= window.flashFrom;
}
/** In the page: wait until the camera has stood still for 12 pictures. */
function settled() {
  return new Promise((done) => {
    const { camera } = pressAnyKeyApp.app, end = performance.now() + 10000;
    let last = '', still = 0;
    requestAnimationFrame(function look() {
      const now = [camera.x, camera.y, camera.s].join();
      still = now === last ? still + 1 : 0;
      last = now;
      if (still < 12 && performance.now() < end) requestAnimationFrame(look); else done();
    });
  });
}

/** In the page: watch for `ms`, return the worst second. */
function watch([ms, W, H, limit]) {
  return new Promise((done) => {
    const { app, scene, runtime } = pressAnyKeyApp, src = document.querySelector('canvas'), k = src.width / innerWidth;
    const sx = Math.round((innerWidth - W) / 2 * k), sy = Math.round((innerHeight - H) / 2 * k), N = W * H;
    const g = Object.assign(document.createElement('canvas'), { width: W, height: H }).getContext('2d', { willReadFrequently: true });
    const lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
    const lo = new Float32Array(N).fill(2), hi = new Float32Array(N).fill(-1), dir = new Int8Array(N), times = [], events = [];
    // What is really in the window: gates and cells, and how many outputs and wires in it switch while it is watched.
    const { netlist } = runtime, a = app.camera.screenToWorld((innerWidth - W) / 2, (innerHeight - H) / 2), z = app.camera.screenToWorld((innerWidth + W) / 2, (innerHeight + H) / 2);
    const inside = (x, y) => x >= a.x && x <= z.x && y >= a.y && y <= z.y, nets = new Set();
    let gates = 0, cells = 0, switched = 0;
    for (let i = 0, p = netlist.segs; i < netlist.segNet.length; i++) { // the wires that pass through it switch too
      const j = i * 4;
      if (Math.min(p[j], p[j + 2]) <= z.x && Math.max(p[j], p[j + 2]) >= a.x && Math.min(p[j + 1], p[j + 3]) <= z.y && Math.max(p[j + 1], p[j + 3]) >= a.y) nets.add(netlist.segNet[i]);
    }
    for (let i = 0; i < netlist.nGates; i++) if (inside(netlist.gX[i] + 2, netlist.gY[i] + 2)) { gates++; nets.add(netlist.gOut[i]); }
    for (const p of netlist.arrays) p.qNet.forEach((net, i) => { if (inside(p.x + (i % p.cols + 0.5) * p.cw, p.y + (Math.floor(i / p.cols) + 0.5) * p.ch)) { cells++; nets.add(net); } });
    // Words and numbers of the page itself lie over the canvas: a text that is written anew more than six times a second flashes as well.
    const texts = new Map(), observer = new MutationObserver((list) => {
      for (const element of new Set(list.map((m) => (m.target.nodeType === 3 ? m.target.parentElement : m.target)))) {
        const box = element?.getBoundingClientRect();
        if (!box?.width || !element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) continue;
        const now = element.textContent, t = texts.get(element) ?? { text: null, turns: [], box };
        if (now !== t.text) { t.text = now; t.turns.push(performance.now()); texts.set(element, t); }
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    const seen = [...nets], was = seen.map((net) => runtime.getVal()[net]), moved = new Uint8Array(seen.length);
    const draw = scene.draw, page = [], reading = [];
    scene.draw = (...a) => { const t = performance.now(); draw(...a); page.push(performance.now() - t); };
    const t0 = performance.now();
    requestAnimationFrame(function frame() {
      const t = performance.now() - t0;
      times.push(t);
      const val = runtime.getVal();
      for (let i = 0; i < seen.length; i++) if (!moved[i] && val[seen[i]] !== was[i]) { moved[i] = 1; switched++; }
      const begin = performance.now();
      g.drawImage(src, sx, sy, W * k, H * k, 0, 0, W, H);
      const d = g.getImageData(0, 0, W, H).data;
      for (let i = 0, j = 0; i < N; i++, j += 4) {
        const l = 0.2126 * lin[d[j]] + 0.7152 * lin[d[j + 1]] + 0.0722 * lin[d[j + 2]];
        if (l < lo[i]) lo[i] = l;
        if (l > hi[i]) hi[i] = l;
        if (dir[i] <= 0 && l - lo[i] >= 0.1 && lo[i] < 0.8) { if (times.length > 1) events.push(i, t); dir[i] = 1; hi[i] = lo[i] = l; }
        else if (dir[i] >= 0 && hi[i] - l >= 0.1 && l < 0.8) { if (times.length > 1) events.push(i, t); dir[i] = -1; hi[i] = lo[i] = l; }
        else if (dir[i] === 1) lo[i] = l;
        else if (dir[i] === -1) hi[i] = l;
      }
      reading.push(performance.now() - begin);
      if (t < ms) requestAnimationFrame(frame); else { scene.draw = draw; finish(t); }
    });
    function finish(whole) {
      observer.disconnect();
      let text = 0; const written = [];
      for (const [e, { turns, box }] of texts) {
        let n = 0;
        for (let i = 0, j = 0; i < turns.length; i++) { while (turns[i] - turns[j] >= 1000) j++; n = Math.max(n, i - j + 1); }
        text = Math.max(text, n);
        if (n > limit * 2) written.push(`page text <${e.localName} class="${e.className}"> "${e.textContent.slice(0, 30)}" written ${n} times a second at ${Math.round(box.left)},${Math.round(box.top)}`);
      }
      const peak = new Uint16Array(N), count = new Uint16Array(N), most = limit * 2;
      let over = 0;
      for (let a = 0; a + 1000 <= whole + 50; a += 100) {
        count.fill(0);
        for (let q = 0; q < events.length; q += 2) if (events[q + 1] >= a && events[q + 1] < a + 1000) count[events[q]]++;
        let now = 0;
        for (let i = 0; i < N; i++) { if (count[i] > peak[i]) peak[i] = count[i]; if (count[i] > most) now++; }
        over = Math.max(over, now);
      }
      const places = [], seen = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        if (peak[i] <= most || seen[i]) continue;
        const stack = [i], c = { px: 0, peak: 0, x0: W, y0: H, x1: 0, y1: 0 };
        seen[i] = 1;
        while (stack.length) {
          const v = stack.pop(), x = v % W, y = (v / W) | 0;
          c.px++; c.peak = Math.max(c.peak, peak[v] / 2);
          c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x); c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y);
          for (let Y = Math.max(0, y - 3); Y <= Math.min(H - 1, y + 3); Y++) for (let X = Math.max(0, x - 6); X <= Math.min(W - 1, x + 6); X++) {
            if (peak[Y * W + X] > most && !seen[Y * W + X]) { seen[Y * W + X] = 1; stack.push(Y * W + X); }
          }
        }
        const px = (c.x0 + c.x1) / 2 + sx / k, py = (c.y0 + c.y1) / 2 + sy / k, w = app.camera.screenToWorld(px, py);
        c.at = `${Math.round(px)},${Math.round(py)}  ${c.x1 - c.x0 + 1}x${c.y1 - c.y0 + 1} px  ` + (scene.path(w.x, w.y).map((p) => p.label).join(' > ') || 'the board') + ` (${w.x.toFixed(0)},${w.y.toFixed(0)})`;
        places.push(c);
      }
      places.sort((a, b) => b.peak - a.peak || b.px - a.px);
      const mid = (list) => Math.round(list.sort((a, b) => a - b)[list.length >> 1] ?? 0);
      done({ text, written, gates, cells, switched, page: mid(page), reading: mid(reading), fps: Math.round(times.length / whole * 1000), worst: peak.reduce((a, b) => Math.max(a, b), 0) / 2, over, places: places.slice(0, 8).map((c) => `${c.peak}/s ${c.px} px at ${c.at}`), more: places.length - 8 });
    }
  });
}

const began = Date.now(), browser = await launch(), page = await open(browser, { width: 1440, height: 900, scale: 1 }, {}), started = Date.now();
const wait = (ms) => page.waitForTimeout(ms);
await wait(1200);
await page.keyboard.press('a', { delay: 60 });
await wait(700);
await page.getByRole('button', { name: /on my own/i }).click({ timeout: 3000 }).catch(() => {});
await page.evaluate(settled);
let bad = 0, measured = 0;
const say = (text) => { console.log(text); bad++; };
const place = () => page.evaluate(() => { const { x, y, s } = pressAnyKeyApp.app.camera; return [x, y, s].map((v) => v.toFixed(2)).join(); });
const play = (speed) => page.evaluate((speed) => { const { transport } = pressAnyKeyApp.runtime; transport.setSpeed(speed); transport.play(); }, speed);

/** Watch the w x h px in the middle; near the limit look longer, so that the worst second is not missed. */
async function look(w, h, seconds = SECONDS) {
  const from = await place();
  let r = await page.evaluate(watch, [seconds * 1000, w, h, LIMIT]);
  if ((r.worst >= LIMIT - 0.5 && r.worst <= LIMIT) || !r.switched) {
    const more = await page.evaluate(watch, [3000, w, h, LIMIT]);
    r = { ...(more.worst > r.worst ? more : r), switched: Math.max(r.switched, more.switched), text: Math.max(r.text, more.text), written: [...r.written, ...more.written], fps: Math.min(r.fps, more.fps) };
  }
  const to = await place();
  return { ...r, at: from, wrong: to !== from ? `the camera moved from ${from} to ${to}` : !(r.gates + r.cells) ? 'no gate and no cell in the window' : !r.switched ? 'nothing in the window switched' : r.fps < SLOW ? 'too few pictures a second, twice' : '' };
}
const wanted = (name, speed) => !process.env.ONLY || new RegExp(process.env.ONLY).test(`${name} ${SPEEDS[speed]}`);
async function row(name, speed, go) {
  if (!wanted(name, speed)) return;
  let r = await go();
  if (r.wrong) { await wait(3000); r = await go(true); } // once more, alone
  rows.push({ view: name, speed: SPEEDS[speed], ...r });
  if (!r.at) return say(`${name.padEnd(20)} ${SPEEDS[speed].padEnd(13)} NOT MEASURED: ${r.wrong}`);
  const over = r.worst > LIMIT || r.text > LIMIT * 2;
  console.log(`${name.padEnd(20)} ${SPEEDS[speed].padEnd(13)} worst point ${String(r.worst).padStart(4)} a second   over: ${String(r.over).padStart(5)} px   at ${r.at}: ${r.gates} gates, ${r.cells} cells, ${r.switched} switched, a text written ${r.text} a second   ${r.fps} pictures a second, page ${r.page} ms, reading ${r.reading} ms${over ? '   OVER' : ''}`);
  for (const p of [...r.written, ...r.places]) console.log('     ' + p);
  if (r.more > 0) console.log(`     and ${r.more} more places`);
  if (over) bad++;
  else if (r.wrong) say(`     NOT MEASURED: ${r.wrong}`);
  else measured++;
}

// 1. The views of the machine, one speed after the other.
for (const typing of [false, true]) for (let speed = 0; speed < SPEEDS.length; speed++) {
  const views = Object.entries(VIEWS).filter(([name, v]) => !!v[3] === typing && v[2].includes(speed) && wanted(name, speed));
  if (!views.length) continue;
  // The machine gets its keys directly: for real ones the page would reframe the view. Typed as a person types: at most five a second,
  // and no key twice within a second, since a cap that lights under the reader's own press is no flash of the machine.
  let on = typing;
  const keys = (async () => {
    for (let i = 0; on; i++) {
      const key = 'help iqd'[(i * 5) % 8];
      await page.evaluate(async (code) => { const { runtime } = pressAnyKeyApp; runtime.key(code); await new Promise((ok) => setTimeout(ok, 50)); runtime.key(0); }, key.charCodeAt(0));
      await wait(150);
    }
  })();
  await play(speed);
  const hear = () => page.evaluate(listen, speed ? 2000 : 3000);
  if (views.some(([, v]) => v[0])) await hear();
  for (const [name, [block, scale]] of views) await row(name, speed, async (retry) => {
    if (retry && block) await hear();
    if (block) {
      const at = await page.evaluate(busiest, [block, W / scale, H / scale]);
      if (!at) return { wrong: `nothing in ${block} switched in two seconds`, worst: 0, places: [] };
      await page.evaluate(([x, y, s]) => pressAnyKeyApp.app.flyTo({ x, y, s }, { duration: 0 }), [...at, scale]); // through the shell: it holds the view it was asked for
    } else await page.keyboard.press('Home');
    await page.evaluate(settled);
    if (block && speed < 2 && !await page.evaluate(again)) return { wrong: 'the machine did not go back to what was heard', worst: 0, places: [] };
    return look(W, H, speed ? SECONDS : Math.max(SECONDS, 3));
  });
  on = false; await keys;
}

// 2. The tour, once from its start to its last stop that is asked for; at each the machine is set playing.
/** In the page: on to the stop `id`. A way under way is ended at once, as a reader's second press does. */
function onTo(id) {
  return new Promise((done) => {
    const { app, tour } = pressAnyKeyApp, end = performance.now() + 30000;
    requestAnimationFrame(function step() {
      if (!tour.active) return done(false);
      if (tour.stops[tour.index].id === id && !tour.busy && !app.camera.moving) return done(true);
      if (performance.now() > end) return done(false);
      if (tour.stops[tour.index].id !== id || tour.busy) tour.next();
      setTimeout(step, 60);
    });
  });
}
const speedsAt = (id) => (SLOW_STOPS.includes(id) ? [1, 2, ...STOP_SPEEDS] : STOP_SPEEDS);
const stops = STOPS.filter((id) => speedsAt(id).some((speed) => wanted('tour ' + id, speed)));
const startTour = async () => { await page.keyboard.press('b', { delay: 60 }); await wait(400); return page.evaluate(() => { const { tour } = pressAnyKeyApp; if (!tour.active) tour.start(); return tour.active; }); };
if (stops.length) await startTour();
for (const id of stops) for (const speed of speedsAt(id)) await row('tour ' + id, speed, async (again) => {
  if (again && !await page.evaluate(() => pressAnyKeyApp.tour.active)) await startTour();
  await page.evaluate(() => pressAnyKeyApp.runtime.transport.pause());
  if (!await page.evaluate(onTo, id)) return { wrong: `the tour did not come to ${id}`, worst: 0, places: [] };
  await page.evaluate(settled);
  await play(speed);
  await wait(200);
  return look(1440, 900);
});
if (stops.length) await page.evaluate(() => { const { runtime, tour } = pressAnyKeyApp; runtime.transport.pause(); tour.exit(); });

// 3. The panel. Last, because the editor leaves another program in the machine.
for (const [name, part] of Object.entries(PANELS)) {
  const speeds = PANEL_SPEEDS.filter((speed) => wanted(name, speed));
  if (!speeds.length) continue;
  await page.keyboard.press('Home');
  await page.evaluate((part) => pressAnyKeyApp.panels.show(part), part);
  await wait(500);
  if (part === 'editor') await page.locator('.prog .run:visible').first().click({ timeout: 5000 });
  for (const speed of speeds) await row(name, speed, async () => {
    await play(speed);
    await page.evaluate(settled);
    const r = await look(1440, 900);
    return await page.evaluate(() => pressAnyKeyApp.panels.visible) ? r : { ...r, wrong: 'the panel was not open' };
  });
  await page.evaluate(() => { pressAnyKeyApp.panels.hide(); document.activeElement?.blur(); });
  await wait(400);
}
// 4. The screen while a program draws on it: a game played with a key every 0.4 s, and a pattern that is started anew over the old one.
for (const [name, [program, keys]] of Object.entries(PROGRAMS)) for (const speed of [4, 5]) await row(name, speed, async () => {
  await page.evaluate((program) => { const { app, runtime } = pressAnyKeyApp, a = runtime.netlist.arrays.find((e) => e.id === 'vram'); runtime.load(program); app.flyTo({ x: a.x + a.cols * a.cw / 2, y: a.y + a.rows * a.ch / 2, s: 780 / (a.cols * a.cw) }, { duration: 0 }); }, program);
  await play(speed);
  await page.evaluate(settled);
  await wait(speed === 4 ? 6000 : 1500);
  let on = true;
  const typing = (async () => { for (let i = 0; on; i++) { await page.evaluate(async (code) => { const { runtime } = pressAnyKeyApp; runtime.key(code); await new Promise((ok) => setTimeout(ok, 120)); runtime.key(0); }, keys.charCodeAt(i % keys.length)); await wait(280); } })();
  const r = await look(W, H, 4);
  on = false; await typing;
  return r;
});
if (!rows.length) say('no row was run');
if (page.problems?.length) console.log('page errors', page.problems);
save(rows);
await Promise.race([browser.close(), new Promise((ok) => setTimeout(ok, 5000))]); // closing can hang, and would keep this script's place in the queue
console.log(`${Math.round((Date.now() - started) / 1000)} s, and ${Math.round((started - began) / 1000)} s waiting for the browser`);
console.log(bad ? `${bad} of ${rows.length} rows over ${LIMIT} flashes a second or not measured` : `${measured} rows: no point flashes more than ${LIMIT} times a second`);
process.exit(bad ? 1 : 0);
