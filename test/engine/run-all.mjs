import { buildLantern } from '../../src/machine/lantern.js';
import { checkDesignRules } from './design-rules.mjs';
import { carryLayoutTest } from './carry-layout.mjs';
import { blocksTest } from './blocks.mjs';
import { directedCosim, randomCosim } from './cosim.mjs';
import { timingTest } from './timing.mjs';
import { geometryTest } from './geometry.mjs';
import { rewindTest } from './rewind.mjs';
import { threadTest } from './thread.mjs';
import { handoverTest, romTest } from './machine.mjs';

const randomCount = process.env.ENGINE_RANDOM === undefined ? 1_000_000 : Number(process.env.ENGINE_RANDOM);
if (!Number.isSafeInteger(randomCount) || randomCount < 0) throw new Error('Invalid ENGINE_RANDOM override');

console.log('Block cases', blocksTest());
const drawing = buildLantern().netlist;
console.log('Drawing and connectivity', geometryTest(drawing));
console.log('Design rules', checkDesignRules(drawing));
console.log('Carry layout', carryLayoutTest(drawing));
console.log('Clock timing', timingTest());
console.log('Directed three-way lockstep', directedCosim());
console.log('Bidirectional hand-over', handoverTest());
console.log('ROM lockstep', await romTest());
console.log('Exact rewind', rewindTest());
console.log('Keystroke gate shadow', await threadTest());
console.log('Random three-way lockstep', randomCosim(randomCount));
