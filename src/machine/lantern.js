import { HDL } from '../hdl.js';
import { alu, increment } from './alu.js';
import { and, invert, latchBus, mux, placer, selectBus } from './cells.js';
import { control, immediates } from './control.js';
import { memoryPorts, videoMemory } from './memory.js';
import { registerFile } from './regfile.js';
import { placeRoutingGrid, ROUTED_BOARD } from './placement.js';
import { ROUTE_PLAN } from './route-plan.js';

/** Where the board and its screen are. src/ui/first.js draws them before the machine is built. */
const NOMINAL_BOARD = { machine: [0, 0, 2160, 1780], vram: [18, 20, 2134, 1142], screen: [80, 66] };
export const BOARD = ROUTE_PLAN ? ROUTED_BOARD : NOMINAL_BOARD;

export function buildLantern({ geometry = true, exclusive = !!ROUTE_PLAN, recompute = false, routePlan = ROUTE_PLAN, onRoute } = {}) {
  const hdl = new HDL('machine', ...NOMINAL_BOARD.machine, geometry);
  const clocks = hdl.bus('clock', 2);
  const [phi1, phi2] = hdl.pin('clock', clocks, { x: 26, y: 1184 });
  const keyboard = hdl.bus('keyboard', 8);
  const external = hdl.bus('memory.external', 32);
  const pcStored = hdl.bus('pc.word', 30);
  const pc = [0, 0, ...pcStored];
  const ir = hdl.bus('ir', 32);
  const sa = hdl.bus('state.a', 2);
  const sb = hdl.bus('state.b', 2);
  const tk = hdl.bus('branch.taken', 1);
  const cycleA = hdl.bus('cycle.a', 32);
  const cycleB = hdl.bus('cycle.b', 32);
  const a = hdl.bus('alu.a', 32);
  const b = hdl.bus('alu.b', 32);
  const rs1 = hdl.bus('operand.rs1', 32);
  const rs2 = hdl.bus('operand.rs2', 32);
  const writeBack = hdl.bus('register.writeData', 32);
  const comparison = hdl.bus('alu.compare', 3);
  const displayAddress = hdl.bus('vram.address', 10);
  const displayData = hdl.bus('vram.data', 32);
  const displayWrite = hdl.bus('vram.writeLane', 4);
  const displayActive = hdl.net('vram.selected');
  for (const [index, net] of [...displayAddress, ...displayWrite].entries()) hdl.spine(net, 2 + index);
  const vram = hdl.block('vram', ...NOMINAL_BOARD.vram, () =>
    videoMemory(hdl, ...NOMINAL_BOARD.screen, displayAddress, displayData, displayWrite, displayActive));
  const bridge = (name, x, y, input, output) => {
    for (let bit = 0; bit < input.length; bit++) {
      const gate = placer(hdl, x + 6 * (input.length - 1 - bit), y, 1);
      gate('INV', [invert(gate, input[bit])], output[bit]);
    }
    hdl.pin(name, output);
  };

  let registers;
  let address;
  let ports;
  let npc;
  let arithmetic;
  let c;
  hdl.block('processor', 18, 1174, 1760, 572, () => {
    c = hdl.block('control', 24, 1180, 316, 98, () => {
      const result = control(hdl, 24, 1180, ir, sa, sb, phi1, phi2, tk[0], comparison);
      latchBus(hdl, 'state.a', sb, phi1, 28, 1226, 1, sa);
      latchBus(hdl, 'state.b', result.nextState, phi2, 66, 1226, 2, sb);
      latchBus(hdl, 'branch.taken', [result.branchTaken], result.tkWrite, 104, 1226, 2, tk);
      return result;
    });
    registers = hdl.block('regs', 348, 1180, 630, 520, () => {
      const rf = registerFile(hdl, 350, 1184, ir.slice(15, 20), ir.slice(20, 25), ir.slice(7, 12),
        writeBack, c.rdWrite);
      bridge('operand.rs1', 360, 1680, rf.a, rs1);
      bridge('operand.rs2', 564, 1680, rf.b, rs2);
      return rf.registers;
    });
    npc = hdl.block('npc', 992, 1180, 400, 40, () => {
      const inc = increment(hdl, 'pc.increment', pcStored, 998, 1182);
      return [0, 0, ...latchBus(hdl, 'pc.next', inc, c.npcWrite, 998, 1200, 1)];
    });
    const imm = immediates(ir);
    hdl.block('a', 992, 1266, 400, 44, () => {
      const data = selectBus(hdl, 'operand.aData', 998, 1268, [[c.usePc, pc], [c.useRs1, rs1]], 32);
      latchBus(hdl, 'alu.a', data, c.operandsWrite, 998, 1286, 1, a);
    });
    hdl.block('b', 992, 1314, 400, 44, () => {
      const data = selectBus(hdl, 'operand.bData', 998, 1316, [
        [c.useRs2, rs2], [c.i, imm.i], [c.s, imm.s], [c.b, imm.b], [c.u, imm.u], [c.j, imm.j],
      ], 32);
      latchBus(hdl, 'alu.b', data, c.operandsWrite, 998, 1334, 1, b);
    });
    arithmetic = hdl.block('alu', 988, 1364, 584, 222, () => {
      const result = alu(hdl, 992, 1368, a, b, c.aluFn, c.sub, c.arith);
      hdl.block('compare', 992, 1564, 576, 18, () =>
        bridge('alu.compare', 1100, 1568, [result.eq, result.signed, result.unsigned], comparison));
      return result;
    });

    hdl.block('pc', 992, 1224, 400, 40, () => {
      const notTake = invert(placer(hdl, 1368, 1226), c.takeAlu);
      const pcData = pcStored.map((_, bit) => mux(
        placer(hdl, 998 + 12 * (29 - bit), 1226, 2),
        c.takeAlu, npc[bit + 2], arithmetic.value[bit + 2], notTake,
      ));
      hdl.pin('pc.data', pcData);
      latchBus(hdl, 'pc.word', pcData, c.pcWrite, 998, 1242, 2, pcStored);
    });
    hdl.block('memio', 24, 1286, 316, 330, () => {
      // Memory lane layout uses the same 32-bit pitch as the other buses.
      const nMemory = invert(placer(hdl, 148, 1538), c.inMemory);
      address = hdl.pin('address', pc.map((wire, bit) => mux(
        placer(hdl, 30 + 9 * (31 - bit), 1290, 1), c.inMemory, wire, arithmetic.value[bit], nMemory,
      )));
      ports = memoryPorts(hdl, 30, 1314, address, rs2, ir.slice(12, 15),
        c.storeWrite, external, keyboard, cycleA, 9, c.fromLoad);
    });
    hdl.block('ir', 992, 1590, 400, 26, () =>
      latchBus(hdl, 'ir', ports.rdata, c.irWrite, 998, 1594, 2, ir));

    hdl.block('writeback', 992, 1622, 400, 62, () => {
      const rd = selectBus(hdl, 'register.result', 998, 1626, [
        [c.fromAlu, arithmetic.value], [c.fromLink, npc], [c.fromLoad, ports.data],
      ], 32);
      bridge('register.writeData', 998, 1654, rd, writeBack);
    });
    hdl.block('videoPort', 24, 1622, 316, 72, () => {
      const active = and(placer(hdl, 246, 1644), c.inMemory, c.store, ports.video);
      bridge('vram.address', 30, 1626, address.slice(0, 10), displayAddress);
      bridge('vram.data', 30, 1644, ports.wdata, displayData);
      bridge('vram.writeLane', 30, 1662, ports.videoWrite, displayWrite);
      bridge('vram.selected', 276, 1644, [active], [displayActive]);
    });

    hdl.block('cyc', 992, 1686, 784, 56, () => {
      const next = increment(hdl, 'cycle.increment', cycleB, 998, 1688);
      latchBus(hdl, 'cycle.a', next, phi1, 998, 1704, 1, cycleA);
      latchBus(hdl, 'cycle.b', cycleA, phi2, 1392, 1704, 2, cycleB);
    });
  });

  hdl.block('rom', 1792, 1186, 326, 150, () => hdl.pin('mrd', external, { x: 1792, y: 1224 }));
  hdl.block('ram', 1792, 1354, 326, 150, () => {});
  hdl.block('kbd', 1792, 1526, 326, 208, () => hdl.pin('kbd', keyboard, { x: 1792, y: 1584 }));
  const buses = { phi1, phi2, mrd: external, kbd: keyboard, addr: address, wl: ports.wdata, wstb: ports.write,
    sa, sb, ir, pc, npc, a, b, res: arithmetic.value, sum: hdl.pins['alu.sum'], carry: hdl.pins['alu.carry'],
    wd: writeBack, ld: ports.data, r1: rs1, r2: rs2, rdata: ports.rdata, cyca: cycleA, cycb: cycleB, tk: tk[0] };
  for (const [name, wires] of Object.entries(buses)) hdl.pin(name, wires);
  const reg = registers.map((wires, index) => hdl.pin(`reg[${index}]`, Int32Array.from(wires)));
  if (exclusive) {
    placeRoutingGrid(hdl);
    hdl.onRoute = onRoute;
    hdl.cachedRoute = recompute ? null : routePlan;
  }
  const netlist = hdl.build();
  const probes = { ...Object.fromEntries(Object.keys(buses).map(name => [name, netlist.pins[name]])),
    phi1, phi2, tk: tk[0], reg, vram: netlist.pins.vram };
  return {
    netlist, probes, clocks, keyboard, external, pc, ir, sa, sb, tk, cycleA, cycleB,
    registers, vram, address, ports, control: c,
  };
}
