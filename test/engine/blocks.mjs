import assert from 'node:assert/strict';
import { conducts } from '../../src/gates.js';
import { HDL, GATE_LIBRARY } from '../../src/hdl.js';
import { GateSim } from '../../src/gatesim.js';
import { alu, increment } from '../../src/machine/alu.js';
import { and, invert, latch, mux, or, placer, xor } from '../../src/machine/cells.js';
import { control, immediates } from '../../src/machine/control.js';
import { memoryPorts, videoMemory } from '../../src/machine/memory.js';
import { registerFile } from '../../src/machine/regfile.js';
import { randomSource } from './cosim.mjs';

export function drive(sim, nets, word) {
  for (let bit = 0; bit < nets.length; bit++) sim.set(nets[bit], (word >>> bit) & 1);
}

export function read(sim, nets) {
  let word = 0;
  for (let bit = 0; bit < nets.length; bit++) word |= sim.val[nets[bit]] << bit;
  return word >>> 0;
}

export function cellsTest() {
  const hdl = new HDL();
  const bits = hdl.bus('data', 4);
  const p = placer(hdl, 0, 0);
  const primitives = GATE_LIBRARY.map(({ name, arity }) => p(name, bits.slice(0, arity)));
  const compounds = [and(p, ...bits), or(p, ...bits), xor(p, bits[0], bits[1]),
    mux(p, bits[2], bits[0], bits[1])];
  const enable = hdl.net('enable');
  const q = latch(hdl, 'q', bits[0], invert(p, bits[0]), enable, 60, 0, 1);
  const sim = new GateSim(hdl.build(), { history: 4 });
  for (let value = 0; value < 16; value++) {
    drive(sim, bits, value);
    sim.settle();
    const [a, b, c, d] = bits.map(bit => sim.val[bit]);
    const expected = [!a, !(a & b), !(a & b & c), !(a & b & c & d),
      !(a | b), !(a | b | c), !(a | b | c | d), !((a & b) | c),
      !((a & b) | (c & d)), !((a | b) & c), !((a | b) & (c | d))];
    assert.deepEqual(primitives.map(net => sim.val[net]), expected.map(Number));
    assert.deepEqual(compounds.map(net => sim.val[net]), [a & b & c & d, a | b | c | d, a ^ b, c ? b : a]);
    for (const [index, { pullDown, pullUp }] of GATE_LIBRARY.entries()) {
      assert.equal(conducts(pullDown, n => Boolean(value & (1 << n))), !expected[index]);
      assert.equal(conducts(pullUp, n => !(value & (1 << n))), expected[index]);
    }
    assert.equal(sim.val[q], 0, 'closed latch');
  }
  sim.set(enable, 1);
  sim.settle();
  assert.equal(sim.val[q], 1);
  sim.set(bits[0], 0);
  sim.settle();
  assert.equal(sim.val[q], 0);
  sim.set(enable, 0);
  sim.settle();
  sim.set(bits[0], 1);
  sim.settle();
  assert.equal(sim.val[q], 0);
  assert.deepEqual(sim.history(q).events.map(event => event.value), [0, 1, 0]);

  const chain = new HDL();
  const input = chain.net('input');
  const n1 = chain.gate('INV', [input]);
  const n2 = chain.gate('INV', [n1]);
  const n3 = chain.gate('INV', [n2]);
  const wave = new GateSim(chain.build());
  wave.settle();
  wave.clearHistory();
  const start = wave.time;
  wave.set(input, 1);
  assert.equal(wave.step(), 1);
  assert.equal(wave.val[n2], 0);
  assert.equal(wave.step(), 1);
  assert.equal(wave.val[n3], 1);
  assert.equal(wave.step(), 1);
  assert.deepEqual(wave.history(n3).events, [{ time: start, value: 1 }, { time: start + 3, value: 0 }]);
  for (let event = 0; event < 30; event++) {
    wave.set(input, event & 1);
    wave.settle();
  }
  assert.equal(wave.history(n3).events.length, 24);
  return 16;
}

export function aluTest() {
  const hdl = new HDL();
  const a = hdl.bus('a', 32);
  const b = hdl.bus('b', 32);
  const fn = hdl.bus('fn', 3);
  const sub = hdl.net('sub');
  const arith = hdl.net('arith');
  const out = alu(hdl, 0, 0, a, b, fn, sub, arith);
  const inc = increment(hdl, 'inc', a, 0, 220);
  const incPc = increment(hdl, 'incPc', a.slice(2), 0, 250);
  const netlist = hdl.build();
  const sim = new GateSim(netlist, { history: 0 });
  const next = randomSource(0x32725);
  const edge = [0, 1, -1, 0x7fffffff, -0x80000000, 0x55555555, 0xaaaaaaaa | 0, 31, 32, 33];
  let cases = 0;
  for (let j = 0; j < 500; j++) {
    const lhs = j < 100 ? edge[j % 10] : next() | 0;
    const rhs = j < 100 ? edge[Math.floor(j / 10)] : next() | 0;
    drive(sim, a, lhs);
    drive(sim, b, rhs);
    for (let mode = 0; mode < 16; mode++) {
      const f = mode & 7;
      const alternate = mode >= 8;
      const minus = f === 2 || f === 3 || alternate;
      sim.set(sub, minus);
      sim.set(arith, alternate);
      drive(sim, fn, f);
      sim.settle();
      const want = [minus ? lhs - rhs : lhs + rhs, lhs << rhs, +(lhs < rhs),
        +((lhs >>> 0) < (rhs >>> 0)), lhs ^ rhs, alternate ? lhs >> rhs : lhs >>> rhs,
        lhs | rhs, lhs & rhs];
      assert.equal(read(sim, out.value), want[f] >>> 0, `f3=${f}, mode=${mode}, ${lhs},${rhs}`);
      assert.equal(read(sim, inc), (lhs + 1) >>> 0);
      assert.equal(read(sim, incPc), ((lhs >>> 2) + 1) & 0x3fffffff);
      let cin = Number(minus);
      const carry = netlist.pins['alu.carry'];
      assert.equal(sim.val[carry[0]], cin);
      for (let bit = 0; bit < 32; bit++) {
        const sum = ((lhs >>> bit) & 1) + (((rhs >>> bit) & 1) ^ Number(minus)) + cin;
        cin = sum >> 1;
        assert.equal(sim.val[netlist.pins['alu.sum'][bit]], sum & 1);
        assert.equal(sim.val[carry[bit + 1]], cin);
      }
      if (minus) {
        assert.equal(sim.val[out.eq], +(lhs === rhs));
        assert.equal(sim.val[out.signed], +(lhs < rhs));
        assert.equal(sim.val[out.unsigned], +((lhs >>> 0) < (rhs >>> 0)));
      }
      cases++;
    }
  }
  return cases;
}

export function registersTest() {
  const hdl = new HDL();
  const a = hdl.bus('rs1', 5);
  const b = hdl.bus('rs2', 5);
  const d = hdl.bus('rd', 5);
  const data = hdl.bus('data', 32);
  const write = hdl.net('write');
  const r = registerFile(hdl, 0, 0, a, b, d, data, write);
  const sim = new GateSim(hdl.build(), { history: 0 });
  const known = Array.from({ length: 32 }, (_, index) => Math.imul(0x8cf173ad, index) >>> 0);
  for (let reg = 0; reg < 32; reg++) {
    drive(sim, d, reg);
    drive(sim, data, reg ? known[reg] : 0xffffffff);
    sim.settle();
    sim.set(write, 1);
    sim.settle();
    sim.set(write, 0);
    sim.settle();
  }
  drive(sim, data, 0);
  for (let first = 0; first < 32; first++) for (let second = 0; second < 32; second++) {
    drive(sim, d, first);
    drive(sim, a, first);
    drive(sim, b, second);
    sim.settle();
    assert.equal(read(sim, r.registers[first]), known[first]);
    assert.equal(read(sim, r.a), known[first]);
    assert.equal(read(sim, r.b), known[second]);
  }
  return 1024;
}

export function controlTest() {
  const hdl = new HDL();
  const ir = hdl.bus('ir', 32);
  const sa = hdl.bus('sa', 2);
  const sb = hdl.bus('sb', 2);
  const phi1 = hdl.net('phi1');
  const phi2 = hdl.net('phi2');
  const tk = hdl.net('tk');
  const compare = hdl.bus('compare', 3);
  const c = control(hdl, 0, 0, ir, sa, sb, phi1, phi2, tk, compare);
  const imm = immediates(ir);
  const sim = new GateSim(hdl.build(), { history: 0 });
  const value = name => sim.val[c[name]];
  const next = randomSource(0x132657);
  let cases = 0;
  for (let opcode = 0; opcode < 128; opcode++) {
    const branch = opcode === 0x63;
    const load = opcode === 0x03;
    const store = opcode === 0x23;
    const regop = opcode === 0x33;
    const compute = regop || opcode === 0x13;
    const jump = opcode === 0x6f || opcode === 0x67;
    const aluWrite = compute || opcode === 0x17 || opcode === 0x37;
    for (let mode = 0; mode < 16; mode++) for (let state = 0; state < 4; state++) {
      const f = mode & 7;
      const flags = mode >= 8;
      const operand = next() & 0xbfff8f80;
      const w = (operand | (flags ? 0x40000000 : 0) | (f << 12) | opcode) | 0;
      const comparison = next() & 7;
      const taken = Boolean(next() & 1);
      drive(sim, ir, w);
      drive(sim, sa, state);
      drive(sim, sb, state);
      drive(sim, compare, comparison);
      sim.set(tk, taken);
      sim.set(phi1, 1);
      sim.set(phi2, 1);
      sim.settle();
      assert.equal(read(sim, c.aluFn), compute ? f : 0);
      assert.equal(value('sub'), Number((regop && flags) || (compute && (f === 2 || f === 3)) || (branch && state === 1)));
      assert.equal(value('arith'), Number(compute && flags));
      assert.equal(value('branchTaken'), ((comparison >> (f < 4 ? 0 : f < 6 ? 1 : 2)) & 1) ^ (f & 1));
      assert.equal(read(sim, c.nextState), state === 0 ? 1 : state === 1 ? branch ? 3 : load || store ? 2 : 0 : 0);
      assert.equal(value('npcWrite'), Number(state === 0));
      assert.equal(value('irWrite'), Number(state === 0));
      assert.equal(value('operandsWrite'), state & 1);
      assert.equal(value('pcWrite'), Number(state === 2 || state === 3 || (state === 1 && !load && !store && !branch)));
      assert.equal(value('rdWrite'), Number((state === 1 && (aluWrite || jump)) || (state === 2 && load)));
      assert.equal(value('storeWrite'), Number(state === 2 && store));
      assert.equal(value('tkWrite'), Number(state === 1 && branch));
      assert.equal(value('takeAlu'), Number((state === 1 && jump) || (state === 3 && taken)));
      assert.equal(value('usePc'), Number(state === 3 || opcode === 0x17 || opcode === 0x6f));
      assert.equal(value('useRs1'), Number(!value('usePc') && opcode !== 0x37));
      assert.equal(value('useRs2'), Number(regop || (branch && state === 1)));
      assert.equal(read(sim, imm.i), (w >> 20) >>> 0);
      assert.equal(read(sim, imm.s), (((w >> 25) << 5) | ((w >>> 7) & 31)) >>> 0);
      assert.equal(read(sim, imm.b), (((w >> 31) << 12) | ((w << 4) & 0x800)
        | ((w >>> 20) & 0x7e0) | ((w >>> 7) & 0x1e)) >>> 0);
      assert.equal(read(sim, imm.u), (w & 0xfffff000) >>> 0);
      assert.equal(read(sim, imm.j), (((w >> 31) << 20) | (w & 0xff000)
        | ((w >>> 9) & 0x800) | ((w >>> 20) & 0x7fe)) >>> 0);
      sim.set(phi1, 0);
      sim.set(phi2, 0);
      sim.settle();
      for (const enable of ['npcWrite', 'irWrite', 'operandsWrite', 'pcWrite', 'rdWrite', 'storeWrite', 'tkWrite']) {
        assert.equal(value(enable), 0, enable);
      }
      cases++;
    }
  }
  return cases;
}

export function memoryTest() {
  const hdl = new HDL();
  const addr = hdl.bus('addr', 32);
  const rs2 = hdl.bus('rs2', 32);
  const f3 = hdl.bus('f3', 3);
  const strobe = hdl.net('strobe');
  const external = hdl.bus('external', 32);
  const kbd = hdl.bus('key', 8);
  const cyc = hdl.bus('cyc', 32);
  const m = memoryPorts(hdl, 0, 0, addr, rs2, f3, strobe, external, kbd, cyc);
  const sim = new GateSim(hdl.build(), { history: 0 });
  const outside = 0x80ff7f01;
  const counter = 0xff0183a5;
  const key = 0x95;
  const source = 0x89abcdef;
  drive(sim, external, outside);
  drive(sim, cyc, counter);
  drive(sim, kbd, key);
  drive(sim, rs2, source);
  let cases = 0;
  for (let region = 0; region < 4; region++) for (let offset = 0; offset < 8; offset++) {
    for (let f = 0; f < 8; f++) for (let open = 0; open < 2; open++) {
      drive(sim, addr, 0x78900000 | (region << 16) | offset);
      drive(sim, f3, f);
      sim.set(strobe, open);
      sim.settle();
      const data = [outside, outside, 0, offset & 4 ? counter : key][region];
      const size = f & 2 ? 4 : 1 << (f & 1);
      const lane = offset & (4 - size);
      const bits = size * 8;
      const shift = 32 - bits;
      const value = ((data >>> (8 * lane)) << shift) | 0;
      const extended = (f & 4 ? value >>> shift : value >> shift) >>> 0;
      const lanes = open ? ((1 << size) - 1) << lane : 0;
      assert.equal(read(sim, m.rdata), data);
      assert.equal(read(sim, m.data), extended);
      assert.equal(read(sim, m.ramWrite), region === 1 ? lanes : 0);
      assert.equal(read(sim, m.videoWrite), region === 2 ? lanes : 0);
      assert.equal(read(sim, m.write), lanes);
      for (let i = 0; i < size; i++) {
        assert.equal((read(sim, m.wdata) >>> ((lane + i) * 8)) & 255, (source >>> (i * 8)) & 255);
      }
      cases++;
    }
  }
  return cases;
}

export function videoTest() {
  const hdl = new HDL('vram', 0, 0, 1800, 850, false);
  const addr = hdl.bus('addr', 10);
  const data = hdl.bus('data', 32);
  const strobe = hdl.bus('strobe', 4);
  const active = hdl.net('active');
  const q = videoMemory(hdl, 0, 0, addr, data, strobe, active);
  const netlist = hdl.build();
  const sim = new GateSim(netlist, { history: 0 });
  const array = netlist.arrays.find(a => a.id === 'vram');
  const expected = new Uint8Array(1024);
  sim.set(active, 1);
  for (let byte = 0; byte < 1024; byte++) {
    const value = 1 << ((byte ^ (byte >> 5)) & 7);
    expected[byte] = value;
    drive(sim, addr, byte);
    drive(sim, data, value << ((byte & 3) * 8));
    sim.settle();
    drive(sim, strobe, 1 << (byte & 3));
    sim.settle();
    drive(sim, strobe, 0);
    sim.settle();
    assert.equal(read(sim, q[byte]), value);
    const pixel = ((byte >> 4) * 128) + ((byte & 15) * 8);
    for (let bit = 0; bit < 8; bit++) assert.equal(array.qNet[pixel + bit], q[byte][7 - bit]);
  }
  drive(sim, data, 0);
  sim.settle();
  for (let byte = 0; byte < 1024; byte++) assert.equal(read(sim, q[byte]), expected[byte]);
  assert.equal(netlist.latches.length, 8192);
  return 1024;
}

export function blocksTest() {
  return {
    cells: cellsTest(), alu: aluTest(), registers: registersTest(), control: controlTest(),
    memory: memoryTest(), video: videoTest(),
  };
}
