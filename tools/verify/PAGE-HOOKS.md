# Page hooks

Expose `window.pressAnyKeyVerify` before `DOMContentLoaded`. The runner opens the page normally and sends browser input. The page keeps its own drawing and simulation loop.

```js
window.pressAnyKeyVerify = {
  ready,
  positions: ['machine', 'processor', 'adder', 'gate', 'transistor', 'pixel'],
  goTo(id) { return cameraSettled; },
  readState() { return { camera: { x, y, scale } }; },
  contrastSamples() { return [{ label: 'Tour text on panel', foreground: [x1, y1], background: [x2, y2], min: 4.5 }]; }
};
```

- `ready` is a promise that resolves when the opening machine view has been drawn and can accept input. It can resolve before the first snapshot.
- `positions` contains unique, stable string IDs in capture order. Start with the opening camera view. Include the positions that show the experience’s distinct levels and key moments. The runner uses the IDs as display labels in the report.
- `goTo(id)` uses the page’s normal navigation path and resolves after the requested view has settled and painted, including in reduced motion. The runner allows up to five seconds. For a jump to the current camera view, resolve after that view paints.
- `readState()` returns a serializable snapshot. `camera.x`, `camera.y` and `camera.scale` are finite numbers. Camera coordinates can use the renderer’s native world units, with scale in CSS pixels per world unit. Optional state such as `position`, `playing` or `step` appears in the raw records and helps review keyboard actions.
- `contrastSamples()` is optional. It returns representative pairs for the currently rendered view or an empty array. Coordinates are viewport CSS pixels from the top-left and round down to the sampled pixel. Choose a solid foreground pixel and its actual nearby background. Set `min` to the applicable ratio for that pair, such as 4.5 for normal text or 3 for large text and meaningful graphical signals. The screenshot is sampled immediately after this call, so choose points that remain stable across a frame.
- If the scene uses an element other than the first canvas, mark it with `data-verify-surface` to target its visible center during pointer interactions. Give the drawing an accessible name and make its navigation reachable from the keyboard.

The runner can still capture first-run images and an opening-view accessibility tree if the hooks are missing. Camera coverage and any missing contrast samples are identified in the report.

## Frame callback work

Add `takeFrameWork()` to `pressAnyKeyVerify`. It returns an array of nonnegative millisecond durations from a bounded buffer and clears the buffer. Measure with `performance.now()` immediately before and after the work inside the page’s own animation frame callback, including the simulation, camera, drawing and HUD work it calls. Record the duration before publishing the sample. Keep at least 256 recent samples or start collecting on the first drain. The runner drains once right before input and reads again after the motion window. It reports median, p95, worst and raw samples. The callback budget is **8 ms at p95**. Browser rAF intervals have their own **16.7 ms p95** target.

## Tour verification

Expose `pressAnyKeyVerify.tour` with three members.

- `stops` is an ordered array of `{ id, kind, label? }`. IDs are stable and unique. `kind` is one of the eleven rows below. `label` is an optional contact-sheet caption.
- `read()` returns `null` until the current stop is ready, then `{ id, proof }`. Use raw values captured from the actual machine at the checkpoint the visitor sees. Retain that snapshot through the settle and the tester’s read. The first stop must be readable from a fresh page while the trusted uppercase `A` key is still down. Later stops keep following the same keystroke after key-up.
- `next()` advances by the normal tour path and returns a promise that resolves after the machine checkpoint and picture are settled. Intermediate `read()` calls may return `null`. The verifier advances exactly once per subsequent stop.

All words are numbers in signed or unsigned 32-bit representation. Bits are numeric `0` or `1`. Arrays are plain arrays. Booleans are used for path conduction and enables.

| Kind | `proof` fields | Check |
| --- | --- | --- |
| `keyboard` | `code` | Keyboard-port code observed while the key is held. |
| `register` | `index`, `value` | Actual `a0` value after the keyboard read. |
| `fetch` | `pc`, `address`, `word`, `romWord` | Aligned PC and fetch address, fetched word and independently read ROM word at the index instruction. |
| `decode` | `word`, `rs1`, `rd`, `immediate`, `alu` | Decoder outputs for `addi t0, a0, -32`. Use `"add"` for the selected ALU operation. |
| `execute` | `a`, `b`, `result` | Latched ALU operands and result. |
| `adder` | `a`, `b`, `sum`, `carries` | Raw adder bus and 33 carry nets in carry-in to most-significant carry-out order. Capture after the ripple settles. |
| `gate` | `gateId`, `type`, `inputs`, `out` | Selected gate from the netlist and its live values. Gate types follow SPEC §2.6. Compound gate inputs follow the expression order, with the paired inputs first. |
| `transistors` | `gateId`, `type`, `inputs`, `out`, `nmosPath`, `pmosPath` | Same gate and whether each transistor network currently conducts from its rail to the output. |
| `store` | `base`, `offset`, `address`, `data`, `wrote` | Observed byte-store operands, effective VRAM address, written byte and asserted write. Select a write from the tracked glyph that contains a rising pixel. |
| `latch` | `address`, `bit`, `before`, `value` | Same byte address and live pixel latch from that write. Bit index 0 is the byte’s least significant bit. |
| `pixel` | `x`, `y`, `value` | Pixel feeding the actual drawing. Use zero-based screen coordinates in viewing order. |

## Release verification notes

Keep the `ready` promise attached before loading begins and resolve it after the application is interactive. Emit meaningful startup marks with a `pak:` prefix. Chrome uses them alongside paint and Long Tasks entries. WebKit pairs timeline records with the ready observation.

Flash playback can use the current product’s `pressAnyKeyApp.runtime.transport` (`speeds`, `setSpeed`, `play`, `playing`) and its visible tour’s `stops`, `index`, `busy`, `start` and `next`. A standalone fixture can instead expose `pressAnyKeyVerify.flashPlayback(mode)` to start the requested `"real"` or `"slowest"` playback and return `{ id, playing }`. The verifier then uses `tour` proof stops as the available visual stops. Keep `readState().camera` and `readState().playing` current so captures can flag transitions or pauses.

For the WebKit interaction profiler, `pak:ready` is the reference for a three-second safety wait. Keep the mark at the interactive-ready point. The independent startup capture begins before navigation. WebKit crash retries use a fresh context with inspector timeline instrumentation off. No new application hook is needed.
