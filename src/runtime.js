// The runtime: one machine, two models of it, and the clock the reader controls.
//
//   gate model   GateMachine: 42,783 gates, one unit delay each. It is what the drawing shows.
//   fast model   Emu: one instruction at a time, same cycle counts. It runs when time is fast.
//
// Both hold the same architectural state and share one ROM/RAM array. State moves between them only
// at an instruction boundary (SPEC 5). The drawing always reads the gate model's wires: when the fast
// model runs, its state is copied into the gates once a frame and the gates then run the instruction
// that comes next, so what is drawn is always a real instruction on the real state, sampled.
// Pausing from real time winds the gates back about one frame and replays it gate by gate, so the
// reader can step back at once.
//
// createRuntime({ programs, start }) -> runtime
//   runtime.gm, runtime.emu, runtime.netlist, runtime.probes
//   runtime.getVal()            Uint8Array of wire values (stable object)
//   runtime.accent              Uint8Array(nNets): 1 where a wire carries the followed keystroke
//   runtime.mode                'gate' | 'fast'
//   runtime.program             { name, source, bytes, labels, lines }
//   runtime.load(name)          load a program and reset
//   runtime.reset()
//   runtime.key(code)           the key held down (0 = none). Presses and releases queue in machine
//                               time: each is applied at an instruction boundary, after the program
//                               has read the keyboard port since the one before. None is lost.
//   runtime.pendingKeys         presses still waiting in that queue
//   runtime.typed               the characters the program has read from the port, newest last
//   runtime.screenText()        the same, as words for a screen reader
//   runtime.thread              the gate-level keystroke thread (events, key, vram, registers)
//   runtime.keyInfo             { code, appliedCycle, readCycle, pixelCycle } of the last key
//   runtime.runUntil(test, max) gate model, by phases, until test(runtime) is true; returns true if met
//   runtime.playUntil(test, speedIndex, rate)  play visibly at a gate speed, pause when test(runtime) is
//                               true; rate (optional) replaces the speed's own steps per second until then
//   runtime.rewindToKey()       back to just before the last key, paused, gate model; returns its code
//   runtime.keySnapshot         { code, arch, ram, typed } taken just before the last key was applied
//   runtime.transport           SPEC 10 transport
//   runtime.inspector           SPEC 10 inspector
//   runtime.on(fn)              called after every change of machine state
import { Emu, readsKeyboard, runToKeyboard } from './emu.js';
import { GateMachine, CLOCK_LENGTHS } from './gatemachine.js';
import { assemble } from './asm.js';
import { disasm } from './isa.js';
import { KeystrokeThread } from '../programs/thread/tracker.js';
import { t } from './strings.js';
import { explain } from './explain.js';

export const REAL_HZ = 10000; // Lantern's nominal clock: cycles per second at "real time"
// The most time one frame of the page may spend stepping the gate model at a paced speed (see
// transport.tick and runtime.tickBudgetMs).
export const TICK_BUDGET_MS = 4;
const PHASE_SIGN = ['\u03c61', '\u2192\u03c62', '\u03c62', '\u2192\u03c61'];
const STATE = ['F', 'X', 'M', 'T'];
const HOLD_LIMIT = 4000; // instructions a key may wait to be read before the next key event applies

// Each speed is about ten times the one before.
export const SPEEDS = [
  { id: 'delay', labelKey: 'speed.delay', unit: 'delay', rate: 6 },
  { id: 'slow', labelKey: 'speed.slow', unit: 'delay', rate: 60 },
  { id: 'instr', labelKey: 'speed.instr', unit: 'phase', rate: 40 },
  { id: 'cycle', labelKey: 'speed.cycle', unit: 'cycle', rate: REAL_HZ / 100 },
  { id: 'tenth', labelKey: 'speed.tenth', unit: 'cycle', rate: REAL_HZ / 10 },
  { id: 'real', labelKey: 'speed.real', unit: 'fast', rate: REAL_HZ },
];
const REPLAY_MIN = 100; // cycles of gate-level history rebuilt when pausing from real time
const REPLAY_MAX = 1500;

export function createRuntime({ programs, start = 'boot' }) {
  const mem = new Uint8Array(0x20000);
  const gm = new GateMachine(mem);
  const emu = new Emu(mem);
  const netlist = gm.netlist;
  const sim = gm.sim;
  const thread = gm.activateThread(); // made once so that its mask is one stable array
  gm.thread = null;
  const accent = thread.mask;
  const tracker = new KeystrokeThread(emu);
  const subs = new Set();
  const watchers = new Set();
  const built = {};

  const rt = {
    gm, emu, netlist, probes: gm.probes, accent, thread, tracker, mode: 'fast', program: null,
    keyInfo: null, keySnapshot: null, stopWhen: null, held: 0, typed: '',
    // The stepping budget of transport.tick: 0 = none. The page sets TICK_BUDGET_MS. `clock` is the
    // time source it reads (a test may replace it); `shortFrames` counts the frames it cut short.
    tickBudgetMs: 0, clock: () => performance.now(), shortFrames: 0,
    get pendingKeys() { let n = 0; for (const c of keyQueue) if (c) n++; return n; },
    // What the machine's screen says, in words. Before the first key the boot program's own prompt is
    // there (its register s9 says so, and the words are read from the program's bytes).
    // A program that writes words of its own (the game, the reader's program) is read from the
    // screen's dots: each cell of eight by eight is looked up in the font the program carries.
    // While the dots agree with what was typed, the typed text is given (it keeps its line breaks).
    screenText() {
      const read = readScreen();
      if (read === null) return rt.typed || promptText();
      if (!rt.typed) return read || promptText();
      const squeeze = (text) => text.replace(/\s+/g, '');
      return !read || squeeze(read) === squeeze(rt.typed) ? rt.typed : read;
    },
    getVal: () => sim.val,
    on(fn) { subs.add(fn); return () => subs.delete(fn); },
  };

  function promptText() {
    const at = rt.program.labels.boot_prompt;
    const x = rt.mode === 'fast' ? emu.x : gm.x;
    if (at === undefined || x[25] !== 1) return '';
    let text = '';
    for (let i = at; i < at + 40 && mem[i] >= 32 && mem[i] < 127; i++) text += String.fromCharCode(mem[i]);
    return text;
  }

  // The words on the screen, read from video memory through the running program's own font
  // (95 glyphs of eight bytes from the space on). null when the program has no font.
  // A cell that holds dots but no letter of the font (a drawing) reads as a space.
  let glyphs = null, glyphsOf = null;
  const LAMPS = { '~BBBB~': '0', '~~~~~~': '1' }; // the six rows of a lamp of the game, empty and lit (programs/loom.inc.s)
  function readScreen() {
    // `font` in the built-in programs, `letters` in a program written in the page's editor.
    const labels = rt.program ? rt.program.labels : {};
    const at = labels.font !== undefined ? labels.font : labels.letters;
    if (at === undefined) return null;
    if (glyphsOf !== rt.program) {
      glyphs = new Map();
      for (let g = 94; g >= 1; g--) {
        let key = '';
        for (let y = 0; y < 8; y++) key += String.fromCharCode(mem[at + g * 8 + y]);
        glyphs.set(key, String.fromCharCode(32 + g));
      }
      glyphsOf = rt.program;
    }
    const fast = rt.mode === 'fast', nets = gm.machine.vram, val = sim.val;
    const byteAt = (i) => {
      if (fast) return emu.vram[i];
      const n = nets[i];
      let v = 0;
      for (let b = 0; b < 8; b++) if (val[n[b]]) v |= 1 << b;
      return v;
    };
    const lamps = rt.program && rt.program.name === 'game'; // its lamps are drawings: by ear an outline is 0 and a filled one 1
    const lines = [];
    for (let row = 0; row < 8; row++) {
      let line = '';
      for (let col = 0; col < 16; col++) {
        let key = '', any = 0;
        for (let y = 0; y < 8; y++) { const v = byteAt((row * 8 + y) * 16 + col); any |= v; key += String.fromCharCode(v); }
        line += any ? glyphs.get(key) || (lamps && LAMPS[key.replace(/\0/g, '')]) || ' ' : ' ';
      }
      lines.push(line.replace(/\s+$/, ''));
    }
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    while (lines.length && !lines[0]) lines.shift();
    return lines.join('\n');
  }

  let speedIndex = SPEEDS.length - 1;
  let playing = true;
  let carry = 0; // unspent time in the current speed's unit
  let pace = 0; // steps per second asked for by playUntil, 0 = the speed's own
  let keyQueue = [];
  let readSince = true; // the program has read the keyboard port since the last key event was applied
  let waited = 0; // instructions since that event
  let lastRead = 0; // the last value the program read from the port
  let gateWillRead = false; // gate model: the instruction now running reads the keyboard port
  let replaying = false;
  const frames = []; // fast model: the last few frame starts { cyc, arch, ram, masks, keys }
  const spare = [];
  let instrMarks = []; // gate times of instruction boundaries passed, for stepping back
  let phaseMarks = [];
  let delayMarks = [];
  let version = 0;

  const changed = () => { version++; subs.forEach((fn) => fn()); };
  const mem32 = (a) => (mem[a & 0x1fffc] | (mem[(a & 0x1fffc) + 1] << 8) | (mem[(a & 0x1fffc) + 2] << 16) | (mem[(a & 0x1fffc) + 3] << 24)) >>> 0;
  rt.mem = mem;
  rt.mem32 = mem32;
  rt.version = () => version;

  // ── programs ──────────────────────────────────────────────────────────────────────────────────
  function record(name) {
    if (built[name]) return built[name];
    const p = programs[name];
    if (!p) throw new Error('unknown program ' + name);
    const out = assemble(p.source);
    return (built[name] = { name, source: p.source, bytes: out.bytes, labels: out.labels, lines: out.lines });
  }

  function clearMarks() { instrMarks = []; phaseMarks = []; delayMarks = []; }

  function install(rec) {
    mem.fill(0);
    mem.set(rec.bytes);
    emu.reset();
    gm.reset();
    gm.thread = null;
    accent.fill(0);
    rt.program = rec;
    rt.mode = 'fast';
    rt.keyInfo = null;
    keyQueue = [];
    readSince = true;
    waited = 0;
    lastRead = 0;
    rt.typed = '';
    carry = 0;
    clearMarks();
    dropFrames();
    tracker.arm();
    if (rt.held) keyQueue.push(rt.held);
    changed();
  }

  rt.load = (name) => install(record(name));
  rt.loadSource = (name, source) => {
    const out = assemble(source);
    install({ name, source, bytes: out.bytes, labels: out.labels, lines: out.lines });
  };
  rt.reset = () => install(rt.program);
  rt.programNames = () => Object.keys(programs);

  // ── hand-over ─────────────────────────────────────────────────────────────────────────────────
  const liveMasks = () => ({ registers: tracker.registers, vram: tracker.vram, ram: tracker.ram, key: tracker.key });

  // Start the gate-level thread with the marks the fast model's tracker holds.
  function seedThread(m) {
    if (m.key === null) { gm.thread = null; accent.fill(0); return; }
    gm.armThread();
    for (let r = 1; r < 32; r++) {
      const nets = gm.probes.reg[r], bits = m.registers[r];
      if (bits) for (let b = 0; b < 32; b++) if ((bits >>> b) & 1) thread.mark(nets[b], 1);
    }
    for (let i = 0; i < 1024; i++) {
      const bits = m.vram[i];
      if (bits) for (let b = 0; b < 8; b++) if ((bits >> b) & 1) thread.mark(gm.machine.vram[i][b], 1);
    }
    thread.vram.set(m.vram);
    thread.ram.set(m.ram);
    thread.key = m.key;
    thread.syncArchitectural();
  }

  // ── the last few frames of the fast model, kept so that a pause can be stepped back from ──────
  function dropFrames() { while (frames.length) spare.push(frames.pop()); }

  function keepFrame() {
    const f = frames.length >= 4 ? frames.shift() : spare.pop() ||
      { ram: new Uint8Array(0x10000), masks: { registers: new Uint32Array(32), vram: new Uint8Array(1024), ram: new Uint8Array(0x10000), key: null } };
    f.cyc = emu.cyc;
    f.arch = emu.getArch();
    f.ram.set(mem.subarray(0x10000));
    f.masks.registers.set(tracker.registers);
    f.masks.vram.set(tracker.vram);
    f.masks.ram.set(tracker.ram);
    f.masks.key = tracker.key;
    f.keys = [];
    frames.push(f);
  }

  function toGate() {
    if (rt.mode === 'gate') return;
    const target = emu.cyc;
    rt.mode = 'gate';
    clearMarks();
    // The newest kept frame that is far enough back to be worth stepping through.
    let at = -1;
    for (let i = frames.length - 1; i >= 0; i--) {
      const age = (target - frames[i].cyc) >>> 0;
      if (age >= REPLAY_MIN) { if (age <= REPLAY_MAX) at = i; break; }
    }
    if (at < 0) {
      gm.setArch(emu.getArch());
      seedThread(liveMasks());
    } else {
      // Wind the gates back to that frame's start and run forward again, gate by gate, with the
      // same keys at the same cycles. The machine arrives where the fast model stopped.
      const f = frames[at];
      const keys = [];
      for (let i = at; i < frames.length; i++) for (const k of frames[i].keys) keys.push(k);
      mem.set(f.ram, 0x10000);
      gm.setArch({ ...f.arch, mem });
      seedThread(f.masks);
      replaying = true;
      let k = 0;
      for (let guard = 0; gm.cyc !== target && guard < REPLAY_MAX; guard++) {
        while (k < keys.length && keys[k].cyc === gm.cyc) applyKey(keys[k++].code);
        gateInstr();
      }
      replaying = false;
      if (gm.cyc !== target) { gm.setArch(emu.getArch()); seedThread(liveMasks()); clearMarks(); }
    }
    dropFrames();
    gateWillRead = isKbdRead(gm.pc, gm.x);
  }

  function toFast() {
    if (rt.mode === 'fast') return;
    for (let i = 0; i < 64 && !gm.atInstructionBoundary; i++) gatePhase();
    emu.setArch(gm.getArch());
    // Carry the keystroke's marks over to the fast model's tracker.
    tracker.arm();
    if (gm.thread) {
      tracker.vram.set(thread.vram);
      tracker.ram.set(thread.ram);
      for (let r = 1; r < 32; r++) tracker.registers[r] = thread.registers[r];
      tracker.key = thread.key;
      gm.thread = null;
    }
    rt.mode = 'fast';
    clearMarks();
    dropFrames();
  }

  // Marks from the fast model's tracker, painted onto the register and pixel latches.
  function paintTracker() {
    accent.fill(0);
    // The eight wires from the keyboard carry the key for as long as it is held down.
    if (emu.kbd && rt.keyInfo && emu.kbd === rt.keyInfo.code) {
      const kbd = gm.probes.kbd;
      for (let b = 0; b < 8; b++) accent[kbd[b]] = 1;
    }
    if (tracker.key === null) return;
    for (let r = 1; r < 32; r++) {
      const m = tracker.registers[r];
      if (!m) continue;
      const nets = gm.probes.reg[r];
      for (let b = 0; b < 32; b++) if ((m >>> b) & 1) accent[nets[b]] = 1;
    }
    const rows = gm.machine.vram;
    for (let i = 0; i < 1024; i++) {
      const m = tracker.vram[i];
      if (m) for (let b = 0; b < 8; b++) if ((m >> b) & 1) accent[rows[i][b]] = 1;
    }
  }

  // ── keys ──────────────────────────────────────────────────────────────────────────────────────
  // Presses and releases wait in a queue. One is applied at an instruction boundary (where the
  // thread that follows a key can be armed), and only after the program has read the keyboard port
  // since the one before: a short tap, or the same letter twice in a row, is never lost.
  function isKbdRead(pc, x) {
    return readsKeyboard(mem32(pc) | 0, x);
  }

  function noteRead(value, cyc) {
    readSince = true;
    if (value !== lastRead && value !== 0) {
      // The programs act on a changed, non-zero value: this key has been accepted.
      const ch = value === 13 ? '\n' : value === 8 ? '\b' : value === 9 ? '\t' : value === 27 ? '' : String.fromCharCode(value);
      if (ch === '\b') rt.typed = rt.typed.slice(0, -1);
      else rt.typed = (rt.typed + ch).slice(-256);
      const k = rt.keyInfo;
      if (k && k.readCycle < 0 && k.code === value) k.readCycle = cyc;
    }
    lastRead = value;
  }

  function applyKey(code) {
    if (code === 0) {
      if (rt.mode === 'gate') gm.setKey(0); else emu.kbd = 0;
      return;
    }
    // The machine just before this key, so that the tour can wind back and follow it.
    rt.keySnapshot = { code, arch: rt.mode === 'gate' ? gm.getArch() : emu.getArch(), ram: mem.slice(0x10000), typed: rt.typed };
    if (rt.mode === 'gate') {
      gm.armThread();
      gm.setKey(code);
    } else {
      tracker.arm();
      emu.kbd = code;
    }
    rt.keyInfo = { code, mode: rt.mode, appliedCycle: rt.mode === 'gate' ? gm.cyc : emu.cyc, appliedTime: gm.time, readCycle: -1, pixelCycle: -1 };
  }

  function pumpKeys() {
    if (replaying || !keyQueue.length) return;
    if (!readSince && waited < HOLD_LIMIT) return;
    const code = keyQueue.shift();
    if (rt.mode === 'fast' && frames.length) frames[frames.length - 1].keys.push({ cyc: emu.cyc, code });
    if (rt.onKeyApplied) rt.onKeyApplied(rt.mode === 'gate' ? gm.cyc : emu.cyc, code);
    applyKey(code);
    readSince = false;
    waited = 0;
  }

  // Back to the moment before the last key: gate model, paused, nothing pressed. Returns the key's
  // code, or 0 when no key has been pressed. Press it again with rt.key(code) to follow it.
  rt.rewindToKey = () => {
    const snap = rt.keySnapshot;
    if (!snap) return 0;
    playing = false;
    // Both models change state only between instructions: finish the present one, unheard.
    gm.thread = null;
    while (!gm.atInstructionBoundary) gm.stepPhase();
    mem.set(snap.ram, 0x10000);
    const arch = { ...snap.arch, kbd: 0, mem };
    emu.setArch(arch);
    gm.setArch(arch);
    accent.fill(0);
    rt.mode = 'gate';
    rt.held = 0;
    rt.keyInfo = null;
    rt.stopWhen = null;
    keyQueue = [];
    readSince = true;
    waited = 0;
    lastRead = 0;
    rt.typed = snap.typed;
    carry = 0;
    clearMarks();
    dropFrames();
    gateWillRead = isKbdRead(gm.pc, gm.x);
    told(); changed();
    return snap.code;
  };

  // Play at a speed until test(rt) is true, checked before every step, then pause. Gate speeds only.
  rt.playUntil = (test, speed = 1, rate = 0) => {
    rt.stopWhen = test;
    pace = rate;
    speedIndex = Math.max(0, Math.min(SPEEDS.length - 2, speed | 0));
    carry = 0;
    toGate();
    playing = true;
    told(); changed();
  };

  rt.key = (code) => {
    code &= 255;
    if (code === rt.held) return;
    rt.held = code;
    keyQueue.push(code);
    if (keyQueue.length > 128) keyQueue.splice(0, keyQueue.length - 128);
    if (rt.mode === 'fast' || gm.atInstructionBoundary) pumpKeys();
    changed();
  };

  function noteThread() {
    const k = rt.keyInfo;
    if (!k || k.pixelCycle >= 0 || rt.mode !== 'gate' || !gm.thread) return;
    const n = thread.events.length;
    if (n && thread.events[n - 1].type === 'pixel') k.pixelCycle = gm.cyc;
  }

  // ── stepping the gate model ───────────────────────────────────────────────────────────────────
  const quiet = () => !sim.pending && gm.memoryDue === -1 && !(gm.thread && gm.thread.count);
  const push = (list, v) => {
    if (list[list.length - 1] === v) return;
    list.push(v);
    if (list.length > 6000) list.splice(0, 2000);
  };

  function boundary() {
    // Called whenever a phase has ended.
    if (gm.atInstructionBoundary) {
      if (gateWillRead) noteRead(gm.kbd, gm.cyc);
      waited++;
      pumpKeys();
      gateWillRead = isKbdRead(gm.pc, gm.x);
    }
    noteThread();
  }

  function gatePhase() {
    push(phaseMarks, gm.time);
    if (gm.atInstructionBoundary) push(instrMarks, gm.time);
    gm.stepPhase();
    boundary();
  }

  // One visible gate delay: skips stretches in which nothing switches.
  function gateDelay() {
    push(delayMarks, gm.time);
    for (let guard = 0; guard < 6; guard++) {
      if (gm.phaseElapsed > 0 && quiet()) { gatePhase(); continue; }
      if (gm.phaseElapsed === 0) {
        push(phaseMarks, gm.time);
        if (gm.atInstructionBoundary) push(instrMarks, gm.time);
      }
      const n = gm.stepDelay();
      if (gm.phaseElapsed === 0) boundary();
      if (n) return;
    }
  }

  function gateCycle() { do gatePhase(); while (gm.phaseIndex !== 0); }
  function gateInstr() { do gateCycle(); while (!gm.atInstructionBoundary); }

  rt.runUntil = (test, max = 200000) => {
    toGate();
    let met = false;
    for (let i = 0; i < max && !(met = !!test(rt)); i++) gatePhase();
    changed();
    return met;
  };
  rt.toGate = () => { toGate(); changed(); };
  rt.toFast = () => { toFast(); changed(); };
  rt.stepPhase = () => { toGate(); gatePhase(); changed(); };
  rt.stepDelay = () => { toGate(); gateDelay(); changed(); };
  rt.quiet = quiet;

  // ── the fast model; the gates preview one instruction per frame ───────────────────────────────
  function runFast(cycles) {
    let left = cycles;
    keepFrame();
    pumpKeys();
    while (left > 0) {
      // Every instruction goes through the tracker, so the keystroke's marks are always exact.
      const reads = isKbdRead(emu.pc, emu.x);
      left -= tracker.step().cycles;
      waited++;
      if (reads) noteRead(emu.kbd, emu.cyc);
      if (keyQueue.length) pumpKeys();
    }
    gm.setArch(emu.getArch());
    paintTracker();
    // The instruction that comes next, through the gates. The fast model runs it itself next frame.
    gm.stepInstr();
    return left;
  }

  // ── transport ─────────────────────────────────────────────────────────────────────────────────
  const tsubs = new Set();
  const told = () => { tsubs.forEach((fn) => fn()); };

  function back(kind) {
    if (rt.mode !== 'gate') return;
    const list = kind === 'instr' ? instrMarks : kind === 'phase' ? phaseMarks : delayMarks;
    let target = -1;
    while (list.length) {
      const v = list.pop();
      if (v < gm.time) { target = v; break; }
    }
    if (target < 0) target = gm.time - 1;
    target = Math.max(gm.rewindStart, target);
    if (target >= gm.time) return;
    gm.seekDelay(target);
    gateWillRead = gm.atInstructionBoundary ? isKbdRead(gm.pc, gm.x) : false;
    for (const l of [instrMarks, phaseMarks, delayMarks]) while (l.length && l[l.length - 1] >= gm.time) l.pop();
  }

  const transport = {
    get playing() { return playing; },
    speeds: SPEEDS,
    get speedIndex() { return speedIndex; },
    get canBack() { return rt.mode === 'gate' && gm.time > gm.rewindStart; },
    play() { playing = true; told(); },
    pause() {
      playing = false;
      toGate();
      told(); changed();
    },
    setSpeed(i) {
      speedIndex = Math.max(0, Math.min(SPEEDS.length - 1, i | 0));
      carry = pace = 0;
      if (SPEEDS[speedIndex].unit === 'fast') { if (playing) toFast(); } else toGate();
      told(); changed();
    },
    step(kind) {
      playing = false;
      toGate();
      if (kind === 'instr') gateInstr(); else if (kind === 'phase') gatePhase(); else gateDelay();
      told(); changed();
    },
    back(kind) {
      playing = false;
      toGate();
      back(kind);
      told(); changed();
    },
    status() {
      if (rt.mode === 'fast') {
        return { cycle: emu.cyc, phase: '', state: '', pc: emu.pc, time: gm.time, mode: 'fast', text: t('status.fast') };
      }
      const state = STATE[gm.state];
      const pc = gm.pc;
      const word = gm.state === 0 ? mem32(pc) : gm.ir;
      const instr = disasm(word, pc);
      // `elapsed` of `length`: gate delays into the current part of the clock.
      return { cycle: gm.cyc, phase: PHASE_SIGN[gm.phaseIndex], state, pc, time: gm.time, mode: 'gate', instr, text: t('status.' + state, { instr }),
        elapsed: gm.phaseElapsed, length: CLOCK_LENGTHS[gm.phaseIndex] };
    },
    subscribe(fn) { tsubs.add(fn); return () => tsubs.delete(fn); },
    tick(dt) {
      if (!playing) return;
      const speed = SPEEDS[speedIndex];
      dt = Math.min(dt, 0.1);
      if (speed.unit === 'fast') {
        if (rt.mode !== 'fast') toFast();
        carry = Math.min(0, runFast(dt * speed.rate + carry));
        told(); changed();
        return;
      }
      toGate();
      carry += dt * (pace || speed.rate);
      let n = Math.floor(carry);
      if (n <= 0) return;
      carry -= n;
      n = Math.min(n, 4000);
      const step = speed.unit === 'delay' ? gateDelay : speed.unit === 'phase' ? gatePhase : gateCycle;
      // With runtime.tickBudgetMs set (the page sets it; tests that count ticks leave it 0) a frame
      // never spends more than that long stepping gates. On a computer too slow to keep
      // the pace of this speed the machine runs slower than the label says; its state stays exact,
      // and the steps not taken are dropped, never made up later in one long frame.
      const budget = rt.tickBudgetMs;
      const t0 = budget ? rt.clock() : 0;
      let done = 0;
      while (n--) {
        if (rt.stopWhen && rt.stopWhen(rt)) {
          // The moment a tour stop was waiting for: hold it.
          rt.stopWhen = null;
          playing = false;
          carry = pace = 0;
          break;
        }
        step();
        if (budget && (++done & 3) === 0 && rt.clock() - t0 > budget) { rt.shortFrames++; break; }
      }
      told(); changed();
    },
  };
  rt.transport = transport;

  // ── inspector ─────────────────────────────────────────────────────────────────────────────────
  let picked = null;
  const HIST = 48;

  function wave(net) {
    // The wire's recent values, one step per recorded change, oldest first.
    const h = sim.history(net);
    if (!h.events.length) return null;
    const out = new Uint8Array(HIST);
    const ev = h.events.slice(-HIST);
    out.fill(ev[0].value, 0, HIST - ev.length);
    for (let i = 0; i < ev.length; i++) out[HIST - ev.length + i] = ev[i].value;
    return out;
  }

  function busOf(name) {
    // "alu.a[7]" -> the whole bus and its value, when the wire is one bit of a named bus.
    const m = /^(.*)\[(\d+)\]$/.exec(name);
    const pins = m && netlist.pins[m[1]];
    if (!pins || pins.length < 2 || pins.length > 32) return null;
    let v = 0;
    for (let b = 0; b < pins.length; b++) v |= sim.val[pins[b]] << b;
    return { name: m[1], bit: +m[2], width: pins.length, value: v >>> 0 };
  }

  function describe() {
    const p = picked;
    if (!p) return null;
    const val = sim.val;
    // `sentence` says what the thing is, `now` what it is doing; the technical name comes after.
    const words = explain(p, rt);
    if (p.kind === 'block') {
      return { title: p.label, kind: t('part.block'), valueText: '', history: null, rows: [], sentence: words.sentence, now: words.now, details: words.details, offer: words.offer };
    }
    const net = p.kind === 'gate' ? netlist.gOut[p.id] : p.kind === 'net' ? p.id : p.net;
    const name = netlist.netName(net);
    const rows = [];
    const bus = busOf(name);
    if (bus) rows.push([t('part.bus'), `${bus.name} = 0x${bus.value.toString(16).padStart(Math.ceil(bus.width / 4), '0')}`]);
    if (p.kind === 'gate') {
      const ins = [];
      for (let i = netlist.gInStart[p.id]; i < netlist.gInStart[p.id + 1]; i++) ins.push(val[netlist.gIn[i]]);
      rows.push([t('part.inputs'), ins.join('  ')]);
      rows.push([t('part.output'), name]);
    }
    rows.push([t('part.fanout'), String(netlist.foStart[net + 1] - netlist.foStart[net])]);
    if (accent[net]) rows.push([t('part.key'), t('part.key.yes')]);
    if (rt.mode === 'fast') rows.push([t('part.note'), t('part.note.fast')]);
    return {
      title: p.kind === 'gate' ? p.label : name,
      kind: t(p.kind === 'gate' ? 'part.gate' : p.kind === 'cell' ? 'part.cell' : 'part.wire'),
      valueText: String(val[net]), history: wave(net), rows, net, sentence: words.sentence, now: words.now, details: words.details, offer: words.offer,
    };
  }

  const inspector = {
    current: null,
    select(pick) {
      picked = pick;
      this.current = describe();
      watchers.forEach((fn) => fn());
    },
    subscribe(fn) { watchers.add(fn); return () => watchers.delete(fn); },
  };
  rt.inspector = inspector;
  subs.add(() => {
    if (!picked) return;
    inspector.current = describe();
    watchers.forEach((fn) => fn());
  });

  install(record(start));
  // When the page opens, the machine has already run its program up to the first time it looks at
  // the keyboard (for the boot program: the prompt is drawn). A key pressed in the first second is
  // then read at once, not after the rest of the drawing. Reset and load start from cycle 0.
  runToKeyboard(emu, () => tracker.step());
  gm.setArch(emu.getArch());
  changed();
  return rt;
}
