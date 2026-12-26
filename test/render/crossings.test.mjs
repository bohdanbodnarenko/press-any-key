// While the machine plays, no wire of the processor and no point where two wires cross flashes more than three times a second.
//   node --test test/render/crossings.test.mjs      no browser; SECS=20 seconds of the machine at each speed
// flash.mjs reads real pixels in a few views; this follows the brightness wire-levels.js gives to every wire, at every crossing. Two
// wires that never flash alone can do so together: a crossing shows the lighter one (wire-layer.js draws so while the machine plays).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRuntime } from '../../src/runtime.js';
import { corners, createLevels, LOOKS, mean } from '../../src/render/wire-levels.js';
import { T } from '../../src/ui/tokens.js';
import * as loader from '../../programs/load.mjs';

const SECS = Number(process.env.SECS || 20), FPS = 60, LIMIT = 3;
const { color } = T, inks = [color.frame, color.light, color.accentDim, color.accent];
const rgb = Array.from({ length: LOOKS }, (_, look) => { const c = mean(inks, corners(look)); return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); });
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const seen = new Float32Array(LOOKS * LOOKS); // the luminance where a wire of look a crosses one of look b
for (let a = 0; a < LOOKS; a++) for (let b = 0; b < LOOKS; b++) seen[a * LOOKS + b] = [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => sum + k * lin(Math.max(rgb[a][i], rgb[b][i])), 0);

/** Flashes in the worst second, counted as flash.mjs does. */
function flashes(frames, at) {
  let lo = 2, hi = -1, dir = 0, most = 0, first = 0;
  const turns = [];
  for (let f = 0; f < frames; f++) {
    const l = at(f);
    if (l < lo) lo = l;
    if (l > hi) hi = l;
    const up = dir <= 0 && l - lo >= 0.1 && lo < 0.8, down = !up && dir >= 0 && hi - l >= 0.1 && l < 0.8;
    if (up || down) { if (f) turns.push(f); dir = up ? 1 : -1; hi = lo = l; }
    else if (dir === 1) lo = l;
    else if (dir === -1) hi = l;
  }
  for (let i = 0; i < turns.length; i++) {
    while (turns[i] - turns[first] >= FPS) first++;
    most = Math.max(most, i - first + 1);
  }
  return most / 2;
}

/** Pairs of nets that cross anywhere in the processor, of those that switched. */
function crossings({ segs, segNet, blockList }, live) {
  const from = blockList.find((b) => b.id === 'processor').y, upright = new Map(), pairs = new Set();
  for (let i = 0; i < segNet.length; i++) {
    const [x0, y0, x1, y1] = segs.subarray(i * 4, i * 4 + 4);
    if (!live[segNet[i]] || x0 !== x1) continue;
    if (!upright.has(x0)) upright.set(x0, []);
    upright.get(x0).push([Math.min(y0, y1), Math.max(y0, y1), segNet[i]]);
  }
  for (let i = 0; i < segNet.length; i++) {
    const [x0, y0, x1, y1] = segs.subarray(i * 4, i * 4 + 4), net = segNet[i];
    if (!live[net] || y0 !== y1 || y0 < from) continue;
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
      for (const [top, end, other] of upright.get(x) ?? []) if (y0 >= top && y0 <= end && other !== net) pairs.add(Math.min(net, other) * 65536 + Math.max(net, other));
    }
  }
  return [...pairs].map((p) => [Math.floor(p / 65536), p % 65536]);
}

const programs = await loader.loadPrograms();
for (const [speed, name, typing] of [[1, 'slow'], [2, 'four a second'], [1, 'slow', true], [2, 'four a second', true], [3, 'a hundredth', true], [4, 'a tenth', true]]) {
  test(`${name}${typing ? ', typing' : ''}: no wire and no crossing flashes`, () => {
    const runtime = createRuntime({ programs }), { netlist, transport } = runtime, { nNets } = netlist;
    transport.pause();
    runtime.runUntil((r) => r.gm.cyc > 3000, 40000);
    transport.setSpeed(speed); transport.play();
    const secs = speed > 2 ? SECS / 4 : SECS, levels = createLevels(nNets, runtime.accent), live = new Uint8Array(nNets), looks = [];
    let was = runtime.getVal().slice();
    for (let f = 0; f < secs * FPS; f++) {
      if (typing && f % 9 === 0) runtime.key([104, 0, 101, 0, 108, 0][(f / 9) % 6]);
      transport.tick(1 / FPS);
      const val = runtime.getVal();
      levels.update(val, 1 / FPS, speed > 2, true);
      for (let i = 0; i < nNets; i++) if (val[i] !== was[i]) live[i] = 1;
      was = val.slice();
      looks.push(levels.look.slice());
    }
    let wires = 0, alone = 0, worst = 0, over = 0;
    for (let i = 0; i < nNets; i++) if (live[i]) { wires++; alone = Math.max(alone, flashes(looks.length, (f) => seen[looks[f][i] * (LOOKS + 1)])); }
    const pairs = crossings(netlist, live);
    for (const [a, b] of pairs) {
      const n = flashes(looks.length, (f) => seen[looks[f][a] * LOOKS + looks[f][b]]);
      if (n > LIMIT) over++;
      worst = Math.max(worst, n);
    }
    console.log(`    ${wires} wires switched, the worst flashes ${alone} times a second; ${pairs.length} crossings of them, worst ${worst}, over the limit ${over}`);
    assert.ok(wires > 200 && pairs.length > 1000, 'the machine really ran');
    assert.ok(alone <= LIMIT, `a wire flashes ${alone} times a second`);
    assert.equal(over, 0, `${over} crossings flash more than ${LIMIT} times a second, the worst ${worst}`);
  });
}
