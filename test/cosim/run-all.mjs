import { draft, loadEngine } from './models.mjs';
import { budgeted, directed, handover } from './fixtures.mjs';
import { roms } from './roms.mjs';
import { timing } from './timing.mjs';

const args = process.argv.slice(2);
const secondsFlag = args.indexOf('--seconds');
const seconds = secondsFlag === -1 ? 600 : Number(args[secondsFlag + 1]);
const allowed = new Set(['--engine', '--seconds']);
for (let i = 0; i < args.length; i++) {
  if (!allowed.has(args[i])) throw new Error('Unknown option: ' + args[i]);
  if (args[i] === '--seconds') i++;
}
if (!(seconds >= 0 && seconds <= 600)) throw new Error('Random budget must be between 0 and 600 seconds');

const target = args.includes('--engine') ? await loadEngine() : draft;
console.log('Gate target:', target.name, '/', target.topology().netlist.nGates, 'gates');

async function check(label, run) {
  try {
    const result = await run(target);
    console.log(label + ':', JSON.stringify(result));
    return result;
  } catch (error) {
    console.error(label + ':', error.message);
    process.exitCode = 1;
  }
}

await check('Directed', directed);
await check('ROMs', roms);
await check('Hand-over', handover);
const delayed = await check('Randomized timing', timing);
if (delayed?.results.some((result) => result.error)) process.exitCode = 1;
await check('Random lockstep', (model) => budgeted(model, seconds));
