// What ./verify.sh runs. One place that knows every test of the project.
//
// ROWS: { name, sets, cmd, limit (seconds), judge?, env? }
//   sets    'quick' runs in every mode, 'long' in full, 'browser' in page. ('all' = full + page)
//   judge(log, code) -> { ok, missed?, say }   for programs that print numbers and always exit 0, or whose
//           exit code leaves something out. `missed` is a list of budgets that were not met: the machine is
//           right, but the row is not "ok". Without a judge the exit code decides.
//   cwd     the folder it runs in, when that is not the project
//   soft    a non-zero exit code of this program speaks of a budget; its judge decides
// FILES: every script in the test folders is a row's file, a part of a row, or a tool. inventory.mjs fails
//   when a file is on disk and not here, or here and not on disk, so no test is ever skipped in silence.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PAGE = 'build/verify-index.html'; // a copy of index.html, taken when the run starts
export const TREE = 'build/verify.html'; // what src/ builds at that moment
export const DIR = 'verify-logs/page'; // what the browser rows write
export const BUDGET = 8, BLOCK = 50; // ms: work of a frame at p95, longest task (SPEC, DIRECTION)

const node = (...args) => ['node', ...args];
// shell.test.mjs and perf.mjs build the page they open. With this they take the file as it is.
const AS_IS = ['--import', './test/verify/as-is.mjs'];
const page = { PAK_PAGE: PAGE };
const last = (log, re) => { const all = [...log.matchAll(re)]; return all.length ? all[all.length - 1] : null; };
const rows = (log, re) => [...log.matchAll(re)];
const max = (list) => (list.length ? Math.max(...list) : NaN);
const clean = (log) => !/PAGE ERROR/.test(log);

export const ROWS = [
  // ── the machine, the programs, the language: Node, on src/ ──────────────────────────────────────
  { name: 'inventory', sets: ['quick'], limit: 20, cmd: node('test/verify/inventory.mjs') },
  { name: 'build', sets: ['quick'], limit: 90, cmd: node('build.mjs', '--out', TREE),
    judge: (log) => ({ ok: / KB /.test(log) && !/warning:/.test(log), say: /warning:.*/.exec(log)?.[0] || log.trim().split('\n').pop() }) },
  { name: 'self-contained', sets: ['quick'], limit: 20, cmd: node('test/verify/self-contained.mjs', PAGE) },
  { name: 'isa', sets: ['quick'], limit: 180, cmd: node('test/isa/run-all.mjs') },
  { name: 'programs', sets: ['quick'], limit: 120, cmd: node('programs/test/run-all.mjs') },
  { name: 'language', sets: ['quick'], limit: 120, cmd: node('lang/test/run-all.mjs') },
  { name: 'oracle', sets: ['quick'], limit: 300, cmd: node('oracle/run-all.mjs'),
    judge: (log) => ({ ok: /"lockstep"/.test(log) && /"crossCheck"/.test(log), say: 'the independent reference against its own second opinion' }) },
  { name: 'runtime', sets: ['quick'], limit: 300, cmd: node('test/lead/runtime.test.mjs', '1500') },
  { name: 'tour', sets: ['quick'], limit: 420, cmd: node('test/tour/tour.test.mjs') },
  { name: 'panel-model', sets: ['quick'], limit: 180, cmd: node('test/panels/model.test.mjs') },
  { name: 'panel-editor', sets: ['quick'], limit: 180, cmd: node('test/panels/editor.test.mjs') },
  { name: 'panel-language', sets: ['quick'], limit: 120, cmd: node('test/panels/wick.test.mjs') },
  { name: 'panel-mistakes', sets: ['quick'], limit: 60, cmd: node('test/panels/mistakes.test.mjs') },
  { name: 'panel-send', sets: ['quick'], limit: 180, cmd: node('test/panels/send.test.mjs') },
  { name: 'steps', sets: ['quick'], limit: 60, cmd: node('test/ui/steps.test.mjs') },
  { name: 'lang', sets: ['quick'], limit: 60, cmd: node('test/ui/lang.test.mjs') },
  { name: 'panel-loops', sets: ['quick'], limit: 120, cmd: node('test/panels/loop.test.mjs') },
  { name: 'panel-keys', sets: ['quick'], limit: 180, cmd: node('test/panels/play.test.mjs') },
  { name: 'render-transistors', sets: ['quick'], limit: 120, cmd: node('test/render/cmos.mjs') },
  { name: 'render-gate-pins', sets: ['quick'], limit: 120, cmd: node('test/render/gate-pins.test.mjs') },
  { name: 'render-gate-names', sets: ['quick'], limit: 60, cmd: node('test/render/gate-names.test.mjs') },
  { name: 'render-wires', sets: ['quick'], limit: 120, cmd: node('test/render/wire-geometry.test.mjs') },
  { name: 'render-sentences', sets: ['quick'], limit: 180, cmd: node('test/render/explain.test.mjs') },
  { name: 'render-rings', sets: ['quick'], limit: 60, cmd: node('--test', 'test/render/gate-rings.test.mjs') },
  { name: 'render-memory', sets: ['quick'], limit: 180, cmd: node('test/render/writes.test.mjs') },
  { name: 'render-crossings', sets: ['quick'], limit: 300, cmd: node('--test', 'test/render/crossings.test.mjs') },
  { name: 'render-cmos-write', sets: ['quick'], limit: 300, cmd: node('test/render/cmos-write.mjs') },
  { name: 'render-keys', sets: ['quick'], limit: 60, cmd: node('test/render/keys.test.mjs') },
  { name: 'engine-10000', sets: ['quick'], not: 'long', limit: 420, env: { ENGINE_RANDOM: '10000' }, cmd: node('test/engine/run-all.mjs') },
  { name: 'cosim-engine', sets: ['quick'], not: 'long', limit: 300, cmd: node('test/cosim/run-all.mjs', '--engine', '--seconds', '5') },
  // ── the long runs ───────────────────────────────────────────────────────────────────────────────
  { name: 'engine-million', sets: ['long'], limit: 3600, cmd: node('test/engine/run-all.mjs') },
  { name: 'cosim-engine-120', sets: ['long'], limit: 900, cmd: node('test/cosim/run-all.mjs', '--engine', '--seconds', '120') },
  { name: 'cosim-draft-120', sets: ['long'], limit: 900, cmd: node('test/cosim/run-all.mjs', '--seconds', '120') },
  // ── index.html in headless WebKit, one browser at a time ────────────────────────────────────────
  { name: 'page-hooks', sets: ['browser'], limit: 120, env: page, cmd: node('test/lead/hooks.mjs'), judge: (log, code) => ({ ok: code === 0 && /HOOKS OK/.test(log), say: /^hooks: \S+\s+(.*)$/m.exec(log)?.[1] || '' }) },
  { name: 'page-offline', sets: ['browser'], limit: 300, env: page, cmd: node('test/verify/offline.mjs') },
  { name: 'page-subjects', sets: ['browser'], limit: 300, env: page, cmd: node('test/verify/frame.mjs') },
  { name: 'page-keyboard', sets: ['browser'], limit: 1800, env: page, cmd: node('test/verify/reader.mjs', 'keys'), judge: reader },
  { name: 'page-less-motion', sets: ['browser'], limit: 900, env: page, cmd: node('test/verify/reader.mjs', 'calm'), judge: reader },
  { name: 'page-text-version', sets: ['browser'], limit: 300, env: page, cmd: node('test/verify/reader.mjs', 'text'), judge: reader },
  { name: 'page-shell', sets: ['browser'], limit: 600, env: page, cmd: node(...AS_IS, 'test/shell.test.mjs'), judge: shell },
  // The same tests on what src/ builds now; only when that is not index.html.
  { name: 'tree-shell', sets: ['browser'], unless: 'same', limit: 600, env: { PAK_PAGE: TREE }, cmd: node(...AS_IS, 'test/shell.test.mjs'), judge: shell },
  { name: 'page-panel', sets: ['browser'], limit: 300, env: page, cmd: node('test/panels/watch.browser.mjs') },
  { name: 'page-editor', sets: ['browser'], limit: 300, env: page, cmd: node('test/panels/editor.browser.mjs') },
  { name: 'page-links', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/links.browser.mjs') },
  { name: 'page-links-phone', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/links.browser.mjs', '390x844', 'uk') },
  { name: 'page-examples', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/examples.browser.mjs') },
  { name: 'page-notes', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/notes.browser.mjs') },
  { name: 'page-notes-phone', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/notes.browser.mjs', '390x844', 'uk') },
  { name: 'page-send', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/send.browser.mjs') },
  { name: 'page-framed', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/framed.browser.mjs') }, // step 7: inside a frame without origin or storage the page starts, takes a key, runs a program, and a link made there says that it may not open for someone else
  { name: 'page-panel-calm', sets: ['browser'], limit: 240, env: page, cmd: node('test/panels/calm.browser.mjs') },
  { name: 'page-panel-keys', sets: ['browser'], limit: 240, env: page, cmd: node('test/panels/keys.browser.mjs') },
  { name: 'page-panel-looks', sets: ['browser'], limit: 420, env: page, cmd: node('test/panels/looks.browser.mjs') },
  { name: 'page-lit-line', sets: ['browser'], limit: 420, env: page, cmd: node('test/panels/line.browser.mjs') },
  { name: 'page-first-program', sets: ['browser'], limit: 240, env: page, cmd: node('test/panels/first.browser.mjs') },
  { name: 'page-small', sets: ['browser'], limit: 420, env: page, cmd: node('test/panels/small.browser.mjs') },
  { name: 'page-bits', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/bits.browser.mjs') }, // step 7: the 32 bits of "Instruction" stand in one row at every size (the 32nd fell into a second row, on a desk too)
  { name: 'page-play', sets: ['browser'], limit: 420, env: page, cmd: node('test/panels/play.browser.mjs') },
  { name: 'page-tour-calm', sets: ['browser'], limit: 180, env: page, cmd: node('test/tour/calm.mjs') },
  { name: 'page-tour-count', sets: ['browser'], limit: 300, env: page, cmd: node('test/tour/count.mjs') },
  { name: 'page-tour-next', sets: ['browser'], limit: 240, env: page, cmd: node('test/tour/next.mjs') },
  { name: 'page-tour-slow', sets: ['browser'], limit: 240, env: page, cmd: node('test/tour/slow.mjs') },
  { name: 'page-tour-ending', sets: ['browser'], limit: 420, env: page, cmd: node('test/tour/ending.mjs') },
  { name: 'page-tour-cards', sets: ['browser'], limit: 420, env: page, cmd: node('test/tour/cards.mjs', '390x844') },
  { name: 'page-tour-cards-small', sets: ['browser'], limit: 420, env: page, cmd: node('test/tour/cards.mjs', '320x460,320x500,320x560,360x460') }, // the first small phones inside their browser: the sheets and the switches clear of the card and of the corner buttons
  { name: 'page-tour-parts', sets: ['browser'], limit: 240, env: page, cmd: node('test/tour/parts.mjs') }, // the cards of the parts on a small phone held sideways
  { name: 'page-tour-stall', sets: ['browser'], limit: 420, env: page, cmd: node('test/tour/stall.mjs') }, // review 8: no step of the tour holds a frame over 50 ms
  { name: 'page-still', sets: ['browser'], limit: 420, env: page, cmd: node('test/verify/still.mjs') }, // the phone pass: a page at rest paints only when its picture can have changed; every picture left out is painted and compared
  { name: 'page-tour-last', sets: ['browser'], limit: 420, env: page, cmd: node('test/tour/last.mjs') }, // the last batch: on a desk at 200% zoom the last card shows its sentence and every offer; a phone turned at the last stop frames the letter again
  { name: 'page-tour-turn', sets: ['browser'], limit: 240, env: page, cmd: node('test/tour/turn.mjs') }, // a phone that is turned: what the reader or a stop of the tour showed stays there, also when a card changes in the same frame
  { name: 'page-tour-facts', sets: ['browser'], limit: 240, env: page, cmd: node('test/tour/facts.mjs') },
  { name: 'page-tour-leave', sets: ['browser'], limit: 180, env: page, cmd: node('test/tour/leave.mjs') },
  { name: 'page-tour-camera', sets: ['browser'], limit: 240, env: page, cmd: node('test/tour/camera.mjs') },
  { name: 'page-sheets', sets: ['browser'], limit: 420, env: page, cmd: node('test/tour/sheets.mjs', DIR + '/sheets') },
  { name: 'page-controls', sets: ['browser'], limit: 240, env: page, cmd: node('test/verify/controls.mjs') },
  { name: 'page-board', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/board-views.test.mjs') },
  { name: 'page-opening', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/opening.test.mjs') },
  { name: 'page-board-names', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/board-names.test.mjs') },
  { name: 'page-select', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/scene-select.test.mjs') },
  { name: 'page-cmos-calm', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/cmos-calm.mjs') },
  { name: 'page-cmos-words', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/cmos-words.mjs') },
  { name: 'page-cmos-flash', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/cmos-flash.mjs', '2', '5') },
  { name: 'page-cmos-strip', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/cmos-strip.mjs', DIR + '/cmos-strip.png') },
  { name: 'page-readings', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/board-readings.test.mjs') },
  { name: 'page-board-close', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/board-close.test.mjs') },
  { name: 'page-board-pinned', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/board-pinned.test.mjs') },
  { name: 'page-board-zoom', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/board-zoom.test.mjs') },
  { name: 'page-board-registers', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/board-registers.test.mjs') },
  // WITH BOARD PATCH O ONLY (taken out of the tree 10:45 UTC 24 Dec; put this row back when O lands):
  // { name: 'page-board-places', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/board-places.test.mjs') },
  { name: 'page-again', sets: ['browser'], limit: 240, env: page, cmd: node('test/panels/again.browser.mjs') },
  { name: 'page-steps', sets: ['browser'], limit: 600, env: page, cmd: node('test/ui/steps.browser.mjs') }, // first steps: the count, the list, the ring around a control, what is remembered; desk, tablet, phones both ways up
  { name: 'page-lang', sets: ['browser'], limit: 300, env: page, cmd: node('test/ui/lang.browser.mjs') }, // the page's language: the device's by default, a pressed one kept only while it differs, a device that changes followed
  { name: 'page-screen', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/screen.test.mjs') },
  { name: 'page-lit', sets: ['browser'], limit: 180, env: page, cmd: node('test/render/lit.test.mjs') },
  { name: 'page-names', sets: ['browser'], limit: 180, env: page, cmd: node('test/render/scene-lang.test.mjs') },
  { name: 'page-words', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/scene-names.test.mjs') },
  { name: 'page-by-hand', sets: ['browser'], limit: 300, env: page, cmd: node('test/render/by-hand.mjs') }, // moving the drawing by hand never ends over bare board
  { name: 'page-scale', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/scale.mjs') }, // step 7: the canvas is as fine as the screen, on a touch screen at most 3 to 1, and keeps one size from the first picture on
  { name: 'page-breadcrumb', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/scene-place.test.mjs') },
  { name: 'page-drawing', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/scene-check.mjs', '--out', DIR + '/drawing'),
    judge(log) {
      const step = +last(log, /neighbouring frames.*?: ([\d.]+)/g)?.[1], near = last(log, /beside (\d+) wires: (\d+) found/g), pick = last(log, /pick at (\d+) .*?: (\d+) agree/g);
      return { ok: clean(log) && step < 5 && !!near && near[1] === near[2] && !!pick && pick[1] === pick[2],
        say: `largest brightness step in a zoom ${step} of 255; ${near?.[2]} of ${near?.[1]} wires and ${pick?.[2]} of ${pick?.[1]} points picked rightly` };
    } },
  { name: 'page-flashing', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/scene-strobe.mjs'),
    judge(log) {
      const all = rows(log, /^(.+?)\s+speed (\d)  big\s+(\d+) of (\d+).*?flash ([\d.]+)%/gm), bad = all.filter((r) => +r[5] > 0);
      return { ok: clean(log) && !/PAGE ERRORS|NOT PLAYING/.test(log) && all.length > 20, missed: bad.map((r) => `${r[1]} at speed ${r[2]}: ${r[5]}% of the picture flashes more than three times a second`),
        say: `${all.length} views; frames with a large change: ${all.reduce((n, r) => n + +r[3], 0)}` };
    } },
  // Goal: no point over three flashes a second. Exit 1 there is a missed goal, so the judge reads the lines.
  // The gate's own row: a view a busy Mac could not measure is run again alone (test/lead/flash-gate.mjs).
  { name: 'page-flash-points', sets: ['browser'], soft: true, limit: 1800, env: page, cmd: node('test/lead/flash-gate.mjs'),
    judge(log) {
      const verdict = last(log, /^flash gate: ((?:OK|FAILED).*)$/gm)?.[1] || 'no verdict', over = /^FAILED, over the limit/.test(verdict);
      return { ok: /^OK/.test(verdict) || over, missed: over ? [verdict] : [], say: verdict.slice(0, 300) };
    } },
  // The same measure on views the gate's row does not have: between the whole machine and the cells, and at the opening.
  { name: 'page-flash-band', sets: ['browser'], limit: 900, env: page, cmd: node('test/render/flash-band.mjs') },
  { name: 'page-flash-even', sets: ['browser'], limit: 900, env: page, cmd: node('test/render/flash-even.mjs') },
  { name: 'page-flash-pixels', sets: ['browser'], limit: 900, cwd: DIR, env: { PAGE: '../../' + PAGE }, cmd: node('../../tools/verify/flash-pixels.mjs', 'verify', '543210', 'a17', 'a5', 'r17', 'r5', 'v17', 'v5'),
    judge(log) {
      const all = rows(log, /^(\w+)\s+(one gate|slow|4 instr\/s|1\/100|1\/10|real)\s+fps ([\d.]+) \| worst px ([\d.]+)\/s.*?px>3\/s \d+ \(([\d.]+)%\) \| 341x256 ([\d.]+)%/gm);
      // WCAG 2.3.1 allows more than three flashes a second only in less than a quarter of a 341 x 256 box.
      return { ok: all.length === 36, missed: all.filter((r) => +r[6] >= 25).map((r) => `${r[1]} at ${r[2]}: ${r[6]}% of a 341x256 box flashes more than three times a second (limit 25)`),
        say: `${all.length} of 36 views and speeds; most of a 341x256 box over three flashes a second ${max(all.map((r) => +r[6]))}%; fewest pictures a second ${all.length ? Math.min(...all.map((r) => +r[3])) : NaN}` };
    } },
  // ── work of a frame, in ms. "raster" waits for the painted picture: an upper bound ──────────────
  { name: 'work-page', sets: ['browser'], soft: true, limit: 600, env: page, cmd: node('test/verify/work.mjs'),
    judge: (log) => {
      const all = rows(log, /^\w+  (\S+)\s+(.+?)\s{2,}(script|with raster)\s+(\d+) frames  median [\d.]+  p95 ([\d.]+)  worst ([\d.]+)/gm), bad = all.filter((r) => +r[5] > BUDGET || +r[6] > BLOCK);
      return { ok: clean(log) && all.length >= 6 && !/FAIL {2}(?!.*8 ms at p95)/.test(log), missed: bad.map((r) => `${r[1]} ${r[2]} ${r[3]}: p95 ${r[5]}, worst ${r[6]} ms`), say: `p95 up to ${max(all.map((r) => +r[5]))} ms, worst ${max(all.map((r) => +r[6]))} (opening, zoom to a transistor, tour)` };
    } },
  { name: 'work-scene', sets: ['browser'], limit: 420, env: page, cmd: node('test/render/scene-bench.mjs'),
    judge(log) {
      const all = rows(log, /^(.+?)\s+draw (\{.*?\})\s+flush (\{.*?\})/gm).map((r) => ({ name: r[1], draw: JSON.parse(r[2]), flush: JSON.parse(r[3]) }));
      return { ok: clean(log) && all.length > 10,
        missed: [...all.filter((r) => r.draw.p95 > BUDGET).map((r) => `${r.name}: script p95 ${r.draw.p95} ms`), ...all.filter((r) => r.flush.p95 > BUDGET).map((r) => `${r.name}: with raster p95 ${r.flush.p95} ms`),
          ...all.filter((r) => Math.max(r.draw.max, r.flush.max) > BLOCK).map((r) => `${r.name}: worst ${Math.max(r.draw.max, r.flush.max)} ms`)],
        say: `${all.length} zoom bands; script p95 up to ${max(all.map((r) => r.draw.p95))} ms, worst ${max(all.map((r) => r.draw.max))}; with raster p95 up to ${max(all.map((r) => r.flush.p95))} ms, worst ${max(all.map((r) => r.flush.max))}` };
    } },
  { name: 'work-pan', sets: ['browser'], soft: true, limit: 900, env: page, cmd: node('test/render/scene-pan.mjs'),
    // Its exit code is 1 when a path is over budget: that is a missed budget here, not a failed check.
    judge(log) {
      const all = rows(log, /^(desk|phone)\s+speed (\d)\s+(.+?)\s+frame median\s+[\d.]+\s+p95\s+([\d.]+)\s+worst\s+([\d.]+)\s+script p95\s+([\d.]+)/gm);
      return { ok: !/PAGE ERRORS/.test(log) && all.length > 20,
        missed: all.filter((r) => +r[4] > BUDGET || +r[5] > BLOCK).map((r) => `${r[1]} speed ${r[2]} ${r[3]}: with raster p95 ${r[4]}, worst ${r[5]} ms`),
        say: `${all.length} paths: script p95 up to ${max(all.map((r) => +r[6]))} ms; with raster p95 up to ${max(all.map((r) => +r[4]))} ms, worst ${max(all.map((r) => +r[5]))}` };
    } },
  // Nothing read back: the page as a visitor meets it. A missed budget there exits 1 and so counts as a failure.
  { name: 'work-moving', sets: ['browser'], limit: 420, env: page, cmd: node('test/verify/moving.mjs') },
  { name: 'work-zoom', sets: ['browser'], limit: 900, env: page, cmd: node('test/render/scene-zoom.mjs') },
  { name: 'work-transistors', sets: ['browser'], soft: true, limit: 300, env: page, cmd: node('test/render/cmos-bench.mjs'),
    judge(log) {
      const all = rows(log, /script p95 ([\d.]+)  with raster p95 ([\d.]+)/g), script = max(all.map((r) => +r[1])), full = max(all.map((r) => +r[2]));
      return { ok: clean(log) && all.length > 0, missed: [script > BUDGET && `script p95 ${script} ms`, full > BUDGET && `with raster p95 ${full} ms`].filter(Boolean), say: `1920x1080 at 2x: script p95 up to ${script} ms, with raster ${full} ms` };
    } },
  { name: 'work-cmos', sets: ['browser'], limit: 240, env: page, cmd: node('test/render/cmos-frames.mjs') },
  { name: 'work-panel', sets: ['browser'], limit: 240, env: page, cmd: node('test/panels/cost.browser.mjs'),
    judge(log) {
      const all = rows(log, /^(.+?): (?:frame work )?(\{.*?\})/gm).map((r) => ({ name: r[1], ...JSON.parse(r[2]) }));
      return { ok: clean(log) && all.length >= 8, missed: all.filter((r) => r.p95 > BUDGET || r.max > BLOCK).map((r) => `${r.name}: p95 ${r.p95}, worst ${r.max} ms`), say: `panel update p95 up to ${max(all.filter((r) => !/^(real time|a tenth), /.test(r.name)).map((r) => r.p95))} ms; frame p95 with the panel open ${max(all.filter((r) => /^(real time|a tenth), (?!panel closed)/.test(r.name)).map((r) => r.p95))} ms` };
    } },
  { name: 'work-look', sets: ['browser'], limit: 180, env: page, cmd: node('test/panels/look-cost.browser.mjs') },
  { name: 'work-tour-calls', sets: ['browser'], limit: 180, env: page, cmd: node('test/tour/timing.mjs', 'calls'),
    judge(log) {
      const all = rows(log, /^\s*(.+?): longest task ([\d.]+) ms, at stop (\d+)/gm), worst = max(all.map((r) => +r[2])), pages = all.filter((r) => r[1] === 'Start').length;
      return { ok: clean(log) && pages >= 2 && all.length >= pages * 6, missed: worst > BLOCK ? [`one call blocks for ${worst} ms`] : [], say: `longest single call of the tour ${worst} ms (${pages} fresh pages, ${all.length} ways of moving)` };
    } },
  { name: 'work-tour-frames', sets: ['browser'], limit: 240, env: page, cmd: node('test/tour/timing.mjs', 'frames'),
    judge(log) {
      const all = last(log, /all: (\d+) frames, median ([\d.]+), p95 ([\d.]+) ms, worst ([\d.]+)/g), stops = rows(log, /stop (\d+): \d+ frames, p95 ([\d.]+) ms, worst ([\d.]+)/g);
      return { ok: stops.length >= 10 && !!all, missed: stops.filter((s) => +s[2] > BUDGET || +s[3] > BLOCK).map((s) => `stop ${s[1]}: p95 ${s[2]}, worst ${s[3]} ms`), say: all ? `${all[1]} frames of the tour: script p95 ${all[3]} ms, worst ${all[4]} ms` : 'no result' };
    } },
  { name: 'work-visit', sets: ['browser'], soft: true, limit: 420, env: page, cmd: node(...AS_IS, 'test/perf.mjs'),
    // Its own exit code speaks of 16.7 ms and of frame intervals, which this WebKit misses on a blank page.
    judge(log) {
      const sizes = rows(log, /^(\d+x\d+) at [\s\S]*?script per frame median [\d.]+  p95 ([\d.]+)  worst ([\d.]+)[\s\S]*?script \+ raster\s+median [\d.]+  p95 ([\d.]+)  worst ([\d.]+)[\s\S]*?tasks over 50 ms: (\d+)/gm);
      const ready = rows(log, /startup (\d+x\d+)[\s\S]*?ready for a key\s+median ([\d.]+)  p95 [\d.]+  worst ([\d.]+)/g);
      return { ok: !/PAGE ERRORS/.test(log) && sizes.length === 3 && ready.length === 2,
        missed: [...sizes.filter((s) => +s[2] > BUDGET).map((s) => `${s[1]}: script p95 ${s[2]} ms`), ...sizes.filter((s) => +s[4] > BUDGET).map((s) => `${s[1]}: with raster p95 ${s[4]} ms`),
          ...sizes.filter((s) => +s[6] > 0).map((s) => `${s[1]}: ${s[6]} tasks over 50 ms`), ...ready.filter((r) => +r[3] > 1000).map((r) => `ready at ${r[1]}: worst ${r[3]} ms (target 1000)`)],
        say: sizes.map((s) => `${s[1]} script ${s[2]}, raster ${s[4]}`).join('; ') + ' (p95 ms); ready ' + ready.map((r) => `${r[2]}/${r[3]}`).join(', ') + ' ms (median/worst)' };
    } },
  // ── the verification team's suite: pictures, first run, frames, keyboard, contrast, tour claims ─
  // Always WebKit: the owner has not said that Chrome may be started.
  { name: 'page-suite', sets: ['browser'], soft: true, limit: 3600, env: { PAK_ENGINE: 'webkit' }, cmd: node('tools/verify/run-all.mjs', PAGE, DIR + '/suite'), judge: suite },
];

function reader(log, code) {
  const what = [...new Set(rows(log, /^FAIL  (.{1,110})/gm).map((r) => r[1].replace(/: [{\[].*/, '')))], end = last(log, /^reader\S*: (\d+) checks, (\d+) failures/gm);
  return { ok: code === 0 && !!end, say: end ? `${end[1]} checks, ${end[2]} failures${what.length ? ': ' + what.join('; ') : ''}` : 'did not finish' };
}

function shell(log) {
  const pass = last(log, /(?:ℹ|#) pass (\d+)/g)?.[1], fail = last(log, /(?:ℹ|#) fail (\d+)/g)?.[1], cancelled = last(log, /(?:ℹ|#) cancelled (\d+)/g)?.[1];
  const names = [...new Set(rows(log, /^\s*(?:✖|not ok \d+ -) (.+?)(?: \([\d.]+m?s\))?$/gm).map((r) => r[1]).filter((n) => !/^(motion|shell|without a browser|failing tests:)/.test(n)))];
  return { ok: +pass > 0 && fail === '0' && cancelled === '0', say: `${pass} pass, ${fail} fail, ${cancelled} cancelled${names.length ? ': ' + names.join('; ') : ''}` };
}

/** The suite's own verdict.json decides; a budget is told apart from a failed check, and "unavailable" is a failed one. */
function suite(log, code) {
  const read = (...at) => { try { return JSON.parse(readFileSync(join(DIR, 'suite', ...at), 'utf8')); } catch { return null; } };
  const broken = [], missed = [], count = { claims: 0, runs: 0, contrast: 0, flash: 0 }, ready = [], verdict = read('verdict.json');
  if (!verdict) broken.push('no verdict.json');
  for (const check of verdict?.checks || []) for (const f of check.failures) {
    const budget = ['Frame work and tasks', 'Cold desktop paint'].includes(check.name) ? /ms|task\(s\)/.test(f) : check.name === 'Flashing' && /% of reference/.test(f);
    (budget ? missed : broken).push(`${check.name}: ${f}`);
  }
  let p95 = 0, worst = 0, flash = 0;
  for (const motion of ['standard', 'reduced']) {
    for (const name of ['firstrun', 'frames', 'contrast', 'tour', 'flash']) if (!read(motion, name + '.json')) broken.push(`${motion}: no ${name}`);
    for (const r of read(motion, 'firstrun.json')?.runs || []) ready.push(Math.round(r.readyMs ?? NaN));
    for (const r of read(motion, 'frames.json')?.runs || []) { count.runs++; p95 = Math.max(p95, r.frameWork?.p95Ms ?? 0); worst = Math.max(worst, r.frameWork?.worstMs ?? 0); if (!r.frameWork?.samples) broken.push(`${motion} ${r.position} ${r.interaction}: no frame work`); }
    for (const p of read(motion, 'contrast.json')?.positions || []) count.contrast += p.readings.length;
    for (const r of read(motion, 'tour.json')?.runs || []) count.claims += (r.stops || []).reduce((n, s) => n + s.checks.length, 0);
    for (const r of read(motion, 'flash.json')?.runs || []) { count.flash++; flash = Math.max(flash, r.percentWindowOver3 ?? 0); }
  }
  // The report can say "unavailable" and still end well: that is a check that was not made.
  try {
    const lines = readFileSync(join(DIR, 'suite/REPORT.md'), 'utf8').split('\n').filter((l) => /unavailable|Unable to run|No tour proof hooks|do not cover/i.test(l));
    if (lines.length) broken.push(`REPORT.md says "unavailable" in ${lines.length} lines, first: ${lines[0].slice(0, 160)}`);
  } catch { broken.push('no REPORT.md'); }
  if (code !== 0 && !broken.length && !missed.length) broken.push(`exit ${code} without a reason`);
  return { ok: !broken.length, missed,
    say: `${broken.length ? `${broken.length} failures: ${broken.slice(0, 6).join('; ')}; ` : ''}${count.runs} interactions: script p95 up to ${p95} ms, worst ${worst}; ${count.contrast} contrast readings; ${count.claims} tour claims; ${count.flash} flash views, most ${flash.toFixed(1)}% of the reference window (limit 25); ready ${ready.join(' ')} ms` };
}

const all = (use, why, ...files) => files.map((file) => ({ file, use, why }));
export const FILES = [
  ...all('part of isa', '', 'test/isa.test.mjs', 'test/asm.test.mjs', 'test/emu.test.mjs', 'test/isa/directed.mjs', 'test/isa/assembler-oracle.mjs', 'test/isa/lockstep.mjs'),
  ...all('part of engine', '', 'test/engine/blocks.mjs', 'test/engine/carry-layout.mjs', 'test/engine/design-rules.mjs', 'test/engine/cosim.mjs', 'test/engine/geometry.mjs', 'test/engine/machine.mjs', 'test/engine/oracle-adapter.mjs', 'test/engine/rewind.mjs', 'test/engine/thread.mjs', 'test/engine/timing.mjs'),
  ...all('part of cosim', '', 'test/cosim/event-sim.mjs', 'test/cosim/fixtures.mjs', 'test/cosim/models.mjs', 'test/cosim/net-machine.mjs', 'test/cosim/pair.mjs', 'test/cosim/roms.mjs', 'test/cosim/timing.mjs'),
  ...all('part of programs', '', 'programs/test/oracle-adapter.mjs', 'programs/test/thread.mjs'),
  ...all('part of language', '', 'lang/test/directed.mjs', 'lang/test/editor-model.mjs', 'lang/test/random.mjs', 'lang/test/softview.mjs'),
  ...all('part of oracle', '', 'oracle/asm.mjs', 'oracle/compare.mjs', 'oracle/gen-random.mjs', 'oracle/rv32i-check.mjs', 'oracle/rv32i-ref.mjs', 'oracle/tests/checks.mjs', 'oracle/tests/cross-check.mjs', 'oracle/tests/directed.mjs'),
  ...all('part of tour', '', 'test/tour/kit.mjs'),
  ...all('part of page-flash-points', '', 'test/render/flash.mjs'),
  ...all('part of page-suite', '', 'tools/verify/a11y.mjs', 'tools/verify/browser-guard.mjs', 'tools/verify/load.mjs', 'tools/verify/camera-prototype.mjs', 'tools/verify/common.mjs', 'tools/verify/contrast.mjs', 'tools/verify/firstrun.mjs', 'tools/verify/frames.mjs', 'tools/verify/motion.mjs', 'tools/verify/sheet.mjs', 'tools/verify/shots.mjs', 'tools/verify/tour.mjs', 'tools/verify/engine.mjs', 'tools/verify/flash-count.mjs', 'tools/verify/flash.mjs', 'tools/verify/verdict.mjs', 'tools/verify/work.mjs'),
  ...all('tool', 'opens the browser for the others', 'test/browser.mjs', 'test/panels/engine.mjs', 'test/tour/engine.mjs', 'test/render/engine.mjs'),
  ...all('tool', 'finds a block by its name for the drawing tests', 'test/render/places.mjs'),
  ...all('tool', 'takes pictures, checks nothing', 'test/shots.mjs', 'test/lead/look.mjs', 'test/render/scene-look.mjs', 'test/render/cmos-views.mjs', 'test/render/scene-strip.mjs', 'test/render/cmos-real.sh', 'test/render/cmos-sheet.mjs'),
  ...all('tool', 'puts pictures of two builds side by side; needs a build to compare with', 'test/render/scene-band.mjs', 'test/render/scene-opening.mjs', 'test/render/scene-position.mjs'),
  ...all('tool', 'measures how a stranger gets from a fresh page to a first word; prints, judges nothing', 'test/panels/stranger.browser.mjs'),
  ...all('tool', 'leaves the page running for a long time; its own command, not in ./verify.sh', 'tools/verify/soak.mjs', 'tools/verify/soak-report.mjs'),
  ...all('tool', 'keeps the measuring scripts from writing over a page', 'test/render/out.mjs'),
  ...all('tool', 'compares the pictures of two builds; needs a build to compare with', 'test/render/scene-exact.mjs'),
  ...all('tool', 'compares two result folders of the verification suite', 'tools/verify/compare.mjs'),
  ...all('part of page-flash-pixels', '', 'tools/verify/flash-pixels.mjs', 'tools/verify/flash-pixels-page.mjs', 'tools/verify/flash-pixels-count.mjs'),
  ...all('tool', 'the scene builder\'s next version of flash.mjs, not in use yet', 'test/render/flash-next.mjs'),
  ...all('tool', 'a short way to run shell.test.mjs on a private build', 'test/run-shell.sh'),
  ...all('tool', 'of verify.sh', 'test/verify/plan.mjs', 'test/verify/run.mjs', 'test/verify/as-is.mjs', 'test/verify/chrome.mjs', 'test/verify/both.mjs', 'test/verify/round.sh', 'test/verify/after.sh', 'test/verify/kit.mjs'),
  ...all('tool', 'the lead\'s gate; runs tests that are rows here, then replaces index.html', 'test/lead/gate.sh'),
  ...all('tool', 'the lead\'s gate, fast: the rows of gate.sh side by side, a failed one again alone, a passed one remembered', 'test/lead/gate-fast.mjs'),
  ...all('tool', 'lets a long test run as several processes that share its cases', 'test/shard.mjs'),
  ...all('tool', 'takes the pictures of shots/final', 'test/verify/pictures.mjs'),
];
// Where tests are looked for, and the test folders that are left out, with the reason.
export const FOLDERS = ['test', 'programs/test', 'lang/test', 'oracle', 'tools/verify'];
export const LEFT_OUT = [
  ['proto/camera/test, proto/render/test, proto/cmos/test', 'test the prototypes src/ was made from, not what is in the page'],
  ['stage/engine/test', 'tests an engine that is not installed in src/'],
];
