# Keystroke thread

`tracker.js` wraps Lantern's instruction emulator and emits bit masks for the data, wires and storage involved in one keyboard read. The same modules run as standard ES modules in Node and the browser. The wrapper advances the real emulator once per step. The emulator remains the authority for register values, memory, pixels and elapsed cycles.

## Using the module

```js
import { KeystrokeThread } from './programs/thread/tracker.js';

const thread = new KeystrokeThread(emu);
emu.kbd = 65;
const step = thread.step();
```

Start at an instruction boundary. For the opening tour, run boot to `key_wait`, then construct the wrapper or call `thread.arm()` before setting the key. The next nonzero data read of the low byte of KBD starts the thread. Later reads do not seed it again even if the key is held. Call `arm()` to start another trace or after restoring a machine snapshot. It clears only the provenance masks and rebases the timeline to the emulator's current cycle count. While tracing, advance the emulator through the wrapper.

Read current masks on `thread.registers` (32 words), `thread.ram` (64 KiB), `thread.vram` (1 KiB), and `thread.pcMask`. `thread.key` is the sampled byte, or null before a read. Use the live VRAM values as well as the masks to choose which pixels glow. Keep the step results if you need a history.

## What a marked bit means

A mark means the bit carries data from the sampled keystroke or comes from a data location selected by it. This is a conservative trace through the execution that actually happened. Where two marked wires meet, the rule treats their alternatives independently, even if both originally came from the same keyboard bit. It can therefore mark a bit whose alternatives would cancel in a full counterfactual replay. The three marks that matter visually are the eight KBD source bits, the carries that can carry their influence, and the lit VRAM bits. Bits with value zero can also carry information.

| Instruction or operation | Rule |
| --- | --- |
| Keyboard read | Seed all eight bits of the sampled byte, including its zero bits. Upper bits of the device word have no mark from this source. |
| Copy, constant, x0 | Copy the corresponding source marks. A constant and x0 are always clear. An unmarked write clears the old destination marks. |
| Add, subtract, AUIPC, PC increment and targets | For each bit, the sum is marked if either input or the incoming carry is marked. For subtraction, complement B and start with carry 1. The carry out is marked exactly when allowing each marked input to vary independently lets the majority of the three inputs change. A carry can therefore keep a mark through higher bits or lose it when fixed inputs settle the majority. Carry position 0 is the fixed input, and position 32 is the final carry out. |
| XOR, AND, OR | XOR marks the bit if either input is marked. AND stops a mark at a fixed zero and OR stops it at a fixed one. If both inputs are marked, both can vary. |
| Left, logical-right and arithmetic-right shift | Move marks with the input bits and use an unmarked zero or the sign-bit mark for new positions. Only the low five bits of the shift count select stages. At a stage with a marked selector, take the union of the two possible data marks and mark the bits where the two data values differ. |
| Equality and signed/unsigned comparison | Equality is marked if there are no fixed mismatches and at least one marked input bit can make a mismatch. For a less-than comparison, take the minimum and maximum possible value of each operand. Mark the answer if both results are possible. For signed comparisons, flip the sign bit before ordering as unsigned. SLT and SLTU can mark only bit 0 of their result. |
| Load and instruction fetch | Select the actual word. Mark all read-bus bits conservatively if a marked effective address bit chooses a different memory region, ROM/RAM word or I/O port. Upper address bits that Lantern ignores have no effect. Otherwise read the addressed RAM marks, the sampled KBD mask, or zero for the other regions. VRAM reads return constant zero. A marked byte or halfword lane selector takes the union of the possible lanes' marks and marks bits where their data differ. Extension copies the sign mark or inserts unmarked zero bits. |
| Store | Log the address and its marks separately from the data. Replace only the selected RAM/VRAM lane marks with the corresponding low source bits. A marked destination address does not mark the stored value. Writes to ROM and I/O leave storage unchanged. |
| Branch | Mark the branch decision and the selection event when the comparison can change. The PC takes the data marks of the actual next address. The branch decision alone does not mark the PC, arbitrary instructions in the taken path or their constants. |
| JAL and JALR | Mark the link from PC+4 and the target from the actual PC/register plus offset. The wired-zero low PC bits lose marks. |
| FENCE, ECALL, EBREAK, undefined opcode | As in Lantern, advance to PC+4. Other encodings within a recognized opcode class follow the project decoder. |

Instruction decode uses the actual fetched word. A marked address or executable RAM byte can mark the fetch event, but the instruction fields stay fixed for the executed operation. Likewise, a control key handled by a branch may have no pixel event. The boot program's first Space applies its font offset to the sampled index, so its visible marker has a data path. The choice to avoid implicit marking keeps clearing the old boot title out of the thread.

## Timeline format

Each step returns `{ pc, word, startCycle, endCycle, cycles, events }`. All addresses, values and masks in the timeline are unsigned. Bit 0 in a word or byte mask corresponds to the least significant bit. Each event contains `{ cycle, phase, state, pc, word, type }` plus the fields below.

`cycle` is the current cycle's one-based tick in the trace. For an instruction starting at completed count C, F is C+1, X is C+2, and M or T is C+3. `cycle >>> 0` is the architectural count with wrap. The phase is `phi1` for the source or operand transfer and `phi2` for the settled result or write. Events appear in cycle and phase order. These timestamps name phase landmarks. A gate-delay position inside the phase requires the gate simulator.

| Type | Additional fields |
| --- | --- |
| `keyboard` | `address, value, mask`. The first sampled KBD byte, at M/phi1. |
| `operand` | `operand` (A or B), `register` (number or null for PC), `value, mask`. |
| `carry` | `adder` (`alu` or `npc`) and `carries: [{ position, value }]`, ordered low to high. Only marked positions are present, including positions whose actual carry is zero. |
| `alu-result` | `mask` of the selected arithmetic, comparison, shift or logic result. |
| `bus` | `bus` is `address`, `read-data`, `load-data` or `store-data`. All have `address, mask`. The data variants also have `value`. Lane-sized transfers add `width, addressMask` and store-data adds `register`. Address is the raw effective byte address, read-data is the raw 32-bit bus, load-data is the extended load result, and store-data is packed starting at bit 0. |
| `fetch` | `address, value, mask` for the word captured by IR. |
| `register` | `register, value, mask` at writeback. |
| `branch`, `branch-select` | `taken, mask`. The condition settles in X and selects the path in T. |
| `pc-write` | `address, mask` of the next marked PC. |
| `memory` | `region, address, offset, value, mask, previousMask` per written byte. The address is canonical, and a zero mask with a nonzero previous mask clears the byte's marks. |
| `pixel` | `address, bit, value, mask, x, y`. One event for every marked bit stored as one. Re-storing that bit as one emits another event even if it was already lit. |

For the tour, find the first `keyboard` event, the X/phi1 A operand and X/phi2 carries at `tour_index`, then the first `pixel` event at `tour_store`. The step containing the pixel also carries the store bus and VRAM write at their respective phase landmarks. In the renderer, use the bit number to select its latch and the pixel coordinates to highlight its screen location. For a glyph with blank upper rows, the first emitted pixel is on a later pass through the same store instruction.
