import assert from 'node:assert/strict';
import { assemble } from '../../src/asm.js';
import { assemble as assembleReference } from '../../oracle/asm.mjs';

const fixtures = [
  `
entry: LUI a0, -1
  auipc a1, 0x42421
  jal ra, next
next: jalr x2, -2048(FP)
  beq a1, a2, next
  bne a2, a3, next
  blt a3, a4, end
  bge a4, a5, end
  bltu a5, a6, end+4
  bgeu a6, a7, entry
  lb x3, 2047(s2)
  lh x4, 4(s3)
  lw x5, -4(s4)
  lbu x6, 2(s5)
  lhu x7, 8(s6)
  sb s7, -5(s8)
  sh s9, -6(s10)
  sw s11, -12(t6)
  addi a0, a1, -0x1
  slti a1, a2, -2048
  sltiu a2, a3, 2047
  xori a3, a4, -128
  ori a4, a5, 255
  andi a5, a6, 0b1010
  slli a6, a7, 31
  srli a7, s1, 0
  srai s1, a0, 1
  add a0, a1, a2
  sub a1, a2, a3
  sll a2, a3, a4
  slt a3, a4, a5
  sltu a4, a5, a6
  xor a5, a6, a7
  srl a6, a7, s1
  sra a7, s1, a0
  or s1, a0, a1
  and x0, ra, sp
  fence WR, OI ; set order does not change bits
  fence 0, rw
end: ecall
  ebreak
`,
  `
start: j body
  .byte 'A', -1, 255
  .ascii "a#//;\\x80"
  .align 2
  .word 0, -1, start, body+4, 0xffffffff
  .org 512
body:
  li a0, -2048
  li a1, 2047
  li a2, -2049
  li a3, 2048
  li a4, 0xffffffff
  li a5, 0x7fffffff
  lui a6, 0x80000
  la a7, start
  call near
  tail near
  beqz a3, near
  bnez a4, start
  blez a5, body
  bgt a0, a1, near
  bleu a1, a2, start
near:
  mv t0, t1
  neg t1, t2
  not t2, t3
  seqz t3, t4
  snez t4, t5
  sltz t5, t6
  sgtz t6, x0
  ret
`,
  `
pc0: nop
  j pc0+2
  jal ra, pc0-2
  bge s0, s1, pc0-2
`,
];

export function assemblerOracle() {
  let bytes = 0;
  for (const [i, source] of fixtures.entries()) {
    const actual = assemble(source);
    const expected = assembleReference(source);
    assert.deepEqual(actual.bytes, expected.image, 'assembler fixture ' + i);
    assert.deepEqual(actual.labels, expected.labels, 'assembler labels ' + i);
    bytes += actual.bytes.length;
  }

  // Same spellings express different requests in these two assembly syntaxes.
  const numeric = 'nop\njal ra, 12';
  assert.notDeepEqual(assemble(numeric).bytes, assembleReference(numeric).image);
  assert.deepEqual(assemble(numeric).bytes, assembleReference('nop\njal ra, 8').image);

  const compact = 'li a0, 0x80000000\nli a1, 4096\n';
  assert.equal(assemble(compact).bytes.length, 8);
  assert.equal(assembleReference(compact).image.length, 16);
  assert.deepEqual(assemble(compact).bytes, assembleReference('lui a0, 0x80000\nlui a1, 1').image);

  const symbolic = 'li a0, target\ntarget: nop';
  assert.equal(assemble(symbolic).labels.target, 4);
  assert.equal(assembleReference(symbolic).labels.target, 8);
  assert.deepEqual(assemble(symbolic).bytes, assembleReference('addi a0, x0, 4\ntarget: nop').image);

  const rawFence = '.word 0x8330000f';
  assert.deepEqual(assemble(rawFence).bytes, assembleReference('fence.tso').image);

  return { fixtures: fixtures.length, bytes, syntaxDifferences: 4 };
}
