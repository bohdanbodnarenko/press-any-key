import { GATE_DEFS, GATE_TT, dual } from './gates.js';
import { boardRoutes } from './machine/routing.js';

export const GATE_LIBRARY = GATE_DEFS.map(({ name, nIn, pd }, id) => ({
  id, name, arity: nIn, pullDown: pd, pullUp: dual(pd), truth: GATE_TT[id],
}));

export const GATE_TYPE = Object.fromEntries(GATE_LIBRARY.map(gate => [gate.name, gate.id]));
const PORT_OFFSETS = [[], [0], [-1, 1], [-1, 0, 1], [-2, -1, 0, 1]];

// The routed processor uses spaced terminals and puts the fourth input at
// the top of its body. The pixel stencil uses the original offsets.
export function gatePort(x, y, rotation, index, arity, grid = false) {
  let dx = index === arity ? 2 : -2;
  let dy = index === arity ? 0 : PORT_OFFSETS[arity][index];
  if (grid && index < arity && arity > 1) {
    dy = arity === 2 ? 4 * index - 2 : 2 * index - 2;
    if (arity === 4 && index === 3) [dx, dy] = [0, -2];
  }
  for (let turn = 0; turn < (rotation & 3); turn++) [dx, dy] = [-dy, dx];
  return [x + 2 + dx, y + 2 + dy];
}

export class HDL {
  constructor(id = 'machine', x = 0, y = 0, w = 0, h = 0, geometry = true) {
    this.geometry = geometry;
    this.blocks = { id, labelKey: id, x, y, w, h, level: 0, children: [], gateStart: 0 };
    this.blockNow = this.blocks;
    this.gates = [];
    this.names = ['0', '1'];
    this.drivers = [-1, -1];
    this.pins = {};
    this.arrays = [];
    this.latches = [];
    this.pinPorts = [];
    this.tracePaths = new Map();
    this.spines = new Map();
  }

  spine(net, track) { this.spines.set(net, track); }

  trace(net, ...points) {
    if (!this.geometry) return;
    if (!this.tracePaths.has(net)) this.tracePaths.set(net, []);
    this.tracePaths.get(net).push(points);
  }

  net(name) {
    const id = this.names.length;
    this.names.push(name);
    this.drivers.push(-1);
    return id;
  }

  bus(name, width) {
    return Array.from({ length: width }, (_, bit) => this.net(`${name}[${bit}]`));
  }

  pin(name, nets, position) {
    const ids = typeof nets === 'number' ? [nets] : Array.from(nets);
    this.pins[name] = Int32Array.from(ids);
    for (let bit = 0; bit < ids.length; bit++) {
      const id = ids[bit];
      if (id > 1) {
        this.names[id] ??= ids.length === 1 ? name : `${name}[${bit}]`;
      }
      if (position) {
        const { x, y, dx = 0, dy = 2 } = position;
        this.pinPorts.push([id, x + dx * bit, y + dy * bit]);
      }
    }
    return nets;
  }

  block(id, x, y, w, h, build, labelKey = id) {
    const parent = this.blockNow;
    const block = {
      id, labelKey, x, y, w, h, level: parent.level + 1, children: [], gateStart: this.gates.length,
    };
    parent.children.push(block);
    this.blockNow = block;
    const result = build();
    block.gateCount = this.gates.length - block.gateStart;
    this.blockNow = parent;
    return result;
  }

  array(id, x, y, cw, ch, rows, cols, qNet) {
    if (qNet.length !== rows * cols) throw new Error(`Wrong array shape for ${id}`);
    this.arrays.push({ id, x, y, cw, ch, rows, cols, qNet: Int32Array.from(qNet) });
  }

  gate(type, inputs, out, position) {
    const gate = GATE_LIBRARY[GATE_TYPE[type]];
    if (!gate || gate.arity !== inputs.length) throw new Error(`Invalid ${type} gate`);
    out ??= this.net();
    if (!Number.isInteger(out) || out < 2 || out >= this.drivers.length || this.drivers[out] !== -1) {
      throw new Error(`Invalid or already driven output net ${out}`);
    }
    for (const input of inputs) {
      if (!Number.isInteger(input) || input < 0 || input >= this.names.length) {
        throw new Error(`Invalid input ${input} on ${type}`);
      }
    }
    const [x, y, rot = 0] = position ?? [this.blockNow.x + 4, this.blockNow.y + 4];
    this.drivers[out] = this.gates.length;
    this.gates.push({ type: gate.id, inputs, out, x, y, rot });
    return out;
  }

  build() {
    const nNets = this.names.length;
    const nGates = this.gates.length;
    const gType = new Uint8Array(nGates);
    const gOut = new Int32Array(nGates);
    const gInStart = new Int32Array(nGates + 1);
    const gIn = new Int32Array(this.gates.reduce((sum, gate) => sum + gate.inputs.length, 0));
    const gX = new Float32Array(nGates);
    const gY = new Float32Array(nGates);
    const gRot = new Uint8Array(nGates);
    const foStart = new Int32Array(nNets + 1);
    let nextInput = 0;
    for (let id = 0; id < nGates; id++) {
      const { type, inputs, out, x, y, rot } = this.gates[id];
      gType[id] = type;
      gOut[id] = out;
      gInStart[id] = nextInput;
      gX[id] = x;
      gY[id] = y;
      gRot[id] = rot;
      for (const input of inputs) {
        gIn[nextInput++] = input;
        foStart[input + 1]++;
      }
    }
    gInStart[nGates] = nextInput;
    for (let id = 1; id <= nNets; id++) foStart[id] += foStart[id - 1];
    const fo = new Int32Array(nextInput);
    const cursor = foStart.slice();
    for (let id = 0; id < nGates; id++) {
      for (const input of this.gates[id].inputs) fo[cursor[input]++] = id;
    }
    this.blocks.gateCount = nGates;
    const names = this.names;
    const gateBlock = new Int32Array(nGates);
    const blockList = [];
    function indexBlock(block) {
      const id = blockList.push(block) - 1;
      gateBlock.fill(id, block.gateStart, block.gateStart + block.gateCount);
      for (const child of block.children) indexBlock(child);
    }
    indexBlock(this.blocks);
    const driver = Int32Array.from(this.drivers);
    const netName = id => {
      if (names[id]) return names[id];
      const gate = driver[id];
      return gate >= 0 ? `${blockList[gateBlock[gate]].id}.${GATE_LIBRARY[gType[gate]].name}@(${gX[gate]},${gY[gate]})`
        : `wire ${id}`;
    };
    const geometry = this.geometry
      ? this.routeBoard ? boardRoutes(this, gatePort) : route(this.gates, this.pinPorts, this.tracePaths, this.spines)
      : { segNet: new Int32Array(), segs: new Float32Array(), dots: new Float32Array(), dotNet: new Int32Array() };
    return {
      nNets, nGates, gType, gOut, gInStart, gIn, gX, gY, gRot, foStart, fo,
      ...geometry,
      pinPorts: this.pinPorts, routedNets: Int32Array.from(this.tracePaths.keys()),
      pins: this.pins, netName,
      blocks: this.blocks, gateBlock, blockList, arrays: this.arrays, latches: this.latches,
      driver,
    };
  }
}

function route(gates, pins, traces, spines) {
  const endpoints = new Map();
  function port(net, point) {
    if (net < 2) return;
    if (!endpoints.has(net)) endpoints.set(net, []);
    endpoints.get(net).push(point);
  }
  for (const gate of gates) {
    const { x, y, rot, inputs, out } = gate;
    port(out, gatePort(x, y, rot, inputs.length, inputs.length));
    inputs.forEach((net, index) => port(net, gatePort(x, y, rot, index, inputs.length)));
  }
  for (const [net, x, y] of pins) port(net, [x, y]);

  // Reserve shared corridor rails as integer intervals. Local terminal
  // stubs may join a rail at any position, with a dot at each branch.
  const horizontal = new Map();
  const vertical = new Map();
  const reserve = (tracks, track, lo, hi, net) => {
    if (!tracks.has(track)) tracks.set(track, []);
    tracks.get(track).push([Math.min(lo, hi), Math.max(lo, hi), net]);
  };
  const bodyRows = new Map();
  const bodyCols = new Map();
  for (const gate of gates) {
    for (let inset = 1; inset < 4; inset++) {
      reserve(bodyRows, gate.y + inset, gate.x + 1, gate.x + 3, -1);
      reserve(bodyCols, gate.x + inset, gate.y + 1, gate.y + 3, -1);
    }
  }
  for (const rows of [bodyRows, bodyCols]) {
    for (const blocks of rows.values()) blocks.sort(([a], [b]) => a - b);
  }
  const throughBody = (rows, track, lo, hi) => {
    const blocks = rows.get(track);
    if (!blocks) return false;
    let left = 0;
    let right = blocks.length;
    while (left < right) {
      const index = (left + right) >>> 1;
      if (blocks[index][1] < lo) left = index + 1;
      else right = index;
    }
    return left < blocks.length && blocks[left][0] <= hi;
  };
  const canDraw = (x, y, nx, ny) => x === nx
    ? !throughBody(bodyCols, x, Math.min(y, ny), Math.max(y, ny))
    : y === ny && !throughBody(bodyRows, y, Math.min(x, nx), Math.max(x, nx));
  const free = (tracks, track, lo, hi, net) => {
    const bodies = tracks === horizontal ? bodyRows : bodyCols;
    if (throughBody(bodies, track, lo, hi)) return false;
    const intervals = tracks.get(track);
    return !intervals || intervals.every(([from, to, owner]) => owner === net || hi < from || lo > to);
  };
  const contact = new Map();
  const keyAt = (x, y) => y * 0x100000 + x;
  for (const [net, points] of endpoints) {
    for (const [x, y] of points) contact.set(keyAt(x, y), net);
  }
  const clear = (x, y, net) => {
    const at = contact.get(keyAt(x, y));
    return at === undefined || at === net;
  };
  const bestTrack = (position, radius, allowed) => {
    for (let distance = 0; distance <= radius; distance++) {
      if (allowed(position + distance)) return position + distance;
      if (position >= distance && allowed(position - distance)) return position - distance;
    }
    return position;
  };
  const firstFree = (tracks, position, lo, hi, net, radius) =>
    bestTrack(position, radius, track => free(tracks, track, lo, hi, net));

  const segNet = [];
  const segs = [];
  const orderedNets = [...endpoints];
  orderedNets.sort(([a, ap], [b, bp]) => Number(traces.has(b)) - Number(traces.has(a))
    || Number(spines.has(b)) - Number(spines.has(a)) || bp.length - ap.length);
  for (const [net, points] of orderedNets) {
    const rows = new Map();
    const tracks = new Map();
    const segment = (x1, y1, x2, y2) => {
      if (x1 === x2 && y1 === y2) return;
      segNet.push(net);
      segs.push(x1, y1, x2, y2);
      if (x1 === x2) reserve(vertical, x1, y1, y2, net);
      else reserve(horizontal, y1, x1, x2, net);
      contact.set(keyAt(x1, y1), net);
      contact.set(keyAt(x2, y2), net);
    };
    if (traces.has(net)) {
      for (const path of traces.get(net)) {
        for (let i = 1; i < path.length; i++) segment(...path[i - 1], ...path[i]);
      }
    } else if (points.length === 2 && Math.abs(points[0][0] - points[1][0]) <= 22
        && Math.abs(points[0][1] - points[1][1]) <= 20) {
      const [[x1, y1], [x2, y2]] = points;
      const columnFits = x => clear(x, y1, net) && clear(x, y2, net)
        && free(vertical, x, Math.min(y1, y2), Math.max(y1, y2), net)
        && free(horizontal, y1, Math.min(x, x1), Math.max(x, x1), net)
        && free(horizontal, y2, Math.min(x, x2), Math.max(x, x2), net);
      const x = bestTrack(Math.floor((x1 + x2) / 2), 6, columnFits);
      if (columnFits(x)) {
        segment(x1, y1, x, y1);
        segment(x, y1, x, y2);
        segment(x, y2, x2, y2);
      } else {
        const rowFits = y => clear(x1, y, net) && clear(x2, y, net)
          && free(horizontal, y, Math.min(x1, x2), Math.max(x1, x2), net)
          && free(vertical, x1, Math.min(y, y1), Math.max(y, y1), net)
          && free(vertical, x2, Math.min(y, y2), Math.max(y, y2), net);
        const y = bestTrack(Math.floor((y1 + y2) / 2), 6, rowFits);
        segment(x1, y1, x1, y);
        segment(x1, y, x2, y);
        segment(x2, y, x2, y2);
      }
    } else {
      if (points.length <= 1) continue;
      const groups = new Map();
      const xs = [];
      let top = Infinity;
      let bottom = -Infinity;
      for (const [x, y] of points) {
        const index = Math.floor(y / 6);
        if (!groups.has(index)) groups.set(index, []);
        groups.get(index).push([x, y]);
        xs.push(x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      xs.sort((a, b) => a - b);
      const spine = spines.get(net)
        ?? firstFree(vertical, xs[xs.length >> 1] + 1, top - 12, bottom + 12, net, 24);
      for (const [base, group] of groups) {
        let lo = spine;
        let hi = spine;
        for (const [x] of group) {
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
        const row = bestTrack(base * 6 + 4, 14, y =>
          clear(spine, y, net) && free(horizontal, y, lo - 3, hi + 3, net));
        if (!rows.has(row)) rows.set(row, new Set());
        for (const [x, y] of group) {
          const track = bestTrack(x, 3, candidate => clear(candidate, y, net) && clear(candidate, row, net)
            && free(vertical, candidate, Math.min(y, row), Math.max(y, row), net)
            && free(horizontal, y, Math.min(x, candidate), Math.max(x, candidate), net));
          segment(x, y, track, y);
          rows.get(row).add(track);
          if (!tracks.has(track)) tracks.set(track, new Map());
          const branches = tracks.get(track);
          if (!branches.has(row)) branches.set(row, new Set([row]));
          branches.get(row).add(y);
        }
      }
      const ys = [...rows.keys()].sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++) segment(spine, ys[i - 1], spine, ys[i]);
      for (const y of ys) {
        const row = [...rows.get(y), spine].sort((a, b) => a - b);
        for (let i = 1; i < row.length; i++) segment(row[i - 1], y, row[i], y);
      }
      for (const [x, branches] of tracks) {
        for (const branch of branches.values()) {
          const pointsOnTrack = [...branch].sort((a, b) => a - b);
          for (let i = 1; i < pointsOnTrack.length; i++) {
            segment(x, pointsOnTrack[i - 1], x, pointsOnTrack[i]);
          }
        }
      }
    }
  }
  return separateContacts(segNet, segs, endpoints, traces, keyAt, canDraw);
}

// Isolate automatic bends from foreign terminals and junctions. Gate ports
// and the prescribed pixel wiring are fixed. Only automatic wire bends move.
function separateContacts(netIds, coordinates, endpoints, traces, keyAt, canDraw) {
  const reserved = new Map();
  const byNet = new Map();
  const occupied = (x, y, net) => {
    const owner = reserved.get(keyAt(x, y));
    return owner !== undefined && owner !== net;
  };
  const hold = (x, y, net) => reserved.set(keyAt(x, y), net);
  for (const [net, ports] of endpoints) for (const [x, y] of ports) hold(x, y, net);
  for (let i = 0; i < netIds.length; i++) {
    const net = netIds[i];
    if (!traces.has(net)) continue;
    const at = i * 4;
    hold(coordinates[at], coordinates[at + 1], net);
    hold(coordinates[at + 2], coordinates[at + 3], net);
  }

  function assign(net, x, y) {
    let map = byNet.get(net);
    if (!map) byNet.set(net, map = new Map());
    const base = keyAt(x, y);
    if (map.has(base)) return map.get(base);
    let point = [x, y];
    if (!traces.has(net) && (occupied(x, y, net) || !canDraw(x, y, x, y))) {
      for (let radius = 1; ; radius++) {
        const candidates = [[x + radius, y], [x, y + radius], [x - radius, y], [x, y - radius]];
        const open = candidates.find(([cx, cy]) => cx >= 0 && cy >= 0 && !reserved.has(keyAt(cx, cy)) && canDraw(cx, cy, cx, cy));
        if (open) {
          point = open;
          break;
        }
      }
    }
    map.set(base, point);
    hold(...point, net);
    return point;
  }
  // Reserve terminal coordinates up front. Make a single relocation per
  // logical automatic contact, even when it has three or four branches.
  for (let i = 0; i < netIds.length; i++) {
    const at = 4 * i;
    const net = netIds[i];
    assign(net, coordinates[at], coordinates[at + 1]);
    assign(net, coordinates[at + 2], coordinates[at + 3]);
  }

  const segNet = [];
  const segs = [];
  const dots = [];
  const dotNet = [];
  let activeNet = -1;
  let degree = new Map();
  function netDots() {
    for (const [x, y, count] of degree.values()) {
      if (count < 3) continue;
      dots.push(x, y);
      dotNet.push(activeNet);
    }
    degree = new Map();
  }
  function segment(x, y, nx, ny) {
    if (x === nx && y === ny) return;
    segNet.push(activeNet);
    segs.push(x, y, nx, ny);
    for (const [px, py] of [[x, y], [nx, ny]]) {
      const key = keyAt(px, py);
      const node = degree.get(key);
      if (node) node[2]++;
      else degree.set(key, [px, py, 1]);
    }
  }
  for (let i = 0; i < netIds.length; i++) {
    const net = netIds[i];
    if (net !== activeNet) {
      netDots();
      activeNet = net;
    }
    const at = i * 4;
    const map = byNet.get(net);
    const [x, y] = map.get(keyAt(coordinates[at], coordinates[at + 1]));
    const [nx, ny] = map.get(keyAt(coordinates[at + 2], coordinates[at + 3]));
    if (traces.has(net) || canDraw(x, y, nx, ny)) {
      segment(x, y, nx, ny);
      continue;
    }

    // The terminal bodies are small. Prefer a short dogleg into the
    // nearest open row or column before using a direct schematic lead.
    let routed = false;
    const middleX = (x + nx) >> 1;
    const middleY = (y + ny) >> 1;
    for (let delta = 0; delta <= 12 && !routed; delta++) {
      for (const shift of delta ? [delta, -delta] : [0]) {
        const tx = middleX + shift;
        if (tx >= 0 && !occupied(tx, y, net) && !occupied(tx, ny, net)
          && canDraw(x, y, tx, y) && canDraw(tx, y, tx, ny) && canDraw(tx, ny, nx, ny)) {
          hold(tx, y, net);
          hold(tx, ny, net);
          segment(x, y, tx, y);
          segment(tx, y, tx, ny);
          segment(tx, ny, nx, ny);
          routed = true;
          break;
        }
        const ty = middleY + shift;
        if (ty >= 0 && !occupied(x, ty, net) && !occupied(nx, ty, net)
          && canDraw(x, y, x, ty) && canDraw(x, ty, nx, ty) && canDraw(nx, ty, nx, ny)) {
          hold(x, ty, net);
          hold(nx, ty, net);
          segment(x, y, x, ty);
          segment(x, ty, nx, ty);
          segment(nx, ty, nx, ny);
          routed = true;
          break;
        }
      }
    }
    if (!routed) {
      const points = openRoute(x, y, nx, ny,
        (px, py) => canDraw(px, py, px, py), (px, py) => !occupied(px, py, net));
      for (let index = 1; index < points.length; index++) {
        hold(...points[index], net);
        segment(...points[index - 1], ...points[index]);
      }
    }
  }
  netDots();
  return {
    segNet: Int32Array.from(segNet), segs: Float32Array.from(segs),
    dots: Float32Array.from(dots), dotNet: Int32Array.from(dotNet),
  };
}


// Rare leads near a packed gate cluster need more than two bends. Find a
// short walk around the gate bodies and retain only its right-angle turns.
function openRoute(x, y, nx, ny, clear, mayTurn) {
  const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  for (const margin of [8, 24, 64]) {
    const left = Math.max(0, Math.min(x, nx) - margin);
    const top = Math.max(0, Math.min(y, ny) - margin);
    const width = Math.max(x, nx) + margin + 1 - left;
    const height = Math.max(y, ny) + margin + 1 - top;
    const start = (y - top) * width + x - left;
    const goal = (ny - top) * width + nx - left;
    const previous = new Uint8Array(width * height * 4);
    const queue = new Int32Array(previous.length);
    for (let dir = 0; dir < 4; dir++) {
      previous[start * 4 + dir] = 5;
      queue[dir] = start * 4 + dir;
    }
    let tail = 4;
    let destination = -1;
    for (let head = 0; head < tail && destination < 0; head++) {
      const edge = queue[head];
      const point = edge >> 2;
      const arrival = edge & 3;
      const u = point % width;
      const v = (point - u) / width;
      const bend = mayTurn(u + left, v + top);
      for (let dir = 0; dir < 4; dir++) {
        if (dir !== arrival && !bend) continue;
        const [dx, dy] = directions[dir];
        const a = u + dx;
        const b = v + dy;
        if (a < 0 || a >= width || b < 0 || b >= height) continue;
        const next = b * width + a;
        const state = next * 4 + dir;
        if (previous[state] || !clear(a + left, b + top)) continue;
        previous[state] = arrival + 1;
        queue[tail++] = state;
        if (next === goal) {
          destination = state;
          break;
        }
      }
    }
    if (destination < 0) continue;
    const path = [[nx, ny]];
    let u = nx - left;
    let v = ny - top;
    let dir = destination & 3;
    while (u + v * width !== start) {
      const arrival = previous[4 * (u + v * width) + dir] - 1;
      const [dx, dy] = directions[dir];
      u -= dx;
      v -= dy;
      if (arrival !== dir && u + v * width !== start) path.push([u + left, v + top]);
      dir = arrival;
    }
    path.push([x, y]);
    return path.reverse();
  }
  throw new Error(`No routing track from (${x},${y}) to (${nx},${ny})`);
}
