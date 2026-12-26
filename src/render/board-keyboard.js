// The keyboard: one cap per printable key, the held one in amber, and the eight wires that leave it.
//
// Where a program acts on certain keys only, as the game does, those caps stand out: a lighter cap with a
// lighter edge. That is a sign for the reader and not a state of the machine, so it is never amber.
//
// The cap lights the instant the key goes down (runtime.held), and for as long as the eight wires that leave the
// keyboard still carry its code. The eight bits are those wires, so they change when the machine sees the key.
// Slowed down, the machine takes a key only after it has been let go: its cap is not lit a second time for that press.
import { TOO_LARGE } from './sight.js';
import { T } from '../ui/tokens.js';
import { STYLES, inside, smooth } from './board-view.js';
import { keysRead } from './board-keys.js';
import { follow } from './wire-levels.js';

const OWED = 1.5; // seconds: a press the machine has taken, and no frame has seen on the wires, is remembered no longer

/**
 * Once a frame: which caps are lit. `pressed`: the cap under the reader's finger, `carried`: the cap whose code is on the
 * wires, or undefined; `fresh`: this press began now; `waiting`: the machine has not taken every key yet; `fall`: how much
 * a cap that goes out loses in this frame.
 */
export function lightCaps(caps, pressed, carried, code, fresh, waiting, dt, fall) {
  for (const c of caps) {
    if (c === pressed && fresh) c.owed = (c.owed || 0) + 1; // the wires will bring this one once more
    c.since = waiting || c === carried || c === pressed ? 0 : (c.since || 0) + dt;
    if (c.wired && c !== carried && c.owed) c.owed--; // they have, and have dropped it
    c.wired = c === carried;
    if (c.since > OWED) c.owed = 0;
    if (c === pressed || (!pressed && c === carried && !(c.owed && c.out))) { c.glow = 1; c.held = code; c.out = false; }
    else if (c.glow > 0) { c.glow = Math.max(0, c.glow - fall); c.out = true; }
  }
}

// Thirteen keys wide, so that a cap is as large as the box allows: on a phone it is met with a finger.
const ROWS = [
  { x: 0, keys: '1234567890-=', shift: '!@#$%^&*()_+' },
  { x: 0.5, keys: 'qwertyuiop[]', shift: 'QWERTYUIOP{}', last: 1.5 },
  { x: 0.75, keys: "asdfghjkl;'", shift: 'ASDFGHJKL:"' },
  { x: 1, keys: 'zxcvbnm,./\\`', shift: 'ZXCVBNM<>?|~' },
];
// The keys that send a code but print nothing: row, place, width, code, name on the cap.
const ROWS_OF_KEYS = 5;
const NAMED = [
  [0, 12, 1, 8, 'back'], [2, 11.75, 1.25, 13, 'enter'], [4, 0, 1.5, 27, 'esc'], [4, 1.5, 1.5, 9, 'tab'], [4, 3, 10, 32, ''],
];
const COLUMNS = 13;
const DRAWN = [326, 208]; // the box these measures are for; in a larger or smaller one all of them grow or shrink
const NAME = 16; // px the name of the block needs above the keys: far away they stand closer together for it
const RETURN = '\u21b5'; // for a cap too narrow for the word
const LINGER = 0.4; // seconds: while the machine plays, bits too small to read do not flash with every key of a fast typist
const SETTLED = 0.5; // seconds a key must have been followed before its cap gets the edge: with fast typing it would jump from cap to cap
const TOUCH = 14.5; // px a cap must measure before it takes a press: from here on its letter can be read

export function createKeyboard({ netlist, runtime, box, t }) {
  const { color, motion } = T;
  const wires = netlist.pins.kbd;
  let before = 0; // the key that was held in the last frame
  let edged = null, stood = 0; // the cap of the followed key, and for how many seconds it has been that one
  const k = Math.min(box.w / DRAWN[0], box.h / DRAWN[1]);
  const head = k > 1 ? 1 + (k - 1) * 0.5 : k; // the lines of text over and under the keys grow less than the keys
  const HEADER = 44 * head, LEFT = 8 * k, RIGHT = 6 * k, GAP = 2 * k, FOOT = 24 * head;
  const BIT = { pitch: 15 * head, size: 13 * head, y: 13 * head, right: 10 * head };
  const unit = (box.w - LEFT - RIGHT) / COLUMNS, PITCH_Y = (box.h - HEADER - FOOT) / ROWS_OF_KEYS;
  const caps = [];
  const byCode = new Map();
  const add = (cap, ...codes) => { caps.push(cap); for (const c of codes) byCode.set(c, cap); };
  ROWS.forEach((row, r) => {
    for (let i = 0; i < row.keys.length; i++) {
      const low = row.keys[i], high = row.shift[i];
      const letter = low >= 'a' && low <= 'z';
      add({
        x: box.x + LEFT + (row.x + i) * unit, y: box.y + HEADER + r * PITCH_Y, w: (i === row.keys.length - 1 && row.last ? row.last : 1) * unit - GAP, h: PITCH_Y - GAP,
        code: low.charCodeAt(0), low, high, letter, glow: 0, held: 0,
      }, low.charCodeAt(0), high.charCodeAt(0));
    }
  });
  for (const [r, x, w, code, name] of NAMED) {
    add({
      x: box.x + LEFT + x * unit, y: box.y + HEADER + r * PITCH_Y, w: w * unit - GAP, h: PITCH_Y - GAP,
      code, name: name && 'board.key.' + name, low: '', high: '', letter: false, glow: 0, held: 0,
    }, code);
  }
  // A cap whose letter cannot be read yet is no key: a press there would type a letter nobody chose.
  const large = (s) => (unit - GAP) * s >= TOUCH;
  const bits = Array.from(wires, (net, i) => ({
    net, bit: i, light: 0, left: 0,
    x: box.x + box.w - BIT.right - (i + 1) * BIT.pitch + (BIT.pitch - BIT.size), y: box.y + BIT.y, w: BIT.size, h: BIT.size,
  }));

  const bitsAt = (s) => smooth(84, 96, (box.w - BIT.right - 8 * BIT.pitch) * s); // from afar the name of the block needs their place
  const headerAt = (s) => Math.min(box.h * 0.6, Math.max(HEADER, NAME / s));
  /** The caps as they stand at this scale. */
  function standing(s) {
    const header = headerAt(s);
    if (header === HEADER) return caps;
    const flat = (box.h - header) / (box.h - HEADER);
    return caps.map((c) => ({ ...c, y: box.y + header + (c.y - box.y - HEADER) * flat, h: c.h * flat }));
  }

  /** One path for many caps: rounded when big enough to see it. */
  function trace(ctx, list, s) {
    ctx.beginPath();
    for (const c of list) {
      if (s * k > 0.8) ctx.roundRect(c.x, c.y, c.w, c.h, 3 * k);
      else ctx.rect(c.x, c.y, c.w, c.h);
    }
  }

  // A 0 of the followed key is dim amber, as on the wires that go on from here, but only while the machine stands (at the read of the port):
  // with somebody typing in real time it would flash 4 to 5 times a second.
  const ownZero = (b) => !runtime.transport.playing && runtime.accent?.[b.net];
  const inkOf = (b, val) => (val[b.net] ? color.accent : ownZero(b) ? color.accentDim : color.ink2);

  function drawStubs(view, val) {
    // Each bit's wire: down from its cell, left, and to its pin on the edge of the box.
    const a = smooth(1.1, 1.7, view.s * Math.min(1, k));
    if (a <= 0) return;
    const { ctx } = view;
    ctx.lineWidth = Math.min(1.25, view.s * 0.6) * view.px;
    for (const ink of [color.ink2, color.accentDim, color.accent]) {
      ctx.globalAlpha = a;
      ctx.strokeStyle = ink;
      ctx.beginPath();
      for (const b of bits) {
        if (inkOf(b, val) !== ink) continue;
        const lane = b.y + b.h + (3 + (7 - b.bit) * 1.4) * head, x = box.x - 1 - b.bit * 1.4, pin = box.y + 58 + b.bit * 2;
        ctx.moveTo(b.x + b.w / 2, b.y + b.h);
        ctx.lineTo(b.x + b.w / 2, lane);
        ctx.lineTo(x, lane);
        ctx.lineTo(x, pin);
        ctx.lineTo(box.x, pin);
      }
      ctx.stroke();
    }
  }

  return {
    caps, bits, unit, k, head, headerAt,
    /** How far to the right the name of the block may reach. */
    nameEnd: (s) => (bitsAt(s) > 0 ? bits[7].x : box.x + box.w),
    footY: box.y + box.h - 14 * head,

    draw(view) {
      const { ctx, s } = view;
      const live = runtime.getVal(), held = runtime.held, onWires = wires.reduce((sum, net, i) => sum | (live[net] << i), 0);
      lightCaps(caps, byCode.get(held), byCode.get(onWires), held || onWires, held !== before, runtime.pendingKeys > 0, view.dt, (view.dt * 1000) / motion.base);
      before = held;
      if (!view.sees({ x: box.x - 14, y: box.y, w: box.w + 14, h: box.h })) return;
      const val = runtime.getVal();
      view.world();
      ctx.globalAlpha = 1;
      const read = keysRead(runtime), shown = standing(s), wanted = read ? shown.filter((c) => read.includes(c.code)) : [];
      trace(ctx, shown, s);
      ctx.fillStyle = color.ink1;
      ctx.fill();
      if (wanted.length) {
        trace(ctx, wanted, s);
        ctx.fillStyle = color.ink2;
        ctx.fill();
      }
      // From afar the outline is what makes a cap: 3:1 on the ground, inside the cap, with a clear pixel between two.
      const line = view.px, slack = Math.max(0, line - GAP);
      ctx.lineWidth = line;
      ctx.strokeStyle = color.ink3;
      const edge = (list) => { trace(ctx, list.map((c) => ({ x: c.x + line / 2, y: c.y + line / 2, w: c.w - line - slack, h: c.h - line - slack })), s); ctx.stroke(); };
      edge(shown);
      if (wanted.length) {
        ctx.strokeStyle = color.text;
        edge(wanted);
      }
      // The key that is being followed keeps an amber edge after it is let go, as everything of it on the board is amber.
      const { mode, tracker, thread, keyInfo } = runtime;
      const mine = byCode.get((mode === 'fast' ? tracker : thread)?.key || keyInfo?.code), own = mine && shown[caps.indexOf(mine)];
      stood = mine === edged ? stood + view.dt : 0;
      edged = mine;
      if (own && stood >= SETTLED) {
        ctx.strokeStyle = color.accent;
        edge([own]);
      }
      for (const c of shown) {
        if (c.glow <= 0) continue;
        ctx.globalAlpha = c.glow;
        ctx.fillStyle = color.accent;
        trace(ctx, [c], s);
        ctx.fill();
      }
      // The port's eight bits, highest at the left. They are the pressed key, so a 1 is amber.
      ctx.globalAlpha = 1;
      const { playing, speeds, speedIndex } = runtime.transport;
      const exact = !playing || speeds[speedIndex].unit === 'delay' || BIT.size * s >= 12, there = bitsAt(s);
      for (const b of bits) {
        b.left = val[b.net] ? LINGER : b.left - view.dt;
        if (exact) b.light = val[b.net];
        else b.light += ((b.left > 0 ? 1 : 0) - b.light) * follow(view.dt);
        if (there <= 0) continue;
        ctx.globalAlpha = there;
        ctx.fillStyle = ownZero(b) ? color.accentDim : color.ink1;
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.fillStyle = color.accent;
        ctx.globalAlpha = b.light * there;
        if (b.light > 0.01) ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.globalAlpha = there;
        // The key asks for a 1 here and the machine has not taken it yet: an outline, not a lit bit.
        if (exact && ((runtime.held >> b.bit) & 1) && !val[b.net]) {
          const line = Math.max(1, Math.min(2, view.s)) * view.px;
          ctx.strokeStyle = color.accent;
          ctx.lineWidth = line;
          ctx.strokeRect(b.x + line / 2, b.y + line / 2, b.w - line, b.h - line);
        }
      }
      ctx.globalAlpha = 1;
      drawStubs(view, val);

      view.screen();
      ctx.textAlign = 'left';
      const digit = smooth(12, 15, BIT.size * s);
      if (digit > 0) {
        for (const b of bits) {
          const on = val[b.net];
          view.text(on ? '1' : '0', view.X(b.x + b.w / 2) - view.width('0', STYLES.value) / 2, view.Y(b.y + b.h / 2), STYLES.value,
            on ? color.ground : ownZero(b) ? color.text : color.text2, digit);
        }
      }
      // Legends come in when a cap has room for 12 px type, and grow with the cap from there.
      const size = Math.min(unit * 0.5, PITCH_Y * 0.6) * s;
      const legend = smooth(13, 16, (unit - GAP) * s);
      if (legend > 0) {
        const style = { ...STYLES.value, font: `${Math.max(12, size)}px ${T.type.sans}` };
        const word = { ...style, font: `${Math.max(12, size * 0.8)}px ${T.type.sans}` };
        const half = { ...style, font: `${Math.max(12, Math.min(size, (PITCH_Y - GAP) * 0.38 * s))}px ${T.type.sans}` };
        const two = smooth(24, 30, (PITCH_Y - GAP) * s);
        for (const c of caps) {
          const full = c.name ? t(c.name) : '', tight = full && view.width(full, word) > c.w * s - 6;
          const name = c.name && (tight && c.code === 13 ? RETURN : full), idle = name || (c.letter ? c.high : c.low);
          const pair = !c.letter && c.high && two > 0.5;
          const font = pair ? half : c.name ? word : style; // two signs on one cap: each has half its height
          const write = (text, font, y, ink, a) => { if (a > 0) view.text(text, view.X(c.x + c.w / 2) - view.width(text, font) / 2, view.Y(c.y + c.h * y), font, ink, legend * a); };
          // The pressed sign goes out as the resting one comes in. Changed in one step, they would flash twice for one press.
          const rest = 1 - c.glow;
          write(name || (c.held !== 32 && c.glow > 0 ? String.fromCharCode(c.held) : idle), c.name ? word : style, 0.52, color.ground, c.glow);
          write(idle, font, pair ? 0.72 : 0.52, read && !read.includes(c.code) ? color.text2 : color.text, rest);
          if (pair) write(c.high, half, 0.29, color.text2, two * rest);
        }
      }
      ctx.globalAlpha = 1;
    },

    /** The code of the cap at a world point, or 0. With a scale: 0 also while the caps are too small to read. */
    keyAt(x, y, s) {
      if (!inside(box, x, y) || (s !== undefined && !large(s))) return 0;
      const c = caps.find((k) => inside({ x: k.x, y: k.y, w: k.w + GAP, h: k.h + GAP }, x, y));
      return c ? c.code : 0;
    },

    /** A letter on a cap in this part of the drawing, or null: see sight.js. The space bar bears none. */
    sees(x1, y1, x2, y2) {
      const c = Math.min(x2 - x1, y2 - y1) * TOO_LARGE, k = caps.find((b) => b.code !== 32 && b.h <= c && b.x + b.w * 0.6 >= x1 && b.x + b.w * 0.4 <= x2 && b.y + b.h * 0.6 >= y1 && b.y + b.h * 0.4 <= y2);
      return k ? { x: k.x + k.w / 2, y: k.y + k.h / 2 } : null;
    },

    pick(x, y, s) {
      if (!inside(box, x, y)) return null;
      const b = bits.find((k) => inside(k, x, y));
      if (b && b.w * s >= 8) return { kind: 'cell', id: `kbd[${b.bit}]`, net: b.net, label: netlist.netName(b.net), bbox: { x: b.x, y: b.y, w: b.w, h: b.h } };
      const c = caps.find((k) => inside(k, x, y));
      if (c && large(s)) return { kind: 'block', id: 'key:' + c.code, get label() { return c.name ? t(c.name) : c.code === 32 ? t('key.space') : c.letter ? c.high : c.low; }, bbox: { x: c.x, y: c.y, w: c.w, h: c.h } };
      return null;
    },
  };
}
