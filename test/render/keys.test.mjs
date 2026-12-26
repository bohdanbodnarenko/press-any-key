// The keys a program acts on, read from its machine code; the readings of the board; and one light for one press.
// node test/render/keys.test.mjs
import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { programSource } from '../../programs/load.mjs';
import { PROGRAM_KEYS } from '../../src/panels/programs.js'; // test/panels/play.test.mjs compares this list with the running machine
import { keysCompared } from '../../src/render/board-keys.js';
import { createCalm } from '../../src/render/board-calm.js';
import { lightCaps } from '../../src/render/board-keyboard.js';

const ESC = 27, up = (a, b) => a - b;
for (const name of ['boot', 'monitor', 'game', 'automaton']) {
  const { bytes, labels } = assemble(await programSource(name)), list = PROGRAM_KEYS[name];
  const want = list && [...list, ...(name === 'game' ? [ESC] : [])].sort(up);
  assert.deepEqual(keysCompared(bytes), want, name);
  if (name === 'boot') assert.deepEqual(keysCompared(bytes, labels.game_entry, labels.clear_screen), [...PROGRAM_KEYS.game, ESC].sort(up));
}
const own = (body) => keysCompared(assemble(`lui s2, 0x30\nloop:\nlbu a0, 0(s2)\n${body}\nj loop\n`).bytes);
assert.deepEqual(own('addi t0, zero, 120\nbeq a0, t0, loop'), [120]);
assert.equal(own('beq a0, zero, loop'), null, 'asks only whether a key is down');
assert.equal(own('addi t0, zero, 120\nbeq a0, t0, loop\nlui s1, 0x20\nsb a0, 0(s1)'), null, 'draws any key');
assert.equal(own('addi t0, zero, 13\nbeq a0, t0, loop\njal ra, loop'), null, 'hands the key on');
assert.equal(own('sltiu t0, a0, 58\nbne t0, zero, loop'), null, 'a range');

// 60 frames a second. While the machine plays, all readings are taken from one moment, two and a half times a second at most,
// and a value that is there is always written. When it stands, they are exact at once.
const calm = createCalm(), dt = 1 / 60;
let turns = 0, last = null;
const see = (n, playing) => { const out = { ...calm.take({ a: String(n), b: String(n * 2) }, dt, playing) }; if (out.a !== last?.a) turns++; last = out; return out; };
see(0, true); turns = 0;
for (let i = 1; i <= 600; i++) {
  const was = last, { a, b } = see(i, true);
  assert.ok(+b === 2 * a, `${a} and ${b} are of different moments`);
  assert.ok(+a === i || a === was.a, 'a new reading is the value of its own moment');
  assert.ok(i - a <= 24, 'and never older than 0.4 s');
}
assert.ok(turns / 10 <= 2.5, `${turns / 10} changes a second`);
const most = turns / 10;
assert.equal(see(1000, false).a, '1000');
assert.equal(see(1001, false).a, '1001');
for (let i = 0; i < 24; i++) see(2000, true);
assert.equal(last.a, '2000', 'the last value is always written');

// One press lights its cap once, however late the wires bring it. A key that comes over the wires alone lights its cap too.
// Times in ms: [from, to] of each press, and of the code on the wires.
const lights = (presses, wires) => {
  const j = { glow: 0 }, k = { glow: 0 }, at = (list, t) => list.some(([a, b]) => t >= a && t < b);
  let count = 0, was = 0, held = false;
  for (let t = 0; t < 9000; t += 1000 / 60) {
    const now = at(presses, t);
    // A press waits in the machine's queue until the wires bring it; one that they never bring is not waited for.
    const waiting = presses.some(([a], i) => t >= a && wires[i] && t < wires[i][0]);
    lightCaps([j, k], now ? j : undefined, at(wires, t) ? j : undefined, 106, now !== held, waiting, dt, 0.08);
    held = now;
    if (j.glow === 1 && was < 1) count++;
    was = j.glow;
    assert.equal(k.glow, 0);
  }
  return count;
};
assert.equal(lights([[100, 150]], [[825, 1025]]), 1, 'at a tenth');
assert.equal(lights([[100, 150]], [[400, 710]]), 1, 'at a hundredth');
assert.equal(lights([[100, 150]], [[1873, 2152]]), 1, 'taken late, while the letter before is drawn');
assert.equal(lights([[100, 150]], [[5000, 8000]]), 1, 'a gate at a time');
assert.equal(lights([[100, 150]], [[120, 300]]), 1, 'at real time');
assert.equal(lights([[100, 150], [400, 450]], [[825, 1000], [1050, 1200]]), 2, 'two presses of one key');
assert.equal(lights([], [[825, 1025], [1300, 1500]]), 2, 'over the wires alone');
assert.equal(lights([[100, 150]], [[300, 400], [3000, 3200]]), 2, 'a press, and later the wires alone');
assert.equal(lights([[100, 150]], [[151, 152], [2500, 2700]]), 2, 'taken and dropped between two frames, and later the wires alone');
console.log(`keys, readings and caps: 4 programs, ${most} changes a second`);
