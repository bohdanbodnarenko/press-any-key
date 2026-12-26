// How the blocks talk, seen from far away: a few ribbons that stand for the real buses and hand over
// to the real wires as those come in. A ribbon brightens when its bus was really used since the last
// frame, and then fades, so that a pulse shorter than a frame can still be seen.
import { T } from '../ui/tokens.js';
import { smooth } from './board-view.js';
import { follow } from './wire-levels.js';

const WIDE = 5; // world units
const FADE = 0.35; // seconds
const IN_USE = 1; // seconds a ribbon stays lit after its last use while the machine plays too fast to follow: a pulse each time would only flash
const OUT = [0.6, 1.2]; // scales between which the ribbons give way to the wires

export function createBuses({ netlist, runtime, boxes, ramChanged }) {
  const { color } = T;
  const { pins } = netlist;
  const { rom, ram, kbd, processor: cpu, memio, videoPort: port, vram, ir, writeback } = boxes;
  const gm = runtime.gm;
  // Where the rows leave no strip at their right, the bus runs between the processor and the memories.
  // Where the memories and the keyboard stand over the processor, beside the screen, it comes down around the corner.
  const above = rom.y + rom.h < cpu.y, east = cpu.x + cpu.w + 26;
  const routed = ir.x + ir.w > cpu.x + cpu.w - 12, trunk = above ? east : routed ? (cpu.x + cpu.w + rom.x) / 2 : cpu.x + cpu.w - 12, side = kbd.x - 7, floor = cpu.y + cpu.h + 17, gap = memio.x + memio.w + 4;
  const irY = ir.y + 10, wbY = writeback.y + 20;
  const middle = vram.x + vram.w / 2, under = vram.y + vram.h + 6;
  // Up beside the memory port and in from its right; where the names of the rows stand there, in from below at its left edge.
  const toPort = !routed ? [[gap, floor], [gap, memio.y + 190], [memio.x + memio.w, memio.y + 190]]
    : [[memio.x + 8, floor], [memio.x + 8, memio.y + memio.h]];
  const west = (vram.x + vram.w + rom.x) / 2, roof = cpu.y - 10, between = (rom.x + rom.w + ram.x) / 2, shelf = (rom.y + rom.h + kbd.y) / 2, door = memio.x + memio.w + 7;
  const devices = above ? [
    { id: 'key', d: [[kbd.x, kbd.y + 65], [west + 16, kbd.y + 65], [west + 16, roof], [door, roof], [door, memio.y + 190], [memio.x + memio.w, memio.y + 190]] },
    { id: 'rom', d: [[rom.x, rom.y + 75], [west, rom.y + 75], [west, roof + 6], [trunk, roof + 6], [trunk, irY]] },
    { id: 'ram', d: [[ram.x, ram.y + 75], [between, ram.y + 75], [between, shelf], [west, shelf]] },
  ] : [
    // The key's code goes to the memory port, under the processor.
    { id: 'key', d: [[kbd.x, kbd.y + 65], [side, kbd.y + 65], [side, floor], ...toPort] },
    // Both memories answer on one bus: to the instruction latches, or to a register.
    { id: 'rom', d: [[rom.x, rom.y + 75], [trunk, rom.y + 75], [trunk, irY]] },
    { id: 'ram', d: [[ram.x, ram.y + 75], [trunk, ram.y + 75]] },
  ];
  const list = [
    ...devices,
    { id: 'fetch', d: [[trunk, irY], [ir.x + ir.w, irY]], end: true },
    { id: 'load', d: [[trunk, irY], [trunk, wbY], [writeback.x + writeback.w, wbY]], end: true },
    // Out to the screen: the address up the left edge, the data in from below.
    { id: 'address', d: [[port.x, port.y + 46], [5, port.y + 46], [5, vram.y + 23], [vram.x, vram.y + 23]] },
    { id: 'data', d: [[port.x, port.y + 24], [13, port.y + 24], [13, under], [middle, under], [middle, vram.y + vram.h]] },
  ];
  for (const b of list) { b.glow = b.left = 0; b.reach = b.d[b.d.length - 1][0]; }
  const byId = Object.fromEntries(list.map((b) => [b.id, b]));

  let time = -1, pictures = -1, cycles = -1, ramVersion = -1;

  /** Was this wire 1 at any moment since the last look? */
  function pulsed(net) {
    if (runtime.getVal()[net]) return true;
    if (gm.time <= time || time < 0) return false;
    return gm.history(net).events.some((e) => e.value === 1 && e.time > time);
  }
  const any = (nets) => { for (const n of nets) if (pulsed(n)) return true; return false; };
  const word = (nets) => { const v = runtime.getVal(); let w = 0; for (let i = 0; i < nets.length; i++) w |= v[nets[i]] << i; return w >>> 0; };

  function look() {
    const now = {};
    const val = runtime.getVal();
    now.key = pins.kbd.some((n) => val[n]);
    if (runtime.mode === 'fast') {
      // The gates hold one sampled instruction; what the program did in between shows in its results.
      now.rom = now.fetch = runtime.emu.cyc !== cycles && runtime.emu.pc < 0x10000;
      now.address = now.data = gm.vramGen !== pictures;
      now.ram = ramChanged();
      now.load = false;
    } else if (gm.time !== time) {
      // A load from the keyboard or the cycle counter does not come over the memories' bus.
      const region = (word(pins.address) >>> 16) & 3;
      now.fetch = any(pins['control.irWrite']);
      now.load = !!val[pins['control.fromLoad'][0]] && gm.state === 2 && region < 2;
      now.rom = now.fetch || (now.load && region === 0);
      now.ram = (now.load && region === 1) || gm.ramVersion !== ramVersion;
      now.address = now.data = any(pins['vram.writeLane']);
    }
    time = gm.time;
    pictures = gm.vramGen;
    cycles = runtime.emu.cyc;
    ramVersion = gm.ramVersion;
    return now;
  }

  function trace(ctx, b) {
    ctx.beginPath();
    b.d.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  }

  return {
    glow: (id) => byId[id].glow,
    /** stops: how far each ribbon that ends at a labelled row may come, in world x. */
    draw(view, stops) {
      const now = look();
      const fall = view.dt / FADE;
      const { playing, speeds, speedIndex } = runtime.transport, flow = playing && speeds[speedIndex].unit !== 'delay';
      for (const b of list) {
        b.left = now[b.id] ? IN_USE : b.left - view.dt;
        if (flow) b.glow += ((b.left > 0 ? 1 : 0) - b.glow) * follow(view.dt);
        else b.glow = now[b.id] ? 1 : Math.max(0, b.glow - fall);
      }
      const alpha = 1 - smooth(OUT[0], OUT[1], view.s);
      if (alpha <= 0) return;
      const { ctx } = view;
      view.world();
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(1.25, Math.min(3, WIDE * view.s)) * view.px;
      for (const b of list) {
        const last = b.d[b.d.length - 1];
        if (b.end) last[0] = Math.min(trunk - 6, stops[b.id] || b.reach);
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color.ink2;
      for (const b of list) { trace(ctx, b); ctx.stroke(); }
      for (const b of list) {
        if (b.glow <= 0) continue;
        ctx.globalAlpha = alpha * b.glow * (b === byId.key ? 1 : 0.7);
        ctx.strokeStyle = b === byId.key ? color.accent : color.light;
        trace(ctx, b);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.lineJoin = 'miter';
    },
  };
}
