// What the board says between the whole machine and the gates: PAK_PAGE=build/name.html node test/render/board-close.test.mjs
// 1. From 0.55 to 1.3 px per unit each name stands at the top left corner of the frame it names.
// 2. At 2 and 3 every register cell in the open shows its bit: exact when paused; while the machine runs a cell whose light
//    is not at rest on its bit has no digit (the operands at real time: each digit is the colour of its cell); the others are
//    read together, at most 2.5 times a second, and each is the bit on its wire in that very frame.
// 3. In the control block, from 5 to 60 px per unit, the lines in view say in plain words what they carry, each at its own
//    line: in the empty band and, from 8, between two rows of gates, where no wire that runs across goes through a name.
//    No name from the netlist stands there.
// 4. The cap of the followed key keeps an amber edge after it is let go, and its fill goes out. While a key is held its 1 at the
//    port is amber, and its 0 dim amber while the machine stands.
import assert from 'node:assert/strict';
import { STR } from '../../src/strings.js';
import { BOARD_TEXT } from '../../src/render/board-text.js';
import { wireWords } from '../../src/render/board-signals.js';
import { launch, open } from './engine.mjs'; // PAK_ENGINE=chrome runs it in the installed Chrome, headless
const browser = await launch(), bad = [];
const OUTSIDE = ['a', 'b', 'alu', 'pc', 'npc', 'ir', 'writeback', 'cyc'], INSIDE = ['control', 'videoPort', 'memio'];

for (const lang of ['en', 'uk'].filter((l) => !process.env.L || l === process.env.L)) { // L=uk: one of the two
  const page = await open(browser, { width: 1440, height: 900, scale: 1 }, { lang });
  await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene);
  await page.keyboard.press('b', { delay: 60 });
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /on my own|самостійно|сам/i }).first().click({ timeout: 3000 }).catch(() => {});
  await page.evaluate(() => {
    const { scene, runtime, app: { camera } } = pressAnyKeyApp, proto = CanvasRenderingContext2D.prototype, fill = proto.fillText;
    const tick = () => new Promise(requestAnimationFrame);
    let line = null;
    proto.fillText = function (text, x, y, ...rest) { if (line && this.canvas.id === 'scene' && this.globalAlpha > 0.5) line.push([String(text), x, y, this.measureText(text).width]); return fill.call(this, text, x, y, ...rest); };
    globalThis.look = {
      async at(x, y, s) { camera.set({ x, y, s }); await new Promise((r) => setTimeout(r, 500)); return this.frame(); },
      /** The words of the next picture, with the wires of that moment. */
      async frame() {
        const draw = scene.draw;
        let words = null, val = null;
        scene.draw = function (...args) { line = []; const out = draw.apply(this, args); words = line; val = Uint8Array.from(runtime.getVal()); line = null; return out; };
        while (!words) { pressAnyKey.invalidate?.(); await tick(); }
        scene.draw = draw;
        return { words, val };
      },
      X: (x) => (x - camera.x) * camera.s + innerWidth / 2,
      Y: (y) => (y - camera.y) * camera.s + innerHeight / 2,
    };
  });
  await page.waitForTimeout(700);
  const names = Object.fromEntries([...OUTSIDE, ...INSIDE].map((id) => [id, STR[lang]['block.' + id].toUpperCase()]));
  for (const s of [0.55, 0.8, 1.3]) for (const id of [...OUTSIDE, ...INSIDE]) {
    const got = await page.evaluate(async ({ id, name, s }) => {
      const box = pressAnyKeyApp.scene.places.block(id);
      const { words } = await look.at(box.x + 200, box.y + 60, s), i = words.findIndex((w) => w[0] === name);
      if (i < 0) return null;
      let end = words[i][1] + words[i][3];
      for (const [text, x, y, w] of words.slice(i + 1, i + 3)) if (y === words[i][2] && x > end && x < end + 30 && text) end = x + w;
      return { start: words[i][1], end, y: words[i][2], left: look.X(box.x), top: look.Y(box.y) };
    }, { id, name: names[id], s });
    if (!got) { bad.push(`${lang} ${s}: ${id} has no name beside its frame`); continue; }
    const off = INSIDE.includes(id) ? got.start - got.left : got.left - got.end, down = got.y - got.top;
    if (process.env.ALL) console.log(`  ${lang} ${s} ${id}: ${off.toFixed(0)} px from the frame, ${down.toFixed(0)} px under its top`);
    // The instruction's place is as wide as the longest one, so that its name does not move with every reading.
    if (off < 0 || off > (id === 'ir' || id === 'cyc' ? 110 : 12)) bad.push(`${lang} ${s}: ${id} stands ${off.toFixed(0)} px from its frame`);
    if (Math.abs(down) > (INSIDE.includes(id) ? 90 * s + 2 : 16)) bad.push(`${lang} ${s}: ${id} stands ${down.toFixed(0)} px under the top of its frame`);
  }

  for (const s of [2, 3]) {
    const got = await page.evaluate(async (s) => {
      const { scene, runtime } = pressAnyKeyApp, { transport } = runtime, grid = runtime.netlist.arrays.find((a) => a.id === 'registers');
      const cells = (words) => {
        const list = [];
        for (let r = 0; r < grid.rows; r++) for (let c = 0; c < grid.cols; c++) {
          const x = look.X(grid.x + c * grid.cw), y = look.Y(grid.y + r * grid.ch), w = grid.cw * s, h = grid.ch * s;
          if (x < 330 || y < 90 || x + w > innerWidth - 90 || y + h > innerHeight - 190) continue; // clear of the page's panels
          list.push([grid.qNet[r * grid.cols + c], words.find((t) => (t[0] === '0' || t[0] === '1') && t[1] > x && t[1] < x + w && t[2] > y && t[2] < y + h)?.[0]]);
        }
        return list;
      };
      transport.setSpeed(transport.speeds.findIndex((k) => k.id === 'tenth'));
      transport.play();
      // Somebody types: the keys go through the registers in view, slowly enough for the light of a cell to come to rest between two.
      let typed = 97;
      const hand = setInterval(() => { runtime.key(typed = typed === 97 ? 122 : 97); setTimeout(() => runtime.key(0), 60); }, 1300);
      let was = await look.at(grid.x + 1950, grid.y + 300, s), seen = cells(was.words), turns = [], wrong = 0;
      const t0 = performance.now();
      while (performance.now() - t0 < 5000) {
        const { words, val } = await look.frame(), now = cells(words);
        let turned = false;
        now.forEach(([net, digit], i) => { if (digit && digit !== seen[i][1]) { turned = true; if (digit !== String(val[net])) wrong++; } });
        if (turned) turns.push(performance.now() - t0);
        seen = now;
      }
      clearInterval(hand);
      transport.pause();
      await new Promise((r) => setTimeout(r, 200));
      const { words, val } = await look.frame(), rest = cells(words);
      return { n: rest.length, off: rest.filter(([net, d]) => d !== String(val[net])).length, ones: rest.filter((k) => k[1] === '1').length, turns, wrong };
    }, s);
    if (process.env.ALL) console.log(`  ${lang} ${s}: ${got.n} cells, ${got.ones} ones, ${got.turns.length} readings in 5 s`);
    if (got.n < 20 || got.off) bad.push(`${lang} ${s}: paused, ${got.off} of ${got.n} cells do not show their bit`);
    if (!got.turns.length) bad.push(`${lang} ${s}: no digit changed while the machine ran: nothing was tested`);
    if (got.wrong) bad.push(`${lang} ${s}: ${got.wrong} digits are not the bit on the wire when they change`);
    if (got.turns.length > 13 || got.turns.slice(1).some((t, i) => t - got.turns[i] < 360)) bad.push(`${lang} ${s}: the digits change ${got.turns.length} times in 5 s, at ${got.turns.map(Math.round)}`);
  }

  // The operands change with every instruction: at real time a cell is lit by the share of the time its bit is 1.
  {
    const got = await page.evaluate(async () => {
      const { scene, runtime } = pressAnyKeyApp, { transport, netlist } = runtime, s = 2, boxes = ['a', 'b'].map((id) => scene.places.block(id)), canvas = document.querySelector('#scene'), k = canvas.width / innerWidth, ctx = canvas.getContext('2d');
      const grids = boxes.map((box) => netlist.arrays.find((a) => a.x >= box.x && a.x < box.x + box.w && a.y >= box.y && a.y < box.y + box.h)), cells = [];
      const read = (words) => cells.map((c) => {
        const d = ctx.getImageData(Math.round(c.px * k), Math.round(c.py * k), 1, 1).data;
        return { digit: words.find((t) => (t[0] === '0' || t[0] === '1') && t[1] > c.x && t[1] < c.x + c.w && t[2] > c.y && t[2] < c.y + c.h)?.[0], ink: (d[0] + d[1] + d[2]) / 3, amber: d[0] > d[2] + 12 }; // the followed key's bits are amber: another colour, not another light
      });
      transport.pause();
      const first = await look.at(grids[0].x + 1100, grids[0].y + 100, s);
      for (const grid of grids) for (let i = 0; i < grid.qNet.length; i++) {
        const x = look.X(grid.x + (i % grid.cols) * grid.cw), y = look.Y(grid.y + Math.floor(i / grid.cols) * grid.ch), w = grid.cw * s, h = grid.ch * s;
        if (x > 330 && x + w < innerWidth - 90) cells.push({ net: grid.qNet[i], x, y, w, h, px: x + w - 7 * s, py: y + h * 0.3 });
      }
      const rest = read(first.words), missing = rest.filter((c, i) => c.digit !== String(first.val[cells[i].net])).length;
      const colour = [0, 1].map((bit) => rest.filter((c) => c.digit === String(bit) && !c.amber).map((c) => c.ink));
      // Both colours, from a stand in which both bits are there.
      for (let n = 0; n < 60 && !(colour[0].length && colour[1].length); n++) { transport.step('instr'); const f = await look.frame(); read(f.words).forEach((c) => { if (c.digit && !c.amber) colour[c.digit].push(c.ink); }); }
      const mean = colour.map((list) => list.reduce((a, b) => a + b, 0) / list.length);
      transport.setSpeed(transport.speeds.findIndex((q) => q.id === 'real'));
      transport.play();
      await new Promise((r) => setTimeout(r, 1500));
      let lies = 0, digits = 0, grey = 0, frames = 0;
      for (const t0 = performance.now(); performance.now() - t0 < 2500; frames++) for (const c of read((await look.frame()).words)) {
        if (c.amber) continue;
        if (Math.min(...mean.map((m) => Math.abs(m - c.ink))) > 12) grey++;
        if (c.digit) { digits++; if (Math.abs(c.ink - mean[c.digit]) > 12) lies++; }
      }
      transport.pause();
      await new Promise((r) => setTimeout(r, 200));
      const end = await look.frame(), after = read(end.words).filter((c, i) => c.digit !== String(end.val[cells[i].net])).length;
      return { n: cells.length, missing, after, mean, lies, digits, grey, frames };
    });
    if (process.env.ALL) console.log(`  ${lang} operands at real time: ${JSON.stringify(got)}`);
    if (got.n < 5 || got.missing || got.after) bad.push(`${lang}: standing, ${got.missing} and ${got.after} of ${got.n} operand cells do not show their bit`);
    if (!(Math.abs(got.mean[1] - got.mean[0]) > 40) || !got.grey) bad.push(`${lang}: no operand cell was grey: nothing was tested, ${JSON.stringify(got)}`);
    if (!got.digits) bad.push(`${lang}: no operand cell came to rest: the digits were not tested`);
    if (got.lies) bad.push(`${lang}: ${got.lies} times an operand cell in ${got.frames} pictures had a digit that its light contradicts`);
  }

  // Every wire that runs down through the control block, with the words it should have.
  const wires = await page.evaluate(() => {
    const { netlist } = pressAnyKeyApp.runtime, box = pressAnyKeyApp.scene.places.control, out = [];
    for (let i = 0; i < netlist.segNet.length; i++) { const [x, a, x2, b] = netlist.segs.slice(i * 4, i * 4 + 4); if (x === x2 && x >= box.x && x <= box.x + box.w && Math.min(a, b) < box.y + box.h && Math.max(a, b) > box.y) out.push([netlist.netName(netlist.segNet[i]), x, Math.min(a, b) - box.y, Math.max(a, b) - box.y]); }
    return out;
  });
  const across = await page.evaluate(() => { const { netlist } = pressAnyKeyApp.runtime, out = []; for (let i = 0; i < netlist.segNet.length; i++) { const [x, y, x2, y2] = netlist.segs.slice(i * 4, i * 4 + 4); if (y === y2) out.push([Math.min(x, x2), Math.max(x, x2), y]); } return out; });
  const say = (key, vars) => { const text = { ...STR[lang], ...BOARD_TEXT[lang] }[key] ?? key; return vars ? text.replace(/\{(\w+)\}/g, (_, k) => vars[k]) : text; };
  const said = wires.map(([name, x]) => [wireWords(name, say).replaceAll(' — ', '\u00a0— '), x]);
  for (const [where, y, least] of [['empty band', 244, 5.6], ['between two rows of gates', 41, 8]]) {
    const through = wires.filter(([name, , a, b]) => a < y && b > y && !name.includes('@(')).map((w) => w[1]).sort((a, b) => a - b), line = wires.find(([name, , a, b]) => name === 'control.pcWrite' && a < 244 && b > 244)[1];
    for (const s of [5.6, 8.5, 12, 30, 60].filter((q) => q >= least)) for (const x of y === 244 ? [line] : [0.2, 0.5, 0.8].map((q) => through[Math.floor(q * through.length)])) {
      const { words, left, up } = await page.evaluate(async ([x, y, s]) => { const { words } = await look.at(x + 4, pressAnyKeyApp.scene.places.control.y + y, s); return { words, left: look.X(0), up: look.Y(0) }; }, [x, y, s]);
      const named = words.filter((w) => said.some(([text]) => text === w[0])), astray = named.filter((w) => !said.some(([text, at]) => text === w[0] && Math.abs(left + at * s - w[1]) < 12)).map((w) => w[0]);
      const raw = words.map((w) => w[0]).filter((w) => /^[a-z]+\.\w+(\[\d+\])?$/i.test(w) || /^\w+\[\d+\]$/.test(w));
      if (process.env.ALL) console.log(`  ${lang} ${s} ${where}: ${named.map((w) => w[0]).join('; ')}`);
      const cut = s < 8 ? [] : named.filter((w) => across.some(([a, b, q]) => Math.abs(up + q * s - w[2]) < 5 && left + a * s < w[1] + w[3] - 2 && left + b * s > w[1] + 2)).map((w) => w[0]);
      if (!named.length || astray.length || raw.length || cut.length || (y === 244 && !named.some((w) => w[0] === wireWords('control.pcWrite', say)))) bad.push(`${lang} ${s} ${where}: ${named.length} lines have words; not at their line: ${astray}; on a wire that runs across: ${cut}; names from the netlist: ${raw}`);
    }
  }

  // The port during a key: a 1 is amber. A 0 of the key is dim amber while the machine stands, and grey while it plays, where it would flash.
  // (Paused at any other moment the 0s stay grey, and so do the wires that leave the port: runtime.accent says which wires are the key's.)
  for (const stands of [true, false]) {
    const port = await page.evaluate(async (stands) => {
      const { scene, runtime } = pressAnyKeyApp, at = scene.places.kbd, canvas = document.querySelector('#scene'), k = canvas.width / innerWidth, nets = runtime.probes.kbd;
      runtime.transport.setSpeed(runtime.transport.speeds.findIndex((q) => q.id === 'real'));
      runtime.transport.play();
      runtime.key(107);
      await look.at(at.x + at.w - 400, at.y + 60, 1);
      if (stands) {
        // Standing, the eight wires are the key's during the three phases in which the program reads them, as at the tour's first stop.
        runtime.transport.pause();
        runtime.key(0);
        runtime.key(107);
        for (let n = 0; n < 3000 && !(nets.every((net) => runtime.accent[net]) && nets.reduce((sum, net, i) => sum | (runtime.getVal()[net] << i), 0) === 107); n++) runtime.transport.step('phase');
        if (!nets.every((net) => runtime.accent[net])) return 'the program has not read the key';
      }
      const boxes = Array(8).fill(null), out = [];
      for (let y = at.y; y < at.y + 90; y += 10) for (let x = at.x + at.w / 2; x < at.x + at.w; x += 10) { const p = scene.pick(x, y, 1), m = /^kbd\[(\d)\]$/.exec(p?.id); if (m) boxes[m[1]] = p.bbox; }
      const { val } = await look.frame();
      const ctx = canvas.getContext('2d');
      boxes.forEach((b, bit) => { if (b) { const d = ctx.getImageData(Math.round(look.X(b.x + 2) * k), Math.round(look.Y(b.y + 2) * k), 1, 1).data; out.push([val[nets[bit]], d[0] - d[2]]); } });
      runtime.transport.play();
      runtime.key(0);
      return out;
    }, stands);
    if (process.env.ALL) console.log(`  ${lang} port, k held, ${stands ? 'standing' : 'playing'}: ${JSON.stringify(port)}`);
    if (typeof port === 'string' || port.length !== 8 || port.some(([v, amber]) => (v ? amber < 120 : stands ? amber < 40 || amber > 120 : amber > 20))) bad.push(`${lang}: the port's bits [value, amber], ${stands ? 'standing' : 'playing'}, are ${JSON.stringify(port)}`);
  }

  const cap = await page.evaluate(async () => {
    const { scene, runtime } = pressAnyKeyApp, at = scene.places.kbd, canvas = document.querySelector('#scene'), k = canvas.width / innerWidth;
    runtime.transport.setSpeed(runtime.transport.speeds.findIndex((q) => q.id === 'real'));
    runtime.transport.play();
    runtime.key(107);
    await new Promise((r) => setTimeout(r, 60));
    runtime.key(0);
    await look.at(at.x + at.w / 2, at.y + at.h / 2, 1);
    let box = null;
    for (let y = at.y; y < at.y + at.h && !box; y += 8) for (let x = at.x; x < at.x + at.w && !box; x += 8) { const p = scene.pick(x, y, 1); if (p?.id === 'key:107') box = p.bbox; }
    await new Promise((r) => setTimeout(r, 1200));
    await look.frame();
    const amber = (x, y) => { const d = canvas.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data; return d[0] - d[2]; };
    const y = look.Y(box.y + box.h / 2), x = look.X(box.x);
    return { edge: Math.max(...[-1, 0, 1, 2].map((d) => amber(x + d, y))), fill: amber(look.X(box.x + box.w * 0.14), look.Y(box.y + box.h * 0.8)) };
  });
  if (process.env.ALL) console.log(`  ${lang} cap: edge ${cap.edge}, fill ${cap.fill}`);
  if (cap.edge < 80 || cap.fill > 40) bad.push(`${lang}: after the key is let go its cap has an edge of amber ${cap.edge} and a fill of ${cap.fill}`);
  bad.push(...page.problems.map((p) => `${lang}: ${p}`));
}
console.log(bad.length ? bad.join('\n') : 'ok');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]); // WebKit sometimes never says that it has closed
assert.deepEqual(bad, []);
process.exit(0);
