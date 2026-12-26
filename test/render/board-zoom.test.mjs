// The names of the blocks in one slow zoom where people start: PAK_PAGE=build/name.html node test/render/board-zoom.test.mjs
// From 0.14 to 0.25 px per unit and back, each name that is there stays readable: it never goes out to come back in another
// size or at another place, and from 0.15 to 0.25 it has one size. The window is high enough for the whole machine at 0.25: a
// name that slides under a panel goes out, and that is not what is counted here.
import assert from 'node:assert/strict';
import { STR } from '../../src/strings.js';
import { launch, open } from './engine.mjs'; // PAK_ENGINE=chrome runs it in the installed Chrome, headless
const browser = await launch(), bad = [];
const IDS = ['vram', 'processor', 'alu', 'rom', 'ram', 'kbd', 'control', 'regs', 'memio', 'videoPort', 'pc', 'npc', 'ir', 'a', 'b', 'writeback', 'cyc'];

for (const lang of ['en', 'uk'].filter((l) => !process.env.L || l === process.env.L)) for (const [width, height] of [[1440, 1300], [390, 1300]]) {
  if (process.env.W && +process.env.W !== width) continue;
  const page = await open(browser, { width, height, scale: 1 }, { lang });
  await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene);
  await page.getByRole('button', { name: /on my own|самостійно|сам/i }).first().click({ timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(700);
  const names = Object.fromEntries(IDS.map((id) => [id, [STR[lang]['block.' + id], STR[lang]['board.short.' + id]].filter(Boolean).map((n) => n.toUpperCase())]));
  const log = await page.evaluate(async (names) => {
    const { scene, app: { camera } } = pressAnyKeyApp, proto = CanvasRenderingContext2D.prototype, fill = proto.fillText, box = scene.places.block('processor');
    const tick = () => new Promise(requestAnimationFrame), out = Object.fromEntries(Object.keys(names).map((id) => [id, []]));
    let words = null, least = 1, most = 0;
    proto.fillText = function (text, x, y, ...rest) { if (words && this.canvas.id === 'scene') words.push([String(text), this.globalAlpha, this.font, Math.round(x), Math.round(y), Math.ceil(this.measureText(text).width)]); return fill.call(this, text, x, y, ...rest); };
    const draw = scene.draw;
    scene.draw = function (...args) { words = []; const got = draw.apply(this, args); scene.words = words; words = null; return got; };
    const at = { x: 1786, y: 1882 }, SECONDS = 5;
    camera.min = 0.1; // it would not go farther out than the whole machine, and this window is high
    camera.set({ ...at, s: 0.14 });
    await new Promise((r) => setTimeout(r, 500));
    const begin = performance.now(), before = {}, jumps = {}, edge = {};
    for (let t = 0; t < 2 * SECONDS;) {
      t = (performance.now() - begin) / 1000;
      const s = 0.14 * (0.25 / 0.14) ** Math.max(0, 1 - Math.abs(t / SECONDS - 1));
      camera.set({ ...at, s });
      least = Math.min(least, camera.s);
      most = Math.max(most, camera.s);
      pressAnyKey.invalidate?.();
      await tick(); // every picture is looked at: a name that comes in over the old one is seen from its first faint one on
      for (const [id, texts] of Object.entries(names)) {
        // A name of two words may stand on two lines: its first word speaks for it.
        const mine = (scene.words || []).filter(([w]) => texts.some((n) => w === n || (n.includes(' ') && w === n.slice(0, n.indexOf(' ')))));
        const best = mine.sort((a, b) => b[1] - a[1])[0], was = before[id] || [];
        // Over the edge of the window it goes out as a whole: from there on it is not counted until it stands inside again.
        if (best) edge[id] = best[3] < 12 || best[3] + best[5] > innerWidth - 12;
        // A word that is suddenly there, where none of its copies stood a moment ago.
        if (was.length && !edge[id]) for (const m of mine) if (m[1] > 0.6 && !was.some((b) => b[1] > 0.2 && Math.abs(b[3] - m[3]) < 14 && Math.abs(b[4] - m[4]) < 10)) jumps[id] = [...(jumps[id] || []), +s.toFixed(3)];
        before[id] = mine;
        out[id].push([+s.toFixed(4), best ? +best[1].toFixed(2) : 0, best?.[2] || '', best?.[0] || '', best?.[3] || 0, best?.[4] || 0, !!edge[id]]);
      }
    }
    proto.fillText = fill;
    return { out, jumps, least, most };
  }, names);
  if (log.least > 0.145 || log.most < 0.245) bad.push(`${lang} ${width}: the camera only went from ${log.least} to ${log.most}: nothing was tested`);
  for (const [id, frames] of Object.entries(log.out)) {
    let up = false, dips = 0, low = 1;
    const seen = frames.filter((f) => f[1] > 0.9), where = [];
    if (!seen.length) continue;
    const last = frames.lastIndexOf(seen[seen.length - 1]);
    for (let i = 0; i <= last; i++) {
      const [s, a] = frames[i];
      if (frames[i][6]) { up = false; continue; }
      if (up) low = Math.min(low, a);
      if (up && a < 0.5) { up = false; dips++; where.push(s); }
      if (a > 0.9) up = true;
    }
    const sizes = new Set(frames.filter((f) => f[1] > 0.9 && f[0] >= 0.15 && f[0] <= 0.25).map((f) => parseFloat(f[2].match(/([\d.]+)px/)[1])));
    if (process.env.ALL) console.log(`  ${lang} ${width} ${id}: goes out ${dips} times${where.length ? ' at ' + where.join(', ') : ''}, never under ${low}, sizes ${[...sizes].join(' ')}, ${frames.length} frames${log.jumps[id] ? ', JUMPS at ' + log.jumps[id].join(' ') : ''}`);
    if (log.jumps[id]) bad.push(`${lang} ${width}: ${names[id][0]} jumps at ${log.jumps[id].join(', ')} px per unit`);
    if (dips) bad.push(`${lang} ${width}: ${names[id][0]} goes out ${dips} times, at ${where.join(', ')} px per unit`);
    if (sizes.size > 1) bad.push(`${lang} ${width}: ${names[id][0]} has ${sizes.size} sizes from 0.15 to 0.25: ${[...sizes].join(', ')}`);
  }
  bad.push(...page.problems.map((p) => `${lang}: ${p}`));
  await Promise.race([page.close(), new Promise((r) => setTimeout(r, 1500))]);
}
setTimeout(() => process.exit(1), 3000).unref();
assert.deepEqual(bad, []);
console.log('ok');
process.exit(0);
