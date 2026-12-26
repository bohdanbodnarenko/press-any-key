export const directed = [
  { name: 'main defaults to zero', source: 'fn main() {}', result: 0 },
  { name: 'comments and CRLF', source: '// Example\r\nfn main() {\r\n  return 042; // decimal\r\n}', result: 42 },
  { name: '32-bit literals and wraparound', source: 'fn main() { return 0X7FFFFFFF + 1; }', result: -2147483648 },
  { name: 'upper and signed low immediate', source: 'fn main() { return 0x12345fff; }', result: 0x12345fff },
  { name: 'large negative immediate', source: 'fn main() { return 0x800007ff - 2048; }', result: 2147483647 },
  { name: 'unary wraparound and truth', source: 'fn main() { return -0x80000000 + !0 + !-5; }', result: -2147483647 },
  { name: 'arithmetic precedence', source: 'fn main() { return 2 + 3 * 4 - (5 - 2) - 1; }', result: 10 },
  { name: 'multiplication wraps and handles negative multiplier', source: 'fn main() { return -3 * -1 + 0x80000000 * 2; }', result: 3 },
  { name: 'bitwise precedence', source: 'fn main() { return 16 | 3 ^ 7 & 6; }', result: 21 },
  { name: 'masked shifts and sign extension', source: 'fn main() { return (-8 >> 34) + (1 << 33); }', result: 0 },
  {
    name: 'signed comparisons, equality and exact booleans',
    source: `fn main() {
      return (0x80000000 < 1) + (1 > -1) * 2 + (3 <= 3) * 4 + (3 >= 3) * 8
        + (3 != 2) * 16 + (3 == 3) * 32 + (5 <= 4) * 64 + (2 >= 3) * 128
        + (3 != 3) * 256 + (2 == 3) * 512;
    }`,
    result: 63,
  },
  {
    name: 'block shadowing and changing an outer variable',
    source: `fn main() {
      let value = 3;
      let sum = 0;
      if (value) {
        let value = value + 1;
        value = value + 1;
        sum = value;
      }
      if (0) { sum = 100; } else { sum = sum + value; }
      return sum;
    }`,
    result: 8,
  },
  {
    name: 'loop locals reset, zero iterations, and return inside while',
    source: `fn main() {
      let count = 4;
      let total = 0;
      while (0) { return -1; }
      while (count > 0) {
        let copy = count;
        total = total + copy;
        if (count == 2) { return total; }
        count = count - 1;
      }
    }`,
    result: 9,
  },
  {
    name: 'forward and mutually recursive functions',
    source: `fn main() { return odd(17) + even(7) * 2; }
    fn odd(n) { if (n == 0) { return 0; } return even(n - 1); }
    fn even(n) { if (n == 0) { return 1; } return odd(n - 1); }`,
    result: 1,
  },
  {
    name: 'deep recursion with a live expression spill',
    source: `fn main() { return count(1250); }
    fn count(n) {
      if (n == 0) { return 0; }
      return 1 + count(n - 1);
    }`,
    result: 1250,
  },
  {
    name: 'eight arguments keep their order through nested calls',
    source: `fn main() { return all(1, id(2), id(id(3)), 4, 5, id(6), 7, id(8)); }
    fn id(x) { x = x + 10; return x; }
    fn all(a,b,c,d,e,f,g,h) { return a + 2*b + 3*c + 4*d + 5*e + 6*f + 7*g + 8*h; }`,
    result: 424,
  },
  {
    name: 'left-to-right operands, arguments, and store inputs',
    source: `fn main() {
      write32(0x10000, 0);
      let n = digit(next(), next()) - digit(next(), next());
      write8(0x20000 + next(), next());
      return n;
    }
    fn next() {
      let value = read32(0x10000) + 1;
      write32(0x10000, value);
      return value;
    }
    fn digit(a,b) { return a * 10 + b; }`,
    result: -22,
    vram: { 5: 6 },
  },
  {
    name: 'byte and word lanes, load extension, and memory aliasing',
    source: `fn main() {
      write32(0x50000, 0x80aabbcc);
      write8(0x10002, 0x1dd);
      write32(0x20404, read32(0x10000));
      write8(0x20407, -1);
      return read8(0x10003) - read8(0x20007) + read8(0x70000);
    }`,
    kbd: 207,
    result: 335,
    vram: { 4: 204, 5: 187, 6: 221, 7: 255 },
  },
  {
    name: 'ROM and IO ignore stores',
    source: `fn main() {
      let word = read32(0);
      write32(0, -1);
      write8(0x30000, 255);
      return (word == read32(0)) * read8(0x30000);
    }`,
    kbd: 199,
    result: 199,
  },
  {
    name: 'standalone calls and implicit return after side effects',
    source: `fn main() { light(129); return light(255); }
    fn light(value) { write8(0x20000 + (value & 3), value); }`,
    result: 0,
    vram: { 1: 129, 3: 255 },
  },
  {
    name: 'branches beyond the B-immediate range',
    source: `fn main() { let n = 0; if (0) { ${'n = n + 1;\n'.repeat(450)} } else { n = 9; } return n; }`,
    result: 9,
  },
  {
    name: 'maximum frame and farthest slot',
    source: `fn main() {
      ${Array.from({ length: 506 }, (_, i) => `let slot${i} = ${i};`).join('\n')}
      return slot505;
    }`,
    result: 505,
  },
];

export const diagnostics = [
  ['', /line 1, column 1: expected a function named main/],
  ['fn main(x) {}', /main takes no parameters/],
  ['fn main() {} fn main() {}', /duplicate function 'main'/],
  ['fn main() { let value = 0; let value = 1; }', /already declared here/],
  ['fn main(value,value) {}', /already declared here/],
  ['fn main() { return value; }', /unknown variable 'value'/],
  ['fn main() { let value = value; }', /unknown variable 'value'/],
  ['fn main() { if (1) { let local = 2; } return local; }', /unknown variable 'local'/],
  ['fn main() { return absent(); }', /unknown function 'absent'/],
  ['fn main() { return main(1); }', /takes 0 argument/],
  ['fn main() { return 4294967296; }', /integer literal exceeds 32 bits/],
  ['fn main() { return 0xQ; }', /invalid integer '0xQ'/],
  ['fn main() { return 1;\r\n', /line 2, column 1: expected '\}'/],
  ['fn main() { 4 + 3; }', /expected a statement or function call/],
  ['fn main() { let while = 1; }', /expected a name/],
  ['fn main() {} fn tooMany(a,b,c,d,e,f,g,h,i) {}', /at most eight parameters/],
  ['fn main() { write8(0x20000); }', /expected ','/],
];
