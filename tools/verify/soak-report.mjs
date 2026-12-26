import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const phases = ['idle', 'typing', 'wandering', 'away', 'resumed'];
const comma = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const show = value => Number.isFinite(value) ? comma.format(value) : '—';
const percentile = (data, p) => {
  const list = [...data].sort((a, b) => a - b);
  return list.length ? list[Math.ceil(list.length * p) - 1] : null;
};

function slope(rows, measure) {
  const points = rows.map(row => [row.elapsed / 60_000, measure(row)]).filter(([, value]) => Number.isFinite(value));
  if (points.length < 2) return null;
  const mean = [0, 1].map(i => points.reduce((sum, point) => sum + point[i], 0) / points.length);
  const variance = points.reduce((sum, [time]) => sum + (time - mean[0]) ** 2, 0);
  return variance ? points.reduce((sum, [time, value]) => sum + (time - mean[0]) * (value - mean[1]), 0) / variance : null;
}

const heap = row => Number.isFinite(row.heapBytes) ? row.heapBytes / 1_000_000 : null;
const backingPixels = row => row.canvases?.reduce((total, canvas) => total + canvas.width * canvas.height, 0);
const median = data => percentile(data, .5);
const p95 = data => percentile(data, .95);

function frameStats(rows) {
  const intervals = rows.flatMap(row => row.intervals ?? []);
  const work = rows.flatMap(row => row.work ?? []);
  return { count: intervals.length, median: median(intervals), p95: p95(intervals), worst: intervals.length ? Math.max(...intervals) : null, workP95: p95(work) };
}

function growth(rows, metric) {
  const values = rows.map(metric).filter(Number.isFinite);
  return values.length ? { from: values[0], to: values.at(-1), peak: Math.max(...values) } : null;
}

function sustained(rows, metric, minimum) {
  const tail = rows.slice(-6).map(metric).filter(Number.isFinite);
  return tail.length >= 4 && tail.at(-1) - tail[0] >= minimum && tail.slice(1).every((value, index) => value >= tail[index]);
}

export function summarizeSoak(result) {
  const samples = result.samples;
  const groups = Object.fromEntries(phases.map(name => [name, samples.filter(row => row.phase === name)]));
  const closed = result.closedRounds ?? [];
  const active = samples.filter(row => ['idle', 'typing', 'wandering'].includes(row.phase) && row.intervals?.length);
  const earliest = active[0]?.elapsed;
  const latest = active.at(-1)?.elapsed;
  const first = frameStats(active.filter(row => row.elapsed < earliest + 120_000));
  const last = frameStats(active.filter(row => row.elapsed > latest - 120_000));
  const initial = [...groups.idle, ...groups.typing];
  const continued = slope(initial, heap);
  const tailGrowth = slope(initial.slice(-5), heap);
  const initialSpan = (initial.at(-1)?.elapsed ?? 0) - (initial[0]?.elapsed ?? 0);
  const failures = [...result.failures];
  const warnings = [...result.warnings];
  if (initialSpan >= 180_000 && continued > 1 && tailGrowth > 1) failures.push(`Post-GC heap continued growing across idle and typing at ${show(continued)} MB/min (tail ${show(tailGrowth)} MB/min).`);
  for (const [label, rows] of [['idle', groups.idle], ['typing', groups.typing], ['closed wandering rounds', closed]]) {
    if (sustained(rows, row => row.elements, 5)) failures.push(`Element count continued increasing in ${label}.`);
    if (sustained(rows, row => row.canvases?.length, 1)) failures.push(`Canvas count continued increasing in ${label}.`);
    if (sustained(rows, backingPixels, 1) && !sustained(rows, row => row.canvases?.length, 1)) failures.push(`Canvas backing pixels continued increasing in ${label}.`);
  }
  for (const [label, key] of [['frame p95', 'p95'], ['callback p95', 'workP95']]) {
    if (first[key] > 0 && last[key] !== null && last[key] > first[key] * 1.20) warnings.push(`${label} rose ${show(100 * (last[key] / first[key] - 1))}% from the first to last two active minutes.`);
  }
  if (result.errors.length) warnings.push(`${result.errors.length} page or console error(s); inspect the timestamped log.`);
  const stats = Object.fromEntries([...Object.entries(groups), ['overall', samples]].map(([name, rows]) => [name, {
    rows: rows.length, heap: growth(rows, heap), heapMBMin: slope(rows, heap), elements: growth(rows, row => row.elements),
    canvases: growth(rows, row => row.canvases?.length), backingPixels: growth(rows, backingPixels), frames: frameStats(rows),
  }]));
  return { status: failures.length ? 'FAIL' : warnings.length ? 'WARNING' : 'PASS', failures, warnings, stats, first, last, heapIdleTypingMBMin: continued };
}

function describe(row) {
  return row ? `${show(row.from)} → ${show(row.to)} (peak ${show(row.peak)})` : '—';
}

export function soakSection(result, relative = '') {
  const report = result.summary;
  const canvases = result.samples.flatMap(row => row.canvases ?? []);
  const sizes = [...new Set(canvases.map(canvas => `${canvas.id || 'unnamed'} ${canvas.width}×${canvas.height}`))];
  const typing = result.typing;
  const typedGap = median(typing?.intervals ?? []);
  const glyph = typing?.passed ? `Glyph ${typing.target} appeared in ${typing.after.source}.` : 'Final hardware-screen response was not confirmed.';
  const out = [`## ${result.engineLabel} · ${report.status}`, '', `${result.version}. ${result.viewport.width}×${result.viewport.height} at DPR ${result.dpr}. Start load ${show(result.startLoad)}. ${result.memorySource}.`, '',
    `- [Full samples and outcomes](${relative}soak.json) · [Incremental measurements](${relative}samples.jsonl) · [Errors and events](${relative}events.jsonl).`,
    `- Idle opening speed ${result.openingSpeed ?? 'unavailable'}.${result.startedOpeningPlayback ? ' The soak started playback at that setting.' : ''}`,
    `- Typing sent ${typing?.sent ?? '—'} keys at a median interval of ${show(typedGap)} ms. ${glyph}`,
    `- Wandering completed ${result.wandering?.rounds ?? '—'} rounds, ${result.wandering?.tourPasses ?? '—'} tour passes and ${result.wandering?.diveReached ? 'the dive and return' : 'no confirmed dive and return'}.`,
    `- Observed backing sizes ${sizes.length ? sizes.join(', ') : 'unavailable'}.`,
    '', '| Phase | Samples | Heap MB | Heap MB/min | Elements | Canvases | Canvas pixels | Frame median / p95 / max ms | Callback p95 ms |',
    '| --- | ---: | --- | ---: | --- | --- | --- | --- | ---: |'];
  for (const [name, row] of Object.entries(report.stats)) {
    const values = [row.frames.median, row.frames.p95, row.frames.worst].map(show).join(' / ');
    out.push(`| ${name} | ${row.rows} | ${describe(row.heap)} | ${show(row.heapMBMin)} | ${describe(row.elements)} | ${describe(row.canvases)} | ${describe(row.backingPixels)} | ${values} | ${show(row.frames.workP95)} |`);
  }
  const activeWindow = row => `${[row.median, row.p95, row.worst].map(show).join(' / ')} ms, work p95 ${show(row.workP95)} ms (${row.count} intervals)`;
  out.push('', `First two active minutes ${activeWindow(report.first)}. Last two active minutes ${activeWindow(report.last)}.`, '');
  if (result.away) {
    const a = result.away;
    out.push(`Away lasted ${show(a.seconds)} seconds using ${a.method}. ${a.behavior}. Cycles away ${show(a.cyclesWhileAway)}, first resumed second ${show(a.cyclesFirstSecond)}. First five consecutive smooth intervals ended at frame ${show(a.smoothByFrame)} (cutoff ${show(a.smoothCutoffMs)} ms).`, '');
  }
  if (result.heapSnapshot) out.push(`[Largest allocations by constructor](${relative}${result.heapSnapshot}).`, '');
  for (const detail of report.failures) out.push(`- **FAIL** ${detail}`);
  for (const detail of report.warnings) out.push(`- **WARNING** ${detail}`);
  for (const error of result.errors) out.push(`- ${show(error.elapsed / 1_000)} s ${error.kind} · ${String(error.message).replace(/\s+/g, ' ')}`);
  return out.join('\n') + '\n';
}

export async function writeSoakReports(out, result) {
  const banner = `# PRESS ANY KEY long-session soak\n\nCopy ${result.build.bytes.toLocaleString('en-US')} bytes, SHA-256 \`${result.build.sha256}\`.\n\n`;
  await writeFile(join(out, 'REPORT.md'), banner + soakSection(result));
  const parent = dirname(out);
  if (basename(out) !== result.engine || !basename(parent).startsWith('soak-')) return;
  const sections = [];
  for (const engine of ['chrome', 'webkit']) {
    try {
      const data = JSON.parse(await readFile(join(parent, engine, 'soak.json'), 'utf8'));
      if (data.build.sha256 === result.build.sha256) sections.push(soakSection(data, `${engine}/`));
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await writeFile(join(parent, 'REPORT.md'), banner + sections.join('\n'));
}
