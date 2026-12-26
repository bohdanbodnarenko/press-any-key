// LEAD'S DRAFT (reference for the ENGINE team; not bundled into the page).
// A small structural hardware description. A Cell is a template: gates, named nets, ports and
// instances of other cells. `flatten(top)` turns the hierarchy into the flat netlist.
import { INV, NAND2, NAND3, NAND4, NOR2, NOR3, NOR4, AOI21, AOI22, OAI21, OAI22, GATE_NIN } from './gates.js';

export class Cell {
  constructor(name) {
    this.name = name;
    this.netNames = ['0', '1']; // local nets 0 and 1 are the constants
    this.netIndex = new Map([['0', 0], ['1', 1]]);
    this.ports = []; // { name, net }
    this.portIndex = new Map();
    this.gates = []; // { type, ins, out, x, y, rot }
    this.insts = []; // { cell, name, bind: Int32Array, x, y }
    this.latches = []; // { name, q, qb }
    this._anon = 0;
  }
  net(name) {
    let id = this.netIndex.get(name);
    if (id === undefined) {
      id = this.netNames.length;
      this.netNames.push(name);
      this.netIndex.set(name, id);
    }
    return id;
  }
  fresh(prefix) { return this.net((prefix || 'n') + '$' + this._anon++); }
  bus(name, n) { const a = []; for (let i = 0; i < n; i++) a.push(this.net(name + '[' + i + ']')); return a; }
  port(name) {
    const net = this.net(name);
    if (!this.portIndex.has(name)) { this.portIndex.set(name, this.ports.length); this.ports.push({ name, net }); }
    return net;
  }
  portBus(name, n) { const a = []; for (let i = 0; i < n; i++) a.push(this.port(name + '[' + i + ']')); return a; }
  gate(type, ins, out, place) {
    if (ins.length !== GATE_NIN[type]) throw new Error(this.name + ': wrong input count for gate type ' + type);
    for (const i of ins) if (i === undefined) throw new Error(this.name + ': undefined input net');
    if (out === undefined) out = this.fresh('g');
    const p = place || {};
    this.gates.push({ type, ins: ins.slice(), out, x: p.x || 0, y: p.y || 0, rot: p.rot || 0 });
    return out;
  }
  inst(cell, name, binds, place) {
    const bind = new Int32Array(cell.ports.length).fill(-1);
    for (const key of Object.keys(binds)) {
      const v = binds[key];
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) {
          const pi = cell.portIndex.get(key + '[' + i + ']');
          if (pi === undefined) throw new Error(this.name + '/' + name + ': no port ' + key + '[' + i + '] on ' + cell.name);
          bind[pi] = v[i];
        }
      } else {
        const pi = cell.portIndex.get(key);
        if (pi === undefined) throw new Error(this.name + '/' + name + ': no port ' + key + ' on ' + cell.name);
        bind[pi] = v;
      }
    }
    for (let i = 0; i < bind.length; i++) if (!(bind[i] >= 0)) throw new Error(this.name + '/' + name + ': port ' + cell.ports[i].name + ' of ' + cell.name + ' is not bound');
    const p = place || {};
    const rec = { cell, name, bind, x: p.x || 0, y: p.y || 0 };
    this.insts.push(rec);
    return rec;
  }
  latchState(name, q, qb) { this.latches.push({ name, q, qb }); }
  INV(a, out, pl) { return this.gate(INV, [a], out, pl); }
  NAND(ins, out, pl) {
    const t = ins.length === 2 ? NAND2 : ins.length === 3 ? NAND3 : ins.length === 4 ? NAND4 : -1;
    if (t < 0) throw new Error('NAND arity ' + ins.length);
    return this.gate(t, ins, out, pl);
  }
  NOR(ins, out, pl) {
    const t = ins.length === 2 ? NOR2 : ins.length === 3 ? NOR3 : ins.length === 4 ? NOR4 : -1;
    if (t < 0) throw new Error('NOR arity ' + ins.length);
    return this.gate(t, ins, out, pl);
  }
  AOI21(a, b, c, out, pl) { return this.gate(AOI21, [a, b, c], out, pl); }
  AOI22(a, b, c, d, out, pl) { return this.gate(AOI22, [a, b, c, d], out, pl); }
  OAI21(a, b, c, out, pl) { return this.gate(OAI21, [a, b, c], out, pl); }
  OAI22(a, b, c, d, out, pl) { return this.gate(OAI22, [a, b, c, d], out, pl); }
  AND(ins, out) { return this.INV(this.NAND(ins), out); }
  OR(ins, out) { return this.INV(this.NOR(ins), out); }
  XOR(a, b, out) { return this.AOI21(a, b, this.NOR([a, b]), out); } // NOT(a.b + NOT(a+b))
  MUX(s, sn, x, y, out) { return this.INV(this.AOI22(s, x, sn, y), out); } // s ? x : y
}

export function flatten(top) {
  let nNets = 2;
  const gType = [], gOut = [], gInStart = [0], gIn = [];
  const latchQ = [], latchQb = [];
  const owner = [null, null], ownerLocal = [0, 1];
  function emit(cell, name, parent, bind, parentMap) {
    const n = cell.netNames.length;
    const map = new Int32Array(n).fill(-1);
    map[0] = 0; map[1] = 1;
    const rec = { cell, name, parent, map, subs: [], gate0: gType.length };
    if (bind) for (let i = 0; i < cell.ports.length; i++) map[cell.ports[i].net] = parentMap[bind[i]];
    for (let i = 2; i < n; i++) if (map[i] < 0) { map[i] = nNets++; owner.push(rec); ownerLocal.push(i); }
    for (const g of cell.gates) {
      gType.push(g.type); gOut.push(map[g.out]);
      for (const i of g.ins) gIn.push(map[i]);
      gInStart.push(gIn.length);
    }
    for (const l of cell.latches) { latchQ.push(map[l.q]); latchQb.push(map[l.qb]); }
    for (const s of cell.insts) rec.subs.push(emit(s.cell, s.name, rec, s.bind, map));
    return rec;
  }
  const root = emit(top, top.name, null, null, null);
  const nGates = gType.length;
  const nl = {
    nNets, nGates, gType: Uint8Array.from(gType), gOut: Int32Array.from(gOut),
    gInStart: Int32Array.from(gInStart), gIn: Int32Array.from(gIn),
    latchQ: Int32Array.from(latchQ), latchQb: Int32Array.from(latchQb), root,
  };
  function nameOf(id) {
    if (id < 2) return String(id);
    const rec = owner[id], parts = [];
    for (let r = rec; r && r.parent; r = r.parent) parts.push(r.name);
    const p = parts.reverse().join('.');
    return (p ? p + '.' : '') + rec.cell.netNames[ownerLocal[id]];
  }
  nl.netName = nameOf;
  const driver = new Int32Array(nNets).fill(-1);
  for (let g = 0; g < nGates; g++) {
    const o = nl.gOut[g];
    if (o < 2) throw new Error('a gate drives a constant net');
    if (driver[o] >= 0) throw new Error('net driven twice: ' + nameOf(o));
    driver[o] = g;
  }
  nl.driver = driver;
  const cnt = new Int32Array(nNets + 1);
  for (let i = 0; i < nl.gIn.length; i++) cnt[nl.gIn[i] + 1]++;
  for (let i = 0; i < nNets; i++) cnt[i + 1] += cnt[i];
  const fo = new Int32Array(nl.gIn.length), fill = cnt.slice(0, nNets);
  for (let g = 0; g < nGates; g++) for (let k = nl.gInStart[g]; k < nl.gInStart[g + 1]; k++) fo[fill[nl.gIn[k]]++] = g;
  nl.foStart = cnt; nl.fo = fo;
  nl.find = function (path) {
    const parts = path.split('.');
    let rec = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const sub = rec.subs.find((s) => s.name === parts[i]);
      if (!sub) throw new Error('no instance ' + parts[i] + ' in ' + path);
      rec = sub;
    }
    const local = rec.cell.netIndex.get(parts[parts.length - 1]);
    if (local === undefined) throw new Error('no net ' + path);
    return rec.map[local];
  };
  return nl;
}
