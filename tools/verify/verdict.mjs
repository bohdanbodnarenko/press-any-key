import { loadLabel } from './load.mjs';

const names = ['Product hooks', 'Tour', 'Browser errors', 'Contrast', 'Cold desktop paint', 'Frame work and tasks', 'Frame stalls', 'Flashing'];
const size = ({ width, height }) => `${width}×${height}`;

export const mainThreadTasks = tasks => tasks?.filter(task => task.type !== 'Composite') ?? null;

export function verdict(options, suites) {
  const entries = new Map(names.map(name => [name, { name, failures: [], allowed: [], underLoad: [] }]));
  function miss(name, detail, missing = false) {
    const item = entries.get(name);
    item[missing && options.allowPartial ? 'allowed' : 'failures'].push(detail);
  }
  function timing(name, detail, load) {
    if (load?.underLoad) entries.get(name).underLoad.push(`${detail} (${loadLabel(load)})`);
    else miss(name, detail);
  }
  const startupTasks = [];
  for (const [mode, data] of suites) {
    for (const name of ['shots', 'firstrun', 'frames', 'a11y', 'contrast', 'tour', 'sheet', 'flash']) {
      if (data[name]?.error) miss('Browser errors', `${mode} ${name}: ${data[name].error}`);
    }
    if (data.mediaMatches !== (mode === 'reduced')) miss('Browser errors', `${mode}: motion preference did not match`);
    if (data.shots?.notes?.some(note => note.startsWith('No camera hooks'))) miss('Product hooks', `${mode}: ready, positions, goTo and readState`, true);
    if (data.frames?.notes?.some(note => note.startsWith('No takeFrameWork'))) miss('Product hooks', `${mode}: takeFrameWork`, true);
    if (data.contrast?.notes?.some(note => note.includes('No contrast samples were declared'))) miss('Product hooks', `${mode}: contrastSamples`, true);
    if (data.contrast?.positions?.length === 0 && data.contrast.notes?.every(note => !note.includes('No contrast samples were declared'))) {
      miss('Contrast', `${mode}: the sampling hook returned no pairs`);
    }
    for (const run of data.tour?.runs ?? []) {
      if (run.status !== 'pass') miss('Tour', `${mode} ${size(run.viewport)}: ${run.status}`, run.status === 'unavailable');
    }
    for (const run of data.firstrun?.runs ?? []) {
      for (const error of run.errors) miss('Browser errors', `${mode} ${size(run.viewport)} startup: ${error}`);
      if (run.readyMs === null && !data.shots?.notes?.some(note => note.startsWith('No camera hooks'))) {
        miss('Product hooks', `${mode} ${size(run.viewport)}: ready did not resolve`);
      }
      if (run.viewport.width === 1440) {
        const fcp = run.cold?.paint.find(entry => entry.name === 'first-contentful-paint')?.startTime;
        if (fcp === undefined || fcp >= 1000) timing('Cold desktop paint', `${mode}: ${fcp === undefined ? 'no FCP' : `${fcp.toFixed(1)} ms`}`, run.cold?.load);
      }
      for (const type of ['cold', 'reload']) {
        for (const task of mainThreadTasks(run[type]?.afterReady) ?? []) startupTasks.push({ mode, viewport: run.viewport, navigation: type, load: run[type]?.load, ...task });
      }
    }
    for (const { viewport, position, readings } of data.contrast?.positions ?? []) {
      for (const sample of readings) {
        if (sample.error || sample.pass === false) miss('Contrast', `${mode} ${size(viewport)} ${position}: ${sample.label ?? 'sample'} ${sample.error ?? `${sample.ratio.toFixed(2)} < ${sample.min}`}`);
      }
    }
    for (const error of data.frames?.errors ?? []) miss('Browser errors', `${mode} frames ${size(error.viewport)}: ${error.message}`);
    for (const row of data.frames?.runs ?? []) {
      const at = `${mode} ${size(row.viewport)} ${row.position} ${row.interaction}`;
      if (row.frameWork && row.frameWork.p95Ms === null) timing('Frame work and tasks', `${at}: no callback samples`, row.load);
      if (row.frameWork?.p95Ms > 8) timing('Frame work and tasks', `${at}: callback p95 ${row.frameWork.p95Ms.toFixed(2)} ms`, row.load);
      const tasks = mainThreadTasks(row.tasksOver50Ms);
      if (tasks?.length) timing('Frame work and tasks', `${at}: ${tasks.length} task(s) >50 ms`, row.load);
      if (row.over50 > 0) timing('Frame stalls', `${at}: ${row.over50}/${row.samples} frames >50 ms`, row.load);
      else if (options.engine === 'chrome' && row.samples > 0 && row.over25 >= 2 && row.over25 / row.samples > .02) {
        timing('Frame stalls', `${at}: ${row.over25}/${row.samples} frames >25 ms`, row.load);
      }
    }
    for (const error of data.flash?.errors ?? []) miss('Flashing', `${mode}: ${error}`);
    if (data.flash?.notes?.includes('No tour stops were exposed for flash sampling.')) miss('Flashing', `${mode}: tour stops missing`, true);
    for (const row of data.flash?.runs ?? []) {
      const at = `${mode} ${row.kind} ${row.id} ${row.speed}`;
      if (row.unavailable) miss('Flashing', `${at}: ${row.unavailable}`, row.playbackMissing === true);
      else if (row.note) timing('Flashing', `${at}: ${row.note}`, row.load);
      else if (row.overAreaLimit) timing('Flashing', `${at}: ${row.maxFlashesPerSecond}/s, ${row.percentWindowOver3.toFixed(1)}% of reference window`, row.load);
    }
  }
  for (const error of options.errors ?? []) miss('Browser errors', `${error.kind} ${error.tool ?? ''} ${size(error.viewport)}: ${error.message}`);
  for (const task of startupTasks) timing('Frame work and tasks', `${task.mode} ${size(task.viewport)} ${task.navigation}: ${task.durationMs.toFixed(1)} ms after ready`, task.load);
  for (const task of options.afterReadyTasks ?? []) {
    if (task.tool === 'firstrun') continue;
    const mode = task.reducedMotion === 'reduce' ? 'reduced' : 'standard';
    const measurements = suites.find(([name]) => name === mode)?.[1].frames?.runs ?? [];
    const alreadyCounted = task.tool === 'frames' && measurements.some(row => size(row.viewport) === size(task.viewport) &&
      row.tasksOver50Ms?.some(entry => entry.startTime === task.startTime && entry.durationMs === task.durationMs));
    if (!alreadyCounted) timing('Frame work and tasks', `${mode} ${size(task.viewport)} ${task.tool}: ${task.durationMs.toFixed(1)} ms after ready`, task.load);
  }
  const checks = [...entries.values()].map(item => ({ ...item, failures: [...new Set(item.failures)], allowed: [...new Set(item.allowed)] }));
  return { pass: checks.every(check => check.failures.length === 0), checks };
}

export function headline(result) {
  const compact = check => {
    if (check.failures.length) {
      const text = check.failures[0].replace(/\s+/g, ' ').slice(0, 119);
      return `FAIL  ${check.name} (${check.failures.length}) — ${text}`;
    }
    if (check.underLoad.length) return `SKIP  ${check.name} — ${check.underLoad.length} misses taken under load`;
    return check.allowed.length ? `SKIP  ${check.name} — ${check.allowed.length} missing checks allowed` : `PASS  ${check.name}`;
  };
  return [`${result.pass ? 'PASS' : 'FAIL'}  PRESS ANY KEY`, ...result.checks.map(compact)].join('\n');
}
