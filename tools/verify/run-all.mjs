import { loadLabel } from './load.mjs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mobile, standalone, viewports, writeJson } from './common.mjs';
import { density } from './engine.mjs';
import { frameTimelineDelayMs } from './work.mjs';
import { headline, mainThreadTasks, verdict } from './verdict.mjs';
import { motion, runSuite } from './motion.mjs';

const ms = value => Number.isFinite(value) ? value.toFixed(2) : '—';
const cell = value => String(value ?? '—').replace(/\u001b\[[0-9;]*m/g, '').replaceAll('|', '\\|').replace(/\s+/g, ' ');
const link = (directory, file, label = file) => `[${cell(label)}](${directory}/${file})`;
const size = ({ width, height }) => `${width}×${height}`;
const yesNo = value => value === null || value === undefined ? '—' : value ? 'yes' : 'no';

function reportSuite(title, directory, data) {
  const lines = [`## ${title}`, '', `**prefers-reduced-motion: reduce** matched **${yesNo(data.mediaMatches)}**.`, ''];
  for (const name of ['shots', 'firstrun', 'frames', 'a11y', 'contrast', 'tour', 'sheet', 'flash']) {
    const result = data[name];
    lines.push(`### ${name}`, '');
    if (result.error) {
      lines.push(`**Unable to run.** ${cell(result.error)}`, '');
      continue;
    }
    lines.push(`Raw data ${link(directory, `${name}.json`)}.`, '');
    for (const note of result.notes ?? (result.note ? [result.note] : [])) lines.push(note, '');
    switch (name) {
      case 'shots':
        lines.push('Times include the page hook and the independent camera-settle check.', '');
        for (const size of new Set(result.images.map(image => image.size))) {
          const images = result.images.filter(image => image.size === size);
          lines.push(`- **${size}** ${images.map(image => `${link(directory, image.file, image.position)}${image.settleMs === null ? '' : ` (${ms(image.settleMs)} ms, load ${loadLabel(image.load)}${image.cameraRest?.hookResolvedEarly ? ', hook resolved before rest' : ''})`}`).join(' · ')}`);
        }
        break;
      case 'firstrun':
        for (const run of result.runs) {
          lines.push(`- **${size(run.viewport)}**${run.timelineArmedBeforeNavigation ? ' · WebKit startup timeline armed before navigation' : ''}`);
          for (const [kind, start] of [['cold', run.cold], ['reload', run.reload]]) {
            lines.push(`  - **${kind}**. Load ${loadLabel(start.load)}. Ready ${ms(start.readyMs)} ms. ${start.paint.map(entry => `${cell(entry.name)} ${ms(entry.startTime)} ms`).join(', ') || 'No paint entries recorded'}.`);
            if (start.readyError) lines.push(`    - Readiness rejected with ${cell(start.readyError)}.`);
            if (start.marks.length) lines.push(`    - Marks ${start.marks.map(entry => `${cell(entry.name)} ${ms(entry.startTime)} ms`).join(', ')}.`);
            const before = mainThreadTasks(start.beforeReady);
            lines.push(`    - Work before ready (${start.taskSource}) ${before?.map(task => `${ms(task.durationMs)} ms at ${ms(task.startTime)} ms`).join(', ') || (before ? 'none observed' : 'unavailable')}.`);
            if (start.taskNote) lines.push(`    - ${cell(start.taskNote)}`);
          }
          for (const error of run.errors) lines.push(`  - Page error ${cell(error)}`);
          for (const image of run.images) {
            lines.push(`  - ${link(directory, image.file, `${image.targetMs / 1_000} s`)} requested at ${ms(image.startedMs)} ms and returned at ${ms(image.finishedMs)} ms. Load ${loadLabel(image.load)}.`);
          }
        }
        break;
      case 'frames':
        for (const error of result.errors ?? []) lines.push(`- ${size(error.viewport)} frame measurements ended early. ${cell(error.message)}`);
        const waits = new Map(result.runs.filter(row => row.timelineWait).map(row => [size(row.viewport), row.timelineWait]));
        for (const [viewport, wait] of waits) {
          lines.push(`- ${viewport} WebKit interaction timeline waited ${ms(wait.waitedMs)} ms and could start at ${ms(wait.readyAgeMs)} ms after ${wait.source}. Required minimum ${wait.minimumMs} ms.`);
        }
        for (const baseline of result.baselines) {
          lines.push(`- Blank page at ${baseline.viewport.width}×${baseline.viewport.height}, without profiling. Median ${ms(baseline.medianMs)} ms, p95 ${ms(baseline.p95Ms)} ms. Load ${loadLabel(baseline.load)}.`);
        }
        lines.push('', 'Callback work p95 must be ≤ 8 ms. A frame above 50 ms fails. In Chrome, more than 2% above 25 ms also fails if there are at least two such frames. Work over 50 ms is reported separately from frame gaps.', '',
          '| Viewport | Position | Interaction | Frames | rAF median / p95 / worst ms | Callback median / p95 / worst ms | Tasks > 50 ms | Gaps >25 / >50 ms | Camera moved | Host load |',
          '| --- | --- | --- | ---: | ---: | ---: | --- | ---: | --- | --- |');
        for (const row of result.runs) {
          const tasks = mainThreadTasks(row.tasksOver50Ms);
          const work = !tasks ? 'unavailable' : tasks.map(task => `${task.type} ${ms(task.durationMs)} ms`).join(', ') || 'none observed';
          const stats = data => data ? [data.medianMs, data.p95Ms, data.worstMs].map(ms).join(' / ') : 'unavailable';
          lines.push(`| ${size(row.viewport)} | ${cell(row.position)} | ${row.interaction} | ${row.samples} | ${stats(row)} | ${stats(row.frameWork)} | ${cell(work)} | ${row.over25} / ${row.over50} | ${yesNo(row.cameraChanged)} | ${loadLabel(row.load)} |`);
        }
        for (const row of result.runs.filter(row => row.stalls?.length)) {
          lines.push(`- ${size(row.viewport)} ${cell(row.position)} ${row.interaction} stalls (gap @ scale). ${row.stalls.map(stall => `${ms(stall.gapMs)} ms @ ${Number.isFinite(stall.scale) ? stall.scale.toPrecision(5) : 'unknown'}`).join(', ')}.`);
        }
        lines.push('', `Work source ${[...new Set(result.runs.map(run => run.taskSource))].join(', ')}.`);
        for (const row of result.runs.filter(row => row.interaction === 'pinch')) {
          lines.push(`- ${cell(row.position)} pinch delivered ${row.trustedTouches} trusted two-contact events and ${row.touchEnds} trusted end or cancel events.`);
        }
        break;
      case 'a11y':
        for (const run of result.runs) {
          lines.push(`**${size(run.viewport)}**. ${link(directory, run.treeFile, 'Accessibility tree')}. Option+Tab uses WebKit’s full keyboard traversal.`, '');
          for (const walk of run.walks) {
            lines.push(`- ${walk.tabKey} reached ${walk.distinctTargets} targets. ${walk.end}.`);
          }
          lines.push('', '| Key | Focused target | In viewport | :focus-visible |', '| --- | --- | --- | --- |');
          for (const { key, focus } of [...run.walks.flatMap(walk => walk.steps), ...run.keys]) {
            const target = focus ? [focus.role ?? focus.tag, focus.label ?? focus.id].filter(Boolean).join(' · ') : '—';
            lines.push(`| ${key} | ${cell(target)} | ${yesNo(focus?.onScreen)} | ${yesNo(focus?.focusVisible)} |`);
          }
          lines.push('');
        }
        break;
      case 'contrast':
        if (!result.positions.length) break;
        lines.push('| Viewport | Position | Pair | Foreground RGB | Background RGB | Ratio | Minimum | Result |',
          '| --- | --- | --- | --- | --- | ---: | ---: | --- |');
        for (const { viewport, position, file, readings } of result.positions) {
          for (const sample of readings) {
            const reading = sample.error ? `— | — | — | — | ${cell(sample.error)}`
              : `${sample.foregroundRgb.join(', ')} | ${sample.backgroundRgb.join(', ')} | ${sample.ratio.toFixed(2)}:1 | ${sample.min}:1 | ${sample.pass ? 'pass' : 'fail'}`;
            lines.push(`| ${size(viewport)} | ${link(directory, file, position)} | ${cell(sample.label)} | ${reading} |`);
          }
        }
        break;
      case 'tour':
        lines.push(`Trusted key **${cell(result.testKey)}**.`, '');
        for (const run of result.runs) {
          const total = run.stops?.length ?? 0;
          lines.push(`- ${size(run.viewport)} · **${run.status}**. ${run.note ?? `${total} stops checked.`}`);
          if (run.orderMatches === false) lines.push('  - The exposed stops do not cover the eleven expected claims in order.');
          for (const stop of run.stops ?? []) {
            const failed = stop.checks.filter(([, passed]) => !passed).map(([claim]) => claim);
            if (failed.length) lines.push(`  - ${cell(stop.id)} · ${failed.map(cell).join(', ')}`);
          }
        }
        break;
      case 'sheet':
        lines.push(`${link(directory, result.file, 'Standalone HTML contact sheet')} · ${result.images.length} captures.`);
        break;
      case 'flash':
        for (const error of result.errors) lines.push(`- ${cell(error)}`);
        lines.push('| View | Speed | Frames / fps | Worst flashes/s | View over 3/s | Reference window over 3/s | Host load | Notes |',
          '| --- | --- | --- | ---: | ---: | ---: | --- | --- |');
        for (const row of result.runs) {
          const note = [row.unavailable, row.note, row.cameraMoved ? 'camera moved' : null, row.playbackEnded ? 'playback ended' : null, row.overAreaLimit ? 'over limit' : null].filter(Boolean).join(', ');
          lines.push(`| ${row.kind} ${cell(row.id)} | ${row.speed} | ${row.frames ?? '—'} / ${ms(row.fps)} | ${ms(row.maxFlashesPerSecond)} | ${ms(row.percentViewOver3)}% | ${ms(row.percentWindowOver3)}% | ${loadLabel(row.load)} | ${cell(note)} |`);
        }
        break;
    }
    lines.push('');
  }
  return lines;
}

async function runAll(options) {
  const path = join(options.out, 'REPORT.md');
  const contents = await readFile(options.file, 'utf8');
  const source = await stat(options.file);
  if (!/^\s*<(?:!doctype\s+html|html(?:\s|>))/i.test(contents.replace(/^\uFEFF/, ''))) {
    const summary = 'FAIL  PRESS ANY KEY\nFAIL  Input is not an HTML document';
    await writeFile(path, `# PRESS ANY KEY verification\n\n\`\`\`text\n${summary}\n\`\`\`\n\nInput ${options.file} (${source.size} bytes).\n`);
    return { path, summary, incomplete: true };
  }
  const standard = await runSuite({ ...options, out: join(options.out, 'standard') }, 'no-preference');
  const reduced = await motion({ ...options, out: join(options.out, 'reduced') });
  return writeReport(options, standard, reduced);
}

export async function writeReport(options, standard, reduced) {
  const path = join(options.out, 'REPORT.md');
  const source = await stat(options.file);
  const retries = options.harnessRetries ?? [];
  const result = verdict(options, [['standard', standard], ['reduced', reduced]]);
  const summary = [headline(result), ...(retries.length ? [`INFO  WebKit harness retries: ${retries.filter(event => event.recovered).length}/${retries.length} recovered with the timeline off`] : [])].join('\n');
  await writeJson(options.out, 'verdict', { ...result, errors: options.errors, afterReadyTasks: options.afterReadyTasks, harnessRetries: retries });
  const engine = options.engine === 'chrome' ? 'Chrome' : 'WebKit';
  const sizes = viewports.map(viewport => `${size(viewport)} @ ${density(options, viewport === mobile)}×`).join(', ');
  const lines = [
    '# PRESS ANY KEY verification', '', '```text', summary, '```', '', '[All verdict details](verdict.json).', '',
    `Page **${options.file}** (${source.size} bytes, modified ${source.mtime.toISOString()}). ${engine} ${options.browser.version()}. ${sizes}.`, '',
    ...(options.gpu ? [`GPU ${options.gpu}.`, ''] : []),
    ...(options.engine === 'chrome' ? ['[Chrome clone directory](chrome-clones.json) and [process audit after close](chrome-processes.json).', ''] : []),
    'This report records automated evidence. The screenshots and keyboard walk are also inputs for an independent review of the opening, motion, touch layout, focus and tour clarity.', '',
    ...(options.engine === 'webkit' ? ['## WebKit timeline and harness retries', '',
      `Interaction profiling starts at least ${frameTimelineDelayMs} ms after \`pak:ready\`. Startup profiling is armed before navigation so it can capture initialization. A recovered crash is harness evidence. An interaction retry with the timeline off cannot establish long-task coverage.`, '',
      ...(retries.length ? retries.map(event => `- ${size(event.viewport)} ${cell(event.reducedMotion)} ${cell(event.tool)}. ${cell(event.first)}. ${event.recovered ? 'Recovered with the timeline off.' : event.crashedWithoutTimeline ? 'Crashed again with the timeline off.' : `The timeline-off retry failed with ${cell(event.second)}.`}`) : ['- No harness retries were needed.']), ''] : []),
    ...reportSuite('Standard motion', 'standard', standard), ...reportSuite('Reduced motion', 'reduced', reduced),
    '## Measurement notes', '',
    '- The opening screenshot is requested at the first opportunity after navigation commits. Its request and return times bound the capture.',
    '- Frame statistics use consecutive requestAnimationFrame timestamps. Mobile pinch uses trusted two-finger input. Wheel and drag use the two larger viewports. Keyboard runs at all three sizes.',
    '- The WebKit timeline records instrumented work and adds profiling overhead. The verdict excludes Composite spans, which can include presentation waits. Frame gaps alone lack task attribution.',
    '- Contrast results cover the supplied pixel pairs. Use the linked screenshots to confirm the points represent the intended painted elements.',
    '- Flashing uses composited viewport pictures sampled at 1440×900 CSS px and a general-flash screening rule. See the README for the exact threshold and capture limits.', ''
  ];
  await writeFile(path, lines.join('\n'));
  return { path, summary, incomplete: !result.pass };
}

await standalone(import.meta.url, 'run-all', runAll);
