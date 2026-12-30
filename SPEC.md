# PRESS ANY KEY: specification

Short and current. If code and this file disagree, fix one of them the same day.

## 1. The piece

One self-contained `index.html`. It holds a small computer, **Lantern**, simulated down to its logic
gates. The reader presses a key; the page follows that keystroke from the key switch down to one
transistor and back up to the pixel it lights. At any time the reader can leave the tour and explore.

Hook: the words "Press any key" on the opening screen are drawn by the machine's own program into
its own video memory. The screen **is** the video memory: each pixel sits on the latch that holds it.

## 2. The machine (Lantern)

### 2.1 Instruction set
Full **RV32I** (32 registers, all 40 base instructions). No traps, no CSRs, so:
- `ECALL`, `EBREAK`, `FENCE` and every undefined opcode execute as a 2-cycle no-op (PC+4).
- PC is 30 bits wide (bits 31:2); bits 1:0 are wired to 0. Jump/branch targets are rounded down to
  a multiple of 4 (a real RV32I would trap).
- Memory is 4 byte lanes. `LW/SW` ignore addr[1:0]; `LH/LHU/SH` ignore addr[0]. (A real one may trap.)
- Undefined funct3/funct7 patterns do what the decoder's don't-cares make them do. The emulator
  copies the decoder exactly (see 2.5); random tests include arbitrary 32-bit words.

### 2.2 Memory map (decoded by addr[17:16] only; higher bits ignored)
| region | addr[17:16] | what | model |
|---|---|---|---|
| ROM | 0 (`0x0000_0000`) | 64 KB, program + font, writes ignored | array of bytes (not gates) |
| RAM | 1 (`0x0001_0000`) | 64 KB | array of bytes (not gates) |
| VRAM | 2 (`0x0002_0000`) | 1024 bytes = 128x64 pixels, 1 bit each, **write-only** (reads give 0) | **gates**: 8192 latches |
| IO | 3 (`0x0003_0000`) | addr[2]=0: KBD (bits 7:0 = code of the key held down, 0 = none). addr[2]=1: CYC (32-bit clock-cycle counter). Writes ignored | **gates** |

VRAM byte `b` = row `b>>4` (0 top), byte column `b&15`; bit 7 is the leftmost of its 8 pixels.
ROM and RAM are the only parts not simulated as gates; the page says so where they are drawn.
Reset: everything 0, so PC = 0 and the state is F.

### 2.3 Clocking and storage
Two-phase non-overlapping clock, level-sensitive latches only (4-NAND D latch). One **cycle** =
`φ1 high, gap, φ2 high, gap`. Every gate has a delay of exactly one unit ("one gate delay").
Phase lengths are constants chosen from static timing analysis of the generated netlist plus margin
(test `timing` proves every path fits).
- φ2 latches: `PC[31:2]`, `IR`, register cells `x1..x31`, `TK` (branch taken), `Sb` (state), VRAM cells, `CYCb`.
- φ1 latches: `A`, `B` (ALU operands), `NPC` (= PC+4), `Sa` (state copy), `CYCa`.
- Rule: φ1-latch enables depend only on (`Sb`, `IR`, φ1); φ2-latch enables only on (`Sa`, `IR`, φ2).
  Both are stable during their phase, so no enable can glitch.

### 2.4 Micro-sequence (state in 2 bits: F=00, X=01, M=10, T=11)
- **F** φ1: address bus = PC; `NPC ← PC+4` (30-bit incrementer). φ2: `IR ← memory[PC]`. Next: X.
- **X** φ1: `A ← rs1 | PC | 0`, `B ← rs2 | imm`. φ2: ALU works;
  - OP, OP-IMM, LUI, AUIPC: `rd ← ALU`, `PC ← NPC`, next F.
  - JAL, JALR: `rd ← NPC`, `PC ← ALU` (bits 1:0 dropped), next F.
  - LOAD, STORE: nothing written, next M (A, B stay closed so ALU keeps the address).
  - BRANCH: ALU = A−B, `TK ← taken`, next T.
  - anything else: `PC ← NPC`, next F.
- **M** address bus = ALU. φ2: LOAD `rd ← extend(lane(rdata))`; STORE write strobes; `PC ← NPC`. Next F.
- **T** φ1: `A ← PC`, `B ← immB`. φ2: `PC ← TK ? ALU : NPC`. Next F.
- `CYC` increments once per cycle. Cycles: 2 (most), 3 (load, store, branch).

ALU: 32-bit ripple-carry adder (subtract by inverting B, carry-in 1), AND/OR/XOR, 5-stage barrel
shifter with reversal for left shifts, SLT/SLTU from the subtract. x0 has no cells (reads 0).
Register read ports are ripple "bit lines": one AOI21/OAI21 per cell per port.

### 2.5 Decoder definition (both models implement exactly this, including for junk words)
`op = IR[6:0]` matched on all 7 bits; `f3 = IR[14:12]`; `b30 = IR[30]`.
Classes: LUI `0110111`, AUIPC `0010111`, JAL `1101111`, JALR `1100111` (f3 ignored), BRANCH `1100011`,
LOAD `0000011`, STORE `0100011`, OPIMM `0010011`, OP `0110011`. Anything else: NOP class.
- Immediate: I for JALR/LOAD/OPIMM, S for STORE, B for BRANCH, U for LUI/AUIPC, J for JAL (standard RV32I layouts).
- A = PC for AUIPC, JAL (and in state T); 0 for LUI; else `x[rs1]`. B = `x[rs2]` for OP and BRANCH (state X); else imm.
- `aluF3` = f3 for OP/OPIMM, else 000. Result by aluF3: 000 adder; 001 `A << B[4:0]`; 010 SLT; 011 SLTU;
  100 `A ^ B`; 101 shift right (arithmetic if `arith`); 110 `A | B`; 111 `A & B`. Logic ops use raw B.
- `sub` (adder computes A + ~B + 1) = `(OP & b30) | ((OP|OPIMM) & (f3==010 | f3==011)) | BRANCH`. Else adder = A + B.
  In the gate machine the last term is `BRANCH & saX`, because the T cycle adds PC + immB.
  `arith` = `b30 & (OP|OPIMM)`. (So `funct7` bits other than b30 are ignored; OPIMM f3=000 never subtracts.)
- With `d = A - B`: `eq = (d == 0)`, `lt = (A[31]^B[31]) ? A[31] : d[31]`, `ltu = no carry out`.
  SLT = lt, SLTU = ltu. Branch taken = `(f3[2] ? (f3[1] ? ltu : lt) : eq) ^ f3[0]` (so f3=010 acts as BEQ, 011 as BNE).
- LOAD size from f3[1:0]: 00 byte (lane addr[1:0]), 01 half (lane pair addr[1]), 1x word; zero-extend if f3[2].
  STORE size from f3[1:0] the same way; f3[2] ignored.
- Register write: LUI, AUIPC, OP, OPIMM (`rd ← ALU`), JAL, JALR (`rd ← NPC`), LOAD (`rd ← data`). x0 discards.
- `readWord(addr)` (used for fetch and loads): region 0/1 → little-endian word at `mem[addr & 0x1FFFC]`;
  region 2 → 0; region 3 → `addr[2] ? CYC value : kbd`.
- A load of CYC returns `cyc_at_instruction_start + 3` (the φ1 copy of the counter during the M cycle).
- Stores: region 1 writes the enabled lanes of `mem`; region 2 writes VRAM bytes `(addr & 0x3FC) + lane`;
  regions 0 and 3 ignore writes. SB puts `rs2[7:0]` on lane addr[1:0]; SH puts `rs2[15:0]` on lanes
  `addr[1]*2 .. +1`; SW puts all four.

### 2.6 Gate library (`src/gates.js`)
Every gate is one static CMOS stage, defined by its pull-down network (series/parallel of inputs):
`INV, NAND2, NAND3, NAND4, NOR2, NOR3, NOR4, AOI21, AOI22, OAI21, OAI22`. The simulator's truth
function and the transistor drawing (NMOS pull-down, dual PMOS pull-up, each transistor on/off from
the live inputs) are both derived from that one expression. AND/OR/XOR/MUX/latch are built from these.
A VRAM cell is exactly four gates (NAND3, NAND3, NAND2, NAND2): row select and byte-column strobe go into the latch.

## 3. One description, two products
`src/hdl.js` is a small structural builder. Machine code in `src/machine/*.js` places gates on a grid
and names wires; `build()` returns a **netlist** that is both simulated and drawn:
```
netlist = {
  nNets, nGates,
  gType: Uint8Array, gOut: Int32Array, gInStart: Int32Array(nGates+1), gIn: Int32Array,
  gX, gY: Float32Array (gate origin in world units), gRot: Uint8Array,
  foStart, fo: Int32Array (net -> gates CSR),
  segNet: Int32Array, segs: Float32Array(4*nSeg)  (wire segments x1,y1,x2,y2, axis-aligned),
  dots: Float32Array (junction dots),
  pins: { name -> Int32Array of net ids }   // primary inputs/outputs and every named bus
  netName: (id) => "alu.sum[7]"             // for click-a-wire
  blocks: tree { id, labelKey, x,y,w,h, level, children[] }  // for labels and LOD
  arrays: [{ id, x,y,cw,ch, rows, cols, qNet: Int32Array }]  // regular bit arrays for bitmap LOD
}
```
The machine has 42,783 gates. Nets 0 and 1 are constant 0 and 1. World unit = one routing track; a gate body is 4x4 units.

## 4. Two models, one state
- `GateMachine` (`src/gatemachine.js`): netlist + `GateSim` (event-driven, unit delay) + the ROM/RAM
  byte array + clock generator. Steps: `stepDelay`, `stepPhase`, `stepCycle`, `stepInstr`.
- `Emu` (`src/emu.js`): instruction-level, counts the same cycles.
- Architectural state: `{ pc, x: Int32Array(32), cyc, vram: Uint8Array(1024), kbd, mem: Uint8Array(0x20000) }`.
  `mem` is one array shared by both models. Hand-over happens only at an instruction boundary
  (state F, before φ1): `gm.getArch()` / `gm.setArch(s)`, `emu.getArch()` / `emu.setArch(s)`.
- `src/runtime.js` runs `Emu` only at real time; every slower speed, pausing and stepping run `GateMachine`. At real time,
  once a frame, the state is copied into the gates and the next instruction runs through them as a preview, which is
  not copied back. So the drawing always shows a real instruction.
- Speeds: one gate delay at a time (6 delays/s), slow motion (60 delays/s), about four instructions a second (40 phases/s), a
  hundredth of real time (100 cycles/s), a tenth (1,000 cycles/s), real time (10,000 cycles/s).
- Pausing from real time winds the gates back 100 to 1,500 cycles and replays them with the logged keys, so step back
  works at once; it reaches 2,000 cycles. Stepping by gate delay skips stretches in which nothing switches.
- Every printable key, Space, Enter (13) and Backspace (8) goes to the machine, one key event per instruction boundary,
  the next only after the program has read the port (or 4,000 instructions without a read). No press is lost. A key of
  another keyboard layout is taken by its place, and the card says so when the character differs.

## 5. Levels of the drawing (one continuous world, one camera)
| zoom | what is drawn |
|---|---|
| machine | board: screen (VRAM array as pixels), keyboard, processor, ROM, RAM, wires |
| processor | blocks: PC, registers, ALU, control, memory interface; bus values as hex |
| block | bit slices: every latch a cell lit by its value; rows labelled; the digit of each register bit |
| gates | gate symbols and wires; a wire carrying 1 is light |
| transistors | CMOS network of each gate, each transistor conducting or not. The zoom ends here |

Levels cross-fade by zoom; nothing pops. ROM/RAM show bytes, with a plain note that they are not gates.
- **Board** (`src/machine/placement.js`, `route-plan.js`): 3572 x 3764 units. Screen top left; Program memory, Working
  memory and the keyboard to its right; the processor under them, 72 units per bit, control on the left. Every wire is
  drawn where it runs, from the netlist that is simulated: 317,122 segments, 60,315 junctions.
- **Opening view**: the top band (screen, memories, keyboard with its letters) with the registers under it; on a phone
  the screen at full width. On the way out only the drawing moves; the controls appear when it stands.
- **Wires from afar** (`src/render/wire-afar.js`): crisp thin lines with their live values from 0.04 px per unit, each
  net fading in once it has clear space beside it; outside the processor only from 1.1.
- **Close to the board**: every register cell shows its bit as 0 or 1, read from the gates that are drawn; lines in
  control, the memory port and the video port carry their netlist names; a block's name sits at its frame's corner.
- **At speed** (`src/render/wire-levels.js`): while the machine plays, the drawn brightness of wires, pins, lamps and
  cells follows the value softly, and `scene.blending` is true. Only brightness is averaged, never a value. From a
  hundredth of real time up, a cell too fast to read shows one steady level (the share of recent frames it held 1) and
  the page says "Too fast to read at this speed", but never while a tour stop plays. The Program memory marker is then
  a soft glow.
- **Keyboard**: one press lights its cap once, at any speed; the followed key's cap has an amber edge once it has
  stood half a second. At the keyboard port the key's 0s are dim amber while the program reads the port.

## 6. Design system (tokens; `src/ui/tokens.js` is the only place values are written)
A technical drawing at night. Colour always means something; there are three meanings only.
- **Ground** `#0a0d13`. Panel `#10151e` at 92% with 1 px border `#1f2836`, radius 10.
- **Ink** (structure, never signal): ink1 `#161d28` (grid, far outlines), ink2 `#2b3648` (wires at 0, gate outlines),
  ink3 `#5b6880` (quiet labels).
- **Text**: `#d3dae6` primary, `#8d99ad` secondary (both AA on ground).
- **Light** = a signal that is 1: `#d7e6ff`, glow `rgba(130,175,255,.35)`.
- **Accent** = the followed keystroke: amber `#ffb347`, dim `#7a5524`.
- **Selection** = a white ring `#ffffff` 2 px (a shape, not a third hue; safe for colour-blind readers).
- Type: sans `ui-sans-serif, -apple-system, "Segoe UI", system-ui, sans-serif`; mono `ui-monospace, "SF Mono", Menlo,
  Consolas, monospace`. Scale 12 / 13 / 15 / 18 / 24 / 34 px; line height 1.4; canvas labels are mono 12 px
  upper-case, letter-spacing .08em. Nothing under 12 px at rest.
- Space: 4 / 8 / 12 / 16 / 24 / 32 / 48. Radius 6 / 10.
- Stroke (CSS px): hair 1, wire 1.25, bold 2. Wires scale with zoom but are clamped to 1..3 px.
- Motion: fast 120 ms, base 240 ms, camera 400..900 ms scaled by distance, curve `cubic-bezier(.65,0,.35,1)`; UI enter
  `cubic-bezier(.2,.8,.2,1)`. Pan inertia time constant 325 ms; zoom smoothing 55 ms, critically damped (no
  overshoot). Reduced motion: camera moves become a 110 ms cross-fade, no inertia, no first fade of the wires.
- Level of detail by scale `s` (CSS px per world unit): machine < 0.6, blocks 0.6..2.5, cells 2.5..7, gates 7..45,
  transistors > 45. Cross-fade over ±25% of each threshold; labels have 10% hysteresis.
- Wheel: a certain mouse notch zooms at once; a doubtful step waits at most 30 ms for a sideways part, then zooms. Two
  fingers move the drawing once a sideways step or a pinch was seen, then for the whole visit; one line says so once.
  Price: a trackpad's first straight scroll zooms. Ctrl or Cmd with the wheel, and Safari's gesture, pinch. A pinch
  out stops at the whole machine.
- Shortcuts: arrows pan, Esc closes or goes up a level, Home shows the whole machine; with Alt/Option: Space plays and
  pauses, Left/Right step, Up/Down zoom, Enter is the main action; PageUp/PageDown move between tour stops. Tab puts a
  focus ring on a part: arrows move it to the nearest part that way, Enter or Space opens its card, + and - zoom.

## 7. The tour (eleven stops, `src/tour/`)
1 the key switch · 2 the program reads it · 3 the key enters the processor · 4 fetch and decode (the real fetch plays,
then the fields are named) · 5 arithmetic on the key (`addi t0, a0, -32`: its own bits are operand A) · 6 the carry
travels · 7 one gate, A, B and Y written beside its terminals at 34 px a unit · 8 its transistors · 9 the store into
video memory · 10 the latch · 11 the pixel.
- Each stop = camera target + a condition on the live machine ("run until IR holds this instruction and state is X") +
  one or two sentences, facts, and at times a second action (`stop.again`). Text version in the page.
- Stops 5 and 6 share the sum on paper (`sheet.js`), its digits read from the adder's wires; it names the key's
  numbers only while exactly those are on the wires. Amber marks only the wires a stop names. A key's counts are the
  same everywhere.
- Stop 11 begins on the one lit dot and goes back to the letter while the machine writes its other rows. The camera
  then goes back a little further for 5 s while the count of gate switchings for this key runs up to its real value, a
  new number at most three times a second. It rests on the letter drawn large with the count under it.
- After a key the card shows its eight bits as boxes, amber for the ones, and "g is the number 103". A key with no
  letter shape (Enter, Backspace) is not followed: the card asks for a letter.
- After the tour: "Dive into your g" (about 8 s from the whole machine to one transistor of a dot of the letter; "Come
  back up" flies it in reverse, the letter always in the window), "Slow time down" (the key again at four instructions
  a second, "Your g: tick n of m") and "Send your g" (a link that works from a file on disk). "Explore on my own"
  stays on the opening view; "Whole machine" pulls back.

## 8. Programs (all original, in `programs/`)
`boot.s` writes "Press any key", then a typewriter loop draws each key's glyph from a 6x8 font; a small original game
is started from it. `build.mjs` bundles the source text and `src/asm.js` assembles it in the page. `addi t1, zero, 9`
sits just before `tour_index` (0x05c), so the adder holds 0 + 9 when `addi t0, a0, -32` begins and the carry ripples.
The editor's language is Wick; Lantern names only the machine. Choosing a running program restarts it.

## 9. Files
`src/` modules (plain ES modules, no dependencies) · `programs/` · `lang/` (Wick) · `build.mjs` inlines everything
into one page · `test/` · `verify.sh` runs all checks.
- The build stops when a string is missing in either language, when a literal `t('key')` has no text, or when a block
  of the netlist has no `block.<id>` and `ex.block.<id>`.
- `test/lead/gate.sh` tests `build/lead.html`, or a frozen tree (`PAK_GATE_FROM=build/<tree>`); dated copies stay in
  `build/`. Tests choose their page with `PAK_PAGE`, never by argument; `PAK_BROWSERS` is the size of one pool of browser places shared by every run on the computer.
- Module rules, for the bundler: only `import { a, b } from './rel/path.js';` and `export function|class|const NAME` /
  `export { a, b };`. No default exports, no `import *`, no top-level await, no Node APIs in `src/`.

## 10. Interfaces between modules
```
src/emu.js      class Emu { constructor(mem: Uint8Array(0x20000)); pc; x: Int32Array(32); cyc; kbd; vram: Uint8Array(1024);
                  step(): cycles (2|3); run(n); getArch(); setArch(s) }; readsKeyboard; runToKeyboard
src/asm.js      assemble(source, {base=0}) -> { bytes: Uint8Array, labels: {name: addr},
                  lines: [{ addr, size, word, lineNo, text }] }   // throws Error("line N: ...")
src/isa.js      disasm(word, pc) -> string; field helpers; encode helpers used by asm and tests
src/gatesim.js  class GateSim { constructor(netlist); val: Uint8Array; time; set(net, v); step(): changed count; settle(max) }
src/hdl.js -> netlist (section 3); src/gatemachine.js  class GateMachine (section 4)
src/runtime.js  createRuntime (contract in its header): accent = mask of the wires that carry the followed key;
                  screenText() = the words on the machine's screen; status() with elapsed and length of the clock phase
src/explain.js  inspector.current: .sentence says what the picked part is, .now what it does at this moment
src/strings.js  STR = { en: {...}, uk: {...} }; t(key, vars); deviceLang(tags): the page's language for a device's languages
src/ui/tokens.js    T = { color, type, space, stroke, motion, lod } and cssVars()
src/ui/camera.js    Camera { x, y, s } (world centre, px per unit); screenToWorld, worldToScreen,
                    zoomAt(px, py, factor), panBy(dx, dy), flyTo(bbox|{x,y,s}, {duration}), update(dt)
src/render/scene.js createScene -> bounds; home (bbox); draw(ctx, cam, viewport, frame); pick(wx, wy, s) ->
                    { kind: 'net'|'gate'|'cell'|'block', id, bbox, label } | null; places; keyAt; partsInView;
                    path(wx, wy, s) -> [{ id, label, bbox }] (breadcrumb, outermost first: "Whole machine")
src/ui/steps.js     createSteps(store): the five first steps, which are done, which comes next; kept as one short text
src/tour/tour.js    createTour
src/ui/app.js       canvas, frame loop, HUD (breadcrumb, time bar, tour card, inspector), URL state
src/verify-hooks.js window.pressAnyKeyVerify (tools/verify/PAGE-HOOKS.md); goTo answers only when the camera stands
```

## 11. Rules of the page
- Text that follows the machine is rewritten at most 2.5 times a second while it runs, each time with the true value
  of that moment, and is exact at once when it stands. A reading is never a dash where a value exists.
- Nothing changes brightness more than three times a second, at any speed.
- A selection is drawn only on what is selected: an opened bit cell gets no frame, the segments of its net are marked;
  a box larger than the window gets no frame. A click on bare ground at gate scale names the part it lies in.
- "The instruction" is the one in the instruction register. In a fetch, paused or slower than whole ticks, the time
  bar says "next: …" and the board "last: …". The cycle number is never a half-changed one.
- A frame spends at most 4 ms stepping gates at a paced speed; steps not taken are dropped, so a slow computer runs
  slower than the label says and the state stays exact. The budget for the page's own work is 8 ms a frame at p95.
- No step of the tour holds the picture: no frame's own work over 50 ms and no gap between two frames over 100 ms,
  walking or hurrying (`test/tour/stall.mjs`, a row of the gate). Work that is larger than a frame, such as
  collecting the wires of a lit part, is done ahead in slices of 3 ms and is never waited for.
- A card never contradicts its own picture or its row of facts: a sentence either follows the live values or speaks
  of the key's own moment ("When your key is added, …"), and it names only what is in sight in that window.
- A screen reader hears one writer, at most once in 400 ms, always the newest text, the last one never lost; a letter
  when it is whole on the screen, a place only when it changed.
- Where a level is an illustration the page says so. Whenever transistors are drawn the legend says "The inputs set on or
  off. The fade is drawn." and "Glow: the path that conducts now": the smallest simulated part is the gate, and each
  switch follows from the gate's present inputs.
- The first steps are ticked by the reader's own doing, whichever way it was done, and by nothing else: not by a key, a
  program or a place that came with a link, not by a key the page plays again, not by the gates at a stop of the tour or at
  the bottom of a dive. Their list opens only when asked for; a step done unasked is a tick on the button and no word. Their
  button stands in the top row and over nothing the view shows; in a window under 480 px wide the menu's button wears the
  ring instead. During the opening and a dive the button and its list are away; a step done beside the opening card counts all
  the same. What is done is kept in the browser's storage only, and two windows of the page do not undo each other's steps
  (`test/ui/steps.browser.mjs`, a row of the gate).
- The page speaks the language of the reader's device: the first of the device's languages (`navigator.languages`, in the
  reader's own order) that the page has, English when it has none of them. A language button is the reader's own choice. It
  is kept in the browser's storage only while it differs from the device's language: the button of the device's own language
  hands the choice back to the device, and so does a device that comes to agree with the choice. A device whose language is
  changed is followed, while the page is open too. A link carries no language: it opens in the language of the one who opens
  it (`test/ui/lang.browser.mjs`, a row of the gate).
- The page carries its licence, the text of `LICENSE`, in a comment of its head: a copy of the one file is a whole copy.
- Only `sh test/lead/gate.sh --promote-only` replaces `index.html`; `build.mjs` refuses to write it.
