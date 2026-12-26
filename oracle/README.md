# RV32I reference oracle

Run the complete suite from this directory with Node 24.

```sh
node run-all.mjs
```

Recorded on Node 24.18.0. All checks passed with zero disagreements.

| Check | Result |
| --- | ---: |
| Directed architectural cases with explicit expected traces, state, and specification rationale | 120 |
| Assembler assertions for encodings, directives, labels, and diagnostics | 32 |
| Machine API assertions | 9 |
| Directed and generated lockstep programs | 120 directed and 256 generated, 29,585 total steps |
| Random instruction words compared with the table-driven engine | 1,000,000 across 100 seeds |
| Random words per register configuration | 500,000 RV32I and 500,000 RV32E |
| Random instruction outcomes | 381,583 retired and 618,417 trapped |

The million-word check uses 400,000 unfiltered words, 400,000 words constrained by an opcode/function pattern, and 200,000 memory instructions constructed to exercise RAM. It checks each trace and architectural state after the step. The generated program suite checks both register configurations on seeds 0–127 and compares callbacks and state after each instruction.

The architectural rules follow the unprivileged specification's RV32I and RV32E chapters. The directed fixtures give the applicable section and restate its rule next to each expected result. The table-driven engine uses independent bit-pattern matching, field extraction, and memory access. Both engines were written by the same author and can share misunderstandings. This check is weaker than comparison with the other team's emulator and gate-level processor. Those implementations, external assembler interoperability, and exhaustive state coverage remain unchecked. The browser-facing module graph was smoke-tested in a JavaScript context without Node globals. No browser or browser-specific device integration was tested.

## Machine API

```js
import { create } from "./rv32i-ref.mjs";

const cpu = create({ memorySize: 4096, rv32e: false, onLoad, onStore, onTrap });
cpu.reset(image, 0);
const record = cpu.step();
const state = cpu.getState();
cpu.setState(state);
```

The three callbacks in the example are optional. Memory defaults to 65,536 bytes and `rv32e` defaults to false. `reset(image, entry)` copies a `Uint8Array` image at address zero, clears the remaining RAM and registers, and sets the PC to `entry`. The default image is empty and the default entry is zero. The entry can be any unsigned 32-bit integer. Fetch checks its alignment and mapping on the next step.

`getState()` returns copies in `{ pc, registers, memory }`. The registers are a `Uint32Array` of length 32 or 16, and memory is a `Uint8Array` of the configured length. `setState(state)` copies matching arrays and forces x0 to zero. Each machine owns its state. A snapshot covers architectural state and RAM. A host with devices manages its own device state.

See [TRACE-FORMAT.md](TRACE-FORMAT.md) for the comparison contract.

## Platform decisions

- **Instruction and register legality.** The model executes only RV32I base encodings, with 32-bit instruction alignment. Unrecognized and reserved encodings trap as illegal, including unsupported extension instructions such as CSR operations and FENCE.I. Valid base hints execute their underlying harmless operations. FENCE is a no-op because RAM and device hooks complete synchronously on a single hart. Base FENCE rules require ignoring its reserved register fields and treating reserved fence configurations as ordinary fences, which also covers FENCE.TSO here. RV32E rejects x16–x31 in actual register operands. Immediate bits and ignored fields are exempt.
- **Integer arithmetic.** Results, effective addresses, and PCs wrap modulo 2³². I, S, B, and J offsets are sign-extended. U writes the upper 20 bits with 12 low zeros, and AUIPC adds that value to the current PC. SLTIU sign-extends its immediate before the unsigned comparison. Register shifts use only the low five bits of rs2. Immediate shifts check the full function encoding and take the amount from its low five immediate bits. Arithmetic right shifts copy the sign bit. Outcomes written to x0 are discarded, and loads targeting x0 still have side effects and can trap.
- **Control transfers.** Branch offsets are relative to the faulting instruction's PC. JAL and JALR link to PC+4. JALR adds the sign-extended immediate to the original rs1, wraps, then clears bit zero before checking alignment. A taken branch or jump to an address with either low bit set traps on that instruction before writing a link or updating the PC. An untaken branch skips the target check. A transfer to an aligned but unmapped address completes and faults on the subsequent fetch.
- **RAM and devices.** RAM is a flat little-endian byte array starting at zero. Misaligned halfword and word accesses trap before hooks or any memory action. This is an execution-environment choice that gives the oracle one atomic result for an access. Hooks run only for aligned data accesses. `onLoad(address, size)` returns a numeric device value or `undefined` to fall through to RAM. The oracle truncates a device value to the access width and applies the instruction's sign or zero extension. `onStore(address, size, value)` receives a width-truncated unsigned value and returns exactly `true` to claim the store. Other return values fall through to RAM. Hooks can claim accesses within or beyond RAM. A fallback must fit entirely in RAM or it traps without a partial write. Fetch always reads RAM and requires a complete word. Host callback exceptions propagate as JavaScript errors.
- **Traps and system instructions.** Traps leave PC and architectural state at the faulting instruction. ECALL and EBREAK trap and invoke the optional synchronous `onTrap(trap, record)` callback, as do other traps. Callbacks are observers of the supplied trace and should treat it as read-only. The host chooses whether to stop or change state before another step. The oracle provides no privileged trap delivery, interrupts, or timing model.

## Assembling and generating programs

`assemble(source)` from `asm.mjs` returns `{ image, labels }`. It accepts labels and label±literal expressions, numeric or ABI register names including `fp`, and decimal, hexadecimal, binary, and single-byte character literals. Labels are case-sensitive, and mnemonics and registers are case-insensitive. Numeric branch and JAL operands are byte displacements. Label operands are converted to offsets from the instruction PC. `la`, `call`, and `tail` use PC-relative two-instruction sequences. `li` uses one ADDI for a known signed 12-bit constant and LUI/ADDI otherwise. Pseudo encodings can differ across assemblers.

`.org` moves the output address forward. `.align n` aligns to 2ⁿ bytes. Both can use labels already defined and fill skipped bytes with zero. `.word` and `.byte` accept comma-separated values. `.ascii` emits literal bytes without a terminator and supports `\\n`, `\\r`, `\\t`, `\\0`, `\\xHH`, and escaped quotes and backslashes. Instruction addresses must be four-byte aligned. Invalid syntax and out-of-range operands report source line numbers.

```sh
node gen-random.mjs 42
node gen-random.mjs 42 --rv32e
```

The output JSON includes seed, assembly, image bytes, entry, memory size, register profile, step bound, and expected trace. The generator also exports `generate(seed, { rv32e })` and `withExpectedTrace(program)` for module callers. Generated programs execute every base arithmetic, branch, jump, load, store, and FENCE mnemonic. Both system opcodes are in the image and seed parity selects the terminal ECALL or EBREAK. Data accesses stay in a separate aligned 192-byte region. Branch paths rejoin after one optional instruction, the only loop runs one to four iterations, and a subroutine returns once. These constraints give a bound of the code size in words plus six extra loop instructions.

## How to plug in your implementation

Export `create(options)` from an ES module. Return `reset(image, entry)`, `step()`, `getState()`, and `setState(state)` with the interfaces above. Supply an adapter if your implementation uses a different internal state or trap format. Pass through the device and trap hooks to compare observable side effects.

```sh
node compare.mjs ./path/to/adapter.mjs
node compare.mjs ./path/to/adapter.mjs 512
```

The second command runs 512 seeds in each register configuration. The comparator stops at the first mismatch and prints the case or seed, step index, assembly, both trace records, pre-step registers and nearby bytes, callback history, and the first differing architectural state element. In a browser, import `compareSuite(createCandidate, { seedCount })` or pass one program to `compareProgram(program, createCandidate)`.

The modules have no dependency or build step. CLI-only code is guarded by `import.meta.main`, so the same modules can be imported in a browser.
