import { GATE_LIBRARY } from '../hdl.js';
import { STATE_NAMES } from './control.js';

const UNKNOWN = -1;

function possibilities(truth, arity, knownMask, knownValue) {
  let result = 0;
  for (let bits = 0; bits < 1 << arity; bits++) {
    if ((bits & knownMask) === knownValue) result |= 1 << ((truth >> bits) & 1);
  }
  return result;
}

// Time each phase with the controlling state bank fixed and the inactive clock
// low. Closed latches cut paths. An open latch can drive either side of its
// cross-coupled NAND pair in at most two delays after set/reset settles.
function phaseTiming(machine, phase, state) {
  const { netlist, clocks, sa, sb, external, address } = machine;
  const { nNets, nGates, gType, gIn, gOut, gInStart, latches } = netlist;
  const values = new Int8Array(nNets).fill(UNKNOWN);
  values[0] = 0;
  values[1] = 1;
  values[clocks[2 - phase]] = 0;
  const stable = phase === 1 ? sb : sa;
  values[stable[0]] = state & 1;
  values[stable[1]] = state >> 1;
  const storage = new Uint8Array(nNets);
  for (const { q, nq } of latches) {
    storage[q] = 1;
    storage[nq] = 1;
  }
  function inputPattern(gate) {
    let mask = 0;
    let bits = 0;
    for (let port = gInStart[gate]; port < gInStart[gate + 1]; port++) {
      const value = values[gIn[port]];
      if (value !== UNKNOWN) {
        const flag = 1 << (port - gInStart[gate]);
        mask |= flag;
        bits |= value * flag;
      }
    }
    return [mask, bits];
  }
  let progress = true;
  while (progress) {
    progress = false;
    for (let gate = 0; gate < nGates; gate++) {
      const out = gOut[gate];
      if (storage[out] || values[out] !== UNKNOWN) continue;
      const { truth, arity } = GATE_LIBRARY[gType[gate]];
      const [mask, bits] = inputPattern(gate);
      const result = possibilities(truth, arity, mask, bits);
      if (result !== 3) {
        values[out] = result >> 1;
        progress = true;
      }
    }
  }

  const edges = Array.from({ length: nNets }, () => []);
  const incoming = new Int32Array(nNets);
  function edge(src, dst, delay) {
    if (values[src] !== UNKNOWN || values[dst] !== UNKNOWN) return;
    edges[src].push([dst, delay]);
    incoming[dst]++;
  }
  for (let gate = 0; gate < nGates; gate++) {
    const out = gOut[gate];
    if (storage[out] || values[out] !== UNKNOWN) continue;
    for (let port = gInStart[gate]; port < gInStart[gate + 1]; port++) edge(gIn[port], out, 1);
  }
  for (const { enables, set, reset, q, nq, phase: latchPhase } of latches) {
    if (latchPhase !== phase || enables.some(enable => values[enable] === 0)) continue;
    edge(set, q, 2);
    edge(reset, q, 2);
    edge(set, nq, 2);
    edge(reset, nq, 2);
  }
  // ROM/RAM respond outside the gates. Reserve one extra unit for that boundary.
  for (const data of external) for (const addr of address.slice(2, 17)) edge(addr, data, 1);

  const queue = new Int32Array(nNets);
  const distance = new Int16Array(nNets);
  let end = 0;
  for (let net = 0; net < nNets; net++) if (incoming[net] === 0) queue[end++] = net;
  let critical = 0;
  for (let index = 0; index < end; index++) {
    const net = queue[index];
    if (distance[net] > distance[critical]) critical = net;
    for (const [next, delay] of edges[net]) {
      distance[next] = Math.max(distance[next], distance[net] + delay);
      if (--incoming[next] === 0) queue[end++] = next;
    }
  }
  if (end !== nNets) {
    const feedback = [];
    for (let net = 0; net < nNets && feedback.length < 10; net++) {
      if (incoming[net]) feedback.push(netlist.netName(net));
    }
    throw new Error(`Timing cycle in φ${phase} ${STATE_NAMES[state]}: ${feedback.join(', ')}`);
  }
  return { state: STATE_NAMES[state], phase, delays: distance[critical], critical: netlist.netName(critical) };
}

export function analyzeTiming(machine) {
  const phases = [];
  for (let phase = 1; phase <= 2; phase++) {
    for (let state = 0; state < 4; state++) phases.push(phaseTiming(machine, phase, state));
  }
  return phases;
}

export function phaseLengths(phases) {
  const first = Math.max(...phases.filter(entry => entry.phase === 1).map(entry => entry.delays));
  const second = Math.max(...phases.filter(entry => entry.phase === 2).map(entry => entry.delays));
  // Use the same bound for the following gap, during which enable paths close.
  return [first + 4, first + 4, second + 4, second + 4];
}
