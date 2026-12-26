import { hostLoad, loadRow, waitForCalm } from './load.mjs';
import { goTo, inspectHooks, mobile, open, readState, standalone, viewports, webkitSessions, withPage, writeJson } from './common.mjs';

import { waitForFrameTimeline, webkitTimeline } from './work.mjs';

async function surface(page) {
  const rect = await page.evaluate(() => {
    const element = document.querySelector('[data-verify-surface], canvas') ?? document.body;
    const rect = element.getBoundingClientRect();
    return {
      left: Math.max(0, rect.left), top: Math.max(0, rect.top),
      right: Math.min(innerWidth, rect.right), bottom: Math.min(innerHeight, rect.bottom)
    };
  });
  const x = Math.round((rect.left + rect.right) / 2);
  const y = Math.round((rect.top + rect.bottom) / 2);
  const room = Math.floor(Math.min(rect.right - rect.left, rect.bottom - rect.top) / 2);
  if (room < 20) throw new Error('The gesture surface needs at least 40 visible CSS pixels on both axes');
  return { x, y, room };
}

const nextFrame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));

async function wheel(page, _proxy, { x, y }) {
  await page.mouse.move(x, y);
  for (let step = 0; step < 10; step++) {
    await page.mouse.wheel(0, -32);
    await nextFrame(page);
  }
}

async function pinch(page, touch, { x, y, room }) {
  const pointsAt = span => [{ x: x - span, y, id: 1 }, { x: x + span, y, id: 2 }];
  let points = pointsAt(Math.round(room / 5));
  await touch('touchStart', points);
  try {
    for (let step = 1; step <= 12; step++) {
      points = pointsAt(Math.round(room * (0.2 + step / 30)));
      await touch('touchMove', points);
      await nextFrame(page);
    }
  } finally {
    await touch('touchEnd', points);
    await nextFrame(page);
  }
}

async function drag(page, _proxy, { x, y, room }) {
  const distance = Math.min(room - 1, 140);
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    for (let step = 1; step <= 12; step++) {
      await page.mouse.move(x + distance * step / 12, y + distance * step / 24);
      await nextFrame(page);
    }
  } finally {
    await page.mouse.up();
  }
}

async function keyboard(page) {
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowDown', '+']) {
    await page.keyboard.press(key);
    await nextFrame(page);
  }
}

async function beginFrames(page, trackScale) {
  await page.evaluate(trackScale => new Promise(resolve => {
    const timestamps = [];
    const capture = { timestamps, stalls: [], raf: 0, trustedTouches: 0, touchEnds: 0, records: [] };
    globalThis.__pakFrames = capture;
    function collect(time) {
      if (trackScale && timestamps.length) {
        const gapMs = time - timestamps.at(-1);
        if (gapMs > 25) {
          const scale = globalThis.pressAnyKeyVerify?.readState?.()?.camera?.scale ?? null;
          capture.stalls.push({ frame: timestamps.length, time, gapMs, scale });
        }
      }
      timestamps.push(time);
      capture.raf = requestAnimationFrame(collect);
      resolve();
    }
    capture.touch = event => {
      if (event.isTrusted && event.touches.length === 2) capture.trustedTouches++;
      if (event.isTrusted && /end|cancel/.test(event.type)) capture.touchEnds++;
    };
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) addEventListener(type, capture.touch, true);
    if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
      capture.observer = new PerformanceObserver(list => capture.records.push(...list.getEntries()));
      capture.observer.observe({ type: 'longtask' });
    }
    capture.raf = requestAnimationFrame(collect);
  }), trackScale);
}

function endFrames(page) {
  return page.evaluate(() => {
    const capture = globalThis.__pakFrames;
    cancelAnimationFrame(capture.raf);
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) removeEventListener(type, capture.touch, true);
    const observed = capture.observer ? [...capture.records, ...capture.observer.takeRecords()] : null;
    capture.observer?.disconnect();
    delete globalThis.__pakFrames;
    return {
      timestamps: capture.timestamps, stalls: capture.stalls, trustedTouches: capture.trustedTouches, touchEnds: capture.touchEnds,
      observed: observed?.filter(entry => entry.duration > 50).map(({ duration, startTime, name }) => ({ durationMs: duration, startTime, type: name })) ?? null
    };
  });
}

function summarize(durations) {
  const sorted = [...durations].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    durations, samples: sorted.length, medianMs: sorted.length ? medianMs : null,
    p95Ms: sorted.at(Math.ceil(sorted.length * 0.95) - 1) ?? null, worstMs: sorted.at(-1) ?? null,
    over25: durations.filter(duration => duration > 25).length,
    over50: durations.filter(duration => duration > 50).length,
    gapsOver50Ms: durations.filter(duration => duration > 50)
  };
}

const intervals = timestamps => timestamps.slice(1).map((time, index) => time - timestamps[index]);

function takeFrameWork(page) {
  return page.evaluate(() => {
    const hooks = globalThis.pressAnyKeyVerify;
    if (typeof hooks?.takeFrameWork !== 'function') return null;
    const work = hooks.takeFrameWork();
    if (!Array.isArray(work) || work.some(value => !Number.isFinite(value) || value < 0)) {
      throw new Error('takeFrameWork() must drain an array of finite, nonnegative callback durations');
    }
    return work;
  });
}

async function measure(page, context, options, name, action) {
  const startLoad = hostLoad();
  const chrome = options.engine === 'chrome';
  const cdp = chrome && name === 'pinch' ? await context.newCDPSession(page) : null;
  const proxy = !chrome && name === 'pinch' ? webkitSessions(page).proxy : null;
  const touch = (type, points) => (cdp ?? proxy).send('Input.dispatchTouchEvent', {
    type, touchPoints: chrome && type === 'touchEnd' ? [] : points
  });
  const point = name === 'keyboard' ? null : await surface(page);
  const before = await readState(page);
  const timeline = options.timeline ? await webkitTimeline(page) : null;
  let instrumentation;
  let raw;
  let frameWork;
  let phase = 'starting frame sampling';
  try {
    await beginFrames(page, chrome);
    phase = 'clearing callback measurements';
    await takeFrameWork(page);
    phase = 'dispatching trusted input';
    await action(page, touch, point);
    phase = 'waiting for motion to settle';
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 450)));
    phase = 'collecting callback measurements';
    frameWork = await takeFrameWork(page);
    phase = 'collecting frame samples';
    raw = await endFrames(page);
  } catch (error) {
    throw new Error(`${phase}: ${error.message}`, { cause: error });
  } finally {
    instrumentation = await timeline?.stop();
    await cdp?.detach();
  }
  const after = await readState(page);
  const taskSource = raw.observed ? 'Long Tasks API' : instrumentation?.tasks ? 'WebKit timeline (instrumented work)' : 'unavailable';
  const cameraChanged = before?.camera && after?.camera
    ? ['x', 'y', 'scale'].some(key => Math.abs(before.camera[key] - after.camera[key]) > 1e-6)
    : null;
  return {
    interaction: name, ...summarize(intervals(raw.timestamps)), load: loadRow(startLoad),
    frameWork: frameWork ? summarize(frameWork) : null,
    tasksOver50Ms: raw.observed ?? instrumentation?.tasks ?? null, taskSource, inspectorNote: instrumentation?.note,
    ...(chrome ? { stalls: raw.stalls } : {}),
    cameraChanged, before, after,
    ...(name === 'pinch' ? { trustedTouches: raw.trustedTouches, touchEnds: raw.touchEnds } : {})
  };
}

export async function frames(options) {
  await waitForCalm();
  const retriesBefore = options.harnessRetries?.length ?? 0;
  const runs = [];
  const baselines = [];
  const errors = [];
  const notes = new Set();
  for (const viewport of viewports) {
    const interactions = viewport === mobile ? { pinch, keyboard } : { wheel, drag, keyboard };
    const runOffset = runs.length;
    const baselineOffset = baselines.length;
    await withPage(options, viewport, async (page, context, { attempt, timeline }) => {
      runs.length = runOffset;
      baselines.length = baselineOffset;
      const startLoad = hostLoad();
      const blank = await page.evaluate(() => new Promise(resolve => {
        const timestamps = [];
        function frame(now) {
          timestamps.push(now);
          if (now - timestamps[0] >= 550) resolve(timestamps);
          else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      }));
      baselines.push({ viewport, ...summarize(intervals(blank)), load: loadRow(startLoad) });
      await open(page, options.url);
      const { ids, note } = await inspectHooks(page);
      if (note) notes.add(note);
      const timelineWait = timeline ? await waitForFrameTimeline(page) : null;
      if (attempt) notes.add('A WebKit crash triggered one fresh-viewport retry with the interaction timeline off.');
      for (const position of ids) {
        for (const [name, action] of Object.entries(interactions)) {
          try {
            const camera = await goTo(page, position, !note);
            const result = await measure(page, context, { ...options, timeline }, name, action);
            if (result.frameWork === null) notes.add('No takeFrameWork() hook. Callback work is unmeasured.');
            else if (!result.frameWork.samples) notes.add('The callback timing hook returned no samples in at least one run.');
            runs.push({ position, viewport, timelineWait, attempt, camera, ...result });
          } catch (error) {
            throw new Error(`${viewport.width}×${viewport.height} ${position} ${name}: ${error.message}`, { cause: error });
          }
        }
      }
    }).catch(error => errors.push({ viewport, message: error.message }));
  }
  const harnessRetries = options.harnessRetries?.slice(retriesBefore) ?? [];
  const evidence = await writeJson(options.out, 'frames', { runs, baselines, errors, notes: [...notes], harnessRetries });
  return { ...evidence, incomplete: errors.length > 0 };
}

await standalone(import.meta.url, 'frames', frames);
