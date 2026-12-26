import { GATE_LIBRARY } from './hdl.js';

export class GateSim {
  constructor(netlist, { history = 24, measure = false, pruneClosed = true } = {}) {
    this.netlist = netlist;
    this.val = new Uint8Array(netlist.nNets);
    this.val[1] = 1;
    this.time = 0;
    this.due = new Int32Array(netlist.nGates);
    this.queued = new Uint8Array(netlist.nGates);
    this.pending = 0;
    this.changedNets = new Int32Array(netlist.nGates);
    this.changedCount = 0;
    this.onChange = null;
    this.frozen = false;
    this.evaluations = 0;
    this.gateEvaluations = measure ? new Uint32Array(netlist.nGates) : null;
    this.storage = new Uint8Array(netlist.nNets);

    const { gType, gIn, gInStart, nGates, latches = [] } = netlist;
    this.truth = new Uint16Array(nGates);
    this.input0 = new Int32Array(nGates);
    this.input1 = new Int32Array(nGates);
    this.input2 = new Int32Array(nGates);
    this.input3 = new Int32Array(nGates);
    for (let gate = 0; gate < nGates; gate++) {
      this.truth[gate] = GATE_LIBRARY[gType[gate]].truth;
      const start = gInStart[gate];
      const count = gInStart[gate + 1] - start;
      this.input0[gate] = gIn[start];
      if (count > 1) this.input1[gate] = gIn[start + 1];
      if (count > 2) this.input2[gate] = gIn[start + 2];
      if (count > 3) this.input3[gate] = gIn[start + 3];
    }
    for (const { q, nq } of latches) {
      this.val[nq] = 1;
      this.storage[q] = 1;
      this.storage[nq] = 1;
    }
    this.buildFanout(pruneClosed);
    this.historyDepth = history;
    if (history) {
      this.historyTimes = new Float64Array(netlist.nNets * history);
      this.historyValues = new Uint8Array(netlist.nNets * history);
      this.historyHeads = new Uint32Array(netlist.nNets);
      this.historySizes = new Uint32Array(netlist.nNets);
      this.historyInitial = this.val.slice();
    }
    // Establish the closed-latch reset state before combinational startup
    // transients can reach either side of a cross-coupled pair.
    this.rescheduleAll();
    if (latches.length) {
      this.frozen = true;
      this.settle();
      this.frozen = false;
      this.time = 0;
      this.clearHistory();
      this.rescheduleAll();
    }
  }

  buildFanout(pruneClosed) {
    const { fo, foStart, driver, nNets, latches = [] } = this.netlist;
    this.enableGroups = [];
    this.groups = [];
    this.dataFans = [];
    if (!pruneClosed || !latches.length) {
      this.fo = fo;
      this.foStart = foStart;
      return;
    }
    const nGates = this.netlist.nGates;
    const data = new Int32Array(nGates).fill(-1);
    const firstGuard = new Int32Array(nGates).fill(-1);
    const secondGuard = new Int32Array(nGates).fill(-1);
    const groups = new Map();
    for (const latch of latches) {
      const { enables: [first, second = 1], d, nd, set, reset } = latch;
      const key = first * nNets + second;
      let group = groups.get(key);
      if (!group) {
        group = { first, second, active: false, inputs: [] };
        groups.set(key, group);
        this.groups.push(group);
        (this.enableGroups[first] ??= []).push(group);
        if (second !== 1) (this.enableGroups[second] ??= []).push(group);
      }
      for (const [input, out] of [[d, set], [nd, reset]]) {
        const gate = driver[out];
        data[gate] = input;
        firstGuard[gate] = first;
        secondGuard[gate] = second;
        group.inputs.push(input, gate);
        this.dataFans[input] ??= new Set();
      }
    }
    this.fo = new Int32Array(fo.length);
    this.foStart = new Int32Array(nNets + 1);
    let cursor = 0;
    for (let net = 0; net < nNets; net++) {
      for (let i = foStart[net]; i < foStart[net + 1]; i++) {
        const gate = fo[i];
        if (data[gate] !== net && firstGuard[gate] !== net && secondGuard[gate] !== net) {
          this.fo[cursor++] = gate;
        }
      }
      this.foStart[net + 1] = cursor;
    }
    this.rebuildActive();
  }

  rebuildActive() {
    for (const fans of this.dataFans) fans?.clear();
    for (const group of this.groups) {
      group.active = false;
      this.activateGroup(group, false);
    }
  }

  activateGroup(group, schedule) {
    const active = Boolean(this.val[group.first] & this.val[group.second]);
    if (group.active === active) return;
    group.active = active;
    const { inputs } = group;
    for (let i = 0; i < inputs.length; i += 2) {
      const input = inputs[i];
      const fan = this.dataFans[input];
      const gate = inputs[i + 1];
      if (active) fan.add(gate);
      else fan.delete(gate);
      // A low data input holds its NAND output high even on a guard edge.
      // Keep a pending correction if the old output has yet to reach one.
      const forced = !this.val[input] && this.val[this.netlist.gOut[gate]];
      if (schedule && !forced && !this.queued[gate]) {
        this.queued[gate] = 1;
        this.due[this.pending++] = gate;
      }
    }
  }

  updateEnable(net) {
    const groups = this.enableGroups[net];
    if (!groups) return;
    for (const group of groups) this.activateGroup(group, true);
  }

  rescheduleAll() {
    for (let gate = 0; gate < this.due.length; gate++) this.due[gate] = gate;
    this.queued.fill(1);
    this.pending = this.due.length;
  }

  set(net, value) {
    if (net === 0 || net === 1) return;
    if (net < 0 || net >= this.val.length) throw new RangeError(`Unknown net ${net}`);
    value = value ? 1 : 0;
    if (this.val[net] === value) return;
    this.val[net] = value;
    this.updateEnable(net);
    if (this.historyDepth) this.record(net, value);
    if (this.onChange) this.onChange(net, value);
    this.scheduleFanout(net);
  }

  scheduleFanout(net) {
    const { fo, foStart } = this;
    const { queued, due } = this;
    let pending = this.pending;
    const end = foStart[net + 1];
    for (let i = foStart[net]; i < end; i++) {
      const gate = fo[i];
      if (queued[gate] === 0) {
        queued[gate] = 1;
        due[pending++] = gate;
      }
    }
    // A NAND whose enable is zero has the same output for either data bit.
    // Enable changes travel on the unconditional edge and are never skipped.
    const enabled = this.dataFans[net];
    if (enabled?.size) {
      for (const gate of enabled) {
        if (queued[gate] === 0) {
          queued[gate] = 1;
          due[pending++] = gate;
        }
      }
    }
    this.pending = pending;
  }

  step() {
    this.time++;
    const count = this.pending;
    this.pending = 0;
    this.evaluations += count;
    const { due, queued, val, truth, input0, input1, input2, input3, changedNets, frozen, storage, gateEvaluations } = this;
    const { gOut } = this.netlist;
    // Sample all inputs before committing any output in this unit of time.
    let changed = 0;
    for (let i = 0; i < count; i++) {
      const gate = due[i];
      queued[gate] = 0;
      const input = val[input0[gate]] | (val[input1[gate]] << 1)
        | (val[input2[gate]] << 2) | (val[input3[gate]] << 3);
      const net = gOut[gate];
      if (gateEvaluations) gateEvaluations[gate]++;
      if (frozen && storage[net]) continue;
      if (((truth[gate] >> input) & 1) !== val[net]) changedNets[changed++] = net;
    }
    this.changedCount = changed;
    for (let i = 0; i < changed; i++) {
      const net = changedNets[i];
      const value = val[net] ^ 1;
      val[net] = value;
      if (this.historyDepth) this.record(net, value);
      if (this.onChange) this.onChange(net, value);
    }
    for (let i = 0; i < changed; i++) {
      const net = changedNets[i];
      this.updateEnable(net);
    }
    for (let i = 0; i < changed; i++) this.scheduleFanout(changedNets[i]);
    return changed;
  }

  settle(max = 4096) {
    let elapsed = 0;
    while (this.pending && elapsed < max) {
      this.step();
      elapsed++;
    }
    if (this.pending) throw new Error(`Gate network did not settle within ${max} delays`);
    return elapsed;
  }

  record(net, value) {
    const head = this.historyHeads[net];
    const depth = this.historyDepth;
    const slot = net * depth + head;
    this.historyTimes[slot] = this.time;
    this.historyValues[slot] = value;
    this.historyHeads[net] = (head + 1) % depth;
    if (this.historySizes[net] < depth) this.historySizes[net]++;
  }

  clearHistory() {
    if (!this.historyDepth) return;
    this.historyHeads.fill(0);
    this.historySizes.fill(0);
    this.historyInitial.set(this.val);
    this.historyStart = this.time;
  }

  history(net) {
    const events = [];
    if (this.historyDepth) {
      const size = this.historySizes[net];
      const depth = this.historyDepth;
      const start = (this.historyHeads[net] + depth - size) % depth;
      if (size < depth) {
        events.push({ time: this.historyStart ?? 0, value: this.historyInitial[net] });
      }
      for (let index = 0; index < size; index++) {
        const slot = net * depth + (start + index) % depth;
        events.push({ time: this.historyTimes[slot], value: this.historyValues[slot] });
      }
    }
    return { net, name: this.netlist.netName(net), value: this.val[net], time: this.time, events };
  }
}
