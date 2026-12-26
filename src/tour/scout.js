// A dry run of one keystroke on the fast model, over copied memory: it tells the tour when each thing
// will happen in the gates (cycle counts are the same in both models) and the numbers for its words.
//
// scoutKey(program, mem, snapshot) -> plan | null
//   program   { labels, lines }     mem   the machine's memory (its first half is the program)
//   snapshot  { code, arch, ram }   the machine just before the key (runtime.keySnapshot)
// null when the key draws nothing: a control key, or a program without the tour's labels.
//
// freshKey(program, code) -> snapshot: the same key on a machine that has just been switched on, given to it
//   right after the program has looked at the keyboard for the first time and found nothing. The tour replays
//   this one. The machine counts its own clock cycles, and that counter is made of gates: replayed from the
//   reader's own moment, the same key would switch some tens of gates more or fewer each time.
//
// plan.quiet is when the program has done all it does for the key and asks for the next one: after its first
// letter it has wiped its greeting by then.
// plan.rows are the letter's eight rows of dots as bytes, top first, the leftmost dot in bit 7.
// plan.read, plan.index, plan.store, plan.end are clock cycles counted from the key: the start of the
// instruction that reads the key, of the subtraction, of the store that lights the first pixel, and
// the end of the store that finishes the letter. plan.cycles and plan.instr count the whole way from the
// key to the letter. A key can come while the program is still busy (drawing the letter before it, say):
// then plan.snapshot is the same machine just before it reads the key, and the four count from there.
import { Emu } from '../emu.js';
import { decode } from '../decode.js';
import { KeystrokeThread } from '../../programs/thread/tracker.js';

const LABELS = ['tour_read', 'tour_index', 'tour_store'];
const GLYPH_ROWS = 8;
const LIMIT = 6000; // instructions: longer than clearing a full screen and drawing a letter
const PATIENCE = 24; // cycles: a longer wait for the program to look at the keyboard is not replayed
const LEAD = 6; // cycles kept before that look: one round of the waiting loop
const BOOT_LIMIT = 40000;

/** The bit where the key starts a carry in a + b, or -1. */
const firstCarry = (a, b) => {
  const both = (a & b) >>> 0;
  return both ? 31 - Math.clz32(both & -both) : -1;
};

/** All 33 carries of a + b, carry-in first. */
export function carriesOf(a, b) {
  const out = [0];
  for (let i = 0; i < 32; i++) out.push(+(((a >>> i) & 1) + ((b >>> i) & 1) + out[i] > 1));
  return out;
}

export function scoutKey(program, mem, snapshot) {
  const { labels } = program;
  if (LABELS.some((name) => labels[name] === undefined)) return null;
  const own = mem.slice();
  own.set(snapshot.ram, 0x10000);
  const emu = new Emu(own);
  emu.setArch({ ...snapshot.arch, kbd: snapshot.code, mem: own });
  const thread = new KeystrokeThread(emu);
  const start = emu.cyc;
  const plan = { code: snapshot.code, read: -1, index: -1, store: -1, end: -1, instr: 0, cycles: 0, pixels: 0, rows: [] };
  let left = 0; // rows of the letter still to store
  let held = null; // operands the adder keeps from the instruction before
  for (let n = 1; n <= LIMIT; n++) {
    const at = (emu.cyc - start) >>> 0, { pc } = emu, x = emu.x;
    const d = decode((own[pc] | (own[pc + 1] << 8) | (own[pc + 2] << 16) | (own[pc + 3] << 24)) >>> 0);
    const a = d.a === 'rs1' ? x[d.rs1] : d.a === 'pc' ? pc : 0, b = d.b === 'rs2' ? x[d.rs2] : d.imm;
    if (pc === labels.tour_index && plan.read >= 0 && plan.index < 0) {
      plan.index = at;
      Object.assign(plan, { a: a >>> 0, b: b | 0, sum: (a + b) | 0, from: firstCarry(a, b), to: 31 });
      // Does the front of the carry really travel, or were the upper carries up already?
      const before = carriesOf(held.a, held.b);
      plan.travels = plan.from >= 0 && !before.slice(plan.from + 2).includes(1);
      left = GLYPH_ROWS;
    }
    // A branch computes its target last, so that is what stays in the adder.
    held = d.kind === 'BRANCH' ? { a: pc, b: d.imm } : { a, b };
    const wasRead = thread.key !== null;
    const { events } = thread.step();
    if (!wasRead && thread.key !== null) {
      if (pc !== labels.tour_read) return null;
      plan.read = at;
      emu.kbd = 0; // the finger may leave once the program has read the key
    }
    if (pc !== labels.tour_store || !left) continue;
    left--;
    const lit = events.filter((e) => e.type === 'pixel');
    plan.pixels += lit.length;
    const { value } = events.find((e) => e.type === 'memory' && e.region === 'vram') || { value: 0 };
    plan.rows.push(value & 255);
    if (lit.length && plan.store < 0) {
      Object.assign(plan, { store: at, row: GLYPH_ROWS - 1 - left, address: lit[0].address, bit: lit[0].bit, data: value, x: lit[0].x, y: lit[0].y });
    }
    if (left) continue;
    if (plan.store < 0) return null;
    plan.quiet = plan.end = plan.cycles = (emu.cyc - start) >>> 0;
    plan.instr = n;
    for (let more = 0; more < LIMIT && emu.pc !== labels.tour_read; more++) emu.step();
    if (emu.pc === labels.tour_read) plan.quiet = (emu.cyc - start) >>> 0;
    plan.snapshot = snapshot;
    if (plan.read > PATIENCE) skipWait(plan, mem, snapshot);
    plan.glyph = { x: plan.x & ~7, y: plan.y - plan.row, w: 8, h: GLYPH_ROWS };
    return plan;
  }
  return null;
}

/** Nothing depends on the key before it is read, so the replay may begin where the reading is near. */
function skipWait(plan, mem, snapshot) {
  const own = mem.slice();
  own.set(snapshot.ram, 0x10000);
  const emu = new Emu(own);
  emu.setArch({ ...snapshot.arch, kbd: 0, mem: own });
  const start = emu.cyc;
  while (((emu.cyc - start) >>> 0) < plan.read - LEAD) emu.step();
  const skipped = (emu.cyc - start) >>> 0;
  for (const when of ['read', 'index', 'store', 'end', 'quiet']) plan[when] -= skipped;
  plan.snapshot = { ...snapshot, arch: emu.getArch(), ram: own.slice(0x10000) };
}

const waiting = new WeakMap(); // the program -> its machine at that moment
export function freshKey(program, code) {
  if (!waiting.has(program)) {
    const mem = new Uint8Array(0x20000);
    mem.set(program.bytes);
    const emu = new Emu(mem);
    emu.reset();
    for (let i = 0; i < BOOT_LIMIT && emu.pc !== program.labels.tour_read; i++) emu.step();
    emu.step();
    waiting.set(program, { arch: emu.getArch(), ram: mem.slice(0x10000), typed: '' });
  }
  return { code, ...waiting.get(program) };
}

/** A plan for a sample key on a machine of its own, for the text version before any key was pressed. */
export function samplePlan(program, code) {
  const mem = new Uint8Array(0x20000);
  mem.set(program.bytes);
  return scoutKey(program, mem, freshKey(program, code));
}
