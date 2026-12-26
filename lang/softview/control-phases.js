import { GATE_TT } from '../../src/gates.js';
import { HDL } from '../../src/hdl.js';
import { control, STATES, STATE_NAMES } from '../../src/machine/control.js';

function buildCircuit() {
  const hdl = new HDL('control', 0, 0, 0, 0, false);
  const ir = hdl.bus('ir', 32);
  const sa = hdl.bus('sa', 2);
  const sb = hdl.bus('sb', 2);
  const [phi1, phi2] = hdl.bus('clock', 2);
  const tk = hdl.net('tk');
  const comparison = hdl.bus('comparison', 3);
  control(hdl, 0, 0, ir, sa, sb, phi1, phi2, tk, comparison);
  const netlist = hdl.build();
  return { netlist, ir, sa, sb, phi1, phi2 };
}

const circuit = buildCircuit();
const UNKNOWN = -1;

function bitValue(value) {
  return value === UNKNOWN ? null : value;
}

// Expand the unknown inputs locally and use the same gate truth table as GateSim.
function evaluateGate(truth, inputs, start, end, values) {
  let bits = 0;
  let unknown = 0;
  for (let i = start; i < end; i++) {
    const value = values[inputs[i]];
    if (value === UNKNOWN) unknown |= 1 << (i - start);
    else bits |= value << (i - start);
  }
  const first = (truth >> bits) & 1;
  for (let mask = unknown; mask; mask = (mask - 1) & unknown) {
    if (((truth >> (bits | mask)) & 1) !== first) return UNKNOWN;
  }
  return first;
}

function sample(word, stateA, stateB, clock1, clock2) {
  const { netlist, ir, sa, sb, phi1, phi2 } = circuit;
  const { nNets, nGates, gType, gIn, gInStart, gOut, pins } = netlist;
  const values = new Int8Array(nNets).fill(UNKNOWN);
  values[0] = 0;
  values[1] = 1;
  values[phi1] = clock1;
  values[phi2] = clock2;
  sa.forEach((net, i) => { values[net] = (stateA >> i) & 1; });
  sb.forEach((net, i) => { values[net] = (stateB >> i) & 1; });
  if (word !== null) ir.forEach((net, i) => { values[net] = (word >>> i) & 1; });
  for (let gate = 0; gate < nGates; gate++) {
    values[gOut[gate]] = evaluateGate(GATE_TT[gType[gate]], gIn, gInStart[gate], gInStart[gate + 1], values);
  }
  const signals = {};
  for (const [name, wires] of Object.entries(pins)) {
    const bits = Array.from(wires, net => bitValue(values[net]));
    signals[name] = bits.length === 1 ? bits[0] : bits;
  }
  return signals;
}

function phase(name, stateA, stateB, ir, signals) {
  const asserted = [];
  for (const [signal, value] of Object.entries(signals)) {
    if (value === 1) asserted.push(signal);
    if (Array.isArray(value)) {
      value.forEach((bit, index) => { if (bit === 1) asserted.push(`${signal}[${index}]`); });
    }
  }
  return { phase: name, stateA: STATE_NAMES[stateA], stateB: STATE_NAMES[stateB], ir, signals, asserted };
}

export function controlPhases(word) {
  const cycles = [];
  let current = STATES.F;
  do {
    // IR still contains the previous word up to the fetch latch write.
    const fetching = current === STATES.F;
    const activeWord = fetching ? null : word;
    const ir = fetching ? 'previous' : 'instruction';
    const beforeWrites = sample(activeWord, current, current, 0, 1);
    const nextBits = beforeWrites['control.nextState'];
    if (cycles.length >= STATE_NAMES.length || nextBits.some(bit => bit === null)) {
      throw new Error('The control circuit did not supply a static instruction state sequence');
    }
    const next = nextBits[0] | (nextBits[1] << 1);
    cycles.push({
      state: STATE_NAMES[current],
      phases: [
        phase('phi1', current, current, ir, sample(activeWord, current, current, 1, 0)),
        phase('gap1', current, current, ir, sample(activeWord, current, current, 0, 0)),
        { ...phase('phi2', current, next, 'instruction', sample(word, current, next, 0, 1)), beforeWrites },
        phase('gap2', current, next, 'instruction', sample(word, current, next, 0, 0)),
      ],
    });
    current = next;
  } while (current !== STATES.F);
  return cycles;
}
