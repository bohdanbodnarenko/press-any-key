import { wirePixel } from './video-wires.js';
import { and, comparators, invert, coincidentLatch, mux, or, placer, selectBus } from './cells.js';

export function memoryPorts(hdl, x, y, address, rs2, f3, storeWrite, external, keyboard, cycle, pitch = 12, loadEnable = 1) {
  const gate = placer(hdl, x, y, 44);
  const region = comparators(gate, address.slice(16, 18));
  const ram = region(1);
  const video = region(2);
  const externalRead = invert(gate, address[17]);
  const io = region(3);
  const counter = and(gate, io, address[2]);
  const key = and(gate, io, invert(gate, address[2]));
  const rdata = selectBus(hdl, 'memory.read', x, y + 24, [
    [externalRead, external], [counter, cycle], [key, [...keyboard, ...Array(24).fill(0)]],
  ], 32, pitch);

  const upper = address[1];
  const nUpper = invert(gate, upper);
  const [bigByte, word, zeroExtend] = f3;
  const nWord = invert(gate, word);
  const half = and(gate, nWord, bigByte);
  const byte = and(gate, nWord, invert(gate, bigByte));
  const laneMatch = comparators(gate, address.slice(0, 2));
  const lane = Array.from({ length: 4 }, (_, index) => or(
    gate, word, and(gate, half, index < 2 ? nUpper : upper), and(gate, byte, laneMatch(index)),
  ));
  const write = lane.map(selected => and(gate, storeWrite, selected));
  const ramWrite = write.map(selected => and(gate, ram, selected));
  const videoWrite = write.map(selected => and(gate, video, selected));

  const nHalf = invert(gate, half);
  const byteOrHalf = invert(gate, byte);
  const wdata = Array.from({ length: 32 }, (_, bit) => {
    const slice = placer(hdl, x + pitch * (31 - bit), y + 132, 1);
    const low = rs2[bit % 8];
    if (bit < 8) return low;
    if (bit < 16) return mux(slice, byte, rs2[bit], low, byteOrHalf);
    if (bit < 24) return mux(slice, word, low, rs2[bit], nWord);
    const lowWord = mux(slice, half, low, rs2[bit - 16], nHalf);
    return mux(slice, word, lowWord, rs2[bit], nWord);
  });

  // Pick bytes directly from the word with compound gates. The load
  // state holds the selectors off while fetching or executing a store.
  const loadWord = and(gate, loadEnable, word);
  const loadHalf = and(gate, loadEnable, half);
  const loadByte = and(gate, loadEnable, byte);
  const half0 = and(gate, loadHalf, nUpper);
  const half1 = and(gate, loadHalf, upper);
  const pickByte = [0, 1, 2, 3].map(index => and(gate, loadByte, laneMatch(index)));
  const lower = [
    or(gate, loadWord, half0, pickByte[0]), pickByte[1],
    or(gate, half1, pickByte[2]), pickByte[3],
  ];
  const upperFromLow = or(gate, loadWord, half0);
  const data = [];
  for (let bit = 0; bit < 8; bit++) {
    const slice = placer(hdl, x + pitch * (7 - bit), y + 62, 1);
    const lo = slice('AOI22', [lower[0], rdata[bit], lower[1], rdata[bit + 8]]);
    const hi = slice('AOI22', [lower[2], rdata[bit + 16], lower[3], rdata[bit + 24]]);
    data.push(slice('NAND2', [lo, hi], hdl.net(`memory.load[${bit}]`)));
  }
  const signed = invert(gate, zeroExtend);
  const byteSignN = gate('NAND3', [signed, loadByte, data[7]]);
  for (let bit = 8; bit < 16; bit++) {
    const slice = placer(hdl, x + pitch * (15 - bit), y + 84, 1);
    const chosen = slice('AOI22', [upperFromLow, rdata[bit], half1, rdata[bit + 16]]);
    data.push(slice('NAND2', [byteSignN, chosen], hdl.net(`memory.load[${bit}]`)));
  }
  const halfSignN = gate('NAND3', [signed, loadHalf, data[15]]);
  const signN = and(gate, byteSignN, halfSignN);
  for (let bit = 16; bit < 32; bit++) {
    const slice = placer(hdl, x + pitch * (31 - bit), y + 102, 1);
    const signOrWord = slice('NAND2', [loadWord, rdata[bit]]);
    data.push(slice('NAND2', [signN, signOrWord], hdl.net(`memory.load[${bit}]`)));
  }
  hdl.pin('memory.load', data);

  hdl.pin('memory.write', wdata);
  hdl.pin('memory.ramWrite', ramWrite);
  hdl.pin('memory.videoWrite', videoWrite);
  return { rdata, data, wdata, write, ramWrite, videoWrite, video };
}

/** The screen: one square cell of the board per pixel. */
export const VIDEO = { cell: 16, rows: 64, cols: 128 };

export function videoMemory(hdl, x, y, address, data, write, dataActive) {
  const xDecode = placer(hdl, x + 10, y - 38, 40);
  const colMatch = comparators(xDecode, address.slice(2, 4));
  const columns = Array.from({ length: 4 }, (_, index) => colMatch(index));
  const rowBits = address.slice(4, 10);
  const rowLo = comparators(placer(hdl, x + 276, y - 38, 22), rowBits.slice(0, 3));
  const rowHi = comparators(placer(hdl, x + 430, y - 38, 22), rowBits.slice(3));
  const low = Array.from({ length: 8 }, (_, index) => rowLo(index));
  const high = Array.from({ length: 8 }, (_, index) => rowHi(index));
  for (const [index, net] of [...low, ...high].entries()) hdl.spine(net, x - 36 + index);
  const activeData = data.map((wire, bit) => and(placer(hdl, x + 12 * bit, y + 1066), dataActive, wire));
  const colEnable = columns.flatMap((select, col) => write.map((lane, index) =>
    and(placer(hdl, x + (col * 4 + index) * 128 + 32, y - 15), select, lane)));
  const rowEnable = Array.from({ length: 64 }, (_, row) =>
    and(placer(hdl, x - 18, y + 16 * row), low[row & 7], high[row >> 3]));
  hdl.pin('vram.activeData', activeData);
  hdl.pin('vram.row', rowEnable);
  hdl.pin('vram.column', colEnable);

  const q = Array.from({ length: 1024 }, (_, byte) => hdl.bus(`vram.byte${byte}`, 8));
  const pixels = [];
  for (let row = 0; row < 64; row++) {
    const yCell = y + 16 * row;
    for (let col = 0; col < 16; col++) {
      const source = (col & 3) * 8;
      const byte = row * 16 + col;
      for (let bit = 7; bit >= 0; bit--) {
        const xCell = x + 16 * (col * 8 + 7 - bit);
        const wire = coincidentLatch(hdl, `vram.byte${byte}[${bit}]`,
          activeData[source + bit], rowEnable[row], colEnable[col],
          xCell + 3, yCell + 1, q[byte][bit]);
        wirePixel(hdl, hdl.latches.at(-1), xCell, yCell, row === 63);
        pixels.push(wire);
      }
    }
  }
  if (hdl.geometry) {
    for (let row = 0; row < 64; row++) {
      const yCell = y + 16 * row;
      const points = Array.from({ length: 128 }, (_, pixel) => [x + 16 * pixel + 2, yCell + 14]);
      hdl.trace(rowEnable[row], [x - 8, yCell + 2], [x - 8, yCell + 14], ...points);
    }
    for (let col = 0; col < 16; col++) {
      const start = x + 128 * col;
      const spine = Array.from({ length: 8 }, (_, bit) => [start + 16 * bit + 1, y - 4]);
      hdl.trace(colEnable[col], ...spine);
      hdl.trace(colEnable[col], [start + 42, y - 13], [start + 42, y - 8],
        [start + 49, y - 8], [start + 49, y - 4]);
      for (let bit = 0; bit < 8; bit++) {
        hdl.trace(colEnable[col], spine[bit], [spine[bit][0], y + 4]);
      }
    }
    for (let bit = 0; bit < 32; bit++) {
      const track = y + 1025 + bit;
      const driver = x + 12 * bit + 10;
      const stops = [[driver, track]];
      for (let block = 0; block < 4; block++) {
        const column = x + block * 512 + (bit >> 3) * 128 + (7 - (bit & 7)) * 16;
        hdl.trace(activeData[bit], [column, y + 1010], [column, track]);
        stops.push([column, track]);
      }
      stops.sort(([left], [right]) => left - right);
      hdl.trace(activeData[bit], ...stops);
      hdl.trace(activeData[bit], [driver, y + 1068], [driver, track]);
    }
  }
  hdl.array('vram', x, y, VIDEO.cell, VIDEO.cell, VIDEO.rows, VIDEO.cols, pixels);
  hdl.pin('vram', q.flat());
  return q;
}
