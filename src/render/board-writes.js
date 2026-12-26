// When the program last wrote each byte of working memory.
//
// Both models of the machine write through one method each (Emu.store, GateMachine.commitRam). They are
// listened to here, so every write is known with its clock cycle, and nothing is guessed from bytes that
// changed. Going back in time forgets what has not happened yet. A write from before the listening began, or
// one too old to be kept, is unknown, and lastWrite() says so.
const KEPT = 8; // writes remembered per byte, for stepping back
const logs = new WeakMap(); // gate machine -> log

function logOf(runtime) {
  const { gm, emu } = runtime;
  if (logs.has(gm)) return logs.get(gm);
  const bytes = new Map(); // address -> { at: cycles, oldest first, cut: older ones were dropped }
  // From the program's start on, everything is known. The page's first program has already run a little.
  const log = { bytes, whole: emu.cyc === 0, newest: -1, fresh: new Set() };
  logs.set(gm, log);

  function note(address, cycle) {
    let b = bytes.get(address);
    if (!b) bytes.set(address, (b = { at: [], cut: false }));
    while (b.at.length && b.at[b.at.length - 1] >= cycle) b.at.pop(); // the same moment, gone through again
    b.at.push(cycle);
    if (b.at.length > KEPT) { b.at.shift(); b.cut = true; }
    log.newest = Math.max(log.newest, cycle);
    log.fresh.add(address);
  }
  function backTo(cycle) {
    if (log.newest <= cycle) return;
    log.newest = -1;
    for (const [address, b] of bytes) {
      while (b.at.length && b.at[b.at.length - 1] > cycle) b.at.pop();
      if (b.at.length) log.newest = Math.max(log.newest, b.at[b.at.length - 1]);
      else if (!b.cut) bytes.delete(address);
    }
  }

  const { store, reset, setArch: setEmu } = emu;
  emu.store = function (address, value, width) {
    store.call(this, address, value, width);
    if ((address & 0x30000) !== 0x10000) return;
    const from = address & 0x1ffff & -width;
    for (let i = 0; i < width; i++) note(from + i, (this.cyc + 3) >>> 0); // a store ends three cycles after it began
  };
  emu.reset = function () {
    reset.call(this);
    bytes.clear();
    log.fresh.clear();
    log.newest = -1;
    log.whole = true;
  };
  emu.setArch = function (s) { setEmu.call(this, s); backTo(s.cyc); };
  const { commitRam, setArch, seekDelay } = gm;
  gm.commitRam = function () {
    const before = this.ramVersion;
    let lanes = 0;
    this.machine.ports.ramWrite.forEach((net, i) => { lanes |= this.sim.val[net] << i; });
    commitRam.call(this);
    if (this.ramVersion === before) return;
    for (let i = 0; i < 4; i++) if ((lanes >> i) & 1) note(this.lastRamWrite + i, this.cyc);
  };
  gm.setArch = function (s) { const out = setArch.call(this, s); backTo(s.cyc); return out; };
  gm.seekDelay = function (time) { const out = seekDelay.call(this, time); backTo(this.cyc); return out; };
  return log;
}

/** Begin to listen, as early as possible. */
export function watchWrites(runtime) { logOf(runtime); }

/** The clock cycle of the last write to a byte; 0 when there was none since the program began; null when not known. */
export function lastWrite(runtime, address) {
  const log = logOf(runtime), b = log.bytes.get(address);
  if (b && b.at.length) return b.at[b.at.length - 1];
  return log.whole && !b ? 0 : null;
}

/** The bytes written last, all in one cycle. */
export function newestWrite(runtime) {
  const log = logOf(runtime), out = [];
  if (log.newest >= 0) for (const [address, b] of log.bytes) if (b.at[b.at.length - 1] === log.newest) out.push(address);
  return out;
}

/** The addresses written since this was last asked. */
export function takeFresh(runtime) {
  const { fresh } = logOf(runtime);
  if (!fresh.size) return [];
  const out = [...fresh];
  fresh.clear();
  return out;
}
