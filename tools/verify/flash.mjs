import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hostLoad, loadRow, waitForCalm } from './load.mjs';
import { desktop, goTo, inspectHooks, open, readState, standalone, waitCameraRest, withPage, writeJson } from './common.mjs';
import { countFlashes, durationMs } from './flash-count.mjs';
import { nextTourStop, tourStops, waitTourStop } from './tour.mjs';

async function playback(page, mode) {
  return page.evaluate(async mode => {
    const hook = globalThis.pressAnyKeyVerify?.flashPlayback;
    if (typeof hook === 'function') return hook(mode);
    const transport = globalThis.pressAnyKeyApp?.runtime?.transport;
    if (!transport?.speeds?.length || typeof transport.setSpeed !== 'function') return null;
    const index = mode === 'slowest' ? 0 : transport.speeds.findIndex(speed => speed.id === 'real');
    if (index < 0) return null;
    transport.setSpeed(index);
    transport.play();
    return { id: transport.speeds[index].id, playing: transport.playing };
  }, mode);
}

async function compositor(page, viewport) {
  // The in-process Playwright server forwards actual viewport screencasts in both engines.
  const stream = page._connection.toImpl(page)?.screencast;
  if (!stream) throw new Error('Playwright did not expose its composited frame stream');
  const frames = [];
  const client = {
    size: { width: 960, height: Math.round(960 * viewport.height / viewport.width) },
    quality: 96,
    onFrame: ({ buffer, frameSwapWallTime }) => {
      if (frames.length < 500 && frameSwapWallTime > (frames.at(-1)?.ts ?? -Infinity)) {
        frames.push({ buffer, ts: frameSwapWallTime });
      }
    }
  };
  await page.evaluate(() => {
    const pixel = document.createElement('div');
    pixel.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;z-index:2147483647;pointer-events:none;';
    document.body.append(pixel);
    let bright = false;
    let animation;
    const keepAlive = () => {
      pixel.style.background = (bright = !bright) ? '#0c0c0c' : '#000';
      animation = requestAnimationFrame(keepAlive);
    };
    keepAlive();
    globalThis.__pakFlashCleanup = () => { cancelAnimationFrame(animation); pixel.remove(); };
  });
  try {
    stream.addClient(client);
    await page.waitForTimeout(durationMs);
  } finally {
    stream.removeClient(client);
    await page.evaluate(() => { globalThis.__pakFlashCleanup?.(); delete globalThis.__pakFlashCleanup; });
  }
  return frames;
}

const rowKey = (kind, id, speed) => `${kind}:${id}:${speed}`;
const speeds = ['real', 'slowest'];
const selectedPlace = (selected, kind, id) => !selected || speeds.some(speed => selected.has(rowKey(kind, id, speed)));

async function runPlace(page, place, runs, options, selected) {
  for (const speed of ['real', 'slowest']) {
    const key = rowKey(place.kind, place.id, speed);
    if (selected && !selected.has(key)) continue;
    const play = await playback(page, speed);
    if (!play?.playing) {
      runs.push({ ...place, speed, playbackMissing: play == null, unavailable: play == null ? 'No playback controls for this speed were exposed.' : 'Playback did not start at the requested speed.' });
      continue;
    }
    await page.waitForTimeout(260);
    let captureRest = await waitCameraRest(page);
    let before = await readState(page);
    let playbackRestarted = false;
    if (before?.playing === false && captureRest?.atRest) {
      playbackRestarted = Boolean((await playback(page, speed))?.playing);
      if (playbackRestarted) {
        captureRest = await waitCameraRest(page);
        before = await readState(page);
      }
    }
    if (captureRest && !captureRest.atRest) {
      runs.push({ ...place, speed, captureRest, unavailable: 'The camera was still moving after the 3 s stability check.' });
      continue;
    }
    const startLoad = hostLoad();
    const captures = await compositor(page, desktop);
    const after = await readState(page);
    const cameraMoved = before?.camera && after?.camera ?
      Math.abs(Math.log(before.camera.scale / after.camera.scale)) > 0.005 ||
      Math.hypot(before.camera.x - after.camera.x, before.camera.y - after.camera.y) * before.camera.scale > 2 : null;
    const playbackEnded = after?.playing === false;
    const load = loadRow(startLoad);
    const report = countFlashes(captures, desktop);
    let image;
    if (selected && captures.length) {
      const target = captures[0].ts + (report.affectedCssBounds?.windowMs ?? 0);
      const frame = captures.find(frame => frame.ts >= target) ?? captures[0];
      image = `${key.replaceAll(':', '-')}.jpg`;
      await writeFile(join(options.out, image), frame.buffer);
    }
    runs.push({ ...place, speed, speedId: play.id, scale: before?.camera?.scale ?? null, captureRest, cameraMoved,
      playbackAtStart: before?.playing ?? null, playbackRestarted, playbackEnded, load, image, ...report });
  }
}

async function tourPlaces(page, runs, notes, options, selected) {
  const visible = await page.evaluate(() => globalThis.pressAnyKeyApp?.tour?.stops?.map(stop => stop.id) ?? null);
  const proofStops = await tourStops(page);
  if (!visible?.length && !proofStops?.length) {
    notes.push('No tour stops were exposed for flash sampling.');
    return;
  }
  await page.keyboard.down('A');
  try {
    if (proofStops?.length) await waitTourStop(page, proofStops[0].id);
  } finally {
    await page.keyboard.up('A');
  }
  if (!visible?.length) {
    for (const [index, stop] of proofStops.entries()) {
      if (index) await nextTourStop(page);
      const { cameraRest } = await waitTourStop(page, stop.id);
      if (selectedPlace(selected, 'tour', stop.id)) await runPlace(page, { kind: 'tour', id: stop.id, cameraRest }, runs, options, selected);
    }
    return;
  }
  await page.evaluate(() => globalThis.pressAnyKeyApp.tour.start());
  for (const [index, id] of visible.entries()) {
    const since = Date.now();
    while (true) {
      const status = await page.evaluate(() => {
        const { app, tour } = globalThis.pressAnyKeyApp;
        return { active: tour.active, index: tour.index, moving: app.camera.moving, busy: tour.busy };
      });
      if (status.active && status.index === index && !status.busy && !status.moving) break;
      if (Date.now() - since > 8_000) throw new Error(`The visible tour did not settle at ${id}`);
      if (status.active && (status.index < index || status.busy)) await page.evaluate(() => globalThis.pressAnyKeyApp.tour.next());
      await page.waitForTimeout(150);
    }
    if (selectedPlace(selected, 'tour', id)) {
      const cameraRest = await waitCameraRest(page);
      if (cameraRest && !cameraRest.atRest) throw new Error(`The visible tour camera was still moving at ${id}`);
      await runPlace(page, { kind: 'tour', id, cameraRest }, runs, options, selected);
    }
  }
}

export async function flash(options) {
  await waitForCalm();
  const runs = [];
  const notes = [];
  const errors = [];
  const selected = process.env.PAK_FLASH_ROWS ? new Set(process.env.PAK_FLASH_ROWS.split(',')) : null;
  await withPage(options, desktop, async page => {
    runs.length = 0;
    await open(page, options.url);
    const hooks = await inspectHooks(page);
    if (hooks.note) notes.push(hooks.note);
    for (const id of hooks.ids) {
      if (!selectedPlace(selected, 'camera', id)) continue;
      const timing = await goTo(page, id, !hooks.note);
      await runPlace(page, { kind: 'camera', id, cameraRest: timing?.cameraRest }, runs, options, selected);
    }
  });
  const runOffset = runs.length;
  await withPage(options, desktop, async page => {
    runs.length = runOffset;
    errors.length = 0;
    await open(page, options.url);
    await inspectHooks(page);
    try {
      await tourPlaces(page, runs, notes, options, selected);
    } catch (error) {
      errors.push(error.message);
    }
  });
  if (selected) for (const key of selected) {
    if (!runs.some(row => rowKey(row.kind, row.id, row.speed) === key)) errors.push(`Requested flash condition was not captured: ${key}`);
  }
  const report = await writeJson(options.out, 'flash', { viewport: desktop, runs, notes, errors });
  return { ...report, incomplete: errors.length > 0 || runs.some(row => row.overAreaLimit && !row.load?.underLoad) };
}

await standalone(import.meta.url, 'flash', flash);
