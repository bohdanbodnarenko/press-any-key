import { hostLoad, loadRow, waitForCalm } from './load.mjs';
import { join } from 'node:path';
import { open, standalone, viewports, withPage, writeJson } from './common.mjs';
import { webkitTimeline } from './work.mjs';

async function startupTiming(page, timeline) {
  const result = await page.evaluate(() => {
    const { readyMs, readyError, longTasksSupported, tasks } = globalThis.__pakFirstRun;
    const entries = type => performance.getEntriesByType(type).map(({ name, startTime }) => ({ name, startTime }));
    return { readyMs, readyError, paint: entries('paint'), marks: entries('mark').filter(entry => entry.name.startsWith('pak:')), longTasks: longTasksSupported ? tasks() : null };
  });
  const native = await timeline?.stop();
  if (result.longTasks) {
    const tasks = result.longTasks.filter(task => task.durationMs > 50);
    return { ...result, taskSource: 'Long Tasks API', beforeReady: result.readyMs === null ? null : tasks.filter(task => task.startTime < result.readyMs), afterReady: result.readyMs === null ? null : tasks.filter(task => task.startTime >= result.readyMs) };
  }
  if (native?.tasks && native.ready !== null && result.readyMs !== null) {
    const relativeToNavigation = timestamp => timestamp - native.ready + result.readyMs;
    const tasks = native.tasks.map(task => ({ ...task, startTime: relativeToNavigation(task.startTime) }));
    const fcp = result.paint.find(entry => entry.name === 'first-contentful-paint')?.startTime;
    const paint = native.paints.map(relativeToNavigation).filter(time => time >= 0 && time <= (fcp ?? result.readyMs)).sort((a, b) => a - b)[0];
    if (Number.isFinite(paint) && !result.paint.some(entry => entry.name === 'first-paint')) {
      result.paint.unshift({ name: 'first-paint (WebKit timeline estimate)', startTime: paint });
    }
    return { ...result, taskSource: 'WebKit timeline (instrumented work)', beforeReady: tasks.filter(task => task.startTime < result.readyMs), afterReady: tasks.filter(task => task.startTime >= result.readyMs) };
  }
  return { ...result, taskSource: 'unavailable', taskNote: native?.note ?? 'No timeline with a ready marker covered this navigation.', beforeReady: null, afterReady: null };
}

export async function firstrun(options) {
  await waitForCalm();
  const retriesBefore = options.harnessRetries?.length ?? 0;
  const runs = [];
  for (const viewport of viewports) {
    runs.push(await withPage(options, viewport, async (page, _context, attempt) => {
      const images = [];
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const timeline = () => attempt.timeline ? webkitTimeline(page) : null;
      const coldLoad = hostLoad();
      const coldCapture = await timeline();
      await open(page, options.url);
      for (const targetMs of [0, 1_000, 5_000]) {
        const file = `first-${viewport.width}x${viewport.height}-${targetMs / 1_000}s.png`;
        const startedMs = await page.evaluate(async target => {
          const delay = target - performance.now();
          if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
          return performance.now();
        }, targetMs);
        await page.screenshot({ path: join(options.out, file) });
        const finishedMs = await page.evaluate(() => performance.now());
        images.push({ targetMs, startedMs, finishedMs, file, load: loadRow(coldLoad) });
      }
      const cold = { ...await startupTiming(page, coldCapture), load: loadRow(coldLoad) };
      const reloadLoad = hostLoad();
      const reloadCapture = await timeline();
      await page.evaluate(url => history.replaceState(history.state, '', url), options.url);
      await page.reload({ waitUntil: 'commit' });
      if (cold.readyMs !== null) {
        await page.waitForFunction(() => globalThis.__pakFirstRun.readyMs !== null || globalThis.__pakFirstRun.readyError !== null)
          .catch(error => errors.push(`Reload: ${error.message}`));
      }
      await page.waitForTimeout(450);
      const reload = { ...await startupTiming(page, reloadCapture), load: loadRow(reloadLoad) };
      return { viewport, ...cold, cold, reload, images, errors, timelineArmedBeforeNavigation: attempt.timeline, attempt: attempt.attempt };
    }));
  }
  return writeJson(options.out, 'firstrun', { runs, harnessRetries: options.harnessRetries?.slice(retriesBefore) ?? [] });
}

await standalone(import.meta.url, 'firstrun', firstrun);
