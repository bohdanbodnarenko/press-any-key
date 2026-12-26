// Four NAND stages in a 16×16 pixel. D and column run along the left,
// with the row in the channel below. The two feedback paths cross at
// right angles away from their endpoints.
//
//    D  C   [set NAND]───[Q NAND]──── Q
//    │  │        │        │ │
//    │  │   [reset NAND]─[Q̅ NAND]─── Q̅
//    ───────────── row ─────────────
export function wirePixel(hdl, latch, x, y, lastRow) {
  if (!hdl.geometry) return;
  const { d, enables: [row, column], set, reset, q, nq } = latch;
  const wire = (net, ...points) => hdl.trace(net, ...points.map(([u, v]) => [x + u, y + v]));
  wire(d, [0, 2], [3, 2]);
  if (!lastRow) wire(d, [0, 2], [0, 18]);
  wire(column, [1, 4], [3, 4]);
  wire(column, [1, 10], [3, 10]);
  wire(column, [1, 4], [1, 10]);
  if (!lastRow) wire(column, [1, 10], [1, 20]);
  wire(row, [3, 3], [2, 3], [2, 9], [2, 14]);
  wire(row, [2, 9], [3, 9]);
  wire(set, [7, 3], [8, 3], [8, 2], [9, 2]);
  wire(set, [8, 3], [8, 6], [3, 6], [3, 8]);
  wire(reset, [7, 9], [8, 9], [8, 8], [9, 8]);
  wire(q, [13, 3], [14, 3], [14, 12], [8, 12], [8, 10], [9, 10]);
  wire(nq, [13, 9], [15, 9], [15, 5], [9, 5], [9, 4]);
}
