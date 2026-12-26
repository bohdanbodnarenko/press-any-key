import { routingPatterns } from './patterns.js';
import { routeSignature, isPixel, unpackRoutes } from './packed-routes.js';

// Two-unit pitch gives every parallel signal a clear track. A crossing may
// share grid coordinates only when both conductors continue straight.
const STEP = 2;
const ABSENT = 0;
const BLOCKED = -1;

class OpenSet {
  constructor() {
    this.states = [];
    this.scores = [];
  }

  clear() {
    this.states.length = 0;
    this.scores.length = 0;
  }

  push(state, score) {
    const { states, scores } = this;
    let index = states.length;
    states.push(state);
    scores.push(score);
    while (index) {
      const parent = (index - 1) >> 1;
      if (scores[parent] <= score) break;
      states[index] = states[parent];
      scores[index] = scores[parent];
      index = parent;
    }
    states[index] = state;
    scores[index] = score;
  }

  pop() {
    const { states, scores } = this;
    const result = states[0];
    const state = states.pop();
    const score = scores.pop();
    if (!states.length) return result;
    let index = 0;
    for (;;) {
      const left = index * 2 + 1;
      if (left >= states.length) break;
      const child = left + 1 < states.length && scores[left + 1] < scores[left] ? left + 1 : left;
      if (scores[child] >= score) break;
      states[index] = states[child];
      scores[index] = scores[child];
      index = child;
    }
    states[index] = state;
    scores[index] = score;
    return result;
  }
}

class ChannelGrid {
  constructor(w, h) {
    this.w = 1 + Math.ceil(w / STEP);
    this.h = 1 + Math.ceil(h / STEP);
    const size = this.w * this.h;
    this.hTrack = new Int32Array(size);
    this.vTrack = new Int32Array(size);
    this.term = new Int32Array(size);
    this.tree = new Int32Array(size);
    this.roots = new Map();
    this.solid = new Uint8Array(size);
    this.used = new Set();
    this.mutable = new Map();
    this.joins = new Map();
    this.seen = new Uint32Array(size * 2);
    this.distance = new Uint32Array(size * 2);
    this.parent = new Uint8Array(size * 2);
    this.open = new OpenSet();
    this.serial = 0;
    this.delta = [1, this.w, -1, -this.w];
  }

  at(x, y) {
    if ((x & 1) || (y & 1)) throw new Error(`Uneven routing terminal (${x},${y})`);
    return (y >> 1) * this.w + (x >> 1);
  }

  xy(at) {
    const x = at % this.w;
    return [x * STEP, ((at - x) / this.w) * STEP];
  }

  keepout(x1, y1, x2, y2) {
    for (let y = Math.ceil(y1 / STEP); y <= Math.floor(y2 / STEP); y++) {
      this.solid.fill(1, y * this.w + Math.ceil(x1 / STEP), y * this.w + Math.floor(x2 / STEP) + 1);
    }
  }

  terminal(point, net) {
    const old = this.term[point];
    if (old && old !== net) throw new Error(`Two terminals at ${this.xy(point)}`);
    this.term[point] = net;
  }

  edge(point, direction) {
    const { hTrack, vTrack, w } = this;
    if (direction === 0) return hTrack[point];
    if (direction === 1) return vTrack[point];
    if (direction === 2) return hTrack[point - 1];
    return vTrack[point - w];
  }

  lay(point, direction, net, mutable = false) {
    const track = direction & 1 ? this.vTrack : this.hTrack;
    const start = direction < 2 ? point : point + this.delta[direction];
    if (!track[start]) {
      track[start] = net;
      const edge = start * 2 + (direction & 1);
      this.used.add(edge);
      if (mutable) {
        if (!this.mutable.has(net)) this.mutable.set(net, []);
        this.mutable.get(net).push(edge);
      }
    } else if (track[start] !== net) throw new Error(`Track at ${this.xy(start)} already belongs to ${track[start]}`);
  }

  // Other conductors can be crossed at an interior point of a straight run.
  // A terminal, turn or junction belongs exclusively to its own conductor.
  permission(point, net) {
    const fixed = this.term[point];
    if ((fixed && fixed !== net) || this.solid[point]) return BLOCKED;
    const right = this.hTrack[point] || 0;
    const left = this.hTrack[point - 1] || 0;
    const down = this.vTrack[point] || 0;
    const up = this.vTrack[point - this.w] || 0;
    if ((left && left !== net) || (right && right !== net)) {
      return left === right && ((!up && !down) || (up === net && down === net)) ? 2 : BLOCKED;
    }
    if ((up && up !== net) || (down && down !== net)) {
      return up === down && ((!left && !right) || (left === net && right === net)) ? 1 : BLOCKED;
    }
    return 3;
  }

  connected(point, net) {
    return this.tree[point] === net && this.permission(point, net) === 3;
  }

  reach(point, net) {
    if (this.tree[point] === net) return;
    this.tree[point] = net;
    if (!this.joins.has(net)) this.joins.set(net, []);
    this.joins.get(net).push(point);
  }

  find(start, target, net, margin, preferStraight) {
    const { w, h, open, seen, distance, parent, delta } = this;
    const startX = start % w;
    const startY = (start - startX) / w;
    const tx = target % w;
    const ty = (target - tx) / w;
    const minX = Math.max(1, Math.min(startX, tx) - margin);
    const maxX = Math.min(w - 2, Math.max(startX, tx) + margin);
    const minY = Math.max(1, Math.min(startY, ty) - margin);
    const maxY = Math.min(h - 2, Math.max(startY, ty) + margin);
    const epoch = ++this.serial;
    open.clear();
    for (let axis = 0; axis < 2; axis++) {
      const state = start * 2 + axis;
      seen[state] = epoch;
      distance[state] = 0;
      parent[state] = 0;
      open.push(state, 0);
    }
    while (open.states.length) {
      const state = open.pop();
      const point = state >> 1;
      const axis = state & 1;
      if (point === target || (point !== start && this.connected(point, net))) {
        let step = state;
        let traceLimit = 65536;
        while (parent[step]) {
          if (--traceLimit === 0) throw new Error('Route parent cycle');
          const encoded = parent[step] - 1;
          const direction = encoded >> 1;
          const before = (step >> 1) - delta[direction];
          this.lay(before, direction, net, true);
          this.reach(step >> 1, net);
          this.reach(before, net);
          step = before * 2 + (encoded & 1);
        }
        return true;
      }
      const x = point % w;
      const y = (point - x) / w;
      const allowed = this.permission(point, net);
      if (allowed < 0) continue;
      for (let dir = 0; dir < 4; dir++) {
        if (dir === 0 ? x === maxX : dir === 1 ? y === maxY : dir === 2 ? x === minX : y === minY) continue;
        const nextAxis = dir & 1;
        if (!(allowed & (1 << nextAxis))) continue;
        const edge = this.edge(point, dir);
        if (edge && edge !== net) continue;
        const next = point + delta[dir];
        const permission = this.permission(next, net);
        if (permission < 0 || !(permission & (1 << nextAxis))) continue;
        const cost = distance[state] + (edge === net ? 0 : 2) + Number(axis !== nextAxis) * preferStraight;
        const nextState = 2 * next + nextAxis;
        if (seen[nextState] === epoch && distance[nextState] <= cost) continue;
        seen[nextState] = epoch;
        distance[nextState] = cost;
        parent[nextState] = 1 + 2 * dir + axis;
        const nx = next % w;
        const ny = (next - nx) / w;
        open.push(nextState, cost + 3 * (Math.abs(nx - tx) + Math.abs(ny - ty)));
      }
    }
    return false;
  }

  seed(net, points) {
    const first = this.at(...points[0]);
    if (!this.roots.has(net)) this.roots.set(net, first);
    for (let index = 1; index < points.length; index++) {
      const [x, y] = points[index - 1];
      const [nx, ny] = points[index];
      if (x === nx && y === ny) continue;
      if (x !== nx && y !== ny) throw new Error(`Diagonal prescribed net ${net} (${x},${y}) → (${nx},${ny})`);
      const dir = x === nx ? y < ny ? 1 : 3 : x < nx ? 0 : 2;
      const end = this.at(nx, ny);
      let point = this.at(x, y);
      this.tree[point] = net;
      while (point !== end) {
        if (this.solid[point]) throw new Error(`Prescribed net ${net} passes through a keepout at ${this.xy(point)}`);
        this.lay(point, dir, net);
        point += this.delta[dir];
        this.tree[point] = net;
      }
    }
  }

  direct(from, to, net) {
    const { w, delta } = this;
    const xy = at => [at % w, Math.floor(at / w)];
    const [x, y] = xy(from);
    const [tx, ty] = xy(to);
    const candidates = [[y * w + tx], [ty * w + x]];
    for (let n = 1; n <= 4; n++) {
      for (const sign of [1, -1]) {
        const row = y + sign * n;
        const col = x + sign * n;
        if (row > 0 && row < this.h - 1) candidates.push([row * w + x, row * w + tx]);
        if (col > 0 && col < w - 1) candidates.push([y * w + col, ty * w + col]);
      }
    }
    for (const bends of candidates) {
      const paths = [];
      let at = from;
      let ok = true;
      for (const finish of [...bends, to]) {
        if (at === finish) continue;
        const [ax, ay] = xy(at);
        const [bx, by] = xy(finish);
        const direction = ax === bx ? ay < by ? 1 : 3 : ax < bx ? 0 : 2;
        const mask = 1 << (direction & 1);
        if (this.permission(at, net) !== 3 || this.permission(finish, net) !== 3) {
          ok = false;
          break;
        }
        paths.push([at, direction, finish]);
        let p = at;
        while (p !== finish) {
          const existing = this.edge(p, direction);
          if ((existing && existing !== net) || !(this.permission(p, net) > 0 && (this.permission(p, net) & mask))) {
            ok = false;
            break;
          }
          p += delta[direction];
        }
        if (!ok) break;
        at = finish;
      }
      if (!ok) continue;
      for (const [start, dir, finish] of paths) {
        for (let p = start; p !== finish; p += delta[dir]) {
          this.lay(p, dir, net, true);
          this.reach(p, net);
        }
        this.reach(finish, net);
      }
      return true;
    }
    return false;
  }

  ripUp(net) {
    for (const edge of this.mutable.get(net) ?? []) {
      const point = edge >> 1;
      const axis = edge & 1;
      (axis ? this.vTrack : this.hTrack)[point] = 0;
      this.used.delete(edge);
    }
    for (const point of this.joins.get(net) ?? []) {
      if (this.tree[point] === net) this.tree[point] = this.seededTree[point];
    }
    this.mutable.delete(net);
    this.joins.delete(net);
  }

  neighbors(net, points, radius) {
    const scores = new Map();
    for (const point of points) {
      const x0 = point % this.w;
      const y0 = Math.floor(point / this.w);
      for (let y = Math.max(1, y0 - radius); y <= Math.min(this.h - 2, y0 + radius); y++) {
        for (let x = Math.max(1, x0 - radius); x <= Math.min(this.w - 2, x0 + radius); x++) {
          const at = y * this.w + x;
          const howClose = (radius + 1) * 2 - Math.abs(x - x0) - Math.abs(y - y0);
          for (const previous of [this.hTrack[at], this.vTrack[at]]) {
            if (previous !== net && this.mutable.has(previous)) {
              scores.set(previous, (scores.get(previous) ?? 0) + howClose ** 2);
            }
          }
        }
      }
    }
    return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }

  route(net, terminals, straight) {
    const first = this.roots.get(net) ?? terminals[0];
    const reached = [first];
    this.reach(first, net);
    const pending = terminals.filter(terminal => !this.connected(terminal, net));
    while (pending.length) {
      let selected = 0;
      let target = reached[0];
      let best = Infinity;
      for (let index = 0; index < pending.length; index++) {
        const from = pending[index];
        const fx = from % this.w;
        const fy = (from - fx) / this.w;
        for (const to of reached) {
          const x = to % this.w;
          const y = (to - x) / this.w;
          const length = Math.abs(fx - x) + Math.abs(fy - y);
          if (length < best) {
            best = length;
            selected = index;
            target = to;
          }
        }
      }
      const [from] = pending.splice(selected, 1);
      if (!this.connected(from, net) && !this.direct(from, target, net)
        && ![6, 24, 84, 240].some(margin => this.find(from, target, net, margin, straight))) {
        return [from, target];
      }
      reached.push(from);
    }
    return null;
  }

  trimStubs() {
    const queue = [...this.used];
    const degree = (p, net) => {
      let count = 0;
      for (let direction = 0; direction < 4; direction++) if (this.edge(p, direction) === net) count++;
      return count;
    };
    for (let index = 0; index < queue.length; index++) {
      const edge = queue[index];
      if (!this.used.has(edge)) continue;
      const point = edge >> 1;
      const axis = edge & 1;
      const end = point + this.delta[axis];
      const net = this.edge(point, axis);
      for (const [leaf, joint] of [[point, end], [end, point]]) {
        if (this.physicalTerm[leaf] === net || degree(leaf, net) !== 1) continue;
        this.used.delete(edge);
        (axis === 0 ? this.hTrack : this.vTrack)[point] = 0;
        for (let dir = 0; dir < 4; dir++) {
          if (this.edge(joint, dir) !== net) continue;
          const start = dir < 2 ? joint : joint + this.delta[dir];
          queue.push(start * 2 + (dir & 1));
        }
        break;
      }
    }
  }

  emit(wire) {
    const stop = (point, axis, net) => {
      const first = axis;
      const second = axis + 2;
      return this.physicalTerm[point] === net
        || this.edge(point, first) !== net || this.edge(point, second) !== net
        || this.edge(point, axis ^ 1) === net || this.edge(point, (axis ^ 1) + 2) === net;
    };
    for (const edge of this.used) {
      const point = edge >> 1;
      const axis = edge & 1;
      const net = this.edge(point, axis);
      if (!stop(point, axis, net)) continue;
      const step = this.delta[axis];
      let end = point + step;
      while (!stop(end, axis, net)) end += step;
      wire(net, this.xy(point), this.xy(end));
    }
  }
}

export function boardRoutes(hdl, gatePort) {
  if (hdl.cachedRoute) return unpackRoutes(hdl, gatePort, hdl.cachedRoute);
  const { blocks, gates, pinPorts, tracePaths, arrays, pins } = hdl;
  const grid = new ChannelGrid(blocks.w, blocks.h);
  const vram = arrays.find(array => array.id === 'vram');
  // The screen stencil is a separate authored channel fabric. Its port
  // decoders sit above and to the left. Active D drivers sit below.
  grid.keepout(vram.x - 6, vram.y - 6, vram.x + vram.cw * vram.cols + 2, vram.y + 1060);

  // In the three decoder margins, reserve the stencil's short external
  // leads as well as the core pixel rectangle.
  for (const paths of tracePaths.values()) {
    for (const path of paths) for (let i = 1; i < path.length; i++) {
      const [x, y] = path[i - 1];
      const [nx, ny] = path[i];
      if (Math.min(x, nx) > vram.x && Math.max(x, nx) < vram.x + vram.cols * vram.cw
        && Math.min(y, ny) > vram.y && Math.max(y, ny) < vram.y + vram.rows * vram.ch) continue;
      grid.keepout(Math.min(x, nx) - 1, Math.min(y, ny) - 1, Math.max(x, nx) + 1, Math.max(y, ny) + 1);
    }
  }

  const terminalLists = new Map();
  const geometry = [];
  function attach(net, point, heading = null, length = 1) {
    if (net < 2 || tracePaths.has(net)) return;
    if (!terminalLists.has(net)) terminalLists.set(net, new Map());
    const terminal = grid.at(...point);
    grid.terminal(terminal, net);
    terminalLists.get(net).set(terminal, [heading, length]);
  }

  for (const gate of gates) {
    const { x, y, rot, inputs, out } = gate;
    grid.keepout(x + 1, y + 1, x + 3, y + 3);
    const arity = inputs.length;
    const pixel = isPixel(gate, vram);
    const list = [];
    for (let port = 0; port <= arity; port++) {
      const point = gatePort(x, y, rot, port, arity, !pixel);
      list.push(...point);
      const left = port === arity ? 0 : arity === 4 && port === 3 ? 3 : 2;
      attach(port === arity ? out : inputs[port], point, (left + rot) & 3,
        port === 1 && arity >= 3 ? 3 : 1);
    }
    geometry.push(list);
  }
  for (const [net, x, y] of pinPorts) attach(net, [x, y]);
  grid.physicalTerm = grid.term.slice();

  for (const [net, paths] of routingPatterns(hdl, gatePort)) {
    try {
      for (const path of paths) grid.seed(net, path);
    } catch (error) {
      throw new Error(`${hdl.names[net] ?? net}: ${error.message}`);
    }
  }
  const carry = new Set(pins.carry);
  const ranked = [...terminalLists].filter(([, points]) => points.size > 1);
  for (const [net, points] of ranked) {
    const terminals = new Set();
    for (const [point, [heading, length]] of points) {
      if (grid.connected(point, net)) continue;
      if (heading === null) {
        terminals.add(point);
        continue;
      }
      const candidates = [heading, (heading + 1) & 3, (heading + 3) & 3];
      let escaped = point;
      for (const dir of candidates) {
        let end = point;
        let cursor = point;
        let available = 0;
        const axis = 1 << (dir & 1);
        for (let i = 1; i <= length + 5; i++) {
          const to = cursor + grid.delta[dir];
          const permission = grid.permission(to, net);
          if (grid.term[to] || permission < 0 || !(permission & axis) || grid.edge(cursor, dir)) break;
          cursor = to;
          if (permission === 3) {
            end = to;
            available = i;
            if (i >= length) break;
          }
        }
        if (!available) continue;
        grid.terminal(end, net);
        let at = point;
        for (let lead = 0; lead < available; lead++) {
          grid.lay(at, dir, net);
          at += grid.delta[dir];
        }
        escaped = end;
        break;
      }
      terminals.add(escaped);
    }
    terminalLists.set(net, terminals);
  }
  // Route the tour's buses before filling in the remaining local links.
  const tour = new Map();
  for (const [rank, name] of ['phi1', 'phi2', 'carry', 'mrd', 'kbd', 'a', 'b', 'r1', 'r2', 'rdata', 'ld', 'wd', 'res', 'vram.data', 'wl'].entries()) {
    for (const net of pins[name]) if (!tour.has(net)) tour.set(net, rank);
  }
  ranked.sort(([a, ap], [b, bp]) => (tour.get(a) ?? 99) - (tour.get(b) ?? 99) || bp.size - ap.size || a - b);
  grid.seededTree = grid.tree.slice();
  const queue = ranked.map(([net]) => net);
  const attempts = new Map();
  const queued = new Set(queue);
  let reworked = 0;
  for (let index = 0; index < queue.length; index++) {
    const net = queue[index];
    queued.delete(net);
    if (!(index % 500)) hdl.onRoute?.(index, queue.length, hdl.names[net], reworked);
    if (!terminalLists.get(net).size) continue;
    const terminals = [...terminalLists.get(net)];
    const jam = grid.route(net, terminals, carry.has(net) ? 18 : 6);
    if (!jam) continue;
    grid.ripUp(net);
    const attempt = (attempts.get(net) ?? 0) + 1;
    attempts.set(net, attempt);
    const blocking = grid.neighbors(net, jam, 4 + attempt * 2).slice(0, 1 + Math.ceil(attempt / 3));
    hdl.onRoute?.('rip', hdl.names[net] ?? net, attempt, blocking.length);
    if (attempt > 24 || !blocking.length) {
      throw new Error(`${hdl.names[net] ?? net}: no channel between ${jam.map(point => grid.xy(point))}`);
    }
    for (const blocker of blocking) {
      grid.ripUp(blocker);
      reworked++;
      if (!queued.has(blocker)) {
        queue.push(blocker);
        queued.add(blocker);
      }
    }
    queue.splice(index + 1, 0, net);
    queued.add(net);
  }

  const segNet = [];
  const segs = [];
  const degree = new Map();
  function wire(net, from, to) {
    if (from[0] === to[0] && from[1] === to[1]) return;
    if (from[0] !== to[0] && from[1] !== to[1]) throw new Error(`Diagonal net ${net} from ${from} to ${to}`);
    segNet.push(net);
    segs.push(...from, ...to);
    for (const [x, y] of [from, to]) {
      const key = y * 0x100000 + x;
      const node = degree.get(key);
      if (node) {
        if (node.net !== net) throw new Error(`Route endpoint contact at (${x},${y})`);
        node.count++;
      } else degree.set(key, { x, y, net, count: 1 });
    }
  }
  for (const [net, paths] of tracePaths) {
    for (const path of paths) for (let index = 1; index < path.length; index++) wire(net, path[index - 1], path[index]);
  }
  const automaticStart = segNet.length;
  grid.trimStubs();
  grid.emit(wire);
  const dots = [];
  const dotNet = [];
  for (const { x, y, net, count } of degree.values()) {
    if (count >= 3) {
      dots.push(x, y);
      dotNet.push(net);
    }
  }
  return {
    segNet: Int32Array.from(segNet), segs: Float32Array.from(segs),
    dots: Float32Array.from(dots), dotNet: Int32Array.from(dotNet),
    gateTerminals: geometry, automaticStart, routeSignature: routeSignature(hdl),
  };
}
