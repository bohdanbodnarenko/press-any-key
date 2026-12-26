// Which keys do the programs act on? The machine is asked, not the list: node test/panels/play.test.mjs
// Every key is held for 0.12 s on a copy of the running program. A key counts when the screen then changes
// in another way than it does without it.
import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { Emu } from '../../src/emu.js';
import { programSource } from '../../programs/load.mjs';
import { PROGRAM_KEYS, programKeys, setOwnKeys } from '../../src/panels/programs.js';
import { PANEL_TEXT } from '../../src/panels/text.js';

const CODES = [8, 9, 13, 27, ...Array.from({ length: 95 }, (_, i) => 32 + i)];
for (const name of ['boot', 'monitor', 'game', 'automaton']) {
  const { bytes } = assemble(programSource(name));
  // The changes of the screen, in order.
  const run = (key, first = 0) => {
    const mem = new Uint8Array(0x20000);
    mem.set(bytes);
    const emu = new Emu(mem), drawn = [];
    let prev = emu.vram.slice();
    const go = (cycles) => { const end = emu.cyc + cycles; while (emu.cyc < end) emu.step(); };
    const note = () => { for (let i = 0; i < 1024; i++) if (emu.vram[i] !== prev[i]) drawn.push(i * 256 + emu.vram[i]); prev = emu.vram.slice(); };
    go(60000);
    if (first) { emu.kbd = first; go(1200); emu.kbd = 0; go(6000); }
    note(); drawn.length = 0;
    emu.kbd = key; for (let i = 0; i < 12; i++) { go(100); note(); }
    emu.kbd = 0; for (let i = 0; i < 160; i++) { go(100); note(); }
    return drawn;
  };
  // A program that draws by itself may get a few bytes further or less far: the same list, cut elsewhere.
  const same = (a, b) => { if (!a.length || !b.length) return a.length === b.length; const n = Math.min(a.length, b.length); return Math.abs(a.length - b.length) <= 24 && a.slice(0, n).every((v, i) => v === b[i]); };
  // Also with the program paused, where it can be: one more row (n) shows only when no row comes by itself.
  // Enter deals the same card of the game again, which shows only after a move.
  const starts = name === 'automaton' ? [0, 32] : name === 'game' ? [0, 97] : [0], still = starts.map((first) => run(0, first));
  const acts = CODES.filter((c) => starts.some((first, i) => !same(run(c, first), still[i])));
  console.log(`${name}: ${acts.length} of ${CODES.length} keys act:`, acts.length > 12 ? 'most' : acts.map((c) => (c > 32 ? String.fromCharCode(c) : c)).join(' '));
  if (PROGRAM_KEYS[name]) {
    const small = [...new Set(acts.map((c) => (c > 64 && c < 91 ? c + 32 : c)))].sort((a, b) => a - b);
    assert.deepEqual(small.filter((c) => !(name === 'game' && c === 27)), PROGRAM_KEYS[name].slice().sort((a, b) => a - b));
    // How to play names every one of them, in both languages.
    for (const lang of ['en', 'uk']) for (const c of PROGRAM_KEYS[name]) {
      const word = c === 13 ? /Enter/ : c === 32 ? /Space|\u043f\u0440\u043e\u0431\u0456\u043b/ : new RegExp(`(^|[^A-Za-z])${String.fromCharCode(c).toUpperCase()}([^A-Za-z]|$)`);
      assert.match(PANEL_TEXT[lang]['prog.about.' + name], word, `${lang}: ${name}`);
    }
  } else assert.ok(acts.length > 80, 'any key will do');
}
setOwnKeys([97]); assert.deepEqual(programKeys('own'), [97]);
setOwnKeys([]); assert.equal(programKeys('own'), null);
assert.equal(programKeys('nothing'), null);
console.log('KEYS OK');
