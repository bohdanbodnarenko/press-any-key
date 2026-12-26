// LEAD'S DRAFT of Lantern as a structural description (SPEC.md section 2), complete at gate level.
// Reference for the ENGINE team: the formulas and the glitch rules here are the design intent.
// Every enable that opens a latch is the AND of a clock phase with terms that are stable during
// that phase (phi1 enables use Sb, phi2 enables use Sa), with the stable term in the same gate.
import { Cell, flatten } from './hdl.js';

// Level-sensitive D latch from four NAND gates. Transparent while e = 1.
function mkLatch() {
  const c = new Cell('LATCH');
  const d = c.port('d'), e = c.port('e'), q = c.port('q'), qb = c.port('qb');
  const sb = c.NAND([d, e], c.net('sb'));
  const rb = c.NAND([sb, e], c.net('rb'));
  c.NAND([sb, qb], q);
  c.NAND([rb, q], qb);
  c.latchState('l', q, qb);
  return c;
}

function mkLatchRow(LATCH, n) {
  const c = new Cell('LATCHROW' + n);
  const d = c.portBus('d', n), e = c.port('e'), q = c.portBus('q', n), qb = c.portBus('qb', n);
  for (let i = 0; i < n; i++) c.inst(LATCH, 'b' + i, { d: d[i], e, q: q[i], qb: qb[i] });
  return c;
}

// +1 incrementer (ripple). o = d + 1.
function mkInc(n) {
  const c = new Cell('INC' + n);
  const d = c.portBus('d', n), o = c.portBus('o', n);
  c.INV(d[0], o[0]);
  let carry = d[0];
  for (let i = 1; i < n; i++) {
    c.XOR(d[i], carry, o[i]);
    if (i < n - 1) carry = c.INV(c.NAND([d[i], carry]), c.net('c[' + (i + 1) + ']'));
  }
  return c;
}

// One register bit: a latch and two read-port stages. The read ports ripple down the column:
// type A takes the running OR in true form and hands it on inverted; type B does the reverse.
function mkRegCell(LATCH, typeA) {
  const c = new Cell(typeA ? 'REGCELL_A' : 'REGCELL_B');
  const wd = c.port('wd'), we = c.port('we'), s1 = c.port('s1'), s2 = c.port('s2');
  const i1 = c.port('i1'), o1 = c.port('o1'), i2 = c.port('i2'), o2 = c.port('o2');
  const q = c.net('q'), qb = c.net('qb');
  c.inst(LATCH, 'l', { d: wd, e: we, q, qb });
  if (typeA) {
    c.AOI21(q, s1, i1, o1); // o = NOT(q.s + i)
    c.AOI21(q, s2, i2, o2);
  } else {
    c.OAI21(qb, s1, i1, o1); // s active-low: o = NOT((NOT q + NOT s) . i) = q.s + NOT i
    c.OAI21(qb, s2, i2, o2);
  }
  return c;
}

function mkRegRow(CELL, typeA) {
  const c = new Cell(typeA ? 'REGROW_A' : 'REGROW_B');
  const wd = c.portBus('wd', 32), we = c.port('we'), s1 = c.port('s1'), s2 = c.port('s2');
  const i1 = c.portBus('i1', 32), o1 = c.portBus('o1', 32), i2 = c.portBus('i2', 32), o2 = c.portBus('o2', 32);
  for (let i = 0; i < 32; i++) c.inst(CELL, 'b' + i, { wd: wd[i], we, s1, s2, i1: i1[i], o1: o1[i], i2: i2[i], o2: o2[i] });
  return c;
}

function mkRegFile(LATCH) {
  const ROW_A = mkRegRow(mkRegCell(LATCH, true), true);
  const ROW_B = mkRegRow(mkRegCell(LATCH, false), false);
  const c = new Cell('REGFILE');
  const wd = c.portBus('wd', 32), wstb = c.port('wstb');
  const rd = c.portBus('rd', 5), rdn = c.portBus('rdn', 5);
  const rs1 = c.portBus('rs1', 5), rs1n = c.portBus('rs1n', 5);
  const rs2 = c.portBus('rs2', 5), rs2n = c.portBus('rs2n', 5);
  const r1 = c.portBus('r1', 32), r2 = c.portBus('r2', 32);
  // predecoders: 2 bits (4 lines) and 3 bits (8 lines). The write strobe sits in the first-level
  // gate of the write predecoder, so a write enable cannot glitch while the strobe is low.
  function pre(tag, t, n, extra) {
    const lit = (k, v) => (v ? t[k] : n[k]);
    const hiN = [], hi = [], loN = [], lo = [];
    for (let a = 0; a < 4; a++) {
      const ins = [lit(4, (a >> 1) & 1), lit(3, a & 1)];
      if (extra !== undefined) ins.push(extra);
      hiN.push(c.NAND(ins, c.net(tag + 'HiN[' + a + ']')));
      hi.push(c.INV(hiN[a], c.net(tag + 'Hi[' + a + ']')));
    }
    for (let b = 0; b < 8; b++) {
      loN.push(c.NAND([lit(2, (b >> 2) & 1), lit(1, (b >> 1) & 1), lit(0, b & 1)], c.net(tag + 'LoN[' + b + ']')));
      lo.push(c.INV(loN[b], c.net(tag + 'Lo[' + b + ']')));
    }
    return { hiN, hi, loN, lo };
  }
  const p1 = pre('s1', rs1, rs1n), p2 = pre('s2', rs2, rs2n), pw = pre('w', rd, rdn, wstb);
  let c1 = new Array(32).fill(0), c2 = new Array(32).fill(0); // running OR starts at constant 0
  for (let r = 1; r < 32; r++) {
    const a = r >> 3, b = r & 7, typeA = (r & 1) === 1;
    const we = c.NOR([pw.hiN[a], pw.loN[b]], c.net('we[' + r + ']'));
    let s1, s2;
    if (typeA) {
      s1 = c.NOR([p1.hiN[a], p1.loN[b]], c.net('sel1[' + r + ']'));
      s2 = c.NOR([p2.hiN[a], p2.loN[b]], c.net('sel2[' + r + ']'));
    } else {
      s1 = c.NAND([p1.hi[a], p1.lo[b]], c.net('sel1[' + r + ']'));
      s2 = c.NAND([p2.hi[a], p2.lo[b]], c.net('sel2[' + r + ']'));
    }
    const o1 = c.bus('bl1_' + r, 32), o2 = c.bus('bl2_' + r, 32);
    c.inst(typeA ? ROW_A : ROW_B, 'x' + r, { wd, we, s1, s2, i1: c1, o1, i2: c2, o2 });
    c1 = o1;
    c2 = o2;
  }
  for (let i = 0; i < 32; i++) { // 31 rows, first one type A, so the chain ends inverted
    c.INV(c1[i], r1[i]);
    c.INV(c2[i], r2[i]);
  }
  return c;
}

// One bit of the ALU: adder (ripple carry), logic unit and the result selector.
function mkAluBit(withSlt) {
  const c = new Cell(withSlt ? 'ALUBIT0' : 'ALUBIT');
  const a = c.port('a'), b = c.port('b'), sub = c.port('sub'), cin = c.port('cin'), cout = c.port('cout');
  const selAdd = c.port('selAdd'), selSh = c.port('selSh'), selXor = c.port('selXor'), selOr = c.port('selOr'), selAnd = c.port('selAnd');
  const sh = c.port('sh'), res = c.port('res'), sum = c.port('sum'), x = c.port('x');
  const bx = c.XOR(b, sub, c.net('bx')); // B, inverted when subtracting
  const p = c.XOR(a, bx, c.net('p')); // propagate
  const gn = c.NAND([a, bx], c.net('gn')); // NOT generate
  c.XOR(p, cin, sum);
  c.NAND([gn, c.NAND([p, cin], c.net('pcn'))], cout); // carry out = g + p.cin
  const nr = c.NOR([a, b], c.net('nor'));
  c.AOI21(a, b, nr, x); // a XOR b (raw b)
  const orv = c.INV(nr, c.net('or'));
  const X = c.AOI22(selAdd, sum, selSh, sh, c.net('mx'));
  const Y = c.AOI22(selXor, x, selOr, orv, c.net('my'));
  const Z = c.NAND([selAnd, a, b], c.net('mz'));
  if (withSlt) {
    const selSlt = c.port('selSlt'), sltv = c.port('sltv');
    c.NAND([X, Y, Z, c.NAND([selSlt, sltv], c.net('mw'))], res);
  } else {
    c.NAND([X, Y, Z], res);
  }
  return c;
}

// Barrel shifter: reverse (for left shifts), shift right by 1, 2, 4, 8, 16, reverse back.
// Each stage is one AOI22 per bit, so the data alternates between true and inverted form.
function mkShifter() {
  const c = new Cell('SHIFTER');
  const a = c.portBus('a', 32), s = c.portBus('s', 5), shL = c.port('shL'), fill = c.port('fill'), o = c.portBus('o', 32);
  const shLn = c.INV(shL, c.net('shLn')), filln = c.INV(fill, c.net('filln'));
  let d = c.bus('rev', 32);
  for (let i = 0; i < 32; i++) c.AOI22(shL, a[31 - i], shLn, a[i], d[i]); // inverted
  let inverted = true;
  for (let k = 0; k < 5; k++) {
    const sn = c.INV(s[k], c.net('sn[' + k + ']'));
    const nx = c.bus('st' + k, 32);
    const f = inverted ? filln : fill;
    for (let i = 0; i < 32; i++) {
      const j = i + (1 << k);
      c.AOI22(s[k], j < 32 ? d[j] : f, sn, d[i], nx[i]);
    }
    d = nx;
    inverted = !inverted;
  }
  const back = c.bus('back', 32); // data is true here; the reversal inverts, the INV restores
  for (let i = 0; i < 32; i++) {
    c.AOI22(shL, d[31 - i], shLn, d[i], back[i]);
    c.INV(back[i], o[i]);
  }
  return c;
}

function mkAlu() {
  const BIT = mkAluBit(false), BIT0 = mkAluBit(true), SH = mkShifter();
  const c = new Cell('ALU');
  const a = c.portBus('a', 32), b = c.portBus('b', 32);
  const sub = c.port('sub'), selAdd = c.port('selAdd'), selSh = c.port('selSh'), selXor = c.port('selXor'),
    selOr = c.port('selOr'), selAnd = c.port('selAnd'), selSlt = c.port('selSlt');
  const u = c.port('u'), un = c.port('un'); // unsigned compare (and its complement)
  const shL = c.port('shL'), fill = c.port('fill');
  const res = c.portBus('res', 32), eq = c.port('eq'), lt = c.port('lt'), ltu = c.port('ltu');
  const sum = c.bus('sum', 32), x = c.bus('x', 32), sh = c.bus('sh', 32), carry = c.bus('c', 33);
  c.inst(SH, 'sh', { a, s: b.slice(0, 5), shL, fill, o: sh });
  const sltv = c.net('sltv');
  for (let i = 0; i < 32; i++) {
    const binds = { a: a[i], b: b[i], sub, cin: i === 0 ? sub : carry[i], cout: carry[i + 1], selAdd, selSh, selXor, selOr, selAnd, sh: sh[i], res: res[i], sum: sum[i], x: x[i] };
    if (i === 0) { binds.selSlt = selSlt; binds.sltv = sltv; }
    c.inst(i === 0 ? BIT0 : BIT, 'b' + i, binds);
  }
  const z = []; // flags of A - B
  for (let k = 0; k < 8; k++) z.push(c.NOR([sum[4 * k], sum[4 * k + 1], sum[4 * k + 2], sum[4 * k + 3]], c.net('z[' + k + ']')));
  c.NOR([c.NAND(z.slice(0, 4), c.net('zlo')), c.NAND(z.slice(4, 8), c.net('zhi'))], eq);
  c.INV(carry[32], ltu);
  const x31n = c.INV(x[31], c.net('x31n'));
  c.MUX(x[31], x31n, a[31], sum[31], lt);
  c.MUX(u, un, ltu, lt, sltv);
  return c;
}

// Video memory: 64 rows of 16 bytes; every bit is a latch and every latch is a pixel.
function mkVram(LATCH) {
  const BYTE = new Cell('VBYTE');
  {
    const rsN = BYTE.port('rsN'), csN = BYTE.port('csN'), d = BYTE.portBus('d', 8);
    const e = BYTE.NOR([rsN, csN], BYTE.net('e'));
    for (let j = 0; j < 8; j++) BYTE.inst(LATCH, 'p' + j, { d: d[j], e, q: BYTE.net('q[' + j + ']'), qb: BYTE.net('qb[' + j + ']') });
  }
  const ROW = new Cell('VROW');
  {
    const rsN = ROW.port('rsN'), csN = ROW.portBus('csN', 16), vd = ROW.portBus('vd', 32);
    for (let bc = 0; bc < 16; bc++) ROW.inst(BYTE, 'B' + bc, { rsN, csN: csN[bc], d: vd.slice((bc & 3) * 8, (bc & 3) * 8 + 8) });
  }
  const c = new Cell('VRAM');
  const vd = c.portBus('vd', 32), vstb = c.port('vstb'), en = c.portBus('en', 4), a = c.portBus('a', 8); // a = addr[9:2]
  const an = a.map((x, i) => c.INV(x, c.net('an[' + i + ']')));
  const lit = (k, v) => (v ? a[k] : an[k]);
  const csN = [];
  const ls = en.map((x, l) => c.INV(c.NAND([x, vstb], c.net('lsN[' + l + ']')), c.net('ls[' + l + ']')));
  for (let wc = 0; wc < 4; wc++) {
    const sel = c.INV(c.NAND([lit(1, (wc >> 1) & 1), lit(0, wc & 1)], c.net('wcN[' + wc + ']')), c.net('wc[' + wc + ']'));
    for (let l = 0; l < 4; l++) csN[wc * 4 + l] = c.NAND([sel, ls[l]], c.net('csN[' + (wc * 4 + l) + ']'));
  }
  const preA = [], preB = [];
  for (let k = 0; k < 8; k++) {
    preB.push(c.INV(c.NAND([lit(4, (k >> 2) & 1), lit(3, (k >> 1) & 1), lit(2, k & 1)], c.net('rbN[' + k + ']')), c.net('rb[' + k + ']')));
    preA.push(c.INV(c.NAND([lit(7, (k >> 2) & 1), lit(6, (k >> 1) & 1), lit(5, k & 1)], c.net('raN[' + k + ']')), c.net('ra[' + k + ']')));
  }
  for (let r = 0; r < 64; r++) c.inst(ROW, 'r' + r, { rsN: c.NAND([preA[r >> 3], preB[r & 7]], c.net('rsN[' + r + ']')), csN, vd });
  return c;
}

export function buildLantern() {
  const LATCH = mkLatch();
  const ROW32 = mkLatchRow(LATCH, 32), ROW30 = mkLatchRow(LATCH, 30), ROW2 = mkLatchRow(LATCH, 2);
  const INC30 = mkInc(30), INC32 = mkInc(32);
  const REGS = mkRegFile(LATCH), ALU = mkAlu(), VRAM = mkVram(LATCH);

  const t = new Cell('lantern');
  const phi1 = t.port('phi1'), phi2 = t.port('phi2');
  const mrd = t.portBus('mrd', 32), kbd = t.portBus('kbd', 8);
  const addr = t.portBus('addr', 32), wl = t.portBus('wl', 32), wstb = t.portBus('wstb', 4);

  // state: Sa (phi1 copy) and Sb (phi2). F=00 X=01 M=10 T=11
  const sa = t.bus('sa', 2), san = t.bus('san', 2), sb = t.bus('sb', 2), sbn = t.bus('sbn', 2), nb = t.bus('nb', 2);
  t.inst(ROW2, 'sa', { d: sb, e: phi1, q: sa, qb: san });
  t.inst(ROW2, 'sb', { d: nb, e: phi2, q: sb, qb: sbn });
  const saF = t.NOR([sa[1], sa[0]], t.net('saF')), saX = t.NOR([sa[1], san[0]], t.net('saX'));
  const saM = t.NOR([san[1], sa[0]], t.net('saM')), saT = t.NOR([san[1], san[0]], t.net('saT'));
  const saFn = t.NAND([san[1], san[0]], t.net('saFn')), saXn = t.NAND([san[1], sa[0]], t.net('saXn'));
  const saMn = t.NAND([sa[1], san[0]], t.net('saMn')), saTn = t.NAND([sa[1], sa[0]], t.net('saTn'));
  const sbF = t.NOR([sb[1], sb[0]], t.net('sbF')), sbT = t.NOR([sbn[1], sbn[0]], t.net('sbT'));
  const sbTn = t.NAND([sb[1], sb[0]], t.net('sbTn'));

  // instruction register
  const ir = t.bus('ir', 32), irn = t.bus('irn', 32), rdata = t.bus('rdata', 32);
  const irEn = t.AND([phi2, saF], t.net('irEn'));
  t.inst(ROW32, 'ir', { d: rdata, e: irEn, q: ir, qb: irn });

  // opcode classes (all 7 bits matched)
  const c11 = t.AND([ir[0], ir[1]], t.net('op11'));
  const lit = (k, v) => (v ? ir[k] : irn[k]);
  const hiN = {}, loN = {};
  const hi = (p) => (hiN[p] !== undefined ? hiN[p] : (hiN[p] = t.NAND([lit(6, (p >> 2) & 1), lit(5, (p >> 1) & 1), lit(4, p & 1)], t.net('opHiN' + p))));
  const lo = (p) => (loN[p] !== undefined ? loN[p] : (loN[p] = t.NAND([lit(3, (p >> 1) & 1), lit(2, p & 1), c11], t.net('opLoN' + p))));
  const cls = (name, h, l) => t.NOR([hi(h), lo(l)], t.net(name));
  const LUI = cls('isLUI', 0b011, 0b01), AUIPC = cls('isAUIPC', 0b001, 0b01), JAL = cls('isJAL', 0b110, 0b11);
  const JALR = cls('isJALR', 0b110, 0b01), BRANCH = cls('isBRANCH', 0b110, 0b00), LOAD = cls('isLOAD', 0b000, 0b00);
  const STORE = cls('isSTORE', 0b010, 0b00), OPIMM = cls('isOPIMM', 0b001, 0b00), OP = cls('isOP', 0b011, 0b00);

  // latch enables. phi1 enables use Sb, phi2 enables use Sa: both are still during their phase
  const abEn = t.AND([phi1, sb[0]], t.net('abEn')); // states X and T
  const npcEn = t.AND([phi1, sbF], t.net('npcEn'));
  const tkEn = t.AND([phi2, saX], t.net('tkEn'));
  const notLSB = t.NOR([LOAD, STORE, BRANCH], t.net('notLSB'));
  const pcWr = t.NAND([t.NAND([saX, notLSB], t.net('pcWrXn')), saMn, saTn], t.net('pcWr'));
  const pcEn = t.AND([phi2, pcWr], t.net('pcEn'));
  const clsW = t.OR([LUI, AUIPC, OP, OPIMM], t.net('clsW')), clsJ = t.OR([JAL, JALR], t.net('clsJ'));
  const selAluN = t.NAND([saX, clsW], t.net('selAluN')), selNpcN = t.NAND([saX, clsJ], t.net('selNpcN')), selLoadN = t.NAND([saM, LOAD], t.net('selLoadN'));
  const selAlu = t.INV(selAluN, t.net('selAlu')), selNpc = t.INV(selNpcN, t.net('selNpc')), selLoad = t.INV(selLoadN, t.net('selLoad'));
  const wrEn = t.NAND([selAluN, selNpcN, selLoadN], t.net('wrEn'));
  const regStb = t.AND([phi2, wrEn], t.net('regStb'));
  const storeStbN = t.NAND([phi2, saM, STORE], t.net('storeStbN'));

  // next state
  t.NAND([saFn, t.NAND([saX, BRANCH], t.net('nb0n'))], nb[0]);
  t.NOR([saXn, notLSB], nb[1]);

  // operand selection (for the phi1 latches A and B): uses Sb
  const brTn = t.NAND([BRANCH, sbT], t.net('brTn')), brT = t.INV(brTn, t.net('brT'));
  const selPCn = t.NOR([AUIPC, JAL, brT], t.net('selPCn')), selPC = t.INV(selPCn, t.net('selPC'));
  const selRs1 = t.NOR([selPC, LUI], t.net('selRs1'));
  const selRs2 = t.NAND([t.INV(OP, t.net('OPn')), t.NAND([BRANCH, sbTn], t.net('brXn'))], t.net('selRs2'));
  const tI = t.OR([JALR, LOAD, OPIMM], t.net('tI')), tS = STORE, tJ = JAL;
  const tU = t.OR([LUI, AUIPC], t.net('tU'));
  const tIJ = t.OR([JALR, LOAD, OPIMM, JAL], t.net('tIJ')), tSB = t.OR([STORE, brT], t.net('tSB'));
  const tIS = t.OR([JALR, LOAD, OPIMM, STORE], t.net('tIS')), tISB = t.OR([tIS, brT], t.net('tISB'));
  const tISBJ = t.OR([tIS, brT, JAL], t.net('tISBJ')), tUJ = t.OR([LUI, AUIPC, JAL], t.net('tUJ'));

  // ALU control: consumed in phi2, so the state term uses Sa
  const opx = t.OR([OP, OPIMM], t.net('opx'));
  const e0n = t.NAND([opx, ir[12]], t.net('f0n')), e1n = t.NAND([opx, ir[13]], t.net('f1n')), e2n = t.NAND([opx, ir[14]], t.net('f2n'));
  const e0 = t.INV(e0n, t.net('f0')), e1 = t.INV(e1n, t.net('f1')), e2 = t.INV(e2n, t.net('f2'));
  const selAdd = t.NOR([e2, e1, e0], t.net('selAdd')), selSh = t.NOR([e0n, e1], t.net('selSh'));
  const shL = t.NOR([e0n, e1, e2], t.net('shL')), selSlt = t.NOR([e2, e1n], t.net('selSlt'));
  const selXor = t.NOR([e2n, e1, e0], t.net('selXor')), selOr = t.NOR([e2n, e1n, e0], t.net('selOr')), selAnd = t.NOR([e2n, e1n, e0n], t.net('selAnd'));
  const sub = t.NAND([t.NAND([OP, ir[30]], t.net('subOpN')), t.NAND([e2n, e1], t.net('selSltN')), t.NAND([BRANCH, saX], t.net('subBrN'))], t.net('sub'));

  // datapath buses
  const pc = [0, 0].concat(t.bus('pc', 32).slice(2)), pcn = [1, 1].concat(t.bus('pcn', 32).slice(2));
  const npc = [0, 0].concat(t.bus('npc', 32).slice(2)), npcn = [1, 1].concat(t.bus('npcn', 32).slice(2));
  const a = t.bus('a', 32), an = t.bus('an', 32), b = t.bus('b', 32), bn = t.bus('bn', 32);
  const r1 = t.bus('r1', 32), r2 = t.bus('r2', 32), res = t.bus('res', 32), wd = t.bus('wd', 32), ld = t.bus('ld', 32);
  const cyca = t.bus('cyca', 32), cycan = t.bus('cycan', 32), cycb = t.bus('cycb', 32), cycbn = t.bus('cycbn', 32);

  // A operand
  const aD = t.bus('aD', 32);
  for (let i = 0; i < 32; i++) {
    if (i < 2) t.AND([selRs1, r1[i]], aD[i]);
    else t.NAND([t.NAND([selPC, pc[i]]), t.NAND([selRs1, r1[i]])], aD[i]);
  }
  t.inst(ROW32, 'a', { d: aD, e: abEn, q: a, qb: an });

  // B operand: register or immediate (the immediate is an AND-OR of instruction bits by type)
  const bD = t.bus('bD', 32);
  for (let i = 0; i < 32; i++) {
    let terms;
    if (i === 0) terms = [[tI, 20], [tS, 7]];
    else if (i <= 4) terms = [[tIJ, 20 + i], [tSB, 7 + i]];
    else if (i <= 10) terms = [[tISBJ, 20 + i]];
    else if (i === 11) terms = [[tIS, 31], [brT, 7], [tJ, 20]];
    else if (i <= 19) terms = [[tISB, 31], [tUJ, i]];
    else if (i === 20) terms = [[tISBJ, 31], [tU, 20]];
    else if (i <= 30) terms = [[tISBJ, 31], [tU, i]];
    else terms = [[tISBJ, 31], [tU, 31]];
    const ins = [t.NAND([selRs2, r2[i]])];
    for (const [ty, k] of terms) ins.push(t.NAND([ty, ir[k]]));
    t.NAND(ins, bD[i]);
  }
  t.inst(ROW32, 'b', { d: bD, e: abEn, q: b, qb: bn });

  // ALU
  const eq = t.net('eq'), lt = t.net('lt'), ltu = t.net('ltu');
  const fill = t.INV(t.NAND([ir[30], e2, a[31]], t.net('fillN')), t.net('fill'));
  t.inst(ALU, 'alu', { a, b, sub, selAdd, selSh, selXor, selOr, selAnd, selSlt, u: ir[12], un: irn[12], shL, fill, res, eq, lt, ltu });

  // branch decision, held in TK for the T cycle
  const tk = t.net('tk'), tkn = t.net('tkn');
  const m1 = t.MUX(ir[13], irn[13], ltu, lt, t.net('brLt'));
  const m2 = t.MUX(ir[14], irn[14], m1, eq, t.net('brCond'));
  const taken = t.XOR(m2, ir[12], t.net('taken'));
  t.inst(LATCH, 'tk', { d: taken, e: tkEn, q: tk, qb: tkn });

  // register file write data
  for (let i = 0; i < 32; i++) {
    const ins = [t.NAND([selAlu, res[i]]), t.NAND([selLoad, ld[i]])];
    if (i >= 2) ins.push(t.NAND([selNpc, npc[i]]));
    t.NAND(ins, wd[i]);
  }
  t.inst(REGS, 'regs', {
    wd, wstb: regStb,
    rd: ir.slice(7, 12), rdn: irn.slice(7, 12), rs1: ir.slice(15, 20), rs1n: irn.slice(15, 20), rs2: ir.slice(20, 25), rs2n: irn.slice(20, 25),
    r1, r2,
  });

  // PC, PC+4
  const pcSelAlu = t.NAND([selNpcN, t.NAND([saT, tk], t.net('pcTkN'))], t.net('pcSelAlu'));
  const pcSelAluN = t.INV(pcSelAlu, t.net('pcSelAluN'));
  const pcD = t.bus('pcD', 30), npcD = t.bus('npcD', 30);
  for (let j = 0; j < 30; j++) t.MUX(pcSelAlu, pcSelAluN, res[j + 2], npc[j + 2], pcD[j]);
  t.inst(ROW30, 'pc', { d: pcD, e: pcEn, q: pc.slice(2), qb: pcn.slice(2) });
  t.inst(INC30, 'pcinc', { d: pc.slice(2), o: npcD });
  t.inst(ROW30, 'npc', { d: npcD, e: npcEn, q: npc.slice(2), qb: npcn.slice(2) });

  // address bus: PC, or the ALU result during M
  for (let i = 0; i < 32; i++) {
    if (i < 2) t.AND([saM, res[i]], addr[i]);
    else t.MUX(saM, saMn, res[i], pc[i], addr[i]);
  }

  // read data: memory array, keyboard port or cycle counter, by region
  const a17n = t.INV(addr[17], t.net('a17n')), a16n = t.INV(addr[16], t.net('a16n')), a2n = t.INV(addr[2], t.net('a2n'));
  const a1n = t.INV(addr[1], t.net('a1n')), a0n = t.INV(addr[0], t.net('a0n'));
  const selKbd = t.AND([addr[17], addr[16], a2n], t.net('selKbd')), selCyc = t.AND([addr[17], addr[16], addr[2]], t.net('selCyc'));
  for (let i = 0; i < 32; i++) {
    const ins = [t.NAND([a17n, mrd[i]]), t.NAND([selCyc, cyca[i]])];
    if (i < 8) ins.push(t.NAND([selKbd, kbd[i]]));
    t.NAND(ins, rdata[i]);
  }

  // load: pick the lane, then extend
  const isWord = ir[13], isHalf = t.NOR([ir[13], irn[12]], t.net('isHalf')), isByte = t.NOR([ir[13], ir[12]], t.net('isByte'));
  const isByteN = t.INV(isByte, t.net('isByteN'));
  const halfLo = t.AND([isHalf, a1n], t.net('halfLo')), halfHi = t.AND([isHalf, addr[1]], t.net('halfHi'));
  const b00 = t.NOR([isByteN, addr[1], addr[0]], t.net('byte0'));
  const b01 = t.AND([isByte, a1n, addr[0]], t.net('byte1')), b10 = t.AND([isByte, addr[1], a0n], t.net('byte2')), b11 = t.AND([isByte, addr[1], addr[0]], t.net('byte3'));
  const L0 = t.OR([isWord, halfLo, b00], t.net('L0')), L1 = b01, L2 = t.OR([halfHi, b10], t.net('L2')), L3 = b11;
  const H1 = t.OR([isWord, halfLo], t.net('H1')), H3 = halfHi;
  for (let j = 0; j < 8; j++) t.NAND([t.AOI22(L0, rdata[j], L1, rdata[8 + j]), t.AOI22(L2, rdata[16 + j], L3, rdata[24 + j])], ld[j]);
  const bextN = t.NAND([isByte, irn[14], ld[7]], t.net('bextN'));
  for (let j = 0; j < 8; j++) t.NAND([t.AOI22(H1, rdata[8 + j], H3, rdata[24 + j]), bextN], ld[8 + j]);
  const extHiN = t.AND([bextN, t.NAND([isHalf, irn[14], ld[15]], t.net('hextN'))], t.net('extHiN'));
  for (let j = 0; j < 16; j++) t.NAND([t.NAND([isWord, rdata[16 + j]]), extHiN], ld[16 + j]);

  // store: lane data and lane strobes
  const isWordN = irn[13];
  for (let j = 0; j < 8; j++) {
    t.INV(t.INV(r2[j]), wl[j]);
    t.MUX(isByte, isByteN, r2[j], r2[8 + j], wl[8 + j]);
    t.MUX(isWord, isWordN, r2[16 + j], r2[j], wl[16 + j]);
    t.NAND([t.NAND([isWord, r2[24 + j]]), t.NAND([isHalf, r2[8 + j]]), t.NAND([isByte, r2[j]])], wl[24 + j]);
  }
  const en = [L0, t.OR([isWord, halfLo, b01], t.net('en1')), t.OR([isWord, L2], t.net('en2')), t.OR([isWord, halfHi, b11], t.net('en3'))];
  for (let k = 0; k < 4; k++) t.NOR([storeStbN, t.INV(en[k])], wstb[k]);

  // video memory: data lines are gated so they only move during a store to the screen
  const vramSel = t.AND([saM, STORE, addr[17], a16n], t.net('vramSel'));
  const vstb = t.NOR([storeStbN, a17n, addr[16]], t.net('vstb'));
  const vd = t.bus('vd', 32);
  for (let i = 0; i < 32; i++) t.AND([wl[i], vramSel], vd[i]);
  t.inst(VRAM, 'vram', { vd, vstb, en, a: addr.slice(2, 10) });

  // cycle counter: CYCb (phi2) holds the count, CYCa (phi1) = CYCb + 1 and is what a load reads
  const cycD = t.bus('cycD', 32);
  t.inst(ROW32, 'cycb', { d: cyca, e: phi2, q: cycb, qb: cycbn });
  t.inst(INC32, 'cycinc', { d: cycb, o: cycD });
  t.inst(ROW32, 'cyca', { d: cycD, e: phi1, q: cyca, qb: cycan });

  const nl = flatten(t);
  const g = (arr) => Int32Array.from(arr, (l) => nl.root.map[l]);
  const probes = {
    phi1: nl.root.map[phi1], phi2: nl.root.map[phi2],
    mrd: g(mrd), kbd: g(kbd), addr: g(addr), wl: g(wl), wstb: g(wstb),
    sa: g(sa), sb: g(sb), ir: g(ir), pc: g(pc), npc: g(npc), a: g(a), b: g(b), res: g(res), wd: g(wd), ld: g(ld),
    r1: g(r1), r2: g(r2), rdata: g(rdata), cyca: g(cyca), cycb: g(cycb), tk: nl.root.map[tk],
  };
  const reg = [null];
  for (let r = 1; r < 32; r++) {
    const q = new Int32Array(32);
    for (let i = 0; i < 32; i++) q[i] = nl.find('regs.x' + r + '.b' + i + '.q');
    reg.push(q);
  }
  probes.reg = reg;
  const vq = new Int32Array(8192); // index = byte * 8 + bit
  for (let r = 0; r < 64; r++) for (let bc = 0; bc < 16; bc++) for (let j = 0; j < 8; j++) vq[(r * 16 + bc) * 8 + j] = nl.find('vram.r' + r + '.B' + bc + '.q[' + j + ']');
  probes.vram = vq;
  return { top: t, nl, probes };
}
