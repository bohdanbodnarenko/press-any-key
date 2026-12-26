import { T } from '../ui/tokens.js';

export const LOD_LEVELS = ['machine', 'blocks', 'cells', 'gates', 'transistors'];
const thresholds = LOD_LEVELS.slice(1).map((level) => T.lod[level]);

/** 0 below `low`, 1 above `high`, eased between them. */
export function ramp(low, high, scale) {
  const t = Math.max(0, Math.min(1, (scale - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

export class Detail {
  constructor(labelLevel = 0) {
    this.labelLevel = labelLevel;
    this.alpha = new Float64Array(LOD_LEVELS.length);
    this.labels = new Float64Array(LOD_LEVELS.length);
  }

  update(scale) {
    let previous = 1;
    for (let index = 0; index < thresholds.length; index++) {
      const at = thresholds[index];
      const next = ramp(at * (1 - T.lod.fade), at * (1 + T.lod.fade), scale);
      this.alpha[index] = previous - next;
      previous = next;
    }
    this.alpha[thresholds.length] = previous;

    const lower = 1 - T.lod.hysteresis;
    const upper = 1 + T.lod.hysteresis;
    while (this.labelLevel < thresholds.length && scale >= thresholds[this.labelLevel] * upper) {
      this.labelLevel++;
    }
    while (this.labelLevel > 0 && scale <= thresholds[this.labelLevel - 1] * lower) {
      this.labelLevel--;
    }
    // Fade both sets of labels to zero across the hysteresis band, where geometry carries context.
    this.labels.fill(0);
    const i = this.labelLevel;
    let opacity = this.alpha[i];
    if (i > 0) opacity *= ramp(thresholds[i - 1] * upper, thresholds[i - 1] * (1 + T.lod.fade), scale);
    if (i < thresholds.length) opacity *= 1 - ramp(thresholds[i] * (1 - T.lod.fade), thresholds[i] * lower, scale);
    this.labels[i] = opacity;
    return this;
  }
}

/** Over these scales a cell of the processor opens into its gates: its box goes, and with it any frame around that box. */
export const CELL_OPENS = [3.6, 6.8];

/** Width in world units of a line that keeps 1 to 3 CSS px while the drawing grows. */
export function strokeWidth(scale, kind = 'wire') {
  const { hair, bold, wire, min, max } = T.stroke;
  if (kind === 'hair') return hair / scale;
  if (kind === 'bold') return bold / scale;
  return Math.max(min, Math.min(max, wire * Math.pow(scale / T.lod.gates, 0.36))) / scale;
}
