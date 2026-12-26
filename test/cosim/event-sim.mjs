// Inertial events. Commit every output due at a timestamp before evaluating fanout.
const gates = {
  INV: (a) => !a,
  NAND2: (a, b) => !(a && b),
  NAND3: (a, b, c) => !(a && b && c),
  NAND4: (a, b, c, d) => !(a && b && c && d),
  NOR2: (a, b) => !(a || b),
  NOR3: (a, b, c) => !(a || b || c),
  NOR4: (a, b, c, d) => !(a || b || c || d),
  AOI21: (a, b, c) => !(a && b || c),
  AOI22: (a, b, c, d) => !(a && b || c && d),
  OAI21: (a, b, c) => !((a || b) && c),
  OAI22: (a, b, c, d) => !((a || b) && (c || d)),
};

export class EventSim {
  constructor(topology, delays, change) {
    const { netlist, names } = topology;
    this.netlist = netlist;
    this.delays = delays;
    this.change = change;
    this.val = new Uint8Array(netlist.nNets);
    this.val[1] = 1;
    this.time = 0;
    this.pending = 0;
    this.buckets = [[], [], [], []];
    this.due = new Float64Array(netlist.nGates);
    this.inputs = Array.from({ length: 4 }, () => new Int32Array(netlist.nGates));
    this.truth = new Uint16Array(netlist.nGates);
    this.dirty = new Int32Array(netlist.nGates);
    this.marked = new Uint8Array(netlist.nGates);
    this.dirtyCount = 0;
    this.frozen = new Uint8Array(netlist.nNets);
    for (let g = 0; g < netlist.nGates; g++) {
      const fn = gates[names[netlist.gType[g]]];
      if (!fn) throw new Error('unknown gate type ' + netlist.gType[g]);
      const start = netlist.gInStart[g];
      for (let i = start; i < netlist.gInStart[g + 1]; i++) this.inputs[i - start][g] = netlist.gIn[i];
      for (let i = 0; i < 16; i++) {
        this.truth[g] |= Number(fn(i & 1, i & 2, i & 4, i & 8)) << i;
      }
    }
  }

  set(net, value) {
    if (net < 2 || this.val[net] === value) return;
    this.val[net] = value;
    const { fo, foStart } = this.netlist;
    for (let i = foStart[net]; i < foStart[net + 1]; i++) {
      const gate = fo[i];
      if (!this.marked[gate]) {
        this.marked[gate] = 1;
        this.dirty[this.dirtyCount++] = gate;
      }
    }
    this.change(net, value);
  }

  evaluate(gate) {
    const net = this.netlist.gOut[gate];
    if (this.frozen[net]) return;
    const [a, b, c, d] = this.inputs;
    const v = this.val;
    const row = v[a[gate]] | (v[b[gate]] << 1) | (v[c[gate]] << 2) | (v[d[gate]] << 3);
    const desired = (this.truth[gate] >> row) & 1;
    const pending = this.due[gate];
    if (desired === v[net]) {
      if (pending) {
        this.due[gate] = 0;
        this.pending--;
      }
    } else if (!pending) {
      const due = this.time + this.delays[gate];
      this.due[gate] = due;
      this.buckets[due & 3].push(gate);
      this.pending++;
    }
  }

  flushInputs() {
    for (let i = 0; i < this.dirtyCount; i++) {
      const gate = this.dirty[i];
      this.marked[gate] = 0;
      this.evaluate(gate);
    }
    this.dirtyCount = 0;
  }

  step() {
    this.time++;
    const due = this.buckets[this.time & 3];
    for (const gate of due) {
      if (this.due[gate] !== this.time) continue;
      this.due[gate] = 0;
      this.pending--;
      const net = this.netlist.gOut[gate];
      this.set(net, this.val[net] ^ 1);
    }
    due.length = 0;
  }
}
