// Each processor block owns a shelf. Register columns and ALU slices use
// the same 72-unit pitch. The screen keeps the original pixel geometry.
const SHELVES = {
  control: [24, 1180, 3, 3],
  videoPort: [24, 1490, 3, 3],
  regs: [986, 1180, 4, 2],
  a: [1114, 2298, 6, 2],
  b: [1114, 2396, 6, 2],
  alu: [1114, 2502, 4, 2],
  writeback: [1114, 2962, 6, 2],
  pc: [1114, 3102, 6, 2],
  npc: [1114, 3192, 6, 2],
  ir: [1114, 3284, 6, 2],
  memio: [24, 1798, 3, 3],
  cyc: [1114, 3364, 3, 2],
  rom: [2400, 80 - 120, 1, 1],
  ram: [2995, 80 - 120, 1, 1],
  kbd: [2400, 660 - 120, 1, 1],
};

const HORIZONTAL_SCREEN_PAD = 160;
const VERTICAL_SCREEN_PAD = 100;
const PROCESSOR_PAD = 120;
const TITLE = 0; // a band without gates at the top of the processor, for its name
export const ROUTED_BOARD = {
  machine: [0, 0, 3572, 3764 + TITLE],
  vram: [18, 20, 2134 + HORIZONTAL_SCREEN_PAD, 1142 + VERTICAL_SCREEN_PAD],
  screen: [80 + HORIZONTAL_SCREEN_PAD, 66 + VERTICAL_SCREEN_PAD],
};

export function placeRoutingGrid(hdl) {
  const [screen, processor, ...devices] = hdl.blocks.children;
  const vram = hdl.arrays.find(array => array.id === 'vram');
  const columnRow = vram.y - 15;
  let decode = 0;
  for (const gate of hdl.gates.slice(0, screen.gateCount)) {
    if (gate.y < columnRow) {
      gate.x = 256 + 24 * decode++;
      gate.y = 30;
      continue;
    }
    gate.x += HORIZONTAL_SCREEN_PAD;
    if (gate.y >= columnRow) gate.y += VERTICAL_SCREEN_PAD;
    if (gate.y === columnRow + VERTICAL_SCREEN_PAD) gate.y--;
  }
  for (const [net, paths] of hdl.tracePaths) {
    hdl.tracePaths.set(net, paths.map(path => path.map(([x, y]) => [
      x + HORIZONTAL_SCREEN_PAD, y + (y === columnRow + 2 ? VERTICAL_SCREEN_PAD - 1 : VERTICAL_SCREEN_PAD),
    ])));
  }
  vram.x += HORIZONTAL_SCREEN_PAD;
  vram.y += VERTICAL_SCREEN_PAD;
  screen.w += HORIZONTAL_SCREEN_PAD;
  screen.h += VERTICAL_SCREEN_PAD;
  for (const [bit, net] of hdl.pins['vram.activeData'].entries()) {
    const inv = hdl.gates[hdl.drivers[net]];
    const nand = hdl.gates[hdl.drivers[inv.inputs[0]]];
    nand.x = vram.x + 24 * (31 - bit) + 6;
    inv.x = nand.x + 10;
    if (!hdl.geometry) continue;
    const track = vram.y + 1025 + bit;
    const driver = inv.x + 4;
    const paths = [];
    const stops = [[driver, track]];
    for (let block = 0; block < 4; block++) {
      const column = vram.x + block * 512 + (bit >> 3) * 128 + (7 - (bit & 7)) * 16;
      paths.push([[column, vram.y + 1010], [column, track]]);
      stops.push([column, track]);
    }
    paths.push(stops.sort(([a], [b]) => a - b), [[driver, inv.y + 2], [driver, track]]);
    hdl.tracePaths.set(net, [
      ...hdl.tracePaths.get(net).filter(path => path.every(([, y]) => y <= vram.y + 1010)),
      ...paths,
    ]);
  }

  const rows = [...processor.children, ...devices];
  const lifts = new Map();
  for (const block of rows) {
    const [px, py0, sx, sy] = SHELVES[block.id];
    const py = py0 + PROCESSOR_PAD + (devices.includes(block) ? 0 : TITLE);
    const x0 = block.x;
    const y0 = block.y;
    const w = block.w;
    const h = block.h;
    const x = source => px + ((source - x0) * sx + 1 & ~1);
    const y = source => py + ((source - y0) * sy + 1 & ~1);
    lifts.set(block.id, { x, y, x0, y0, w, h });
    for (let id = block.gateStart; id < block.gateStart + block.gateCount; id++) {
      const gate = hdl.gates[id];
      gate.x = x(gate.x);
      gate.y = y(gate.y);
    }
    function bounds(child) {
      child.x = x(child.x);
      child.y = y(child.y);
      child.w *= sx;
      child.h *= sy;
      for (const sub of child.children) bounds(sub);
    }
    bounds(block);
    const size = { rom: [555, 500], ram: [555, 500], kbd: [1150, 560] }[block.id];
    if (size) [block.w, block.h] = size;
    for (const array of hdl.arrays) {
      if (array.id === 'vram' || array.x < x0 || array.x >= x0 + w || array.y < y0 || array.y >= y0 + h) continue;
      array.positionOwner ??= block.id;
    }
    for (const array of hdl.arrays) if (array.positionOwner === block.id) {
      array.x = x(array.x);
      array.y = y(array.y);
      array.cw *= sx;
      array.ch *= sy;
    }
  }
  for (const pin of hdl.pinPorts) {
    const [, px, py] = pin;
    for (const { x, y, x0, y0, w, h } of lifts.values()) {
      if (px >= x0 && px < x0 + w && py >= y0 && py < y0 + h) {
        pin[1] = x(px);
        pin[2] = y(py);
        break;
      }
    }
  }
  const byQ = new Map(hdl.latches.map(latch => [latch.q, latch]));
  const q0 = byQ.get(hdl.pins.cyca[0]);
  const q1 = byQ.get(hdl.pins.cycb[0]);
  const deltaX = hdl.gates[hdl.drivers[q0.set]].x - hdl.gates[hdl.drivers[q1.set]].x;
  for (const wire of hdl.pins.cycb) {
    const cell = byQ.get(wire);
    for (const net of [cell.nd, cell.set, cell.reset, cell.q, cell.nq]) {
      const gate = hdl.gates[hdl.drivers[net]];
      gate.x += deltaX;
      gate.y += 64;
    }
  }
  const counterB = hdl.arrays.find(array => array.id === 'cycle.b');
  counterB.x += deltaX;
  counterB.y += 64;
  const counterBlock = processor.children.find(block => block.id === 'cyc');
  counterBlock.w = 1216;
  counterBlock.h += 64;
  processor.x = 18;
  processor.y = 1170 + PROCESSOR_PAD;
  processor.w = 3490;
  processor.h = 2404 + TITLE;
  hdl.blocks.w = ROUTED_BOARD.machine[2];
  hdl.blocks.h = ROUTED_BOARD.machine[3];

  const adder = processor.children.find(block => block.id === 'alu').children.find(block => block.id === 'adder');
  for (let bit = 0; bit < 32; bit++) {
    const left = adder.x + (31 - bit) * 72;
    const top = adder.y;
    const gates = hdl.gates.slice(adder.gateStart + 9 * bit, adder.gateStart + 9 * bit + 9);
    const offsets = [
      [8, 8], [24, 8], [42, 8], [54, 8], [18, 34],
      [58, 36, 2], [10, 34, 2], [54, 46, 2], [54, 52, 2],
    ];
    for (const [index, [dx, dy, rot = 0]] of offsets.entries()) {
      const gate = gates[index];
      gate.x = left + dx;
      gate.y = top + dy;
      gate.rot = rot;
    }
  }
  const registers = hdl.arrays.find(array => array.id === 'registers');
  const bottom = registers.y + 30 * registers.ch;
  for (let bit = 0; bit < 32; bit++) {
    const left = registers.x + (31 - bit) * registers.cw;
    for (const [name, buffer, dx] of [['rs1', 'r1', 46], ['rs2', 'r2', 56]]) {
      const final = hdl.gates[hdl.drivers[hdl.pins[buffer][bit]]];
      const nets = [hdl.pins[name][bit], final.inputs[0], final.out];
      for (const [index, net] of nets.entries()) {
        const gate = hdl.gates[hdl.drivers[net]];
        gate.x = left + dx;
        gate.y = bottom + 26 + 8 * index;
        gate.rot = 1;
      }
    }
  }
  hdl.routeBoard = true;
}
