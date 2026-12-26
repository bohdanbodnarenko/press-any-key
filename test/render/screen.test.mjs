// Is a word on the machine's screen readable at once, and does no pixel of it change too often?
//   PAK_PAGE=build/name.html [PAK_ENGINE=chrome] [CALM=1] node test/render/screen.test.mjs      about 40 s; SHOT=file.png keeps "MISSED" 100 ms old
// Signal Loom writes MISSED over "A 0 D 1", and the typewriter takes ten letters. In every frame the drawn pixels are read back from the
// page's own canvas and held against the machine's memory: 100 ms after the machine's last change every letter must be the memory's, pixel by
// pixel. (Amber may come or go later, by the third of a second below, and so may the digit beside LEFT, which loses the amber of one key and
// takes that of the next at once: these are counted and told, not held against the page.) No pixel may ever be drawn between two states; and none may change sooner than a third of a second after its
// last change (one frame of slack), which is one and a half flashes a second.
import { launch, open } from './engine.mjs';
import { T } from '../../src/ui/tokens.js';
const SPEEDS = { 4: 'a tenth', 5: 'real time' };
const browser = await launch(), page = await open(browser, { width: 1440, height: 900, scale: 1 }, { reduced: !!process.env.CALM });
await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene?.live);
await page.keyboard.press('a', { delay: 60 });
await page.waitForTimeout(700);
await page.getByRole('button', { name: /on my own/i }).click({ timeout: 3000 }).catch(() => {});
await page.waitForTimeout(1200);

/** In the page: plays `keys` ([ms, character]) for `ms` and reads the screen in every frame. */
async function film({ program, speed, keys, ms, inks, until }) {
  const { app, runtime } = pressAnyKeyApp, { transport } = runtime, n = runtime.netlist, a = n.arrays.find((e) => e.id === 'vram');
  runtime.load(program); transport.setSpeed(5); transport.play();
  const cx = a.x + a.cols * a.cw / 2, cy = a.y + a.rows * a.ch / 2;
  const next = () => new Promise((ok) => requestAnimationFrame(ok));
  for (const end = performance.now() + 2500; performance.now() < end;) await next(); // the program draws its first picture, and the page frames it in its own way
  // From further out, so that the name of the screen stands over it and not on its first pixels.
  app.flyTo({ x: cx, y: cy, s: 640 / (a.cols * a.cw) }, { duration: 0 });
  transport.setSpeed(speed);
  for (let i = 0; i < 20; i++) await next();
  if (Math.abs(app.camera.s * a.cols * a.cw - 640) > 1) throw new Error(`the page took the view back: ${app.camera.s}`);
  const src = document.querySelector('canvas'), k = src.width / src.clientWidth, c = document.createElement('canvas');
  c.width = a.cols; c.height = a.rows;
  const g = c.getContext('2d', { willReadFrequently: true }), at = app.camera.worldToScreen(a.x, a.y), to = app.camera.worldToScreen(a.x + a.cols * a.cw, a.y + a.rows * a.ch);
  g.imageSmoothingEnabled = false;
  const accent = runtime.accent ?? runtime.accentMask, count = a.qNet.length, goal = new Int8Array(count).fill(-1), shown = new Int8Array(count).fill(-1), last = new Float64Array(count).fill(-1e9), from = new Float64Array(count);
  const t0 = performance.now(), out = { frames: 0, mixed: 0, early: 0, earliest: 1e9, lag: 0, late: 0, lateAt: [], changes: 0, readable: [], amber: 0 };
  const word0 = until;
  let k0 = 0, down = 0, word = '', since = 0, checked = '', prev = t0, slow = 0;
  while (performance.now() - t0 < ms) {
    const now = await next(), t = now - t0;
    slow = Math.max(slow, now - prev); prev = now;
    if (k0 < keys.length && t > keys[k0][0]) { runtime.key(keys[k0++][1].charCodeAt(0)); down = t; }
    if (down && t - down > (speed === 4 ? 350 : 50)) { runtime.key(0); down = 0; }
    g.drawImage(src, (Math.max(0, at.x ?? at[0])) * k, (at.y ?? at[1]) * k, ((to.x ?? to[0]) - (at.x ?? at[0])) * k, ((to.y ?? to[1]) - (at.y ?? at[1])) * k, 0, 0, a.cols, a.rows);
    const px = g.getImageData(0, 0, a.cols, a.rows).data, val = runtime.getVal();
    let wrong = 0, torn = 0; // torn: lit where it should be dark, or dark where it should be lit; only on the bottom line while a word is awaited there
    out.frames++;
    for (let i = 0; i < count; i++) {
      const net = a.qNet[i], want = (val[net] & 1) + (accent?.[net] ? 2 : 0);
      if (want !== goal[i]) { goal[i] = want; from[i] = now; if (want > 1) out.amber++; }
      let is = -1;
      for (let q = 0; q < 4; q++) if (Math.abs(px[i * 4] - inks[q][0]) + Math.abs(px[i * 4 + 1] - inks[q][1]) + Math.abs(px[i * 4 + 2] - inks[q][2]) < 12) is = q;
      if (is < 0) out.mixed++;
      else if (is !== shown[i]) {
        if (shown[i] >= 0) { out.changes++; const gap = now - last[i]; out.earliest = Math.min(out.earliest, gap); if (gap < 1000 / 3 - 25) out.early++; out.lag = Math.max(out.lag, now - from[i]); last[i] = now; }
        shown[i] = is;
      }
      if (is < 0 || (is & 1) !== (want & 1)) if (!word0 || i >= a.cols * (a.rows - 8)) torn++;
      if (is !== want) { wrong++; if (now - from[i] > 100 + 1000 / 3) { out.late++; if (out.lateAt.length < 4) out.lateAt.push([Math.round(t), i % a.cols, Math.floor(i / a.cols), is, want]); } }
    }
    const text = runtime.screenText();
    if (text !== word) { word = text; since = now; }
    if (now - since >= 100 && checked !== word) { checked = word; out.readable.push([Math.round(t), torn, word.split('\n').pop().trim(), wrong]); if (until && word.includes(until)) { out.still = src.toDataURL('image/png'); if (!torn) until = null; } }
  }
  runtime.key(0); transport.pause();
  return { ...out, slow, accent: !!accent };
}
const rgb = (css) => [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16)), inks = [T.color.ink1, T.color.light, T.color.accentDim, T.color.accent].map(rgb);
let bad = 0;
for (const speed of [5, 4]) for (const [program, keys, ms, until] of [
  ['game', speed === 5 ? [[300, 'a'], [900, 'a'], [1500, 'a']] : [[300, 'a'], [2800, 'a'], [5300, 'a']], speed === 5 ? 4000 : 11000, 'MISSED'],
  ['boot', [...'hello all!'].map((ch, i) => [300 + i * (speed === 5 ? 120 : 700), ch]), speed === 5 ? 2500 : 8500, ''],
]) {
  const r = await page.evaluate(film, { program, speed, keys, ms, inks, until });
  const unread = r.readable.filter(([, wrong]) => wrong), missed = until && !r.readable.some(([, , line]) => line.includes(until));
  const wrong = unread.length || r.mixed || r.early || r.late || missed || !r.changes;
  if (wrong) bad++;
  console.log(`${wrong ? 'NOT ' : ''}ok  ${program} at ${SPEEDS[speed]}${process.env.CALM ? ', less motion' : ''}: ${r.frames} frames, longest ${Math.round(r.slow)} ms; ${r.changes} pixels changed (${r.amber} turned amber), ${r.mixed} drawn between two states, ${r.early} changed too soon (shortest ${Math.round(r.earliest)} ms), slowest shown after ${Math.round(r.lag)} ms, ${r.late} never in time ${JSON.stringify(r.lateAt)}`);
  console.log(`     ${r.readable.length} pictures of the screen looked at 100 ms after the last letter changed, ${unread.length} of them with a letter torn or old: ${JSON.stringify(unread.slice(0, 6))}; pixels elsewhere or only in amber still waiting then: ${r.readable.map((e) => e[3]).join(' ')}${missed ? `   the word ${until} was never seen: ${JSON.stringify(r.readable)}` : ''}`);
  if (process.env.SHOT && r.still && speed === 5) (await import('node:fs')).writeFileSync(process.env.SHOT, Buffer.from(r.still.split(',')[1], 'base64'));
}
if (page.problems.length) { console.log('PAGE ERRORS', page.problems); bad++; }
await Promise.race([browser.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
process.exit(bad ? 1 : 0);
