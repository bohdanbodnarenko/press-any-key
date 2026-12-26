const operators = ['+', '-', '*', '&', '|', '^', '<<', '>>', '==', '!=', '<', '<=', '>', '>='];
const edges = [0, 1, 31, 32, 33, 2047, 2048, 0x7fffffff, 0x80000000, 0xffffffff];

export function randomProgram(seed) {
  let state = (seed + 1) * 0x9e3779b9 | 0;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
  const choose = (items) => items[next() % items.length];
  const literal = () => `0x${(next() % 3 === 0 ? choose(edges) : next()).toString(16)}`;

  function expression(depth, vars, callee = 'scramble') {
    if (depth === 0) return next() % 3 === 0 ? literal() : choose(vars);
    switch (next() % 7) {
      case 0: return literal();
      case 1: return choose(vars);
      case 2: return `-(${expression(depth - 1, vars, callee)})`;
      case 3: return `!(${expression(depth - 1, vars, callee)})`;
      case 4: return `${callee}(${expression(depth - 1, vars, callee)}, ${expression(depth - 1, vars, callee)})`;
      default:
        return `(${expression(depth - 1, vars, callee)} ${choose(operators)} ${expression(depth - 1, vars, callee)})`;
    }
  }

  const vars = ['acc', 'salt', 'index', 'limit'];
  const mixVars = ['a', 'b'];
  return `fn main() {
    let acc = ${literal()};
    let salt = read8(0x30000) + ${literal()};
    let index = 0;
    let limit = ${next() % 7};
    while (index < limit) {
      let lane = 0x10000 + (index << 2);
      write32(lane, ${expression(4, vars)});
      if ((read32(lane) & 1) != 0) {
        let salt = ${expression(3, vars)};
        acc = ${expression(4, [...vars, 'lane'])} ^ read32(lane);
      } else {
        acc = ${expression(4, vars)} + read8(lane + ${next() % 4});
      }
      write8(0x20000 + index, acc);
      index = index + 1;
    }
    return ${expression(5, vars)} ^ acc;
  }

  fn scramble(a, b) {
    if ((a & 1) != 0) {
      return ${expression(2, mixVars, 'mix')};
    }
    return ${expression(2, mixVars, 'mix')};
  }

  fn mix(a, b) { return (a ${choose(operators)} b) ^ ${literal()}; }`;
}
