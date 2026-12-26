// The gates seen from far away: one small square per gate, as bright as its output is a 1.
//
// Every square is a real gate at its real place, drawn at the brightness wire-levels.js gives its wire:
// the output itself, or, while the machine plays too fast to follow, the share of the time in which it
// is 1, so that nothing flickers.
//
// On the board with routed wires the gates stand far apart: from afar each is a larger square there. The
// wires between them are wire-afar.js's.
import { T } from '../ui/tokens.js';
import { makeSurface, mixed, smooth } from './board-view.js';
import { keyOf, LOOKS, valueOf } from './wire-levels.js';

const UNIT = 2; // world units per bitmap pixel: a gate is 2 x 2 of them
const AFAR = 4; // the same from far away on the routed board
const NEARER = [0.5, 0.8]; // the scales between which the larger squares give way
const LAMPS = [1, 2.2]; // the scales between which the scene's own gate lamps take over
const BRIGHT = 0.5; // a lit gate stays behind the lit latches, which hold the numbers

export function createGateField({ netlist }) {
  const { gX, gY, gOut, nGates, arrays } = netlist, routed = !!netlist.gateTerminals;
  const region = netlist.blocks.children.map((b) => b.bbox ?? b)[0];
  const field = (netlist.blocks.children ?? []).filter((b) => b.id === 'processor' || b.id === 'vram').map((b) => b.bbox ?? b);
  const grids = arrays.filter((a) => !a.parentArray);
  const outside = (g) => !grids.some((a) => gX[g] >= a.x && gY[g] >= a.y && gX[g] < a.x + a.cols * a.cw && gY[g] < a.y + a.rows * a.ch);
  const { color } = T;
  const inks = Uint32Array.from({ length: LOOKS }, (_, look) => {
    const v = valueOf(look), k = keyOf(look);
    const plain = mixed(color.ink1, color.light, v * BRIGHT), amber = mixed(color.ink1, color.accent, 0.35 + v * 0.65);
    let ink = 0xff000000;
    for (const at of [0, 8, 16]) ink |= Math.round(((plain >> at) & 255) * (1 - k) + ((amber >> at) & 255) * k) << at;
    return ink >>> 0;
  });

  // The processor is dense: a bitmap. The drivers around the screen are few and far apart: strips.
  const parts = [];
  function part(x, y, w, h) {
    const ids = [];
    for (let g = 0; g < nGates; g++) {
      if (gX[g] >= x && gY[g] >= y && gX[g] < x + w && gY[g] < y + h && outside(g)) ids.push(g);
    }
    if (ids.length) for (const unit of routed ? [AFAR, UNIT] : [UNIT]) parts.push({ x, y, w, h, unit, ids: Int32Array.from(ids), shown: new Uint8Array(ids.length).fill(255), surface: null });
  }
  const cpu = field.find((b) => b !== region) ?? region;
  const screen = grids.find((a) => a.id === 'vram');
  part(cpu.x, cpu.y, cpu.w, cpu.h);
  if (screen) {
    const right = screen.x + screen.cols * screen.cw, low = screen.y + screen.rows * screen.ch;
    part(region.x, region.y, right - region.x, screen.y - region.y);
    part(region.x, screen.y, screen.x - region.x, low - screen.y);
    part(region.x, low, right - region.x, region.y + region.h - low);
  }

  function paint(view, p, looks) {
    const { unit } = p;
    p.surface ??= makeSurface(view.ctx, Math.ceil(p.w / unit), Math.ceil(p.h / unit));
    const { pixels, w, context, image, canvas } = p.surface;
    let y1 = Infinity, y2 = -1;
    for (let i = 0; i < p.ids.length; i++) {
      const g = p.ids[i], look = looks[gOut[g]];
      if (look === p.shown[i]) continue;
      p.shown[i] = look;
      const ink = inks[look];
      const px = ((gX[g] - p.x) / unit) | 0, py = ((gY[g] - p.y) / unit) | 0, at = py * w + px;
      pixels[at] = pixels[at + 1] = pixels[at + w] = pixels[at + w + 1] = ink;
      if (py < y1) y1 = py;
      if (py + 2 > y2) y2 = py + 2;
    }
    if (y2 > 0) context.putImageData(image, 0, 0, 0, y1, w, y2 - y1);
    view.ctx.drawImage(canvas, p.x, p.y, p.surface.w * unit, p.surface.h * unit);
  }

  return {
    draw(view, levels) {
      const weight = 1 - smooth(LAMPS[0], LAMPS[1], view.s), { ctx } = view;
      const nearer = routed ? smooth(NEARER[0], NEARER[1], view.s) : 1;
      for (const p of parts) {
        const alpha = weight * (p.unit === UNIT ? nearer : 1 - nearer);
        if (alpha <= 0.01 || !view.sees(p)) continue;
        ctx.globalAlpha = alpha;
        ctx.imageSmoothingEnabled = view.s * view.dpr * p.unit < 1.5;
        paint(view, p, levels.look);
      }
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = 1;
    },
  };
}
