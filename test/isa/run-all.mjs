import { directed } from './directed.mjs';
import { assemblerOracle } from './assembler-oracle.mjs';
import { lockstep } from './lockstep.mjs';

await import('../isa.test.mjs');
await import('../asm.test.mjs');
await import('../emu.test.mjs');

console.log('Lantern directed:', JSON.stringify(directed()));
console.log('Assembler oracle:', JSON.stringify(assemblerOracle()));
const results = lockstep();
console.log('Generated instruction lockstep:', JSON.stringify(results.generated));
console.log('Arbitrary-word lockstep:', JSON.stringify(results.raw));
