import assert from 'node:assert/strict';
import { loadPrograms } from '../../programs/load.mjs';
import { image, Pair } from './pair.mjs';

class KeyboardScript {
  constructor(target, rom, name) {
    this.pair = new Pair(target, image(rom.bytes));
    this.labels = rom.labels;
    this.name = name;
    this.frames = 0;
  }

  until(label, advance = false) {
    const address = this.labels[label];
    assert.notEqual(address, undefined, 'missing ' + this.name + '.' + label);
    const context = this.name + ' until ' + label;
    if (advance) this.pair.step(context);
    for (let n = 0; this.pair.emu.pc !== address; n++) {
      assert.ok(n < 5000, context + ' exceeded 5,000 instructions');
      this.pair.step(context);
    }
  }

  key(key, from, to = from) {
    assert.equal(this.pair.emu.pc, this.labels[from], this.name + ' starts at ' + from);
    this.pair.setKey(typeof key === 'string' ? key.charCodeAt(0) : key);
    this.until(to, true);
  }

  frame() {
    const { emu, gate } = this.pair;
    assert.deepEqual(gate.vram, emu.vram, this.name + ' frame ' + this.frames);
    this.frames++;
    return emu.vram.slice();
  }

  changedFrom(bitmap) {
    const next = this.frame();
    assert.notDeepEqual(next, bitmap, this.name + ' script must change visible pixels');
    return next;
  }
}

const scripts = {
  boot(s) {
    s.until('key_wait');
    const title = s.frame();
    assert.ok(title.some(Boolean));
    s.key('A', 'key_wait', 'tour_ascii_index');
    s.until('tour_vram_store');
    s.until('tour_pixel_written', true);
    assert.equal(s.pair.emu.vram[0], 0x70);
    s.until('key_wait');
    s.changedFrom(title);
    s.key(0, 'key_wait');
    s.key(9, 'key_wait', 'game_wait');
    const game = s.frame();
    s.key(27, 'game_wait', 'key_wait');
    s.changedFrom(game);
  },
  monitor(s) {
    s.until('key_wait');
    const blank = s.frame();
    assert.ok(!blank.some(Boolean));
    s.key('H', 'key_wait');
    const first = s.changedFrom(blank);
    s.key('H', 'key_wait');
    assert.deepEqual(s.frame(), first);
    s.key(0, 'key_wait');
    s.key('i', 'key_wait');
    const second = s.changedFrom(first);
    s.key(0, 'key_wait');
    s.key(8, 'key_wait');
    assert.notDeepEqual(s.changedFrom(second), blank);
    s.key(0, 'key_wait');
  },
  game(s) {
    s.until('game_wait');
    const intro = s.frame();
    s.key('d', 'game_wait');
    s.changedFrom(intro);
    s.key(0, 'game_wait');
    s.key('A', 'game_wait');
    s.frame();
    s.key(0, 'game_wait');
    s.key(13, 'game_wait');
    assert.deepEqual(s.frame(), intro);
  },
  automaton(s) {
    s.until('ca_wait');
    const seed = s.frame();
    assert.ok(seed.some(Boolean));
    s.key(' ', 'ca_wait');
    s.key(0, 'ca_wait');
    s.key('n', 'ca_wait');
    const row = s.changedFrom(seed);
    s.key(0, 'ca_wait');
    s.key('r', 'ca_wait');
    s.changedFrom(row);
    s.key(0, 'ca_wait');
    s.key('n', 'ca_wait');
    s.changedFrom(seed);
  },
};

export async function roms(target) {
  const results = {};
  for (const [name, rom] of Object.entries(await loadPrograms())) {
    const s = new KeyboardScript(target, rom, name);
    scripts[name](s);
    results[name] = { instructions: s.pair.steps, cycles: s.pair.emu.cyc, frames: s.frames };
  }
  return results;
}
