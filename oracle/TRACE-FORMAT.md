# Step trace

Each call to `step()` returns an ordinary object with these nine properties. Property order has no meaning. All fields are present, using `null` for an inapplicable field. Register and memory values and addresses are represented as unsigned JavaScript numbers.

| Field | Type | Meaning |
| --- | --- | --- |
| `pc` | uint32 | PC at the beginning of the step. |
| `instruction` | uint32 or null | Raw little-endian word fetched at `pc`. Null if fetch fails. |
| `rd` | integer 1–31 or null | Integer register actually written. In RV32E the maximum is 15. A discarded x0 write is null. |
| `value` | uint32 or null | New value of `rd`, including when the write leaves its value unchanged. |
| `memAddress` | uint32 or null | Effective byte address of a completed store, including stores handled by a device. |
| `memSize` | 1, 2, 4, or null | Store width in bytes. |
| `memValue` | uint32 or null | Low 8, 16, or 32 bits of the source register, zero-extended. |
| `nextPc` | uint32 | PC after the step. Equals `pc` on a trap. |
| `trap` | object or null | `{ cause, tval }` on a trap. |

A load produces register-write fields when it writes a register. The memory-write fields report stores. A faulting instruction produces no register or memory write fields. The host can observe successful device loads through `onLoad`, including loads to x0.

| `trap.cause` | `trap.tval` |
| --- | --- |
| `instruction-address-misaligned` | Misaligned PC at fetch, or the misaligned target of a taken transfer. |
| `instruction-access-fault` | Fetch PC. |
| `illegal-instruction` | Fetched raw instruction. |
| `load-address-misaligned` | Effective load byte address. |
| `load-access-fault` | Effective load byte address. |
| `store-address-misaligned` | Effective store byte address. |
| `store-access-fault` | Effective store byte address. |
| `ecall` | 0. |
| `breakpoint` | PC of EBREAK. |

For example, `addi x3, x0, -1` at address 0 fetches `0xfff00193`, writes `0xffffffff` to x3, and advances the PC to 4.

```json
{
  "pc": 0,
  "instruction": 4293919123,
  "rd": 3,
  "value": 4294967295,
  "memAddress": null,
  "memSize": null,
  "memValue": null,
  "nextPc": 4,
  "trap": null
}
```
