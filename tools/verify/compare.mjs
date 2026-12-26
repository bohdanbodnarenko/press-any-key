import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';

const [currentArgument, previousArgument] = process.argv.slice(2);
if (!currentArgument || !previousArgument) throw new Error('Usage: node compare.mjs CURRENT_RESULT_DIRECTORY PREVIOUS_RESULT_DIRECTORY');
const current = resolve(currentArgument);
const previous = resolve(previousArgument);
const engines = ['chrome', 'webkit'];
const modes = ['standard', 'reduced'];
const numeric = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const show = value => Number.isFinite(value) ? numeric.format(value) : '—';
const max = values => values.length ? Math.max(...values) : null;
const escape = value => String(value).replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ');
async function json(...path) {
  try { return JSON.parse(await readFile(join(...path) + '.json', 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function suite(root, engine) {
  const path = join(root, engine);
  const result = { verdict: await json(path, 'verdict') };
  for (const mode of modes) {
    const dir = join(path, mode);
    const startup = (await json(dir, 'firstrun'))?.runs.find(row => row.viewport.width === 1440)?.cold;
    const frames = (await json(dir, 'frames'))?.runs ?? [];
    const flash = (await json(dir, 'flash'))?.runs.filter(row => Number.isFinite(row.maxFlashesPerSecond)) ?? [];
    const pairs = (await json(dir, 'contrast'))?.positions.flatMap(row => row.readings) ?? [];
    const tour = (await json(dir, 'tour'))?.runs.map(row => row.status) ?? [];
    const browserErrors = (result.verdict?.errors ?? []).filter(error => error.reducedMotion === (mode === 'reduced' ? 'reduce' : 'no-preference'));
    result[mode] = {
      ready: show(startup?.readyMs),
      fcp: show(startup?.paint.find(entry => entry.name === 'first-contentful-paint')?.startTime),
      frames: [max(frames.map(row => row.p95Ms)), max(frames.map(row => row.worstMs)), max(frames.map(row => row.frameWork?.p95Ms).filter(Number.isFinite))].map(show).join(' / '),
      flash: `${show(max(flash.map(row => row.maxFlashesPerSecond)))}/s · ${show(max(flash.map(row => row.percentWindowOver3)))}% · ${flash.filter(row => row.overAreaLimit).length} breaches`,
      contrast: `${pairs.length} sampled, ${pairs.filter(row => row.pass !== true).length} failed`,
      tour: tour.join('/') || '—',
      errors: result.verdict ? browserErrors.length : '—'
    };
  }
  return result;
}

const copy = await readFile(join(current, 'page.html'));
const modified = (await stat(join(current, 'page.html'))).mtime.toISOString();
const digest = createHash('sha256').update(copy).digest('hex');
const priorLink = relative(current, join(previous, 'COMPARISON.md'));
const lines = ['# Browser comparison', '', `${show(copy.length)} bytes, SHA-256 \`${digest}\`. Frozen source modified ${modified}.`, '',
  `[Chrome report](chrome/REPORT.md) · [WebKit report](webkit/REPORT.md) · [Previous comparison](${priorLink}).`, ''];

function table(title, headers, rows) {
  lines.push(`## ${title}`, '', `| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`);
  for (const row of rows) lines.push(`| ${row.map(escape).join(' | ')} |`);
  lines.push('');
}
const currentSuites = {};
const previousSuites = {};
for (const engine of engines) {
  currentSuites[engine] = await suite(current, engine);
  previousSuites[engine] = await suite(previous, engine);
}
const verdict = (data, name) => {
  const row = data.verdict?.checks.find(row => row.name === name);
  if (!row) return '—';
  if (row.failures.length) return `FAIL (${row.failures.length})`;
  if (row.underLoad.length || row.allowed.length) return `PASS (${row.underLoad.length + row.allowed.length} excluded)`;
  return 'PASS';
};
const names = [...new Set(engines.flatMap(engine => currentSuites[engine].verdict?.checks.map(row => row.name) ?? []))];
table('Verdicts', ['Check', 'Chrome', 'WebKit'], [
  ['Overall', ...engines.map(engine => currentSuites[engine].verdict?.pass ? 'PASS' : currentSuites[engine].verdict ? 'FAIL' : '—')],
  ...names.map(name => [name, ...engines.map(engine => verdict(currentSuites[engine], name))])
]);
const fields = ['fcp', 'ready', 'frames', 'flash', 'contrast', 'tour', 'errors'];
table(`Against ${basename(previous)}`, ['Engine', 'Motion', 'Desktop cold FCP ms', 'Desktop ready ms', 'Max frame p95 / worst / callback p95 ms', 'Flash local peak / area / breaches', 'Contrast', 'Tour', 'Browser errors'],
  engines.flatMap(engine => modes.map(mode => [engine, mode, ...fields.map(field => `${previousSuites[engine][mode][field]} → ${currentSuites[engine][mode][field]}`)])));
if (basename(previous) === 'dual-2787979') lines.push('The previous full run used the page hook alone to settle the camera. The focused recheck records the resulting contrast discrepancy and the flash captures made with independent camera polling. [Previous focused recheck](../dual-2787979/RECHECK.md).', '');

const evidence = engines.flatMap(engine => (currentSuites[engine].verdict?.checks ?? []).flatMap(check => [
  ...check.failures.map(failure => [engine, check.name, failure, 'fail']),
  ...check.underLoad.map(failure => [engine, check.name, failure, 'excluded under load'])
]));
if (evidence.length) table('Failed and load-excluded checks', ['Engine', 'Check', 'Evidence', 'Outcome'], evidence);
else lines.push('All recorded checks completed without failures or load exclusions.', '');
const chromeAudit = await json(current, 'chrome', 'chrome-processes');
if (chromeAudit) lines.push(`Chrome owned processes after shutdown ${chromeAudit.left.length}. [Process audit](chrome/chrome-processes.json) · [Clone audit](chrome/chrome-clones.json).`, '');
await writeFile(join(current, 'COMPARISON.md'), lines.join('\n'));
