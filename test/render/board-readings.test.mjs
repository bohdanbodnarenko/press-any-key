// The readings of the board in the running page: PAK_PAGE=build/name.html node test/render/board-readings.test.mjs
// 1. At every speed and paused each name that has a reading shows one in every frame, never a dash or a gap; while the machine
//    plays it is rewritten at most 2.5 times a second, and what is written is the value on the wires in that very frame.
// 2. One press lights its cap once at every speed, also when the machine takes it late because it still draws the letter
//    before; and a key that comes over the wires alone lights its cap once.
// ONLY=caps or ONLY=readings runs one of the two.
import assert from 'node:assert/strict';
import { STR } from '../../src/strings.js';
import { launch, open } from './engine.mjs'; // PAK_ENGINE=chrome runs it in the installed Chrome, headless
const browser = await launch(), bad = [], SPEEDS = ['real', 'tenth', 'cycle', 'instr']; // cycle: a hundredth of real time
const IDS = ['pc', 'npc', 'ir', 'a', 'b', 'writeback', 'memio', 'cyc', 'control'], STEPS = ['F', 'X', 'M', 'T'];
const ready = async (size, lang) => {
  const page = await open(browser, size, { lang });
  await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene);
  await page.keyboard.press('b', { delay: 60 });
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /on my own|самостійно|сам/i }).first().click({ timeout: 3000 }).catch(() => {});
  await page.keyboard.press('Home');
  await page.waitForTimeout(2200);
  return page;
};

async function readings(lang, width, height) {
  const names = Object.fromEntries(IDS.map((id) => [id, STR[lang]['block.' + id].toUpperCase()])), steps = STEPS.map((s) => STR[lang]['state.' + s]);
  const page = await ready({ width, height, scale: 1 }, lang);
  for (const [view, to] of [['whole', null], ['closer', { x: 900, y: 2750, s: 0.45 }]]) {
    if (to) { await page.evaluate((v) => pressAnyKeyApp.app.flyTo(v), to); await page.waitForTimeout(1500); }
    const room = {}; // by reading: at how many speeds its line has room for it
    for (const speed of [...SPEEDS, 'paused']) {
      const got = await page.evaluate(async ({ speed, names, steps }) => {
        const { scene, runtime } = pressAnyKeyApp, { transport } = runtime, proto = CanvasRenderingContext2D.prototype, fill = proto.fillText;
        if (speed === 'paused') transport.pause(); else { transport.setSpeed(transport.speeds.findIndex((s) => s.id === speed)); transport.play(); }
        await new Promise((r) => setTimeout(r, 900));
        const word = (nets) => { const v = runtime.getVal(); let w = 0; for (let i = 0; i < nets.length; i++) w |= v[nets[i]] << i; return w >>> 0; };
        const hex = (n) => n.toString(16).padStart(8, '0'), wires = { pc: 'pc', npc: 'npc', a: 'a', b: 'b', writeback: 'wd', memio: 'addr' };
        const all = {}, byName = new Map(Object.entries(names).map(([id, name]) => [name, id]));
        let line = [], frames = 0;
        proto.fillText = function (text, x, y, ...rest) { if (this.canvas.id === 'scene') line.push([String(text), x, y]); return fill.call(this, text, x, y, ...rest); };
        const t0 = performance.now();
        const draw = scene.draw;
        scene.draw = function (...args) {
          line = [];
          const out = draw.apply(this, args), now = performance.now() - t0;
          frames++;
          line.forEach(([text, x, y], i) => {
            const id = byName.get(text), next = line[i + 1];
            if (!id) return;
            const value = next && next[2] === y && next[1] > x && !byName.has(next[0]) ? next[0] : '';
            const k = (all[id] ||= { frames: 0, empty: 0, dashes: 0, wrong: [], turns: [], last: null, samples: [] });
            k.frames++;
            if (!value) k.empty++;
            if (/^[\u2013\u2014-]$/.test(value)) k.dashes++;
            if (k.last !== null && value !== k.last) {
              k.turns.push(now);
              if (id === 'control' && speed === 'real' && value !== steps[word(runtime.probes.sa)]) k.wrong.push([value, steps[word(runtime.probes.sa)]]);
              if (wires[id] && value !== hex(word(runtime.probes[wires[id]]))) k.wrong.push([value, hex(word(runtime.probes[wires[id]]))]);
            }
            if (value !== k.last && k.samples.length < 4) k.samples.push(value);
            k.last = value;
          });
          return out;
        };
        await new Promise((r) => setTimeout(r, 3100));
        scene.draw = draw;
        proto.fillText = fill;
        const now = Object.fromEntries(Object.entries(wires).map(([id, p]) => [id, hex(word(runtime.probes[p]))]));
        return { all, frames, now };
      }, { speed, names, steps });
      const at = `${lang} ${width} ${view} ${speed}`, ids = Object.keys(got.all);
      if (process.env.ALL) for (const id of ids) console.log(`  ${at} ${id}: ${got.all[id].turns.length} changes in ${got.all[id].frames} frames: ${got.all[id].samples.join(' | ')}`);
      if (width === 1440 && ids.length < 7) bad.push(`${at}: only ${ids.join(' ')} in ${got.frames} frames`);
      for (const [id, k] of Object.entries(got.all)) {
        if (k.dashes) bad.push(`${at}: ${id} is a dash in ${k.dashes} of ${k.frames} frames`);
        if (k.empty && k.empty < k.frames) bad.push(`${at}: ${id} has no reading in ${k.empty} of ${k.frames} frames (${k.samples.join(' | ')})`);
        (room[id] ||= []).push(k.empty < k.frames);
        if (k.wrong.length) bad.push(`${at}: ${id} shows ${k.wrong[0][0]} when the wires hold ${k.wrong[0][1]} (${k.wrong.length} times)`);
        const close = k.turns.slice(1).map((t, i) => t - k.turns[i]).filter((d) => d < 360); // a frame early or late
        if (close.length || k.turns.length > 8) bad.push(`${at}: ${id} is rewritten ${k.turns.length} times in 3.1 s, ${close.length} times sooner than after 0.4 s`);
        if (speed === 'paused' && got.now[id] && k.last && k.last !== got.now[id]) bad.push(`${at}: ${id} stands at ${k.last}, the wires at ${got.now[id]}`);
      }
    }
    // In English at the full width there is room for all. Elsewhere a line may be too short for its reading, but then at every speed.
    for (const [id, list] of Object.entries(room)) if (list.includes(false) && (list.includes(true) || (lang === 'en' && width === 1440))) bad.push(`${lang} ${width} ${view}: ${id} has a reading at ${list.filter(Boolean).length} of ${list.length} speeds`);
  }
  bad.push(...page.problems.map((p) => `${lang} ${width}: ${p}`));
}

async function caps() {
  const page = await ready({ width: 1440, height: 900, scale: 1 }, 'en');
  const runs = SPEEDS.flatMap((speed) => ['pressed', 'over the wires alone', ...(speed === 'instr' ? [] : ['pressed right after another'])].map((way) => [speed, way]));
  for (const [speed, way] of runs) {
    const got = await page.evaluate(async ({ speed, way }) => {
      const alone = way === 'over the wires alone';
      const { app: { camera }, scene, runtime } = pressAnyKeyApp, { transport } = runtime, code = 107, at = scene.places.kbd;
      // First the program finishes the letter before, at real time: until then it reads no key.
      transport.setSpeed(transport.speeds.findIndex((s) => s.id === 'real'));
      transport.play();
      await new Promise((r) => setTimeout(r, 900));
      transport.setSpeed(transport.speeds.findIndex((s) => s.id === speed));
      await new Promise((r) => setTimeout(r, 300));
      let cap = null;
      for (let y = at.y; y < at.y + at.h && !cap; y += 8) for (let x = at.x; x < at.x + at.w && !cap; x += 8) { const p = scene.pick(x, y, 1); if (p?.id === 'key:' + code) cap = p.bbox; }
      const canvas = document.querySelector('#scene'), p = camera.worldToScreen(cap.x + cap.w * 0.14, cap.y + cap.h * 0.8), k = canvas.width / innerWidth;
      const log = [], t0 = performance.now();
      const press = async () => {
        if (way === 'pressed right after another') { runtime.key(106); await new Promise((r) => setTimeout(r, 50)); runtime.key(0); }
        await new Promise((r) => setTimeout(r, 200));
        runtime.key(code);
        if (alone) runtime.held = 0; // nobody presses: the key comes over the wires only, as in a replay
        await new Promise((r) => setTimeout(r, 50));
        if (alone) runtime.held = code;
        runtime.key(0);
      };
      press();
      await new Promise((done) => requestAnimationFrame(function look() {
        const [r, , b] = canvas.getContext('2d').getImageData(Math.round(p.x * k), Math.round(p.y * k), 1, 1).data;
        log.push([Math.round(performance.now() - t0), r - b]);
        if (performance.now() - t0 < (way.startsWith('pressed right') ? 6000 : 3000)) requestAnimationFrame(look); else done();
      }));
      const lights = [];
      let on = false;
      for (const [t, v] of log) { if (!on && v > 90) { on = true; lights.push([t]); } if (on && v < 40) { on = false; lights.at(-1).push(t); } }
      return { cap: !!cap, lights, most: Math.max(...log.map((l) => l[1])) };
    }, { speed, way });
    const at = `${speed} ${way}`;
    if (process.env.ALL) console.log(`  cap k, ${at}: lit ${JSON.stringify(got.lights)}, amber ${got.most}`);
    if (got.lights.length !== 1) bad.push(`cap k, ${at}: ${got.lights.length} lights ${JSON.stringify(got.lights)}`);
  }
}

if (process.env.ONLY !== 'caps') for (const at of [['en', 1440, 900], ['uk', 1440, 900], ['uk', 1024, 768]]) if (!process.env.AT || process.env.AT === `${at[0]}${at[1]}`) await readings(...at);
if (process.env.ONLY !== 'readings') await caps();
await browser.close();
console.log(bad.length ? bad.join('\n') : 'ok');
assert.deepEqual(bad, []);
