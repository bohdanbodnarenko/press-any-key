// Where each gate terminal is, and which way its lead runs from there into the symbol.
// Entries 0..gIn.length-1 are the inputs in netlist order; then one output per gate.
import { gatePort } from '../hdl.js';
import { isWide } from './symbols.js';

const ARM = [2, 8, 1, 4]; // right, down, left, up: the direction bits of wire-geometry.js

export function gatePins(netlist) {
  const { nGates, gX, gY, gRot, gIn, gInStart, gOut, gateTerminals } = netlist;
  const inputs = gIn.length;
  const net = new Int32Array(inputs + nGates);
  const x = new Float32Array(net.length);
  const y = new Float32Array(net.length);
  const arm = new Uint8Array(net.length);
  for (let id = 0; id < nGates; id++) {
    const start = gInStart[id];
    const arity = gInStart[id + 1] - start;
    for (let k = 0; k <= arity; k++) {
      const i = k < arity ? start + k : inputs + id;
      if (gateTerminals) { x[i] = gateTerminals[id][k * 2]; y[i] = gateTerminals[id][k * 2 + 1]; }
      else [x[i], y[i]] = gatePort(gX[id], gY[id], gRot[id], k, arity);
      net[i] = k < arity ? gIn[i] : gOut[id];
      // The fourth input of a gate with wide terminals comes from above; every other one from behind.
      const turn = k === arity ? 2 : k === 3 && isWide(netlist, id) ? 1 : 0;
      arm[i] = ARM[(gRot[id] + turn) & 3];
    }
  }
  return { net, x, y, arm };
}
