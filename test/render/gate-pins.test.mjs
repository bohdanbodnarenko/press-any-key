// Wires meet the symbols. node test/render/gate-pins.test.mjs
//  1. all gate types in all quarter turns: each drawn lead starts, and the output ends, at the engine's port;
//  2. the real netlist: every terminal has a wire of its own net on it, and every loose wire end that
//     touches a gate's body lies on a drawn pin of that gate, of the same net.
import assert from 'node:assert/strict';
import { GATE_DEFS } from '../../src/gates.js';
import { gatePort } from '../../src/hdl.js';
import { SYMBOLS, symbolKeys } from '../../src/render/symbols.js';
import { buildLantern } from '../../src/machine/lantern.js';

const near = (a, b, note) => assert.ok(Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4, `${note}: ${a} is not ${b}`);
const first = (ops) => [ops[1], ops[2]];
const last = (ops) => [ops[ops.length - 2], ops[ops.length - 1]];
let drawn = 0;
GATE_DEFS.forEach((gate, type) => {
  for (const wide of [false, true]) for (let turn = 0; turn < 4; turn++) {
    const symbol = SYMBOLS[type * 4 + turn + (wide ? GATE_DEFS.length * 4 : 0)];
    assert.equal(symbol.leads.length, gate.nIn);
    symbol.leads.forEach((lead, k) => { near(first(lead), gatePort(0, 0, turn, k, gate.nIn, wide), `${gate.name} turn ${turn} input ${k}`); drawn++; });
    near(last(symbol.out), gatePort(0, 0, turn, gate.nIn, gate.nIn, wide), `${gate.name} turn ${turn} output`); drawn++;
  }
});

const { netlist } = buildLantern();
const { nGates, gX, gY, gRot, gType, gIn, gInStart, gOut, segs, segNet, gateTerminals } = netlist, symbolOf = symbolKeys(netlist);
// Drawn pins, taken from the symbols themselves.
const pinAt = new Map();
const key = (x, y) => Math.round(x * 4) * 1e6 + Math.round(y * 4);
let terminals = 0;
const add = (net, x, y, id) => { const k = key(x, y); if (!pinAt.has(k)) pinAt.set(k, []); pinAt.get(k).push({ net, id, met: false }); terminals++; };
for (let id = 0; id < nGates; id++) {
  const symbol = SYMBOLS[symbolOf[id]];
  if (gateTerminals) [...symbol.leads.map(first), last(symbol.out)].forEach(([x, y], k) => near([gX[id] + x, gY[id] + y], gateTerminals[id].slice(k * 2, k * 2 + 2), `gate ${id}, terminal ${k}`));
  symbol.leads.forEach((lead, k) => { const [x, y] = first(lead); add(gIn[gInStart[id] + k], gX[id] + x, gY[id] + y, id); });
  const [x, y] = last(symbol.out); add(gOut[id], gX[id] + x, gY[id] + y, id);
}
const ends = new Map(); // net + point -> how many segment ends of that net are there
for (let i = 0; i < segNet.length; i++) {
  const [x1, y1, x2, y2] = segs.subarray(i * 4, i * 4 + 4);
  for (const [x, y] of [[x1, y1], [x2, y2]]) { const k = segNet[i] + ' ' + x + ' ' + y; ends.set(k, (ends.get(k) ?? 0) + 1); }
  const steps = Math.round(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)));
  for (let s = 0; s <= steps; s++) {
    for (const pin of pinAt.get(key(x1 + (x2 - x1) * (steps ? s / steps : 0), y1 + (y2 - y1) * (steps ? s / steps : 0))) ?? []) if (pin.net === segNet[i]) pin.met = true;
  }
}
// An output that nothing reads (a carry out of the top bit) has no wire to meet.
const wired = new Set(segNet);
const unread = [...pinAt.values()].flat().filter((pin) => !pin.met && !wired.has(pin.net));
const readers = new Set(gIn);
assert.ok(unread.every((pin) => pin.net <= 1 || !readers.has(pin.net)), 'a net that is read has no wire at all');
const lonely = [...pinAt.values()].flat().filter((pin) => !pin.met && wired.has(pin.net));
assert.equal(lonely.length, 0, `${lonely.length} terminals without a wire, first: ${JSON.stringify(lonely[0])}`);
// Gate bodies on a coarse grid, to find the body a loose end touches.
const grid = new Map();
for (let id = 0; id < nGates; id++) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
  const k = ((gX[id] >> 2) + a) * 65536 + (gY[id] >> 2) + b;
  if (!grid.has(k)) grid.set(k, []);
  grid.get(k).push(id);
}
const byNet = new Map();
segNet.forEach((net, i) => { if (!byNet.has(net)) byNet.set(net, []); byNet.get(net).push(i * 4); });
/** An end in the middle of another run of its own net is a T, not a loose end. */
const joins = (net, x, y) => byNet.get(net).some((j) => {
  const [x1, y1, x2, y2] = segs.subarray(j, j + 4);
  return x1 === x2 ? x === x1 && y > Math.min(y1, y2) && y < Math.max(y1, y2) : y === y1 && x > Math.min(x1, x2) && x < Math.max(x1, x2);
});
let onGates = 0, elsewhere = 0, tees = 0;
const wrong = [];
for (const [k, n] of ends) {
  if (n > 1) continue;
  const [net, x, y] = k.split(' ').map(Number);
  const body = (grid.get((x >> 2) * 65536 + (y >> 2)) ?? []).filter((id) => x >= gX[id] && x <= gX[id] + 4 && y >= gY[id] && y <= gY[id] + 4);
  if (!body.length) { elsewhere++; continue; }
  if ((pinAt.get(key(x, y)) ?? []).some((pin) => pin.net === net)) onGates++;
  else if (joins(net, x, y)) tees++;
  else wrong.push({ net, x, y, gate: GATE_DEFS[gType[body[0]]].name, at: [gX[body[0]], gY[body[0]], gRot[body[0]]] });
}
// Runs of a net that go on past its last terminal: the routed board has none.
const DEAD_TAILS = 0;
assert.ok(gateTerminals, 'the routed board, not the nominal one');
assert.ok(wrong.length <= DEAD_TAILS, `${wrong.length} loose ends on a gate but off its pins, first: ${JSON.stringify(wrong.slice(0, 4))}`);
console.log(`ok  ${drawn} drawn pins: ${GATE_DEFS.length} types x 4 turns x 2 ways to place the terminals, all on the engine's ports`);
console.log(`ok  ${terminals} terminals of ${nGates} gates have their wire, but ${unread.length} on nets without any wire (nothing reads them, or constant 0 and 1); ${onGates} loose wire ends on gates, all on pins (${elsewhere} end away from gates, ${tees} are T-joins beside one)`);
if (wrong.length) console.log(`--  ${wrong.length} dead tails in the route data end beside a gate that is not theirs, e.g. net ${wrong[0].net} at ${wrong[0].x},${wrong[0].y}`);
