// The gate library. Every gate is ONE static CMOS stage, defined by its pull-down network:
// a series/parallel expression over its inputs. From that single expression we derive
//   - the truth table the simulator uses (output = NOT pull-down conducts), and
//   - the transistor drawing (NMOS network = the expression, PMOS network = its dual).
// Expression form: a number is an input index; ['s', ...] is series; ['p', ...] is parallel.

export const INV = 0, NAND2 = 1, NAND3 = 2, NAND4 = 3, NOR2 = 4, NOR3 = 5, NOR4 = 6,
  AOI21 = 7, AOI22 = 8, OAI21 = 9, OAI22 = 10;

export const GATE_DEFS = [
  { name: 'INV', nIn: 1, pd: 0 },
  { name: 'NAND2', nIn: 2, pd: ['s', 0, 1] },
  { name: 'NAND3', nIn: 3, pd: ['s', 0, 1, 2] },
  { name: 'NAND4', nIn: 4, pd: ['s', 0, 1, 2, 3] },
  { name: 'NOR2', nIn: 2, pd: ['p', 0, 1] },
  { name: 'NOR3', nIn: 3, pd: ['p', 0, 1, 2] },
  { name: 'NOR4', nIn: 4, pd: ['p', 0, 1, 2, 3] },
  { name: 'AOI21', nIn: 3, pd: ['p', ['s', 0, 1], 2] },
  { name: 'AOI22', nIn: 4, pd: ['p', ['s', 0, 1], ['s', 2, 3]] },
  { name: 'OAI21', nIn: 3, pd: ['s', ['p', 0, 1], 2] },
  { name: 'OAI22', nIn: 4, pd: ['s', ['p', 0, 1], ['p', 2, 3]] },
];

// Does a series/parallel network conduct for the given input bits?
// `on(i)` says whether the transistor driven by input i conducts.
export function conducts(expr, on) {
  if (typeof expr === 'number') return on(expr);
  const kind = expr[0];
  if (kind === 's') {
    for (let i = 1; i < expr.length; i++) if (!conducts(expr[i], on)) return false;
    return true;
  }
  for (let i = 1; i < expr.length; i++) if (conducts(expr[i], on)) return true;
  return false;
}

// The dual network (series <-> parallel): the PMOS pull-up of the same gate.
export function dual(expr) {
  if (typeof expr === 'number') return expr;
  return [expr[0] === 's' ? 'p' : 's', ...expr.slice(1).map(dual)];
}

// Truth tables as bit masks: bit `idx` of GATE_TT[type] is the output for inputs
// idx = in0 | in1<<1 | in2<<2 | in3<<3.
export const GATE_TT = new Uint16Array(GATE_DEFS.length);
export const GATE_NIN = new Uint8Array(GATE_DEFS.length);
for (let t = 0; t < GATE_DEFS.length; t++) {
  const d = GATE_DEFS[t];
  GATE_NIN[t] = d.nIn;
  let tt = 0;
  for (let idx = 0; idx < (1 << d.nIn); idx++) {
    const down = conducts(d.pd, (i) => ((idx >> i) & 1) === 1);
    // CMOS sanity: the pull-up (dual network of PMOS, on when input is 0) conducts exactly when
    // the pull-down does not. This is what makes the gate a legal static CMOS stage.
    const up = conducts(dual(d.pd), (i) => ((idx >> i) & 1) === 0);
    if (up === down) throw new Error('gate ' + d.name + ' is not complementary');
    if (!down) tt |= 1 << idx;
  }
  GATE_TT[t] = tt;
}
