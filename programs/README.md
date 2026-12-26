# Lantern programs

All four images enter at ROM address `0x00000000`. Lantern draws every screen by writing its own video memory.

| ROM | Size | What it does |
| --- | ---: | --- |
| `boot` | 1,900 bytes | Draws “Press any key”, then echoes keys. Tab starts Signal Loom. |
| `monitor` | 1,192 bytes | Opens on a blank 16×8 typewriter page. |
| `game` | 1,612 bytes | Opens Signal Loom directly. |
| `automaton` | 344 bytes | Draws the history of a 128-cell elementary cellular automaton. |

## Controls

**Boot and monitor.** Type printable ASCII characters. Enter starts the next line and Backspace erases the previous cell. The cursor wraps at the right edge. Typing past the last cell starts a blank page. The original 6×8 font uses an eight-pixel cell advance. The first boot keystroke paints at the top-left before the central prompt disappears. A first Space displays a visible-space glyph so the tour has a lit pixel to follow. Tab opens Signal Loom from boot.

**Signal Loom.** Press A to shift a zero onto the right end of the tape or D to shift a one. The tape keeps the four most recent bits, with filled lamps showing ones. Match the goal in three shifts or fewer. A match is worth three, two or one point depending on the number of shifts. On the next card, the previous goal becomes the starting tape. There are twelve cards. One press is one move, however long the key is held; another key counts at once, even while the first is still down. The move that ends a card writes WON: ENTER or MISSED: ENTER over the line of controls, and the word stands until Enter is pressed, however long that takes; no other key but Escape does anything meanwhile. Enter deals the next card after WON and the same card after MISSED, and keeps the points. In the middle of a card it deals that card again. After the twelfth card is won the line says ALL WON: ENTER, and Enter starts a new game. Escape returns to the boot prompt from the embedded game and restarts the board from the standalone game.

**Automaton.** Space pauses or resumes, N advances one generation, R switches between Rule 90 and Rule 30 and reseeds, and S reseeds the current rule. Both reseed commands preserve the paused state. The initial live cell is x=64. The horizontal edges are neighbors and the write position circles back to row zero after row 63. The ROM waits 2,500 Lantern cycles between completed rows before computing the next one.

## Loading from the page build

Import `loadPrograms` from `./programs/load.mjs` in the Node build script, then call `await loadPrograms()`. It returns the four images keyed by the ROM names above. Each contains:

- `name` as the ROM name.

- `bytes` as a `Uint8Array`, including code and ROM data.
- `entry` and `labels` as byte addresses.
- `source` as the concatenated assembly listing. Fragment names appear in the source comments.
- `lines` as the project assembler's address-to-source records. The oracle fallback supplies an empty array for this field.

Embed `Array.from(bytes)` when serializing the image as JSON. Copy it to offset zero of a fresh 128 KiB ROM/RAM array, set PC to `entry` and start from reset state. The emulated keyboard holds one byte. Send ASCII for text and game keys, 8 for Backspace, 9 for Tab, 13 for Enter, 27 for Escape and zero when no key is held. Route these controls to the machine while its keyboard has focus. All programs act once per key change; a held key does not repeat.

## Tour stops

Resolve the labels from the loaded `boot` image. Wait for `key_wait` before showing the opening prompt as ready. The first keyboard sample after the supplied key should land at these stops in order.

| Label | Current boot PC | What the page can show |
| --- | ---: | --- |
| `tour_read` | `0x048` | `lbu a0, 0(s0)` reads KBD into `a0`. |
| `tour_index` | `0x05c` | Exact instruction `addi t0, a0, -32` with word `0xFE050293`. Use this PC for the fetch, decode, execute, adder and transistor stops. |
| `tour_glyph_load` | `0x454` | `lbu t3, 0(t2)` fetches the next packed row of the glyph from ROM. |
| `tour_store` | `0x458` | `sb t3, 0(a1)` writes the glyph row through the VRAM byte lane. |
| `tour_pixel_written` | `0x45C` | At this instruction boundary the preceding store has latched its pixels. |

The display routine also draws the title and game text, so arm the glyph and store stops after the tour reaches `tour_index` for a typed key. Use ASCII `A` for a reproducible trace. It maps to index 33, puts `0x70` at `0x20000` on the first store, and lights x=1, 2 and 3 on row zero. For a glyph whose upper rows are empty, follow the first row store with a set bit. For each such store, the destination byte offset is `a1 & 0x3ff`, the pixel row is the offset divided by 16 rounded down, and the eight columns are the offset modulo 16 multiplied by eight, in bit 7 to bit 0 order.

Use the [keystroke thread](thread/README.md) for the live instruction-level masks and cycle/phase events.

## Checking and timing

Run `node programs/test/run-all.mjs` from the project root. The runner compares independently assembled bytes and labels, executes both models when available and compares the resulting screens with 128×64 text grids. It also checks keyboard holds, editing and page wrap, all twelve game cards, and the automaton's pause, rule change, horizontal seam, row wrap and cycle-counter wrap.

Timing assumes **5,000 simulated Lantern cycles per second** in a slow interactive view. The test counts retired instructions and architectural cycles. The time figures are projections from that assumption. See [STATUS.md](STATUS.md) for the measured instruction budgets and gate-level verification status.
