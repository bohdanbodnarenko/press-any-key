import assert from 'node:assert/strict';
import { gatePort, GATE_LIBRARY } from '../../src/hdl.js';

export function portsOf(netlist, gate) {
  const index = netlist.gInStart[gate];
  const arity = netlist.gInStart[gate + 1] - index;
  const { gX, gY, gRot, gIn, gOut, gateTerminals } = netlist;
  return Array.from({ length: arity + 1 }, (_, pin) => ({
    net: pin < arity ? gIn[index + pin] : gOut[gate],
    point: gateTerminals?.[gate].slice(pin * 2, pin * 2 + 2)
      ?? gatePort(gX[gate], gY[gate], gRot[gate], pin, arity),
  }));
}

export function audit(netlist, examplesPerRule = 4) {
  const { nGates, segNet, segs, dots, dotNet, blocks, routedNets } = netlist;
  const w = blocks.w + 4;
  const h = blocks.h + 4;
  const index = (x, y) => (y + 1) * w + x + 1;
  const horizontal = new Int32Array(w * h);
  const vertical = new Int32Array(w * h);
  const body = new Uint8Array(w * h);
  const ends = new Map();
  const terminals = new Map();
  const authored = new Set(routedNets);
  const rows = new Set();
  const columns = new Set();
  const channelNames = ['adder', 'regs', 'control', 'shifter', 'memio', 'vram'];
  const bands = channelNames.map(id => ({
    block: netlist.blockList.find(block => block.id === id), xTracks: new Set(), yTracks: new Set(),
  }));

  const result = { wireLength: 0, crossings: 0, overlaps: 0, spacing: 0, authoredSpacing: 0,
    bodyIntrusions: 0, dangling: 0, missingDots: 0, strayDots: 0, endpointContacts: 0, cornerCrossings: 0 };
  const examples = {};
  function flag(rule, at, net, other) {
    result[rule]++;
    if (!examples[rule]) examples[rule] = [];
    if (examples[rule].length < examplesPerRule) {
      examples[rule].push([at % w - 1, Math.floor(at / w) - 1, netlist.netName(net),
        other === undefined ? null : netlist.netName(other)]);
    }
  }

  function pin(net, x, y) {
    if (net < 2) return;
    const at = index(x, y);
    if (terminals.has(at) && terminals.get(at) !== net) flag('endpointContacts', at, net, terminals.get(at));
    terminals.set(at, net);
  }
  for (let g = 0; g < nGates; g++) {
    for (const { net, point } of portsOf(netlist, g)) pin(net, ...point);
    const { gX, gY } = netlist;
    for (let y = 1; y < 4; y++) body.fill(1, index(gX[g] + 1, gY[g] + y), index(gX[g] + 4, gY[g] + y));
  }
  for (const [net, x, y] of netlist.pinPorts) pin(net, x, y);
  for (let i = 0; i < segNet.length; i++) {
    const net = segNet[i];
    const [x1, y1, x2, y2] = segs.subarray(i * 4, i * 4 + 4);
    const a = index(x1, y1);
    const b = index(x2, y2);
    assert.ok([x1, x2, y1, y2].every(Number.isInteger));
    assert.ok((x1 === x2) !== (y1 === y2));
    assert.ok(x1 >= 0 && x2 >= 0 && y1 >= 0 && y2 >= 0 && x1 <= blocks.w && x2 <= blocks.w
      && y1 <= blocks.h && y2 <= blocks.h, `wire outside board: ${netlist.netName(net)} at ${[x1, y1, x2, y2]}`);
    const isVertical = x1 === x2;
    const track = isVertical ? vertical : horizontal;
    const stride = isVertical ? w : 1;
    (isVertical ? columns : rows).add(isVertical ? x1 : y1);
    for (const { block, xTracks, yTracks } of bands) {
      if (Math.min(x1, x2) <= block.x + block.w && Math.max(x1, x2) >= block.x
        && Math.min(y1, y2) <= block.y + block.h && Math.max(y1, y2) >= block.y) {
        (isVertical ? xTracks : yTracks).add(isVertical ? x1 : y1);
      }
    }
    for (const point of [a, b]) {
      const entry = ends.get(point);
      if (!entry) ends.set(point, { net, count: 1 });
      else if (entry.net !== net) flag('endpointContacts', point, net, entry.net);
      else entry.count++;
    }
    let crossedBody = false;
    for (let point = Math.min(a, b); point <= Math.max(a, b); point += stride) {
      if (body[point]) crossedBody = true;
      if (point === Math.max(a, b)) continue;
      const prior = track[point];
      if (prior && prior !== net) flag('overlaps', point, net, prior);
      track[point] = net;
      result.wireLength++;
    }
    if (crossedBody) flag('bodyIntrusions', a, net);
  }
  const actualDots = new Map();
  for (let id = 0; id < dotNet.length; id++) {
    const at = index(dots[id * 2], dots[id * 2 + 1]);
    if (actualDots.has(at)) flag('strayDots', at, dotNet[id]);
    actualDots.set(at, dotNet[id]);
  }
  for (const [at, { net, count }] of ends) {
    if (count === 1 && terminals.get(at) !== net) flag('dangling', at, net);
    if (count >= 3 && actualDots.get(at) !== net) flag('missingDots', at, net);
  }
  for (const [at, net] of actualDots) {
    if ((ends.get(at)?.count ?? 0) < 3 || ends.get(at)?.net !== net) flag('strayDots', at, net);
  }

  for (let at = 0; at < horizontal.length; at++) {
    const down = vertical[at];
    const right = horizontal[at];
    for (const [net, adjacent] of [[right, horizontal[at + w]], [down, vertical[at + 1]]]) {
      if (net && adjacent && net !== adjacent) {
        flag(authored.has(net) && authored.has(adjacent) ? 'authoredSpacing' : 'spacing', at, net, adjacent);
      }
    }
    if (!down && !right) continue;
    const left = horizontal[at - 1];
    const up = vertical[at - w];
    const hNet = right || left;
    const vNet = down || up;
    if (!hNet || !vNet || hNet === vNet) continue;
    if (left === right && up === down && !actualDots.has(at) && !terminals.has(at)) result.crossings++;
    else flag('cornerCrossings', at, hNet, vNet);
  }
  return {
    ...result,
    tracks: { horizontal: rows.size, vertical: columns.size },
    channelTracks: Object.fromEntries(bands.map(({ block, xTracks, yTracks }) => [block.id,
      { horizontal: yTracks.size, vertical: xTracks.size }])),
    examples,
  };
}

export function checkDesignRules(netlist) {
  const result = audit(netlist);
  const required = ['overlaps', 'spacing', 'bodyIntrusions', 'dangling', 'missingDots', 'strayDots', 'endpointContacts', 'cornerCrossings'];
  assert.deepEqual(Object.fromEntries(required.map(rule => [rule, result[rule]])),
    Object.fromEntries(required.map(rule => [rule, 0])), JSON.stringify(result.examples));
  return result;
}
