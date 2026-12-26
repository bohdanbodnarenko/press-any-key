// Named camera targets, all { x, y, w, h } in world units.
const around = (b, m) => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });

export const NARROW = 640; // px: under this width the screen alone fills the opening
const margin = (w) => (w < 1280 ? 7 : 15); // px of ground left and right of the top band; any more and the words on the screen would shrink
/**
 * The view the page opens on, { x, y, s }: the screen and what stands beside it across the whole window, and under
 * them the registers, down to the card. On a phone the screen alone. The whole board is one step out (Home).
 * boxes: { machine, vram, screen }, screen being the corner of the pixels; `floor`: px that the card covers.
 */
export function openingView({ machine, vram, screen }, { w, h, floor, safe = { l: 0, r: 0, t: 0 } }) {
  // A phone's right edge falls between two columns of the registers: no lit cell is cut in half there.
  const phone = w < NARROW, left = phone ? screen.x - 16 : vram.x, right = phone ? vram.x + vram.w + 34 : machine.x + machine.w - 22;
  const edge = vram.y + vram.h; // of the screen; the registers' first rows are to be seen under it
  const top = phone ? { y: vram.y, px: 62 + safe.t } : { y: 80, px: 70 + safe.t }; // what must stay clear of the page's own buttons
  const s = Math.min((w - safe.l - safe.r - (phone ? 0 : 2 * margin(w))) / (right - left), (h - floor - top.px) / (edge + 420 - top.y));
  return { x: (left + right) / 2 + (safe.r - safe.l) / (2 * s), y: top.y + (h / 2 - top.px) / s, s };
}

export function createPlaces(netlist) {
  const { gX, gY, pins, driver, segNet, segs, gIn, gInStart, gateBlock, foStart, fo } = netlist;
  const blocks = new Map();
  const walk = (b) => { const s = b.bbox ?? b; blocks.set(b.id, { x: s.x, y: s.y, w: s.w, h: s.h }); (b.children ?? []).forEach(walk); };
  walk(netlist.blocks);
  const arrays = new Map(netlist.arrays.map((a) => [a.id, a]));
  const block = (id) => ({ ...blocks.get(id) });

  function boxOfGates(ids, margin) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const g of ids) {
      x1 = Math.min(x1, gX[g]); y1 = Math.min(y1, gY[g]);
      x2 = Math.max(x2, gX[g] + 4); y2 = Math.max(y2, gY[g] + 4);
    }
    return x1 === Infinity ? null : around({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 }, margin);
  }

  // The gates of one adder bit: back from its sum and carry-out to the operands and the carry-in.
  function adderBit(i) {
    const adder = blocks.get('adder');
    const stop = new Set(pins['alu.carry']);
    const found = new Set();
    const queue = [driver[pins['alu.sum'][i]], driver[pins['alu.carry'][i + 1]]];
    while (queue.length) {
      const g = queue.pop();
      if (g < 0 || found.has(g) || gX[g] < adder.x || gX[g] >= adder.x + adder.w || gY[g] < adder.y || gY[g] >= adder.y + adder.h) continue;
      found.add(g);
      for (let k = gInStart[g]; k < gInStart[g + 1]; k++) if (!stop.has(gIn[k])) queue.push(driver[gIn[k]]);
    }
    return boxOfGates(found, 2) ?? block('adder');
  }

  function net(id) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i < segNet.length; i++) {
      if (segNet[i] !== id) continue;
      const j = i * 4;
      x1 = Math.min(x1, segs[j], segs[j + 2]); y1 = Math.min(y1, segs[j + 1], segs[j + 3]);
      x2 = Math.max(x2, segs[j], segs[j + 2]); y2 = Math.max(y2, segs[j + 1], segs[j + 3]);
    }
    if (x1 !== Infinity) return around({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 }, 2);
    // A wire without a drawn segment joins neighbours directly: show the gates at its ends.
    const ends = driver[id] >= 0 ? [driver[id]] : [];
    for (let i = foStart[id]; i < foStart[id + 1]; i++) ends.push(fo[i]);
    return boxOfGates(ends, 2) ?? block('machine');
  }

  return {
    machine: block('machine'),
    screen: block('vram'),
    processor: block('processor'),
    regs: block('regs'),
    alu: block('alu'),
    adder: block('adder'),
    control: block('control'),
    memio: block('memio'),
    ir: block('ir'),
    pc: block('pc'),
    kbd: block('kbd'),
    rom: block('rom'),
    ram: block('ram'),
    block,
    pixel(x, y) {
      const a = arrays.get('vram');
      return { x: a.x + x * a.cw, y: a.y + y * a.ch, w: a.cw, h: a.ch };
    },
    reg(r) {
      const a = arrays.get(`reg[${r}]`);
      return a ? { x: a.x, y: a.y, w: a.cols * a.cw, h: a.rows * a.ch } : block('regs');
    },
    adderBit,
    gate: (g) => ({ x: gX[g] - 1, y: gY[g] - 1, w: 6, h: 6 }),
    net,
  };
}
