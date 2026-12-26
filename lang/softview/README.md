# Software view

Import `buildSoftwareView` from `lang/softview/index.js`. It compiles Lantern source or assembles an assembly listing, then links the source, listing, machine bytes, instruction fields, and control phases. The module uses the project assembler and runs as an ES module in Node or a browser.

```js
import { buildSoftwareView } from './lang/softview/index.js';

const view = buildSoftwareView('fn main() {\n  return read8(0x30000) - 32;\n}');
const { addresses } = view.sourceLines[1];
const instruction = addresses.map(pc => view.byAddress.get(pc))
  .find(row => row.mnemonic === 'addi' && row.immediate.value === -32);

instruction.bytes;                                 // [0x13, 0x05, 0x05, 0xfe]
instruction.immediate.bits;                         // '111111100000'
instruction.immediate.signExtension;                // '11111111111111111111'
instruction.operation;                              // 'Add a0 and -32. Put the result in a0.'
instruction.cycles[1].phases[2].asserted;            // includes 'control.rdWrite'
view.assemblyLines[instruction.assemblyLine - 1];  // assembly listing row
view.usesByField.get('rs1');                        // [{ address, fieldId }, ...]
```

For assembly, pass `{ language: 'assembly', base: 0 }` as the second argument. Use the assembled source from `programs/load.mjs` when inspecting one of the ROMs. If an assembly data directive deliberately embeds an instruction, pass its byte address in the optional `codeWords` array. Ordinary data stays linked to its listing row. The `explainInstruction(word, address = 0)` export describes a raw word without assembling a listing.

| Property | Contents |
| --- | --- |
| `sourceLines` | An array of `{ line, text, addresses, assemblyLines }`. The line and listing references are 1-based. |
| `assemblyLines` | An array of `{ line, text, sourceLine, addresses, data }`. Data records have `{ address, bytes }`. Pseudo-instructions can emit several addresses on one line. |
| `instructions`, `byAddress` | The assembled instructions in emitted order and a `Map` from instruction-start addresses to those same objects. Each includes its address, unsigned `word`, little-endian `bytes`, 32-bit `bits` string, `sourceLine`, `assemblyLine`, canonical `assembly`, `mnemonic`, `format`, `decoded` machine values, and plain-language `operation`. |
| `fields`, `immediate` | Each instruction carries `fields` ordered from bit 31 to bit 0. Each field has an `id`, `name`, inclusive `hi` and `lo` bit indices, `bits`, numeric `value`, optional `register`, and `meaning`. Immediate fragments also carry their destination `valueRange`. The immediate record shows the reconstructed `value`, its `bits` before extension, `extendedBits` on 32 bits, `signBit`, copied `signExtension` bits, `implicitLowZeros`, and contributing `fieldIds`. A shift count has no sign bit. |
| `usesByField` | A `Map` from a field name such as `immediate` or a fragment ID such as `imm.11:5` to occurrences `{ address, fieldId }`. |
| `bytes`, `labels`, `entry`, `halt` | The whole image as a `Uint8Array`, labels keyed by name, and the entry PC. Compiled Lantern also has a parking PC after `main` returns. |

Compiler-generated startup instructions have a null source line. Comments, labels, and data can have no instruction addresses. An encoding outside standard RV32I has a null mnemonic and uses Lantern's hardware class in the description.

## Control phases

An instruction's `cycles` array follows the actual control circuit's next-state outputs. Each cycle has its state name and four samples in `phases`. The samples represent settled `phi1`, `gap1`, `phi2`, and `gap2`. Each has the two state-latch values `stateA` and `stateB`, the instruction register provenance `ir`, a `signals` object, and the names of asserted bits in `asserted`. The `phi2` sample also carries `beforeWrites` with the control values before the instruction and state latches update.

The view evaluates the gates returned by the project control builder with the project gate truth tables. Signal names match the `decode.*` and `control.*` pins. Buses are low bit first. Values of 0 or 1 are determined statically. A null bit depends on unavailable machine state, such as the previous instruction during fetch or the comparison and taken latches for a branch. A selector may be high when its downstream latch is closed. These settled samples let the view explain each phase without rendering gate-delay transients.
