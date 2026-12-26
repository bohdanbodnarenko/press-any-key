import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GateMachine } from '../../src/gatemachine.js';
import { encode, INSTRUCTIONS } from '../../src/isa.js';
import { programSource } from '../../programs/load.mjs';
import { buildSoftwareView, explainInstruction } from '../softview/index.js';

function roundTrips(view) {
  for (const [address, instruction] of view.byAddress) {
    const { sourceLine, assemblyLine, word, bytes, fields } = instruction;
    assert.equal(address, instruction.address);
    assert.equal(instruction, view.instructions.find(row => row.address === address));
    assert.ok(view.assemblyLines[assemblyLine - 1].addresses.includes(address));
    assert.equal(view.assemblyLines[assemblyLine - 1].sourceLine, sourceLine);
    if (sourceLine !== null) {
      assert.ok(view.sourceLines[sourceLine - 1].addresses.includes(address));
      assert.ok(view.sourceLines[sourceLine - 1].assemblyLines.includes(assemblyLine));
    }
    assert.equal(new DataView(Uint8Array.from(bytes).buffer).getUint32(0, true), word);
    assert.equal(fields.map(field => field.bits).join(''), instruction.bits);
    let nextBit = 31;
    for (const field of fields) {
      assert.equal(field.hi, nextBit);
      nextBit = field.lo - 1;
      assert.ok(view.usesByField.get(field.name).some(use => use.address === address && use.fieldId === field.id));
    }
    assert.equal(nextBit, -1);
  }
  for (const [name, uses] of view.usesByField) {
    for (const { address, fieldId } of uses) {
      const field = view.byAddress.get(address).fields.find(field => field.id === fieldId);
      assert.ok(name === field.name || name === field.id);
    }
  }
}

const gm = new GateMachine(undefined, { geometry: false, history: 0 });
const image = new DataView(gm.mem.buffer);
const registers = new Int32Array(32);
registers[10] = 0x18000;
registers[6] = 0x18004;
const testArgs = { rd: 5, rs1: 10, rs2: 6, imm: -32 };
const allInstructions = Object.entries(INSTRUCTIONS).map(([mnemonic, { fmt }]) => {
  const imm = fmt === 'U' ? 0x80000 : fmt === 'H' ? 31 : testArgs.imm;
  return [mnemonic, fmt, encode(mnemonic, { ...testArgs, imm })];
});

const words = allInstructions.map(([, , word]) => `.word ${word}`).join('\n');
const allForms = buildSoftwareView(words, {
  language: 'assembly', codeWords: Array.from(allInstructions, (_, i) => 4 * i),
});
roundTrips(allForms);

let comparisons = 0;
for (let i = 0; i < allInstructions.length; i++) {
  const [mnemonic, fmt, word] = allInstructions[i];
  const instruction = allForms.instructions[i];
  assert.equal(instruction.mnemonic, mnemonic);
  assert.equal(instruction.format, fmt);
  assert.ok(instruction.operation.length > 10);
  assert.equal(instruction.cycles.length, instruction.decoded.cycles);
  assert.deepEqual(instruction.cycles.map(cycle => cycle.state),
    fmt === 'B' ? ['F', 'X', 'T'] : fmt === 'L' || fmt === 'S' ? ['F', 'X', 'M'] : ['F', 'X']);
  if (instruction.immediate) {
    const { bits, extendedBits, fieldIds, implicitLowZeros, signExtension, width, value } = instruction.immediate;
    assert.equal(bits.length, width);
    assert.equal(extendedBits.length, 32);
    assert.equal(parseInt(extendedBits, 2) | 0, value);
    const unpacked = Array(width).fill('0');
    for (const id of fieldIds) {
      const field = instruction.fields.find(field => field.id === id);
      const { hi, lo } = field.valueRange;
      unpacked.splice(width - 1 - hi, hi - lo + 1, ...field.bits);
    }
    assert.equal(unpacked.join(''), bits);
    assert.ok(bits.endsWith('0'.repeat(implicitLowZeros)));
    if (signExtension) assert.equal(signExtension, bits[0].repeat(32 - width));
  }

  image.setUint32(0, word, true);
  gm.setArch({ pc: 0, cyc: 0, x: registers, vram: new Uint8Array(1024), kbd: 0 });
  for (const { phases } of instruction.cycles) {
    for (const phase of phases) {
      assert.equal(phase.phase, gm.phase);
      gm.stepPhase();
      assert.equal(phase.stateB, gm.stateName);
      for (const [name, expected] of Object.entries(phase.signals)) {
        const nets = gm.netlist.pins[name];
        assert.ok(nets, `missing ${name}`);
        const expectedBits = Array.isArray(expected) ? expected : [expected];
        expectedBits.forEach((bit, index) => {
          if (bit === null) return;
          assert.equal(bit, gm.sim.val[nets[index]], `${mnemonic} ${phase.phase} ${phase.stateA} ${name}:${index}`);
          comparisons++;
        });
      }
    }
  }
  assert.ok(gm.atInstructionBoundary);
}

const pseudo = buildSoftwareView('entry: li a0, 0x12345fff\r\n.word 0x00000073\r\n.byte 255\r\n', {
  language: 'assembly', base: 0x1000,
});
roundTrips(pseudo);
assert.deepEqual(pseudo.sourceLines[0].addresses, [0x1000, 0x1004]);
assert.deepEqual(pseudo.assemblyLines[1].data, [{ address: 0x1008, bytes: [0x73, 0, 0, 0] }]);
assert.equal(pseudo.byAddress.has(0x1008), false);
assert.equal(pseudo.entry, 0x1000);
assert.equal(pseudo.halt, null);
assert.throws(() => buildSoftwareView('.byte 3', { language: 'assembly', codeWords: [0] }), /four-byte aligned/);
assert.throws(() => buildSoftwareView('.word 3', { language: 'assembly', codeWords: [4] }), /No assembly record/);

const raw = explainInstruction(0xffffffff);
assert.equal(raw.mnemonic, null);
assert.equal(raw.decoded.kind, 'NOP');
assert.equal(raw.cycles.length, 2);
const reservedLoad = explainInstruction(0x00007083);
assert.equal(reservedLoad.mnemonic, null);
assert.equal(reservedLoad.format, 'L');
assert.equal(reservedLoad.decoded.width, 4);
assert.equal(reservedLoad.cycles[2].state, 'M');
const branch = explainInstruction(encode('beq', { rs1: 10, rs2: 6, imm: -8 }), 16);
assert.match(branch.operation, /equals t1.*0x00000008/);
assert.equal(branch.immediate.signExtension, '1'.repeat(19));
assert.equal(branch.cycles[2].phases[2].signals['control.takeAlu'], null);

let exampleInstructions = 0;
for (const name of ['key-stripes', 'diagonal', 'bar']) {
  const source = readFileSync(new URL(`../examples/${name}.lan`, import.meta.url), 'utf8');
  const view = buildSoftwareView(source);
  roundTrips(view);
  assert.equal(view.byAddress.get(view.halt).sourceLine, null);
  assert.ok(view.sourceLines.some(row => row.addresses.length > 0));
  exampleInstructions += view.instructions.length;
}

for (const name of ['boot', 'monitor', 'game', 'automaton']) {
  const source = programSource(name);
  const view = buildSoftwareView(source, { language: 'assembly' });
  roundTrips(view);
  assert.equal(view.entry, 0);
  if (name === 'boot') {
    const i = view.byAddress.get(view.labels.tour_ascii_index);
    assert.equal(i.word, 0xfe050293);
    assert.deepEqual(i.bytes, [0x93, 0x02, 0x05, 0xfe]);
    assert.equal(i.immediate.value, -32);
    assert.deepEqual(i.fields.filter(field => field.register).map(field => field.register), ['a0', 't0']);
  }
  exampleInstructions += view.instructions.length;
}
console.log(`Software view: ${allForms.instructions.length} RV32I instructions, ${comparisons} live control-bit comparisons, ${exampleInstructions} instructions across 7 examples`);
