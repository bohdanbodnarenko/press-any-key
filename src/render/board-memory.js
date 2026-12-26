// The two memories: the real bytes of the shared byte array, drawn as bits from afar and as words in
// hexadecimal up close. Bits and digits stand in the same places, so one turns into the other.
//
// A word is drawn as the 32-bit number the machine reads there, highest bit first: the same order as
// the row of the instruction register.
import { T } from '../ui/tokens.js';
import { disasm } from '../isa.js';
import { isInstruction } from '../explain.js';
import { present } from '../panels/model.js';
import { follow } from './wire-levels.js';
import { lastWrite, newestWrite, takeFresh, watchWrites } from './board-writes.js';
import { TOO_LARGE } from './sight.js';
import { STYLES, inside, makeSurface, mixed, smooth } from './board-view.js';

// The room the name takes at the top; the left edge stays clear for the real wires that enter there. For a box
// of 326 x 150: in a larger one both grow with it.
const HEADER = 44, PAD = 2, LEFT = 22, DRAWN = [326, 150];
const growth = (box) => Math.min(box.w / DRAWN[0], box.h / DRAWN[1]);
const DIGITS = 9; // eight and a space
const LINE = 1.22; // row height over type size
const LOOK = 0.6; // seconds between looks for changed bytes while the machine plays too fast to follow
// Too fast to follow, a mark that jumps from word to word would only flash. Then every word the machine has
// used within the last second glows, coming and going softly: the region the program is running in.
const REGION = 1; // seconds
const GLOW = 0.26; // strength of a full glow: a step in brightness too small to flash
const BEHIND = 0.13; // and behind digits, which must stay easy to read
const SMALLEST = 64, LARGEST = 4096; // bytes of RAM drawn: few, so that a byte that changes is seen from afar; more where they fit at the same size
const hex8 = (v) => (v >>> 0).toString(16).padStart(8, '0');

function createWords(box, words) {
  const k = growth(box), w = box.w - LEFT * k - PAD, h = box.h - HEADER * k - PAD;
  let best = null;
  for (let cols = 4; cols <= 32; cols += 2) {
    const rows = Math.ceil(words / cols);
    const em = Math.min(w / cols / DIGITS / 0.602, h / rows / LINE);
    if (!best || em > best.em) best = { cols, rows, em };
  }
  const { cols, rows, em } = best;
  // Never stretch a short program over the whole box: a word keeps the shape of a word.
  const cw = Math.min(w / cols, em * 0.602 * DIGITS * 1.15), ch = Math.min(h / rows, em * LINE * 1.3);
  return { x: box.x + LEFT * k, y: box.y + HEADER * k, cols, rows, cw, ch, em, words, w: cols * cw, h: rows * ch };
}

export function createMemory({ runtime, id, box, base, name }) {
  const { color } = T;
  const zero = mixed(color.ground, color.ink2, 0.55), one = mixed(color.ground, color.light, 0.72);
  const mem32 = new Uint32Array(runtime.mem.buffer);
  const rom = id === 'rom';
  let least = SMALLEST;
  while (least < LARGEST && createWords(box, least / 2).em >= createWords(box, SMALLEST / 4).em - 1e-9) least *= 2;
  let grid = null;
  let surface = null;
  let shadow = null; // the words as last drawn
  let lines = []; // text of each row, rebuilt when a word in it changes
  let program = null;
  let since = 0, seenVersion = -1;
  let news = false; // bytes changed since takeNews() was last asked
  let scale = 1; // of the last picture
  let used = 0; // bytes that are not zero up to the highest one
  let written = []; // the bytes the last write went to, as addresses
  const fetched = new Map(); // word -> brightness of its mark
  const glow = new Map(); // word -> { level, left }: how strongly it glows, and for how many seconds more it is in use

  if (!rom) watchWrites(runtime);

  function layout(words, ctx) {
    grid = createWords(box, words);
    surface = makeSurface(ctx, grid.cols * 18, grid.rows * 5);
    surface.pixels.fill(0);
    shadow = new Uint32Array(words);
    lines = new Array(grid.rows).fill(null);
    for (let i = 0; i < words; i++) paintWord(i, (shadow[i] = mem32[(base >> 2) + i]));
    surface.context.putImageData(surface.image, 0, 0);
  }

  // Sixteen bits over sixteen bits, two pixels tall each: close to square on the screen.
  function paintWord(i, word) {
    const { pixels, w } = surface;
    const at = Math.floor(i / grid.cols) * 5 * w + (i % grid.cols) * 18;
    for (let b = 0; b < 16; b++) {
      const high = (word >>> (31 - b)) & 1 ? one : zero, low = (word >>> (15 - b)) & 1 ? one : zero;
      pixels[at + b] = pixels[at + w + b] = high;
      pixels[at + 2 * w + b] = pixels[at + 3 * w + b] = low;
    }
  }

  function highest() {
    for (let i = (base + 0x10000 >> 2) - 1; i >= base >> 2; i--) if (mem32[i]) return i * 4 + 4 - base;
    return 0;
  }

  function look(ctx) {
    if (program !== runtime.program) {
      program = runtime.program;
      written = [];
      fetched.clear();
      glow.clear();
      used = rom ? program.bytes.length : highest();
      layout(rom ? Math.ceil(used / 4) : Math.max(least, used) >> 2, ctx);
      return;
    }
    if (rom) return;
    used = highest();
    let want = least;
    while (want < used && want < LARGEST) want *= 2;
    if (want > grid.words * 4) layout(want >> 2, ctx);
    let changed = false;
    for (let i = 0; i < grid.words; i++) {
      const v = mem32[(base >> 2) + i];
      if (v === shadow[i]) continue;
      changed = true;
      shadow[i] = v;
      lines[Math.floor(i / grid.cols)] = null;
      paintWord(i, v);
    }
    if (changed) news = true;
    if (changed) surface.context.putImageData(surface.image, 0, 0);
  }

  /** Does the machine play by itself so fast that single instructions cannot be followed? */
  function flowing() {
    const { playing, speeds, speedIndex } = runtime.transport;
    return playing && speeds[speedIndex].unit !== 'delay';
  }

  function use(i) {
    const g = glow.get(i);
    if (g) g.left = REGION; else glow.set(i, { level: 0, left: REGION });
  }

  function refresh(view) {
    const gate = runtime.mode === 'gate', flow = flowing();
    since += view.dt;
    const { gm } = runtime;
    if (!grid || program !== runtime.program || since >= LOOK || (gate && !flow && seenVersion !== gm.ramVersion)) {
      since = 0;
      seenVersion = gm.ramVersion;
      look(view.ctx);
    }
    // The instruction the wires belong to: the counter itself is one ahead at the end of an instruction.
    const at = rom ? present(runtime).address >>> 0 : -1, inside = at >= 0 && at < grid.words * 4;
    const fresh = rom ? [] : takeFresh(runtime);
    if (flow) {
      fetched.clear();
      written = [];
      if (inside) use(at >> 2);
      for (const a of fresh) use((a - base) >> 2);
      const share = follow(view.dt);
      for (const [i, g] of glow) {
        g.level += ((g.left > 0 ? 1 : 0) - g.level) * share;
        g.left -= view.dt;
        if (g.left <= 0 && g.level < 0.02) glow.delete(i);
      }
      return;
    }
    glow.clear();
    if (!rom) {
      written = newestWrite(runtime);
      return;
    }
    const fall = (view.dt * 1000) / T.motion.fast;
    for (const [i, a] of fetched) if (a <= fall) fetched.delete(i); else fetched.set(i, a - fall);
    if (inside) fetched.set(at >> 2, 1);
  }

  /** The region in use, softer towards its ends. */
  function paintGlow(view, clear, digits) {
    if (!glow.size) return;
    const { ctx } = view;
    const level = (i) => (glow.has(i) ? glow.get(i).level : 0);
    ctx.fillStyle = color.light;
    const near = new Set();
    for (const i of glow.keys()) for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < grid.words) near.add(k);
    for (const i of near) {
      const c = cell(i);
      if (c.y < clear) continue;
      ctx.globalAlpha = (GLOW + (BEHIND - GLOW) * digits) * Math.max(level(i), 0.4 * Math.max(level(i - 1), level(i + 1)));
      ctx.fillRect(c.x, c.y, grid.cw, c.h);
    }
    ctx.globalAlpha = 1;
  }

  function row(r) {
    if (lines[r] !== null) return lines[r];
    const out = [];
    for (let i = r * grid.cols; i < Math.min(grid.words, (r + 1) * grid.cols); i++) out.push(hex8(shadow[i]));
    return (lines[r] = out.join(' '));
  }

  const cell = (i) => ({ x: grid.x + (i % grid.cols) * grid.cw, y: grid.y + Math.floor(i / grid.cols) * grid.ch, w: grid.cw * 8 / 9, h: grid.ch });

  const digitsAt = (s) => smooth(11.7, 12.1, grid.em * s);
  /** Where one byte of a word stands: a pair of digits up close, eight bits of the picture from afar. */
  function byteBox(address, s) {
    const i = (address - base) >> 2, lane = address & 3, c = cell(i);
    if (digitsAt(s) > 0.5) return { x: c.x + (3 - lane) * c.w / 4, y: c.y, w: c.w / 4, h: c.h };
    return { x: c.x + (lane & 1 ? 0 : 8) * grid.cw / 18, y: c.y + (lane & 2 ? 0 : 2) * c.h / 5, w: 8 * grid.cw / 18, h: 2 * c.h / 5 };
  }
  /** Bytes written together are marked together, one box for each word. */
  function bytesBox(addresses, s) {
    const boxes = new Map();
    for (const a of addresses) {
      const i = (a - base) >> 2;
      if (i >= grid.words) continue;
      const b = byteBox(a, s), o = boxes.get(i);
      if (!o) { boxes.set(i, b); continue; }
      const x = Math.min(o.x, b.x), y = Math.min(o.y, b.y);
      boxes.set(i, { x, y, w: Math.max(o.x + o.w, b.x + b.w) - x, h: Math.max(o.y + o.h, b.y + b.h) - y });
    }
    return [...boxes.values()];
  }

  function outline(view, marks, ink, clear) {
    const { ctx } = view;
    const m = Math.max(0, 2 * view.px);
    ctx.lineWidth = Math.min(1.5, 0.75 + view.s / 4) * view.px;
    ctx.strokeStyle = ink;
    for (const [c, a] of marks) {
      if (c.y < clear - c.h) continue; // under the box's name
      ctx.globalAlpha = a;
      ctx.strokeRect(c.x - m / 2, c.y - m / 4, c.w + m, c.h * 0.9 + m / 2);
    }
    ctx.globalAlpha = 1;
  }

  return {
    header: HEADER * growth(box), left: LEFT * growth(box),
    get now() { return present(runtime).address >>> 0; },
    takeNews() { const n = news; news = false; return n; },
    get used() { return used; },
    get shown() { return grid ? grid.words * 4 : 0; },
    /** `clear` is the world y under the box's label: nothing is drawn above it. */
    draw(view, clear) {
      refresh(view);
      if (!view.sees(box)) return;
      const { ctx, s } = view;
      scale = s;
      const digits = digitsAt(s);
      view.world();
      if (digits < 1) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(box.x, clear, box.w, box.y + box.h - clear);
        ctx.clip();
        ctx.globalAlpha = 1 - digits;
        ctx.imageSmoothingEnabled = (grid.cw / 18) * s * view.dpr < 2;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(surface.canvas, grid.x, grid.y, grid.w, grid.h);
        ctx.imageSmoothingEnabled = false;
        ctx.restore();
      }
      paintGlow(view, clear, digits);
      if (rom) outline(view, [...fetched].filter(([i]) => i < grid.words).map(([i, a]) => [cell(i), a]), color.text, clear);
      else outline(view, bytesBox(written, s).map((b) => [b, 1]), color.text, clear);
      if (digits <= 0) return;
      // One string per row, in a size whose nine characters are exactly one column wide.
      view.screen();
      const probe = { font: `100px ${T.type.mono}`, track: '0px' };
      const px = (grid.cw * s) / DIGITS / (view.width('0', probe) / 100);
      const style = { font: `${px}px ${T.type.mono}`, track: '0px' };
      const first = Math.max(0, Math.floor((view.top - grid.y) / grid.ch));
      const last = Math.min(grid.rows, Math.ceil((view.bottom - grid.y) / grid.ch));
      for (let r = first; r < last; r++) view.text(row(r), view.X(grid.x), view.Y(grid.y + (r + 0.48) * grid.ch), style, color.text2, digits);
      ctx.globalAlpha = 1;
    },

    /** A word in this part of the drawing, or null: see sight.js. */
    sees(x1, y1, x2, y2) {
      if (!grid || grid.cw > Math.min(x2 - x1, y2 - y1) * TOO_LARGE * 2) return null; // two of its eight digits are enough
      const c = Math.max(0, Math.ceil((x1 - grid.x) / grid.cw - 0.8)), r = Math.max(0, Math.ceil((y1 - grid.y) / grid.ch - 0.75));
      const x = grid.x + (c + 0.1) * grid.cw, y = grid.y + (r + 0.25) * grid.ch;
      return c < grid.cols && r * grid.cols + c < grid.words && x <= x2 && y <= y2 ? { x: Math.max(x1, x), y: Math.max(y1, y) } : null;
    },

    pick(x, y, s) {
      if (!grid || !inside(box, x, y)) return null;
      // From afar the whole memory, framed on its words so that a double click arrives where they can be read.
      const whole = { kind: 'block', id, get label() { return name(); }, bbox: { x: grid.x - 6, y: grid.y - 6, w: grid.w + 6, h: grid.h + 10 } };
      const c = Math.floor((x - grid.x) / grid.cw), r = Math.floor((y - grid.y) / grid.ch), i = r * grid.cols + c;
      if (c < 0 || r < 0 || c >= grid.cols || i >= grid.words) return whole;
      const at = base + i * 4;
      if (rom) {
        if (grid.cw * s < 40) return whole;
        const word = mem32[at >> 2];
        return { kind: 'block', id: `rom@${at}`, label: `0x${at.toString(16).padStart(3, '0')}  ${isCode(at) ? disasm(word, at) : hex8(word)}`, bbox: cell(i) };
      }
      // Working memory is met byte by byte. From afar only a byte that the program has used is one to be met.
      const boxes = [0, 1, 2, 3].map((lane) => byteBox(at + lane, s));
      const off = (b) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));
      const lane = boxes.reduce((best, b, k) => (off(b) < off(boxes[best]) ? k : best), 0), byte = at + lane;
      if (boxes[lane].w * s < 8 || (grid.cw * s < 40 && !runtime.mem[byte] && !lastWrite(runtime, byte))) return whole;
      return { kind: 'block', id: `ram@${byte}`, get label() { return `0x${byte.toString(16)}  ${runtime.mem[byte].toString(16).padStart(2, '0')}`; },
        get bbox() { return byteBox(byte, scale); } }; // it turns from bits into digits while it is selected
    },
  };

  // The shapes of the letters are in the same memory, and are no instructions.
  function isCode(at) { return rom && isInstruction(runtime.program, at); }
}
