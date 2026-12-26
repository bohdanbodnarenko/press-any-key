import assert from 'node:assert/strict';
import { portsOf } from './design-rules.mjs';

export function carryLayoutTest(netlist) {
  const { pins, driver, segNet, segs } = netlist;
  const carry = new Set(pins.carry.slice(1, 32));
  const wires = new Map();
  for (let i = 0; i < segNet.length; i++) {
    const net = segNet[i];
    if (!carry.has(net)) continue;
    if (!wires.has(net)) wires.set(net, []);
    wires.get(net).push(segs.subarray(i * 4, i * 4 + 4));
  }
  let longest = 0;
  for (let bit = 1; bit < 32; bit++) {
    const net = pins.carry[bit];
    const [fromX, fromY] = portsOf(netlist, driver[net]).at(-1).point;
    const nextCarryInput = driver[pins.carry[bit + 1]] - 1;
    const [toX, toY] = portsOf(netlist, nextCarryInput)[1].point;
    assert.equal(fromY, toY, `carry ${bit} has a level cross-slice rail`);
    assert.ok(fromX > toX, `carry ${bit} moves to the slice on its left`);
    let reached = toX;
    const spans = wires.get(net).filter(([, y, , ny]) => y === fromY && ny === fromY)
      .map(([x, , nx]) => [Math.min(x, nx), Math.max(x, nx)]).sort(([a], [b]) => a - b);
    for (const [lo, hi] of spans) if (lo <= reached) reached = Math.max(reached, hi);
    assert.ok(reached >= fromX, `carry ${bit} has no break on the horizontal rail`);
    longest = Math.max(longest, fromX - toX);
  }
  assert.ok(longest <= 24);
  return { adjacentCarries: 31, longestStraightLead: longest };
}
