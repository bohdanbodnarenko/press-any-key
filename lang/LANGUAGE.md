# The Lantern language

A program is a list of `fn name(parameters) { … }` definitions. Lantern calls `main()`.
Functions take up to eight parameters and can call any function, including themselves.
`return expression;` finishes a function. Reaching its closing brace returns zero.

```
fn next(value) {
  return value + 1;
}

fn main() {
  let column = 0;
  while (column < 4) {
    if (column != 2) {
      write8(0x20000 + column, 255);
    } else {
      write8(0x20000 + column, 128);
    }
    column = next(column);
  }
  return column;
}
```

- `let name = expression;` declares and initializes a local variable. `name = expression;` changes
  an existing local or parameter. A name lasts until its block ends. Inner blocks may reuse a
  name, and a declaration's initializer sees the names in scope before that declaration.
- `if (expression) { … }` runs its block for a nonzero value, with an optional `else { … }` for
  zero. `while (expression) { … }` tests before every iteration. A call can stand alone as
  `name(arguments);` when its result is unused.
- Values are signed 32-bit integers. Write literals in decimal or with a `0x` prefix, up to
  `0xffffffff`. The same bits can be written as `-1` or `0xffffffff`. Arithmetic wraps in 32 bits.
  Comparisons produce 1 or 0. `!` produces 1 for zero and 0 otherwise.
- Operators bind in this order, tightest first. Unary `-` and `!`, then `*`, `+ -`, `<< >>`,
  `< <= > >=`, `== !=`, `&`, `^`, `|`. Binary operators of equal precedence group from the left.
  Use parentheses to group expressions. `>>` copies the sign bit, and shifts use the low five bits
  of the count. Operands and call arguments evaluate from left to right.
- `read8(address)` reads an unsigned byte and `read32(address)` reads a word.
  `write8(address, value);` stores the low eight bits and `write32(address, value);` stores all
  32 bits. The address is evaluated first. Lantern stores words little-endian and rounds word
  addresses down to a multiple of four.
- Names use letters A–Z and a–z, digits and underscores, starting with a letter or underscore.
  Names are case-sensitive. `//` starts a comment to the end of the line.

Lantern's keyboard byte is at `0x30000`, its cycle counter word at `0x30004`, and its screen bytes
start at `0x20000`. Rows are 16 bytes apart and each byte's high bit lights its leftmost pixel.
Use `0x10000`–`0x17fff` for scratch RAM. Compiled programs use the upper half of RAM for their
call stack and must fit within that stack and the 64 KiB program ROM.

Try [Key stripes](examples/key-stripes.lan) by holding a key, [Diagonal](examples/diagonal.lan)
for an eight-pixel diagonal, or [Bottom bar](examples/bar.lan) for a four-byte word store.
