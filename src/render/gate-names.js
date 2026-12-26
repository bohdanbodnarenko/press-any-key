// When a gate's name may stand inside its symbol: only where the whole word clears the outline.
import { GATE_DEFS } from '../gates.js';
import { SYMBOLS } from './symbols.js';

const SPARE = 3; // CSS px between the word and the inside of the outline
const CAPITALS = 0.72; // height of a capital, in font sizes
const LARGEST = 200; // beyond every scale at which symbols are drawn

/** Points along a recorded outline, `steps` to a curve or a line. */
function outlinePoints(ops, steps = 24) {
  const points = [];
  let x = 0, y = 0, startX = 0, startY = 0;
  const line = (a, b) => {
    for (let k = 1; k <= steps; k++) points.push([x + (a - x) * k / steps, y + (b - y) * k / steps]);
    x = a; y = b;
  };
  for (let i = 0; i < ops.length;) {
    const op = ops[i++];
    if (op === 0) { x = startX = ops[i++]; y = startY = ops[i++]; }
    else if (op === 1) line(ops[i++], ops[i++]);
    else if (op === 2) {
      const [a, b, c, d, e, f] = ops.slice(i, i += 6);
      for (let k = 1; k <= steps; k++) {
        const t = k / steps, u = 1 - t;
        points.push([u * u * u * x + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * e,
          u * u * u * y + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * f]);
      }
      x = e; y = f;
    } else if (op === 3) {
      const [cx, cy, r] = ops.slice(i, i += 3);
      for (let k = 0; k < steps; k++) points.push([cx + r * Math.cos(k / steps * 6.2832), cy + r * Math.sin(k / steps * 6.2832)]);
    } else line(startX, startY);
  }
  return points;
}

/** Per gate type: the smallest scale at which its name fits, and where its middle stands (y is always 2).
 *  Compound gates have two small bodies and never carry a name: scale is Infinity. */
export function nameFits(tokens) {
  const { type, stroke } = tokens;
  const clear = SPARE + stroke.max / 2;
  return GATE_DEFS.map(({ name }, id) => {
    if (id >= 7) return { name, x: 2, scale: Infinity };
    const points = outlinePoints(SYMBOLS[id * 4].body);
    const halfW = name.length * type.size[0] * (0.602 + type.track) / 2;
    const halfH = type.size[0] * CAPITALS / 2;
    let best = { name, x: 2, scale: Infinity };
    for (let x = 1; x <= 2.4; x += 0.02) {
      let low = 5, high = LARGEST;
      if (!fits(x, high)) continue;
      while (high - low > 0.05) { const mid = (low + high) / 2; if (fits(x, mid)) high = mid; else low = mid; }
      if (high < best.scale) best = { name, x, scale: high };
    }
    return best;

    function fits(x, scale) {
      for (const [px, py] of points) {
        const dx = Math.max(0, Math.abs(px - x) * scale - halfW);
        const dy = Math.max(0, Math.abs(py - 2) * scale - halfH);
        if (dx * dx + dy * dy < clear * clear) return false;
      }
      return true;
    }
  });
}
export { outlinePoints };
