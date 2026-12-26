// A gate's name appears only where it clears the symbol's outline by 3 px. node test/render/gate-names.test.mjs
import assert from 'node:assert/strict';
import { T } from '../../src/ui/tokens.js';
import { SYMBOLS } from '../../src/render/symbols.js';
import { nameFits, outlinePoints } from '../../src/render/gate-names.js';
const line = [];
nameFits(T).forEach(({ name, x, scale }, type) => {
  if (scale === Infinity) { line.push(`${name} never`); return; }
  const w = name.length * T.type.size[0] * (0.602 + T.type.track) / 2, h = T.type.size[0] * 0.72 / 2;
  let near = Infinity;
  for (const [px, py] of outlinePoints(SYMBOLS[type * 4].body, 400)) {
    assert.ok(!(Math.abs(px - x) * scale < w && Math.abs(py - 2) * scale < h), `${name}: the outline runs through the word`);
    near = Math.min(near, Math.hypot(Math.max(0, Math.abs(px - x) * scale - w), Math.max(0, Math.abs(py - 2) * scale - h)));
  }
  assert.ok(near - T.stroke.max / 2 >= 2.95, `${name}: only ${near.toFixed(2)} px`);
  line.push(`${name} from ${scale.toFixed(1)}`);
});
console.log('ok  names clear the outline by 3 px: ' + line.join(', '));
