import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadPrograms } from '../load.mjs';
import { assemble as assembleOracle } from '../../oracle/asm.mjs';
import { OracleLantern } from './oracle-adapter.mjs';
import { testKeystrokeThread } from './thread.mjs';

const CLOCK_HZ = 5000;
const pictures = new Map();

function expectedPicture(name) {
  if (!pictures.has(name)) {
    const url = new URL(`expected/${name}.txt`, import.meta.url);
    const rows = readFileSync(url, 'utf8').trimEnd().split('\n');
    assert.equal(rows.length, 64, name);
    assert.ok(rows.every((row) => /^[.#]{128}$/.test(row)), name);
    pictures.set(name, rows);
  }
  return pictures.get(name);
}

class Script {
  constructor(makeCpu, rom) {
    this.cpu = makeCpu(rom.bytes);
    this.rom = rom;
    this.instructions = 0;
    this.cycles = 0;
    this.frames = 0;
    this.metrics = {};
  }

  step() {
    assert.ok(this.cpu.pc < this.rom.bytes.length, `PC left the ROM image at ${this.cpu.pc}`);
    this.cycles += this.cpu.step();
    this.instructions++;
  }

  at(label) {
    return this.cpu.pc === this.rom.labels[label];
  }

  until(label, advance = false) {
    assert.ok(Object.hasOwn(this.rom.labels, label), `Unknown label ${label}`);
    if (advance) this.step();
    const limit = this.instructions + 5000;
    while (!this.at(label)) {
      assert.ok(this.instructions < limit, `Never reached ${label}, stopped at PC=0x${this.cpu.pc.toString(16)}`);
      this.step();
    }
  }

  input(key, from, to = from) {
    assert.ok(this.at(from), `Expected ${from} before changing the key state`);
    this.cpu.kbd = typeof key === 'string' ? key.charCodeAt(0) : key;
    this.until(to, true);
  }

  picture(name) {
    const expected = expectedPicture(name);
    for (let y = 0; y < expected.length; y++) {
      const offset = y * 16;
      const actual = [...this.cpu.vram.subarray(offset, offset + 16)]
        .map((byte) => byte.toString(2).padStart(8, '0')).join('')
        .replaceAll('0', '.').replaceAll('1', '#');
      assert.equal(actual, expected[y], `${name} at row ${y}`);
    }
    this.frames++;
  }

  measure(name, maxInstructions, maxSeconds, action) {
    const startInstructions = this.instructions;
    const startCycles = this.cycles;
    action();
    const instructions = this.instructions - startInstructions;
    const cycles = this.cycles - startCycles;
    assert.ok(instructions <= maxInstructions, `${name} took ${instructions} instructions`);
    assert.ok(cycles <= CLOCK_HZ * maxSeconds, `${name} took ${cycles} cycles`);
    const previous = this.metrics[name] ?? { instructions: 0, cycles: 0 };
    this.metrics[name] = {
      instructions: Math.max(previous.instructions, instructions),
      cycles: Math.max(previous.cycles, cycles),
    };
  }
}

function boot(s) {
  const { labels, bytes } = s.rom;
  const word = (label) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(labels[label], true);
  assert.equal(word('tour_read'), 0x00044503);    // lbu a0, 0(s0)
  assert.equal(word('tour_index'), 0xfe050293); // addi t0, a0, -32
  assert.equal(word('tour_store'), 0x01c58023);  // sb t3, 0(a1)
  s.measure('title', 1100, 0.6, () => s.until('key_wait'));
  s.picture('boot-title');

  s.measure('first lit pixel', 40, 0.03, () => {
    s.input('A', 'key_wait', 'tour_index');
    assert.equal(s.cpu.x[10], 65);
    s.step();
    assert.equal(s.cpu.x[5], 33);
    s.until('tour_store');
    assert.equal(s.cpu.x[11], 0x20000);
    assert.equal(s.cpu.x[28], 0x70);
    assert.equal(s.cpu.vram[0], 0);
    s.step();
    assert.ok(s.at('tour_pixel_written'));
    assert.equal(s.cpu.vram[0], 0x70);
  });
  s.measure('rest of first glyph and title dismissal', 110, 0.07, () => s.until('key_wait'));
  s.picture('boot-a');
  s.input('A', 'key_wait');
  s.picture('boot-a');
  s.input(0, 'key_wait');

  s.measure('launch game from Tab', 2800, 1.45, () => s.input(9, 'key_wait', 'game_wait'));
  s.picture('loom-start');
  s.input(27, 'game_wait', 'key_wait');
  s.picture('boot-title');
  s.input(27, 'key_wait');
  s.picture('boot-title');
  s.input(0, 'key_wait');
  s.input(' ', 'key_wait');
  s.picture('boot-space');
}

function monitor(s) {
  const press = (key) => {
    s.input(key, 'key_wait');
    s.input(0, 'key_wait');
  };
  s.measure('clear at start', 340, 0.2, () => s.until('key_wait'));
  s.picture('blank');
  for (const key of 'Hi') {
    s.measure('echo one glyph', 75, 0.04, () => s.input(key, 'key_wait'));
    s.input(key, 'key_wait'); // A held key must not echo again.
  }
  s.input(0, 'key_wait'); // H to i above also tests rollover without a release.
  press(13);
  press('!');
  s.picture('monitor-two-lines');
  press(8);
  s.picture('monitor-erased');

  // Return to the first cell, then exercise every byte column and row.
  for (let i = 0; i < 16; i++) press(8);
  s.picture('blank');
  for (let i = 0; i < 128; i++) press('H');
  s.picture('monitor-full');
  s.measure('clear and echo on next page', 400, 0.22, () => s.input('H', 'key_wait'));
  s.picture('monitor-wrap');
}

function game(s) {
  const move = (key) => {
    s.measure('move and redraw', 460, 0.25, () => s.input(key, 'game_wait'));
    s.input(0, 'game_wait');
  };
  // The move that ends a card writes its word, which stands until Enter.
  const end = (key) => {
    s.measure('last move and its word', 1100, 0.6, () => s.input(key, 'game_wait'));
    s.input(0, 'game_wait');
  };
  // Enter deals the next card, or after a miss the same.
  const last = (key, picture = null) => {
    end(key);
    if (picture) s.picture(picture);
    s.measure('next card or the same', 1100, 0.6, () => s.input(13, 'game_wait'));
    s.input(0, 'game_wait');
  };
  const card = (keys, picture) => { for (const key of keys.slice(0, -1)) move(key); last(keys.at(-1), picture); };
  s.measure('draw board', 2800, 1.45, () => s.until('game_wait'));
  s.picture('loom-start');
  move('d');
  s.picture('loom-shift');
  move('A');
  last('D', 'loom-won');
  s.picture('loom-second');
  for (const keys of ['D', 'AA', 'DD', 'A', 'AD', 'DD', 'AD', 'A', 'AAD', 'AA']) card(keys);
  move('D');
  // The word of the last card stands until Enter too, and Enter begins a new game.
  end('A');
  s.picture('loom-finish');
  const shown = s.cycles;
  while (s.cycles - shown < 32000) s.step();
  s.until('game_wait');
  move('D');
  s.picture('loom-finish');
  s.measure('restart', 2800, 1.45, () => s.input(13, 'game_wait'));
  s.picture('loom-start');
  s.input(0, 'game_wait');
  // A miss: no key but Enter does anything, however long it stands; Enter deals the same card, with all its moves.
  move('A');
  move('A');
  end('A');
  s.picture('loom-missed');
  for (const key of ['D', 'A', ' ', 'N']) move(key);
  const missed = s.cycles;
  while (s.cycles - missed < 32000) s.step();
  s.until('game_wait');
  s.picture('loom-missed');
  s.input(13, 'game_wait');
  s.picture('loom-start');
  s.input(0, 'game_wait');

  // Enter in the middle of a game deals the same card again: the points stay, the tape is the one it began with.
  card('DAD');
  card('D'); // the second card, in one move
  card('DDD'); // the third, missed: dealt again with the points
  s.picture('loom-miss');
  const points = s.cpu.x[25];
  assert.ok(points > 0);
  const dealt = s.cpu.vram.slice();
  move('A');
  s.input(13, 'game_wait');
  assert.deepEqual(s.cpu.vram, dealt, 'the card as it was dealt, with the points');
  assert.equal(s.cpu.x[25], points);
  s.input(0, 'game_wait');

  s.input(27, 'game_wait', 'game_entry'); // Escape starts the board again
  s.until('game_wait');
  s.input(0, 'game_wait');
  move('D');
  s.input(13, 'game_wait'); // and before the first card is over, the empty tape
  s.picture('loom-start');
  s.input(0, 'game_wait');
  // One press is one move, however long the key is held: here for more than three seconds.
  const firstPress = s.cycles;
  while (s.cycles - firstPress < 32000) s.input('D', 'game_wait');
  s.picture('loom-shift');
  s.input(0, 'game_wait');
  s.picture('loom-shift');
  s.input('D', 'game_wait');
  s.picture('loom-held');
  // Fast fingers: another key counts at once, also while the first is still down.
  s.input(13, 'game_wait');
  s.input('D', 'game_wait');
  s.picture('loom-shift');
  s.input('A', 'game_wait');
  assert.deepEqual([s.cpu.x[19], s.cpu.x[22]], [2, 1], 'D and then A, without a release between them');
  // The key of the last move, held on, does nothing under the word; nor does the other one, pressed over it.
  s.input('D', 'game_wait');
  const held = s.cycles, word = s.cpu.vram.slice();
  while (s.cycles - held < 5000) s.input('D', 'game_wait');
  s.input('A', 'game_wait');
  assert.deepEqual(s.cpu.vram, word);
  // Enter pressed over a key that is still down counts, and held on it deals one card.
  s.input(13, 'game_wait');
  while (s.cycles - held < 12000) s.input(13, 'game_wait');
  assert.deepEqual([s.cpu.x[26], s.cpu.x[19], s.cpu.x[22]], [2, 5, 3], 'the second card, whole');
}

function automaton(s) {
  const press = (key) => {
    s.input(key, 'ca_wait');
    s.input(0, 'ca_wait');
  };
  s.cpu.cyc = 0xfffff800;  // The first automatic deadline wraps through zero.
  s.measure('seed screen', 350, 0.21, () => s.until('ca_wait'));
  s.picture('ca-seed');
  s.measure('automatic clock wait', 950, 0.52, () => s.until('ca_advance'));
  s.measure('compute and paint automatic row', 290, 0.15, () => s.until('ca_row_ready'));
  assert.ok(s.cpu.cyc < 2500, 'The first automatic row crosses the cycle counter wrap');
  s.until('ca_wait');
  s.picture('ca-auto');
  press(' ');
  const paused = s.cpu.vram.slice();
  for (let i = 0; i < 1400; i++) s.step();
  s.until('ca_wait');
  assert.deepEqual(s.cpu.vram, paused, 'The paused screen waits indefinitely');
  s.measure('single row while paused', 310, 0.16, () => s.input('n', 'ca_wait'));
  s.input(0, 'ca_wait');
  for (let i = 2; i < 8; i++) press('N');
  s.picture('ca-rule90');
  s.measure('change rule and reseed', 370, 0.22, () => s.input('r', 'ca_wait'));
  s.picture('ca-seed');
  s.input(0, 'ca_wait');
  for (let i = 0; i < 10; i++) press('N');
  s.picture('ca-rule30');
  for (let i = 10; i < 66; i++) press('N');
  s.picture('ca-scroll');
  press('S');
  s.picture('ca-seed');
  press(' ');
  s.until('ca_row_ready');
  s.until('ca_wait');
  s.picture('ca-rule30-auto');
}

const emuPath = new URL('../../src/emu.js', import.meta.url);
const models = { oracle: (bytes) => new OracleLantern(bytes) };
if (existsSync(emuPath)) {
  const { Emu } = await import(emuPath.href);
  models.emu = (bytes) => {
    const mem = new Uint8Array(0x20000);
    mem.set(bytes);
    return new Emu(mem);
  };
}

const tests = { boot, monitor, game, automaton };
const programs = await loadPrograms();
const results = {};
for (const [program, rom] of Object.entries(programs)) {
  assert.equal(rom.name, program);
  const oracleRom = assembleOracle(rom.source);
  assert.deepEqual(rom.bytes, oracleRom.image, `${program} assembler bytes`);
  assert.deepEqual({ ...rom.labels }, { ...oracleRom.labels }, `${program} assembler labels`);

  for (const [model, makeCpu] of Object.entries(models)) {
    const script = new Script(makeCpu, rom);
    tests[program](script);
    const result = {
      frames: script.frames,
      instructions: script.instructions,
      cycles: script.cycles,
      metrics: script.metrics,
    };
    if (results[program]) assert.deepEqual(result, results[program], `${program} device timing on ${model}`);
    results[program] = result;
  }
  const { frames, instructions, cycles, metrics } = results[program];
  console.log(`${program}: ${rom.bytes.length} ROM bytes, ${frames} screens, ${instructions} instructions, ${cycles} cycles per model`);
  for (const [event, cost] of Object.entries(metrics)) {
    console.log(`  ${event}: ${cost.instructions} instructions / ${cost.cycles} cycles`);
  }
}
console.log(`PASS: ${pictures.size} reference grids on ${Object.keys(models).join(' and ')} at an assumed ${CLOCK_HZ} cycles/s`);
for (const [model, makeCpu] of Object.entries(models)) {
  const pixels = testKeystrokeThread(makeCpu, programs.boot, assembleOracle);
  console.log(`Keystroke thread (${model}): 95 printable keys, ${pixels} exact pixel events, directed propagation and cycle checks passed`);
}
