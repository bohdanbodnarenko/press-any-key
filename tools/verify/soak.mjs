import { createHash } from 'node:crypto';
import { appendFile, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { desktop, goTo, inspectHooks, open, readState, standalone, webkitSessions, withPage, writeJson } from './common.mjs';
import { hostLoad } from './load.mjs';
import { summarizeSoak, writeSoakReports } from './soak-report.mjs';

const full = { idle: 600_000, typing: 300_000, wandering: 300_000, away: 90_000, interval: 30_000, window: 3_000, keys: 600, rounds: 30 };
const smoke = { idle: 6_000, typing: 8_000, wandering: 7_000, away: 5_000, interval: 3_000, window: 1_000, keys: 16, rounds: 1 };
const phrase = [...'lantern0123 makes4567 a circuit89'].map(key => key === ' ' ? 'Space' : key).concat('Enter','q','Backspace','Enter');
const panelNames = ['programs', 'source', 'fields', 'cycles', 'editor'];
const paperNames = ['Text version of the tour', 'Keys and gestures', 'What is simulated and what is not'];

function bounded(work, milliseconds, label) {
  let timer;
  return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} did not answer within ${milliseconds} ms`)), milliseconds); })])
    .finally(() => clearTimeout(timer));
}

async function waitForHost() {
  let load = hostLoad();
  if (load >= 8) console.log(`Soak waiting for host load below 8 (currently ${load}).`);
  while (load >= 8) {
    await sleep(5_000);
    load = hostLoad();
  }
  return load;
}

async function webkitHeap(target, includeClasses = false) {
  const { snapshotData } = await target.send('Heap.snapshot');
  const { version, type, nodes, nodeClassNames } = JSON.parse(snapshotData);
  // This is the same total Web Inspector reports for JavaScriptCore heap snapshots.
  if (![1, 2, 3].includes(version) || (type && !['Inspector', 'GCDebugging'].includes(type))) throw new Error('Unrecognized WebKit heap snapshot format');
  const fields = type === 'GCDebugging' ? 7 : 4;
  if (!Array.isArray(nodes) || !nodes.length || nodes.length % fields) throw new Error('Invalid WebKit heap snapshot node table');
  let heapBytes = 0;
  const classes = new Map();
  for (let i = 0; i < nodes.length; i += fields) {
    const size = nodes[i + 1];
    if (!Number.isFinite(size) || size < 0) throw new Error('Invalid WebKit heap snapshot node size');
    heapBytes += size;
    if (includeClasses) {
      const name = nodeClassNames[nodes[i + 2]];
      const group = classes.get(name) ?? { name, count: 0, selfBytes: 0 };
      group.count++;
      group.selfBytes += size;
      classes.set(name, group);
    }
  }
  return { heapBytes, classes };
}

async function memoryFor(page, context, engine) {
  if (engine === 'chrome') {
    const session = await context.newCDPSession(page);
    return {
      source: 'CDP Runtime.getHeapUsage.usedSize after HeapProfiler.collectGarbage', session,
      async measure() {
        await session.send('HeapProfiler.collectGarbage');
        return { heapBytes: (await session.send('Runtime.getHeapUsage')).usedSize, forcedGC: true };
      }
    };
  }
  let target = webkitSessions(page).target;
  let initialNote;
  let snapshotNote;
  try { await target.send('Heap.enable'); }
  catch (error) { target = null; initialNote = error.message; }
  return {
    source: 'Web Inspector total JavaScriptCore heap snapshot node bytes after Heap.gc, where supported', session: null,
    async sampleClasses() {
      if (!target || snapshotNote) return null;
      await target.send('Heap.gc');
      return (await webkitHeap(target, true)).classes;
    },
    async measure() {
      if (!target) return { heapBytes: null, forcedGC: false, memoryNote: initialNote };
      try {
        await target.send('Heap.gc');
      } catch (error) {
        target = null;
        return { heapBytes: null, forcedGC: false, memoryNote: error.message };
      }
      if (snapshotNote) return { heapBytes: null, forcedGC: true, memoryNote: snapshotNote };
      const began = performance.now();
      try {
        const { heapBytes } = await bounded(webkitHeap(target), 2_500, 'WebKit heap snapshot');
        return { heapBytes, forcedGC: true, snapshotMs: performance.now() - began };
      } catch (error) {
        snapshotNote = error.message;
        return { heapBytes: null, forcedGC: true, memoryNote: snapshotNote };
      }
    }
  };
}

function sceneMetrics(page) {
  return page.evaluate(() => ({
    elements: document.getElementsByTagName('*').length,
    canvases: Array.from(document.querySelectorAll('canvas'), canvas => ({ id: canvas.id, width: canvas.width, height: canvas.height })),
    visibility: document.visibilityState,
    scene: globalThis.pressAnyKeyVerify?.readState?.() ?? null
  }));
}

async function takeSample(page, memory, phase, windowMs, elapsed, hidden = false) {
  const host = hostLoad();
  const timeout = hidden ? 1_500 : 12_000;
  try {
    const heap = await bounded(memory.measure(), timeout, `${phase} GC`);
    const before = await bounded(sceneMetrics(page), timeout, `${phase} DOM and state`);
    await bounded(page.evaluate(() => {
      const hooks = globalThis.pressAnyKeyVerify;
      hooks?.takeFrameWork?.();
      // The host controls the sampling deadline even if a hidden tab stops producing frames.
      const frames = [];
      const pulse = { frames, token: 0 };
      function stamp(time) {
        frames.push(time);
        pulse.token = requestAnimationFrame(stamp);
      }
      pulse.token = requestAnimationFrame(stamp);
      globalThis.__pakSoakPulse = pulse;
    }), timeout, `${phase} first frame probe`);
    await sleep(windowMs);
    const data = await bounded(page.evaluate(() => {
      const pulse = globalThis.__pakSoakPulse;
      cancelAnimationFrame(pulse.token);
      delete globalThis.__pakSoakPulse;
      const intervals = pulse.frames.slice(1).map((time, i) => time - pulse.frames[i]);
      return { intervals, work: globalThis.pressAnyKeyVerify?.takeFrameWork?.() ?? [] };
    }), timeout, `${phase} last frame probe`);
    if (!hidden && before.visibility === 'visible' && data.intervals.length === 0) throw new Error(`${phase} produced no frames during a ${windowMs} ms sample`);
    return { phase, elapsed, hostLoad: host, hostLoadAfter: hostLoad(), ...heap, ...before, ...data };
  } catch (error) {
    if (!hidden) throw error;
    return { phase, elapsed, hostLoad: host, note: error.message };
  }
}

async function hardwareScreen(page, target) {
  return page.evaluate(target => {
    const runtime = globalThis.pressAnyKeyApp?.runtime;
    if (!runtime) return { available: false };
    const text = runtime.screenText?.() ?? null;
    const at = runtime.program?.labels?.font ?? runtime.program?.labels?.letters;
    const gateMode = runtime.mode !== 'fast';
    const memory = gateMode ? runtime.gm?.machine?.vram : runtime.emu?.vram;
    if (!Number.isInteger(at) || !memory || !runtime.mem) return { available: typeof text === 'string', text, source: 'screen text hook', matches: text?.split(target).length - 1 };
    const offset = at + (target.charCodeAt(0) - 32) * 8;
    const glyph = Array.from(runtime.mem.subarray(offset, offset + 8));
    const value = runtime.getVal();
    const byteAt = i => gateMode ? memory[i].reduce((sum, net, bit) => sum | (value[net] << bit), 0) : memory[i];
    const cells = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) {
      const rows = glyph.map((_byte, row) => byteAt((y * 8 + row) * 16 + x));
      if (rows.every((byte, row) => byte === glyph[row])) cells.push([x, y]);
    }
    return { available: glyph.some(Boolean), text, matches: cells.length, cells, source: gateMode ? 'live VRAM latch nets' : 'live emulated VRAM bytes' };
  }, target);
}

async function typing(page, settings, result) {
  const began = performance.now();
  const spacing = settings.typing / settings.keys;
  const intervals = [];
  let previous = null;
  let before;
  result.typing = { sent: 0 };
  await page.locator('canvas[data-verify-surface], #scene, canvas').first().focus();
  for (let i = 0; i < settings.keys; i++) {
    await sleep(Math.max(0, began + i * spacing - performance.now()));
    const time = performance.now();
    if (previous !== null) intervals.push(time - previous);
    previous = time;
    const last = i === settings.keys - 1;
    if (last) before = await bounded(hardwareScreen(page, 'Z'), 5_000, 'screen before final key');
    const key = settings === smoke ? phrase[Math.floor(i * phrase.length / (settings.keys - 1))] : phrase[i % phrase.length];
    await bounded(page.keyboard.press(last ? 'Z' : key, { delay: 45 }), 6_000, `keypress ${i + 1}`);
    result.typing.sent++;
  }
  await sleep(Math.max(0, began + settings.typing - performance.now()));
  let after;
  let passed = false;
  const limit = performance.now() + 4_000;
  do {
    after = await bounded(hardwareScreen(page, 'Z'), 5_000, 'screen after final key');
    passed = Boolean(before?.available && after?.available && (after.matches > before.matches ||
      (after.cells && after.cells.some(cell => !before.cells?.some(old => old[0] === cell[0] && old[1] === cell[1])))));
    if (!passed) await sleep(100);
  } while (!passed && performance.now() < limit);
  Object.assign(result.typing, { target: 'Z', before, after, passed, intervals });
  if (!passed) result.failures.push('After the typing phase, the final trusted Z did not produce a new glyph in the observed screen.');
}

async function visibleTour(page) {
  await page.keyboard.press('A', { delay: 65 });
  await page.waitForFunction(() => Boolean(globalThis.pressAnyKeyApp?.runtime?.keySnapshot), null, { timeout: 4_000 });
  const names = await page.evaluate(() => {
    const tour = globalThis.pressAnyKeyApp?.tour;
    if (!tour?.stops?.length) return [];
    if (tour.active) tour.exit();
    tour.start();
    return tour.stops.map(stop => stop.id);
  });
  if (!names.length) return [];
  const visited = [];
  for (let i = 0; i < names.length; i++) {
    const deadline = performance.now() + 7_000;
    while (true) {
      const check = await page.evaluate(() => {
        const { tour, app } = globalThis.pressAnyKeyApp;
        return { active: tour.active, index: tour.index, busy: tour.busy, moving: app.camera.moving };
      });
      if (!check.active) throw new Error(`Tour closed early at ${names[i]}`);
      if (check.index === i && !check.busy && !check.moving) break;
      if (performance.now() >= deadline) throw new Error(`Tour did not reach ${names[i]}`);
      if (check.busy || check.index < i) await page.evaluate(target => {
        const { tour } = globalThis.pressAnyKeyApp;
        if (tour.active && (tour.busy || tour.index < target)) tour.next();
      }, i);
      await sleep(125);
    }
    visited.push(names[i]);
  }
  return visited;
}

async function papers(page) {
  const menu = page.locator('.corner button[aria-haspopup="menu"]').last();
  const visited = [];
  for (const name of paperNames) {
    if (!await menu.isVisible()) break;
    await menu.click({ timeout: 3_000 });
    const item = page.getByRole('menuitem', { name, exact: true });
    if (!await item.isVisible()) { await page.keyboard.press('Escape'); continue; }
    await item.click({ timeout: 3_000 });
    if (await page.locator('dialog[open]').count()) {
      visited.push(name);
      await page.keyboard.press('Escape');
    }
  }
  return visited;
}

async function timeMenus(page) {
  const visited = [];
  for (const [name, selector] of [['speed menu', '.bar .pick.speed'], ['step-unit menu', '.bar .pick.unit']]) {
    const button = page.locator(selector);
    if (!await button.isVisible()) continue;
    await button.click({ timeout: 3_000 });
    if (await button.getAttribute('aria-expanded') === 'true') visited.push(name);
    await page.keyboard.press('Escape');
  }
  return visited;
}

async function panels(page) {
  return page.evaluate(async names => {
    const { panels, app, scene } = globalThis.pressAnyKeyApp ?? {};
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const visited = [];
    if (panels) for (const name of names) {
      panels.show(name);
      await frame();
      await wait(115);
      if (panels.visible) visited.push(name);
      panels.hide();
      await frame();
    }
    if (app && scene) {
      const { x, y, s } = app.camera;
      const picked = scene.pick(x, y, s);
      if (picked) {
        app.select(picked);
        await wait(230);
        await frame();
        if (document.querySelector('aside.part:not([hidden])')) visited.push('part inspector');
        app.select(null);
      }
    }
    return visited;
  }, panelNames);
}

async function dive(page, result) {
  const started = await page.evaluate(() => Boolean(globalThis.pressAnyKeyApp?.tour?.dive?.()));
  if (!started) return false;
  await page.waitForFunction(() => ['rest', 'there'].includes(globalThis.pressAnyKeyApp?.tour?.diving), null, { timeout: 15_000 });
  await page.evaluate(() => globalThis.pressAnyKeyApp.tour.surface());
  await page.waitForFunction(() => !globalThis.pressAnyKeyApp?.tour?.diving && !globalThis.pressAnyKeyApp?.app?.camera?.moving, null, { timeout: 15_000 });
  result.wandering.diveReached = true;
  return true;
}

async function wandering(page, ids, settings, result, began) {
  const report = (result.wandering = { rounds: 0, tourPasses: 0, tours: [], visitedPanels: [], diveReached: false, visitedPositions: ids });
  const seen = new Set();
  for (let i = 0; i < settings.rounds; i++) {
    if (i === Math.floor(settings.rounds / 3) || i === Math.floor(2 * settings.rounds / 3)) {
      await page.locator('#scene').focus().catch(() => {});
      const stops = await visibleTour(page);
      report.tours.push(stops);
      if (stops.length) {
        report.tourPasses++;
        if (!report.diveReached) {
          try { await dive(page, result); }
          catch (error) { result.warnings.push(`Dive did not complete: ${error.message}`); }
        }
      }
      await page.evaluate(() => globalThis.pressAnyKeyApp?.tour?.exit?.());
    }
    for (const id of ids) await bounded(goTo(page, id, true), 10_000, `round ${i + 1} ${id}`);
    for (const name of await bounded(panels(page), 12_000, 'opening and closing program and part panels')) seen.add(name);
    for (const name of await papers(page)) seen.add(name);
    for (const name of await timeMenus(page)) seen.add(name);
    report.rounds++;
    report.visitedPanels = [...seen];
    const row = await bounded(sceneMetrics(page), 5_000, 'closed-panel DOM');
    result.closedRounds.push({ elapsed: performance.now() - began, ...row });
    await sleep(Math.max(0, began + (i + 1) * settings.wandering / settings.rounds - performance.now()));
  }
  const expectedTours = settings.rounds === 1 ? 1 : 2;
  if (report.tourPasses !== expectedTours) result.failures.push(`Completed ${report.tourPasses} of ${expectedTours} full guided tours.`);
  const missing = [...panelNames, ...paperNames, 'part inspector', 'speed menu'].filter(name => !seen.has(name));
  if (missing.length) result.warnings.push(`Could not confirm these panels opened: ${missing.join(', ')}.`);
  const supportsDive = await page.evaluate(() => typeof globalThis.pressAnyKeyApp?.tour?.dive === 'function');
  if (supportsDive && !report.diveReached) result.warnings.push('The tour exposes a dive, but a complete dive and return was not observed.');
}

async function installResumeProbe(page) {
  await page.evaluate(() => {
    const values = [];
    let pending = false;
    let armed = false;
    const capture = { values, source: null, at: null, events: [] };
    function begin(source) {
      if (pending || !armed) return;
      pending = true;
      capture.source = source;
      capture.at = performance.now();
      function frame(time) {
        values.push({ time, cycle: globalThis.pressAnyKeyVerify?.readState?.()?.cycle ?? null });
        if (time - capture.at < 3_100) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }
    document.addEventListener('visibilitychange', () => {
      capture.events.push({ name: 'visibilitychange', hidden: document.hidden, at: performance.now() });
      if (document.hidden) armed = true;
      else begin('visibilitychange');
    });
    document.addEventListener('freeze', () => {
      capture.events.push({ name: 'freeze', hidden: document.hidden, at: performance.now() });
      armed = true;
    });
    document.addEventListener('resume', () => {
      capture.events.push({ name: 'resume', hidden: document.hidden, at: performance.now() });
      begin('lifecycle resume');
    });
    globalThis.__pakResume = { capture, afterBringToFront() { armed = true; begin('foreground probe'); } };
  });
}

async function away(page, context, memory, settings, result, appendSample, elapsed) {
  await goTo(page, 'machine', true);
  await page.evaluate(() => globalThis.pressAnyKeyApp?.runtime?.transport?.play());
  const visibleStart = await readState(page);
  const visibleAt = performance.now();
  await sleep(1_000);
  const before = await readState(page);
  const visibleRate = (before?.cycle - visibleStart?.cycle) / ((performance.now() - visibleAt) / 1000);
  await installResumeProbe(page);
  const other = await context.newPage();
  if (memory.session) await memory.session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await bounded(other.bringToFront(), 3_000, 'showing the alternate tab');
  await sleep(180);
  const background = await page.evaluate(() => ({ hidden: document.hidden, focused: document.hasFocus() }));
  const { hidden } = background;
  let freezeRequested = false;
  let freezeObserved = false;
  let method = hidden ? 'background tab with document.hidden=true' : 'a second foreground tab; the test page still reported visible';
  if (!hidden && memory.session) {
    await memory.session.send('Page.setWebLifecycleState', { state: 'frozen' });
    freezeRequested = true;
    // Confirm whether the headless renderer honors the lifecycle command before withholding sampling.
    const probe = await bounded(page.evaluate(() => ({
      hidden: document.hidden, events: globalThis.__pakResume.capture.events
    })), 1_000, 'testing the renderer while frozen').catch(() => null);
    freezeObserved = !probe || probe.hidden || probe.events.some(event => event.name === 'freeze');
    method = freezeObserved ? 'an observed CDP frozen lifecycle' : 'a second foreground tab followed by a CDP freeze request; headless Chrome still reported visible and answered';
  }
  const began = performance.now();
  let lastAway = null;
  try {
    for (let time = settings.interval; time <= settings.away; time += settings.interval) {
      await sleep(Math.max(0, began + time - performance.now()));
      const row = freezeObserved
        ? { phase: 'away', elapsed: elapsed(), hostLoad: hostLoad(), note: 'Renderer deliberately frozen. Live measures unavailable.' }
        : await takeSample(page, memory, 'away', Math.min(settings.window, Math.max(0, settings.away - time)), elapsed(), true);
      if (row.scene) lastAway = row.scene;
      await appendSample(row);
    }
    await sleep(Math.max(0, began + settings.away - performance.now()));
  } finally {
    if (freezeRequested) await bounded(memory.session.send('Page.setWebLifecycleState', { state: 'active' }), 3_000, 'unfreezing the test page');
    for (const [label, work] of [['closing the alternate tab', () => other.close()], ['showing the test page', () => page.bringToFront()]]) {
      try { await bounded(work(), 3_000, label); }
      catch (error) { result.warnings.push(error.message); }
    }
  }
  const returned = performance.now();
  await bounded(page.evaluate(() => globalThis.__pakResume.afterBringToFront()), 5_000, 'starting the resume probe');
  await sleep(3_250);
  const pulse = await bounded(page.evaluate(() => globalThis.__pakResume.capture), 5_000, 'reading the resume probe');
  const after = await readState(page);
  const first = pulse.values[0];
  const withinSecond = first && pulse.values.filter(value => value.time <= first.time + 1000).at(-1);
  const awayCycles = Number.isFinite(before?.cycle) ? (lastAway?.cycle ?? first?.cycle ?? after?.cycle) - before.cycle : null;
  const burstCycles = withinSecond && first ? withinSecond.cycle - first.cycle : null;
  const prior = result.samples.filter(row => row.phase === 'wandering').flatMap(row => row.intervals ?? []).sort((a, b) => a - b);
  const cutoff = Math.max(25, 1.2 * (prior[Math.ceil(prior.length * .95) - 1] ?? 0));
  const intervals = pulse.values.slice(1).map((value, i) => value.time - pulse.values[i].time);
  const index = intervals.findIndex((_value, i) => intervals.slice(i, i + 5).length === 5 && intervals.slice(i, i + 5).every(delta => delta <= cutoff));
  let behavior = 'Cycle evidence unavailable';
  if (Number.isFinite(awayCycles) && Number.isFinite(visibleRate)) {
    const span = (returned - began) / 1000;
    if (awayCycles > Math.max(1, visibleRate * span * .5)) behavior = 'Machine kept running during the away interval';
    else if (awayCycles > Math.max(1, visibleRate)) behavior = 'Machine advanced while away at a lower observed rate';
    else behavior = 'Machine was approximately stopped while away';
    if (visibleRate > 0 && burstCycles > 1.5 * visibleRate) behavior += ' and ran a catch-up burst on return';
  }
  if (!pulse.values.length) result.failures.push('No animation frames arrived after returning to the page.');
  if (!hidden && !freezeObserved) result.warnings.push(`${result.engineLabel} advanced while the test used a second tab. The headless browser did not confirm a hidden or frozen page.`);
  result.away = { method, behavior, background, freezeRequested, freezeObserved, seconds: (returned - began) / 1000, cyclesWhileAway: awayCycles, cyclesFirstSecond: burstCycles,
    visibleCyclesPerSecond: visibleRate, before, lastAway, after, pulse, smoothByFrame: index < 0 ? null : index + 6, smoothCutoffMs: cutoff };
  const resumed = await takeSample(page, memory, 'resumed', settings.window, elapsed());
  await appendSample(resumed);
}

async function heapSnapshotSummary(memory, out) {
  if (memory.sampleClasses) {
    const classes = await bounded(memory.sampleClasses(), 12_000, 'WebKit heap constructor summary');
    if (!classes) return null;
    await writeJson(out, 'heap-by-constructor', [...classes.values()].sort((a, b) => b.selfBytes - a.selfBytes).slice(0, 40));
    return 'heap-by-constructor.json';
  }
  if (!memory.session) return null;
  const parts = [];
  const onChunk = ({ chunk }) => parts.push(chunk);
  memory.session.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
  try {
    await memory.session.send('HeapProfiler.enable');
    await bounded(memory.session.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false }), 12_000, 'heap snapshot');
  } finally {
    memory.session.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
  }
  const heap = JSON.parse(parts.join(''));
  const { node_fields: fields } = heap.snapshot.meta;
  const rows = new Map();
  const nameAt = fields.indexOf('name');
  const sizeAt = fields.indexOf('self_size');
  for (let i = 0; i < heap.nodes.length; i += fields.length) {
    const name = heap.strings[heap.nodes[i + nameAt]];
    const row = rows.get(name) ?? { name, count: 0, selfBytes: 0 };
    row.count++;
    row.selfBytes += heap.nodes[i + sizeAt];
    rows.set(name, row);
  }
  const summary = [...rows.values()].sort((a,b) => b.selfBytes - a.selfBytes).slice(0, 40);
  await writeJson(out, 'heap-by-constructor', summary);
  return 'heap-by-constructor.json';
}

async function soak(options) {
  if (!options.file.includes('/tools/verify/results/') || options.file.endsWith('/press-any-key/index.html')) throw new Error('Supply a copy under tools/verify/results.');
  const settings = process.env.PAK_SOAK_SMOKE === '1' ? smoke : full;
  const data = await readFile(options.file);
  if (!/^\s*<!doctype html/i.test(data.subarray(0, 100).toString())) throw new Error('The soak input must be an HTML copy.');
  const source = await stat(options.file);
  const startLoad = await waitForHost();
  const result = {
    engine: options.engine, engineLabel: options.engine === 'chrome' ? 'Chrome' : 'WebKit', version: options.browser.version(),
    gpu: options.gpu, viewport: desktop, dpr: options.engine === 'chrome' ? 2 : 1, startLoad, settings,
    build: { file: options.file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), modified: source.mtime.toISOString() },
    samples: [], errors: [], failures: [], warnings: [], closedRounds: [], memorySource: 'Memory collection was unavailable'
  };
  const began = performance.now();
  const elapsed = () => performance.now() - began;
  const samplePath = join(options.out, 'samples.jsonl');
  const eventPath = join(options.out, 'events.jsonl');
  await Promise.all([writeFile(samplePath, ''), writeFile(eventPath, '')]);
  const write = (path, item) => appendFile(path, `${JSON.stringify(item)}\n`);
  const event = (kind, message, details = {}) => write(eventPath, { elapsed: elapsed(), kind, message, ...details });
  const append = async row => {
    result.samples.push(row);
    await write(samplePath, row);
    console.log(`${result.engineLabel} ${row.phase} ${Math.round(row.elapsed / 1000)} s · ${row.elements ?? '—'} elements · ${row.intervals?.length ?? 0} intervals`);
  };
  const save = () => writeJson(options.out, 'checkpoint', result);
  let phaseName = 'startup';
  try {
    await withPage({ ...options, scale: result.dpr, retryPageCrash: false }, desktop, async (page, context) => {
      const pageError = (kind, message) => {
        const entry = { elapsed: elapsed(), kind, phase: phaseName, message };
        result.errors.push(entry);
        void write(eventPath, entry);
      };
      page.on('pageerror', error => pageError('pageerror', error.message));
      page.on('console', message => { if (message.type() === 'error') pageError('console', message.text()); });
      page.on('crash', () => pageError('crash', 'Browser page process crashed'));
      await open(page, options.url, { captureLongTasks: false });
      const supported = await inspectHooks(page);
      if (supported.note) throw new Error(supported.note);
      const memory = await memoryFor(page, context, options.engine);
      result.memorySource = memory.source;
      result.openingBefore = await readState(page);
      result.openingSpeed = await page.evaluate(() => {
        const transport = globalThis.pressAnyKeyApp?.runtime?.transport;
        return transport?.speeds?.[transport.speedIndex]?.id ?? null;
      });
      if (result.openingBefore?.playing === false) {
        result.startedOpeningPlayback = await page.evaluate(() => {
          const transport = globalThis.pressAnyKeyApp?.runtime?.transport;
          if (typeof transport?.play !== 'function') return false;
          transport.play();
          return transport.playing;
        });
      }
      async function phase(name, duration, action) {
        phaseName = name;
        const start = performance.now();
        let stopped = false;
        const stop = new AbortController();
        await event('phase-start', name);
        try {
          const sampleLoop = (async () => {
            for (let i = 0; !stopped; i++) {
              const next = start + i * settings.interval;
              try { await sleep(Math.max(0, next - performance.now()), undefined, { signal: stop.signal }); }
              catch (error) { if (stopped) return; throw error; }
              if (stopped) break;
              await append(await takeSample(page, memory, name, settings.window, elapsed()));
            }
          })();
          const workload = Promise.resolve().then(() => action(start, duration)).finally(() => { stopped = true; stop.abort(); });
          await Promise.all([sampleLoop, workload]);
        } finally {
          stopped = true;
          stop.abort();
          await event('phase-end', name, { durationMs: performance.now() - start });
          await save();
        }
      }
      try {
        await phase('idle', settings.idle, (_start, duration) => sleep(duration));
        await phase('typing', settings.typing, () => typing(page, settings, result));
        await phase('wandering', settings.wandering, start => wandering(page, supported.ids, settings, result, start));
        phaseName = 'away';
        await event('phase-start', phaseName);
        await away(page, context, memory, settings, result, append, elapsed);
        await event('phase-end', phaseName);
      } catch (error) {
        result.failures.push(`${phaseName} · ${error.message}`);
        await event('stopped-answering', error.message, { phase: phaseName });
      }
      if (options.engine === 'webkit' && !result.samples.some(sample => Number.isFinite(sample.heapBytes))) {
        result.memorySource = 'WebKit did not expose a usable heap byte counter in this session';
      }
      if (summarizeSoak(result).failures.some(reason => /heap|elements|Canvas/i.test(reason))) {
        try { result.heapSnapshot = await heapSnapshotSummary(memory, options.out); }
        catch (error) { result.warnings.push(`Heap snapshot unavailable: ${error.message}`); }
      }
    });
  } catch (error) {
    result.failures.push(`${phaseName} · ${error.message}`);
    await event('stopped-answering', error.message, { phase: phaseName });
  }
  result.summary = summarizeSoak(result);
  await writeJson(options.out, 'soak', result);
  await writeSoakReports(options.out, result);
  return { path: join(options.out, 'REPORT.md'), summary: `${result.engineLabel} soak ${result.summary.status}`, incomplete: result.summary.status === 'FAIL' };
}

await standalone(import.meta.url, 'soak', soak, waitForHost);
