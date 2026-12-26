// Uniform spatial buckets with a compressed index and a reusable query buffer. `build` is a generator,
// so a large index can be made in slices between frames; the constructor makes a small one at once.
const SLICE = 8192;

export class SpatialIndex {
  constructor(count, boundsFor, tile = 32, sliced = false) {
    this.count = count;
    this.tile = tile;
    this.results = new Int32Array(count);
    this.seen = new Uint32Array(count);
    this.stamp = 0;
    if (!sliced) for (const steps = this.build(boundsFor); !steps.next().done;);
  }

  *build(boundsFor) {
    const { count, tile } = this;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    const boxes = new Int32Array(count * 4);
    const bounds = new Float64Array(4);
    for (let id = 0; id < count; id++) {
      if (id % SLICE === 0) yield;
      boundsFor(id, bounds);
      const i = id * 4;
      for (let j = 0; j < 4; j++) boxes[i + j] = Math.floor(bounds[j] / tile);
      left = Math.min(left, boxes[i]);
      top = Math.min(top, boxes[i + 1]);
      right = Math.max(right, boxes[i + 2]);
      bottom = Math.max(bottom, boxes[i + 3]);
    }
    this.left = count ? left : 0;
    this.top = count ? top : 0;
    this.cols = count ? right - left + 1 : 0;
    this.rows = count ? bottom - top + 1 : 0;
    this.starts = new Uint32Array(this.cols * this.rows + 1);
    for (let id = 0; id < count; id++) {
      if (id % SLICE === 0) yield;
      const i = id * 4;
      for (let row = boxes[i + 1]; row <= boxes[i + 3]; row++) {
        const base = (row - top) * this.cols - left;
        for (let col = boxes[i]; col <= boxes[i + 2]; col++) this.starts[base + col + 1]++;
      }
    }
    for (let i = 1; i < this.starts.length; i++) this.starts[i] += this.starts[i - 1];
    this.ids = new Uint32Array(this.starts[this.starts.length - 1]);
    const fill = this.starts.slice();
    for (let id = 0; id < count; id++) {
      if (id % SLICE === 0) yield;
      const i = id * 4;
      for (let row = boxes[i + 1]; row <= boxes[i + 3]; row++) {
        const base = (row - top) * this.cols - left;
        for (let col = boxes[i]; col <= boxes[i + 2]; col++) this.ids[fill[base + col]++] = id;
      }
    }
  }

  query(left, top, right, bottom) {
    const firstCol = Math.max(0, Math.floor(left / this.tile) - this.left);
    const lastCol = Math.min(this.cols - 1, Math.floor(right / this.tile) - this.left);
    const firstRow = Math.max(0, Math.floor(top / this.tile) - this.top);
    const lastRow = Math.min(this.rows - 1, Math.floor(bottom / this.tile) - this.top);
    if (++this.stamp > 0xffffffff) {
      this.seen.fill(0);
      this.stamp = 1;
    }
    let count = 0;
    for (let row = firstRow; row <= lastRow; row++) {
      const rowStart = row * this.cols;
      for (let col = firstCol; col <= lastCol; col++) {
        const bin = rowStart + col;
        for (let i = this.starts[bin]; i < this.starts[bin + 1]; i++) {
          const id = this.ids[i];
          if (this.seen[id] === this.stamp) continue;
          this.seen[id] = this.stamp;
          this.results[count++] = id;
        }
      }
    }
    return count;
  }
}
