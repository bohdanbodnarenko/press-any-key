import { webkitSessions } from './common.mjs';

// Composite spans can include the wait between screenshots. They cannot establish a main-thread task.
const workTypes = new Set([
  'EventDispatch', 'TimerFire', 'FireAnimationFrame', 'FunctionCall', 'EvaluateScript', 'RenderingFrame',
  'Layout', 'RecalculateStyles', 'Paint', 'ObserverCallback', 'Microtask', 'RunMicrotasks'
]);

export function collectOverruns(record, tasks) {
  const durationMs = (record.endTime - record.startTime) * 1_000;
  if (workTypes.has(record.type) && durationMs > 50) {
    tasks.push({ type: record.type, startTime: record.startTime * 1_000, durationMs });
    return;
  }
  for (const child of record.children ?? []) collectOverruns(child, tasks);
}

function visitTiming(record, timing) {
  if (record.type === 'TimeStamp' && record.data?.message === 'pak-verify-ready') timing.ready = record.startTime * 1_000;
  if (record.type === 'Paint') timing.paints.push(record.startTime * 1_000);
  for (const child of record.children ?? []) visitTiming(child, timing);
}

export async function webkitTimeline(page) {
  const { target } = webkitSessions(page);
  const records = [];
  const onRecord = ({ record }) => records.push(record);
  target.on('Timeline.eventRecorded', onRecord);
  let note = null;
  try {
    await target.send('Timeline.start', { maxCallStackDepth: 0 });
  } catch (error) {
    note = String(error);
  }
  return {
    async stop() {
      try {
        if (!note) await target.send('Timeline.stop');
      } catch (error) {
        note = String(error);
      } finally {
        target.off('Timeline.eventRecorded', onRecord);
      }
      const tasks = [];
      const timing = { ready: null, paints: [] };
      for (const record of records) {
        collectOverruns(record, tasks);
        visitTiming(record, timing);
      }
      return { tasks: records.length ? tasks : null, ...timing, note };
    }
  };
}

export const frameTimelineDelayMs = 3_000;

export function waitForFrameTimeline(page) {
  return page.evaluate(async minimum => {
    const entry = performance.getEntriesByName('pak:ready', 'mark').at(-1);
    const fallback = globalThis.__pakFirstRun?.readyMs;
    const ready = entry?.startTime ?? fallback ?? performance.now();
    const at = performance.now();
    while (performance.now() < ready + minimum) {
      await new Promise(resolve => setTimeout(resolve, Math.max(1, ready + minimum - performance.now())));
    }
    return { minimumMs: minimum, waitedMs: performance.now() - at, readyAgeMs: performance.now() - ready,
      source: entry ? 'pak:ready' : fallback != null ? 'ready hook' : 'beginning of frame test' };
  }, frameTimelineDelayMs);
}
