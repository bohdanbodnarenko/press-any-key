// The first picture. Building the gate-level machine takes most of a second; its screen does not have to
// wait for it. This assembles the boot program, runs it on the instruction-level model to the first time
// it looks at the keyboard, and shows that video memory where the opening view of the machine will have it.
//
// Nothing here is a likeness: the picture is drawn by the same scene, camera and label code as the
// machine's, given a board that so far holds only its screen. So when the machine takes over, the
// screen does not change by a pixel and the other parts appear around it.
import { T } from './tokens.js';
import { Camera } from './camera.js';
import { openingInset } from './intro.js';
import { HDL } from '../hdl.js';
import { Emu, runToKeyboard } from '../emu.js';
import { assemble } from '../asm.js';
import { BOARD } from '../machine/lantern.js';
import { VIDEO } from '../machine/memory.js';
import { createScene } from '../render/scene.js';
import { screenLabel } from '../render/board.js';
import { openingView } from '../render/board-places.js';
import { createLabels } from '../render/board-labels.js';
import { View } from '../render/board-view.js';

/** The board with nothing on it but the screen's cells, one wire each. */
export function screenOnly() {
  const hdl = new HDL('machine', ...BOARD.machine, false);
  hdl.block('vram', ...BOARD.vram, () =>
    hdl.array('vram', ...BOARD.screen, VIDEO.cell, VIDEO.cell, VIDEO.rows, VIDEO.cols, hdl.bus('vram', VIDEO.rows * VIDEO.cols)));
  return hdl.build();
}

/** The video memory of a program that has just reached its first look at the keyboard. */
export function firstScreen(source) {
  const mem = new Uint8Array(0x20000);
  mem.set(assemble(source).bytes);
  const emu = new Emu(mem);
  runToKeyboard(emu);
  return emu.vram;
}

/** Shows the picture in page.main. Returns { leave(camera, still), remove() }. */
export function paintFirst({ page, source, t }) {
  const netlist = screenOnly(), [screen] = netlist.arrays, [block] = netlist.blocks.children;
  const bytes = firstScreen(source), values = new Uint8Array(netlist.nNets);
  screen.qNet.forEach((net, i) => { values[net] = (bytes[i >> 3] >> (7 - (i & 7))) & 1; });
  const view = new View(), labels = createLabels([screenLabel({ block, screen, t })]);
  view.first = true;
  const board = {
    draw() {},
    labels(ctx, cam, viewport, detail, frame) {
      view.begin(ctx, cam, viewport, frame);
      labels.draw(view);
    },
  };
  const scene = createScene({ netlist, getVal: () => values, T, t: (key) => t('block.' + key), board });

  const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 3 : Infinity); // the same limit as FINEST in app.js, so the canvas keeps its size when the app takes over
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  page.dock.before(canvas);
  const cam = new Camera({ bounds: scene.bounds });
  cam.setViewport(w, h);
  const { inset, safe } = openingInset(page);
  cam.inset = inset;
  cam.set(openingView({ machine: scene.home, vram: block, screen }, { w, h, floor: inset.b, safe }));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = T.color.ground;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  scene.draw(ctx, cam, { w, h, dpr, free: cam.free }, { now: 0, dt: 0 });

  const remove = () => canvas.remove();
  return {
    /** The machine is drawn underneath: fade to it, or cut if the two would not coincide. */
    leave(to, still) {
      const same = to.x === cam.x && to.y === cam.y && to.s === cam.s && innerWidth === w && innerHeight === h;
      if (still || !same) return remove();
      canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: T.motion.base, fill: 'forwards' }).finished.then(remove, remove);
    },
    remove,
  };
}
