import { buildLantern as buildDraft } from '../../design/lead-engine/machine.js';
import { GATE_DEFS as draftGates } from '../../design/lead-engine/gates.js';
import { NetMachine } from './net-machine.mjs';

let draftTopology;

function makeDraft() {
  const { nl, probes: p } = buildDraft();
  return {
    netlist: nl, names: draftGates.map((g) => g.name),
    lengths: [150, 150, 161, 161],
    latches: Array.from(nl.latchQ, (q, i) => ({ q, nq: nl.latchQb[i] })),
    clocks: [p.phi1, p.phi2], external: p.mrd, keyboard: p.kbd, address: p.addr,
    ramWrite: p.wstb, wdata: p.wl, state: p.sb, regs: p.reg, vram: p.vram,
    pc: p.pc, ir: p.ir, cyc: p.cycb, clockCopy: p.cyca,
    scratch: [p.sa, p.sb, p.ir, p.npc, p.a, p.b, [p.tk]],
  };
}

export const draft = {
  name: 'lead draft',
  topology() { return draftTopology ??= makeDraft(); },
  create(mem) { return new NetMachine(this.topology(), mem); },
};

export async function loadEngine() {
  const [{ CLOCK_LENGTHS, GateMachine }, { buildLantern }, { GATE_DEFS }] = await Promise.all([
    import('../../src/gatemachine.js'), import('../../src/machine/lantern.js'), import('../../src/gates.js'),
  ]);
  let topology;
  return {
    name: 'ENGINE',
    topology() {
      if (topology) return topology;
      const p = buildLantern({ geometry: false });
      topology = {
        netlist: p.netlist, names: GATE_DEFS.map((g) => g.name),
        lengths: CLOCK_LENGTHS, latches: p.netlist.latches,
        clocks: p.clocks, external: p.external, keyboard: p.keyboard, address: p.address,
        ramWrite: p.ports.ramWrite, wdata: p.ports.wdata, state: p.sb, regs: p.registers,
        vram: p.vram.flatMap((bus) => Array.from(bus)),
        pc: p.pc, ir: p.ir, cyc: p.cycleB, clockCopy: p.cycleA,
        scratch: [p.sa, p.sb, p.ir, p.tk, p.netlist.pins['pc.next'],
          p.netlist.pins['alu.a'], p.netlist.pins['alu.b']],
      };
      return topology;
    },
    create(mem) {
      const gate = new GateMachine(mem, { geometry: false, history: 0 });
      if (!gate.setKey) gate.setKey = (code) => { gate.kbd = code; };
      return gate;
    },
  };
}
