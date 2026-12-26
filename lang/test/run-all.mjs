import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { compile } from '../compiler.js';
import { interpret } from '../interpreter.js';
import { assemble as oracleAssemble } from '../../oracle/asm.mjs';
import { create as createOracle } from '../../oracle/rv32i-ref.mjs';
import { diagnostics, directed } from './directed.mjs';
import { randomProgram } from './random.mjs';

async function isaModule(name) {
  const url = new URL(`../../src/${name}.js`, import.meta.url);
  if (!process.argv.includes('--oracle') && existsSync(url)) return import(url);
}

const productionAsm = await isaModule('asm');
const productionEmu = await isaModule('emu');
const scratchSize = 0x8000;
let runs = 0;
let steps = 0;
let assemblyComparisons = 0;

function fixture(bytes, { kbd = 0, clock = () => 0 } = {}) {
  const ram = new Uint8Array(scratchSize);
  const vram = new Uint8Array(1024);
  const rom = new Uint8Array(0x10000);
  rom.set(bytes);
  return {
    ram,
    vram,
    read(address, size) {
      const bank = (address >>> 16) & 3;
      if (bank === 2) return 0;
      if (bank === 3) {
        const word = address & 4 ? clock() : kbd;
        return size === 1 ? word >>> ((address & 3) * 8) : word;
      }
      const offset = address & (size === 1 ? 0xffff : 0xfffc);
      const data = bank === 0 ? rom : ram;
      let word = 0;
      for (let i = 0; i < size; i++) word |= (data[offset + i] ?? 0) << (i * 8);
      return word;
    },
    write(address, size, value) {
      const bank = (address >>> 16) & 3;
      if (bank !== 1 && bank !== 2) return;
      const data = bank === 1 ? ram : vram;
      let offset = address & (data.length === 1024 ? 0x3ff : 0xffff);
      if (size === 4) offset &= ~3;
      for (let i = 0; i < size; i++) data[offset + i] = value >>> (i * 8);
    },
  };
}

function assembleAndCheck(compiled, source) {
  const { assembly, instructions, sourceMap, halt } = compiled;
  const oracle = oracleAssemble(assembly);
  const assembled = productionAsm ? productionAsm.assemble(assembly) : null;
  const bytes = assembled?.bytes ?? oracle.image;
  if (assembled) {
    assert.deepEqual(bytes, oracle.image);
    for (const { addr, lineNo, size } of assembled.lines) {
      assert.equal(size, 4);
      assert.equal(instructions[addr / 4].assemblyLine, lineNo);
    }
    assert.equal(assembled.lines.length, instructions.length);
    assemblyComparisons++;
  }
  assert.equal(oracle.labels.lang_halt, halt);
  assert.equal(bytes.length, instructions.length * 4);
  assert.equal(sourceMap.lineToAddresses.length, source.split(/\r\n?|\n/).length + 1);
  assert.equal(Object.keys(sourceMap.addressToLine).length, instructions.length);
  const mapped = new Set();
  sourceMap.lineToAddresses.forEach((addresses, sourceLine) => {
    for (const address of addresses) {
      assert.equal(sourceMap.addressToLine[address], sourceLine);
      assert.ok(!mapped.has(address), `duplicate source mapping for PC ${address}`);
      mapped.add(address);
    }
  });
  const assemblyLines = assembly.split('\n');
  instructions.forEach(({ address, assemblyLine, sourceLine }, index) => {
    assert.equal(address, index * 4);
    assert.equal(sourceMap.addressToLine[address], sourceLine);
    assert.match(assemblyLines[assemblyLine - 1], /^    [a-z]/);
    assert.equal(mapped.has(address), address > halt);
  });
  return bytes;
}

function runMachine(bytes, { entry, halt }, { kbd = 0, stop } = {}) {
  let pc = entry;
  let vram;
  let step;
  let getRegisters;
  let ram;
  if (productionEmu) {
    const mem = new Uint8Array(0x20000);
    mem.set(bytes);
    const emu = new productionEmu.Emu(mem);
    emu.pc = entry;
    emu.kbd = kbd;
    vram = emu.vram;
    ram = mem.subarray(0x10000, 0x10000 + scratchSize);
    getRegisters = () => emu.x;
    step = () => {
      emu.step();
      pc = emu.pc;
    };
  } else {
    let cycles = 0;
    const bus = fixture(bytes, { kbd, clock: () => cycles + 3 });
    const hasStack = (addr) => addr >= 0x18000 && addr < 0x20000;
    const cpu = createOracle({
      memorySize: 0x20000,
      onLoad: (addr, size) => hasStack(addr) ? undefined : bus.read(addr, size),
      onStore(addr, size, value) {
        if (hasStack(addr)) return false;
        bus.write(addr, size, value);
        return true;
      },
    });
    cpu.reset(bytes, entry);
    vram = bus.vram;
    ram = bus.ram;
    getRegisters = () => cpu.getState().registers;
    step = () => {
      const record = cpu.step();
      assert.equal(record.trap, null, `oracle trap at PC ${pc}: ${JSON.stringify(record.trap)}`);
      pc = record.nextPc;
      const opcode = record.instruction & 0x7f;
      cycles += opcode === 0x03 || opcode === 0x23 || opcode === 0x63 ? 3 : 2;
    };
  }

  for (let count = 0; count < 100_000; count++) {
    if (stop?.(vram)) return { ram, vram };
    if (pc === halt) {
      const registers = getRegisters();
      assert.equal(registers[2], 0x20000, 'stack pointer restored');
      assert.equal(registers[8], 0, 'frame pointer restored');
      return { result: registers[10] | 0, ram, vram };
    }
    step();
    steps++;
  }
  assert.fail(`machine instruction limit exceeded at PC 0x${pc.toString(16)}`);
}

function compare({ name, source, result, vram, kbd, clock }) {
  try {
    const compiled = compile(source);
    const bytes = assembleAndCheck(compiled, source);
    const reference = fixture(bytes, { kbd, clock });
    const interpreted = interpret(source, reference);
    const machine = runMachine(bytes, compiled, { kbd });
    assert.equal(machine.result, interpreted);
    assert.deepEqual(machine.ram, reference.ram);
    assert.deepEqual(machine.vram, reference.vram);
    if (result !== undefined) assert.equal(machine.result, result);
    if (vram) {
      const expected = new Uint8Array(1024);
      for (const [address, value] of Object.entries(vram)) expected[address] = value;
      assert.deepEqual(machine.vram, expected);
    }
    runs++;
  } catch (error) {
    throw new Error(`${name}: ${error.message}${name.startsWith('seed ') ? `\n${source}` : ''}`, { cause: error });
  }
}

for (const program of directed) compare(program);

const additional = [{
  name: 'cycle counter reads a word',
  source: 'fn main() { return read32(0x30004); }',
  clock: () => 21, // Boot 4 + frame setup 10 + address 4 + load 3.
  result: 21,
}];

if (productionEmu) {
  additional.push({
    name: 'Lantern rounds unaligned word accesses down',
    source: 'fn main() { write32(0x10001, 99); return read32(0x10003); }',
    result: 99,
  });
}
for (const program of additional) compare(program);

const example = (name) => readFileSync(new URL(`../examples/${name}.lan`, import.meta.url), 'utf8');

compare({
  name: 'Diagonal example',
  source: example('diagonal'),
  result: 8,
  vram: Object.fromEntries(Array.from({ length: 8 }, (_, row) => [row * 16, 128 >> row])),
});
compare({
  name: 'Bottom bar example',
  source: example('bar'),
  result: 0,
  vram: { 1008: 255, 1009: 255, 1010: 255, 1011: 255 },
});

{
  const source = example('key-stripes');
  const compiled = compile(source);
  const bytes = assembleAndCheck(compiled, source);
  const kbd = 165;
  const reference = fixture(bytes, { kbd });
  const end = Symbol('eight rows drawn');
  const drawn = (screen) => screen[7 * 16] === kbd;
  assert.throws(() => interpret(source, {
    read: reference.read,
    write(address, size, value) {
      reference.write(address, size, value);
      if (drawn(reference.vram)) throw end;
    },
  }), (error) => error === end);
  const machine = runMachine(bytes, compiled, { kbd, stop: drawn });
  const expected = new Uint8Array(1024);
  for (let row = 0; row < 8; row++) expected[row * 16] = kbd;
  assert.deepEqual(machine.vram, expected);
  assert.deepEqual(machine.vram, reference.vram);
  runs++;
}

const randomCount = 384;
for (let seed = 0; seed < randomCount; seed++) {
  compare({ name: `seed ${seed}`, source: randomProgram(seed), kbd: seed & 255 });
}

for (const [source, message] of diagnostics) {
  assert.throws(() => compile(source), message);
  assert.throws(() => interpret(source), message);
}
assert.throws(() => interpret('fn main() { while (1) {} }', { maxSteps: 100 }), /step limit exceeded/);
assert.throws(() => compile(`fn main() {
  ${Array.from({ length: 507 }, (_, i) => `let slot${i} = 0;`).join('\n')}
}`), /exceeds 506 variable slots/);
assert.throws(() => compile(`fn main() { let n = 0; ${'n = n + 1;\n'.repeat(5500)} }`), /exceeds Lantern/);

const multiline = compile('fn main() {\n\n  return 7 +\n    2;\n}\n');
assert.deepEqual(multiline.sourceMap.lineToAddresses[2], []);
assert.deepEqual(multiline.sourceMap.lineToAddresses[6], []);
assert.ok(multiline.sourceMap.lineToAddresses[4].length > 0);
assert.equal(multiline.sourceMap.addressToLine[multiline.halt], null);

console.log(`PASS: ${runs} programs (${directed.length + additional.length} directed, 3 examples, ${randomCount} random), ${steps} machine instructions`);
console.log(`Assembler: ${productionAsm ? 'src/asm.js' : 'oracle/asm.mjs'}; emulator: ${productionEmu ? 'src/emu.js' : 'oracle/rv32i-ref.mjs'}`);
if (assemblyComparisons) console.log(`${assemblyComparisons} byte-for-byte oracle assembly comparisons`);
console.log(`${diagnostics.length} diagnostic cases through both entry points, 3 limit checks, source maps checked`);

await import('./softview.mjs');
await import('./editor-model.mjs');
