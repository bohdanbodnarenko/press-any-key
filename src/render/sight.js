// Is there anything to see in a part of the drawing? The camera asks this when the reader moves it by hand (src/ui/camera.js):
// between the gates of the control block lie 300 units of bare board, and beside the processor's blocks more than 1000, with
// nothing but a wire or two.
//
// createSight({ netlist, parts }) -> sees(x1, y1, x2, y2): { x, y }, a point of a gate or a sign inside that box, or null
//   parts   what is drawn and has no gates, the keyboard and the memories: their own functions of the same form
const TILE = 16, BODY = 4;
const IN = 1; // units of a gate's edge that do not count: a corner of it is not a gate

export function createSight({ netlist, parts = [] }) {
  const { nGates, gX, gY, blocks } = netlist, cols = Math.ceil(blocks.w / TILE) + 1, rows = Math.ceil(blocks.h / TILE) + 1;
  let start = null, list = null;
  const col = (x) => Math.floor((x - blocks.x) / TILE), row = (y) => Math.floor((y - blocks.y) / TILE);
  /** The gates by the tile of their corner. Made when it is first asked for: about a millisecond. */
  function make() {
    start = new Int32Array(cols * rows + 1);
    list = new Int32Array(nGates);
    const tile = (g) => row(gY[g]) * cols + col(gX[g]);
    for (let g = 0; g < nGates; g++) start[tile(g) + 1]++;
    for (let i = 1; i < start.length; i++) start[i] += start[i - 1];
    const at = start.slice();
    for (let g = 0; g < nGates; g++) list[at[tile(g)]++] = g;
  }
  return function sees(x1, y1, x2, y2) {
    if (!start) make();
    const c1 = Math.max(0, col(x1 - BODY)), c2 = Math.min(cols - 1, col(x2)), r1 = Math.max(0, row(y1 - BODY)), r2 = Math.min(rows - 1, row(y2));
    for (let r = r1; r <= r2; r++) for (let i = start[r * cols + c1] ?? 0, end = c2 < c1 ? 0 : start[r * cols + c2 + 1]; i < end; i++) {
      const x = gX[list[i]], y = gY[list[i]];
      if (x + IN <= x2 && x + BODY - IN >= x1 && y + IN <= y2 && y + BODY - IN >= y1) return { x: Math.min(x2, Math.max(x1, x + BODY / 2)), y: Math.min(y2, Math.max(y1, y + BODY / 2)) };
    }
    for (const part of parts) {
      const found = part(x1, y1, x2, y2);
      if (found) return found;
    }
    return null;
  };
}
/** A sign larger than this many of the box's shorter side is a stroke of something, no longer a sign. */
export const TOO_LARGE = 1.5;
