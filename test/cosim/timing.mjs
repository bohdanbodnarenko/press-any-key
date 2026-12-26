import { makeRandom } from '../../oracle/gen-random.mjs';
import { NetMachine } from './net-machine.mjs';
import { directed, handover, randomFixture } from './fixtures.mjs';
import { Pair } from './pair.mjs';
import { roms } from './roms.mjs';

export async function timing(target) {
  const topology = target.topology();
  const results = [];
  for (const seed of [1, 23, 101, 2026]) {
    const random = makeRandom(seed);
    const delays = Uint8Array.from({ length: topology.netlist.nGates }, () => 1 + random() % 3);
    const maxSettle = [0, 0, 0, 0];
    const max = (gate) => gate.maxSettle.forEach((n, i) => {
      maxSettle[i] = Math.max(n, maxSettle[i]);
    });
    const observed = [];
    const model = { create(mem) {
      const gate = new NetMachine(topology, mem, { delays, scale: 3 });
      observed.push(gate);
      return gate;
    } };
    try {
      const checked = directed(model);
      const pair = new Pair(model);
      const fixture = randomFixture(seed, 384);
      pair.setArch(fixture);
      while (pair.emu.pc < fixture.end) pair.step('timing program seed ' + seed);
      const result = { seed, instructions: checked.instructions + pair.steps, maxSettle };
      if (seed === 2026) {
        const scripts = Object.values(await roms(model));
        result.romFrames = scripts.reduce((sum, script) => sum + script.frames, 0);
        result.instructions += scripts.reduce((sum, script) => sum + script.instructions, 0);
        const transfers = handover(model);
        result.transfers = transfers.transfers;
        result.instructions += transfers.instructions;
      }
      for (const gate of observed) max(gate);
      results.push(result);
    } catch (error) {
      for (const gate of observed) max(gate);
      results.push({ seed, maxSettle, error: error.message });
    }
  }
  return { lengths: topology.lengths.map((n) => n * 3), results };
}
