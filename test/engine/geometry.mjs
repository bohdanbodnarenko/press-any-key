import assert from 'node:assert/strict';
import { portsOf } from './design-rules.mjs';
import { buildLantern } from '../../src/machine/lantern.js';

function netKey(x, y) { return `${x},${y}`; }

export function geometryTest(n = buildLantern().netlist) {
  const buses = {
    phi1: 1, phi2: 1, mrd: 32, kbd: 8, addr: 32, wl: 32, wstb: 4, sa: 2, sb: 2,
    ir: 32, pc: 32, npc: 32, a: 32, b: 32, res: 32, sum: 32, carry: 33, wd: 32, ld: 32,
    r1: 32, r2: 32, rdata: 32, cyca: 32, cycb: 32, tk: 1, vram: 8192,
  };
  for (const [name, width] of Object.entries(buses)) assert.equal(n.pins[name].length, width, name);
  const top = n.blocks;
  assert.deepEqual(top.children.map(b => b.id), ['vram', 'processor', 'rom', 'ram', 'kbd']);
  const processorBlocks = top.children[1].children.map(b => b.id);
  for (const name of ['pc', 'npc', 'ir', 'regs', 'a', 'b', 'alu', 'control', 'memio', 'cyc']) {
    assert.ok(processorBlocks.includes(name), name);
  }
  const occupancy = new Set();
  const bodyInterior = new Set();
  const pointId = (x, y) => y * 0x100000 + x;
  const ports = new Map();
  function port(net, x, y) {
    if (net < 2) return;
    if (!ports.has(net)) ports.set(net, []);
    ports.get(net).push(netKey(x, y));
  }
  for (let g = 0; g < n.nGates; g++) {
    assert.ok(n.gRot[g] <= 3, `quarter turns for gate ${g}`);
    const x = n.gX[g];
    const y = n.gY[g];
    const block = n.blockList[n.gateBlock[g]];
    assert.equal(block.children.length, 0);
    assert.ok(x >= block.x && x + 4 <= block.x + block.w, `gate ${g} in ${block.id}`);
    assert.ok(y >= block.y && y + 4 <= block.y + block.h, `gate ${g} in ${block.id}`);
    for (let dx = 0; dx < 4; dx++) for (let dy = 0; dy < 4; dy++) {
      const xy = netKey(x + dx, y + dy);
      assert.ok(!occupancy.has(xy), `overlapping gate bodies at ${xy}`);
      occupancy.add(xy);
      if (dx && dy) bodyInterior.add(pointId(x + dx, y + dy));
    }
    for (const { net, point } of portsOf(n, g)) port(net, ...point);
  }
  for (const [id, x, y] of n.pinPorts) port(id, x, y);

  // Extract the connected graph from coordinates alone. Plain crossings
  // have no shared endpoint. A junction is a shared endpoint with a dot.
  const copper = new Map();
  const printedNet = new Map();
  function join(point, neighbor, net) {
    if (!copper.has(point)) copper.set(point, []);
    copper.get(point).push(neighbor);
    if (printedNet.has(point)) assert.equal(net, printedNet.get(point), `conductors touch at ${point}`);
    else printedNet.set(point, net);
  }
  for (let i = 0; i < n.segNet.length; i++) {
    const net = n.segNet[i];
    const [x1, y1, x2, y2] = n.segs.subarray(i * 4, i * 4 + 4);
    assert.ok((x1 === x2) !== (y1 === y2), `axis-aligned wire ${i}`);
    for (const value of [x1, y1, x2, y2]) assert.ok(Number.isInteger(value));
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    for (let x = x1, y = y1; ; x += dx, y += dy) {
      assert.ok(!bodyInterior.has(pointId(x, y)), `wire ${i} crosses a gate interior at (${x},${y})`);
      if (x === x2 && y === y2) break;
    }
    const start = netKey(x1, y1);
    const end = netKey(x2, y2);
    join(start, end, net);
    join(end, start, net);
  }

  const extracted = new Map();
  const components = new Map();
  for (const [point] of copper) {
    if (extracted.has(point)) continue;
    const trace = [point];
    const id = printedNet.get(point);
    assert.ok(!components.has(id), `disconnected conductor ${n.netName(id)} at ${point}`);
    components.set(id, point);
    for (let index = 0; index < trace.length; index++) {
      const contact = trace[index];
      if (extracted.has(contact)) continue;
      extracted.set(contact, id);
      assert.equal(printedNet.get(contact), id);
      trace.push(...copper.get(contact));
    }
  }
  for (const [net, term] of ports) {
    const expected = new Set(term);
    if (expected.size <= 1) continue;
    for (const terminal of expected) assert.equal(extracted.get(terminal), net,
      `${n.netName(net)} open at ${terminal}`);
  }
  for (let i = 0; i < n.dotNet.length; i++) {
    const point = netKey(n.dots[i * 2], n.dots[i * 2 + 1]);
    assert.equal(extracted.get(point), n.dotNet[i]);
    assert.ok(copper.get(point).length >= 3);
  }

  const pixel = n.arrays.find(a => a.id === 'vram');
  assert.deepEqual([pixel.rows, pixel.cols, pixel.cw, pixel.ch], [64, 128, 16, 16]);
  const counts = Object.fromEntries(n.blockList.map(b => [b.id, b.gateCount]));
  return { nets: n.nNets, segments: n.segNet.length, junctions: n.dotNet.length, routedScreenNets: n.routedNets.length, extractedNets: components.size, counts };
}
