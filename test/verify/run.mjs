// The runner behind ./verify.sh: node test/verify/run.mjs [quick|full|page|all] [row ...]
// Runs the rows of plan.mjs one after another, each with its own log and time limit, and writes
// verify-logs/results-<mode>.json: which index.html, when, how long, how busy the Mac was, what came out.
// Exit 0: all passed. 1: a check failed. 2: all passed, but a time budget was missed.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROWS, PAGE, TREE, DIR } from './plan.mjs';

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const SETS = { quick: ['quick'], full: ['quick', 'long'], page: ['quick', 'browser'], all: ['quick', 'long', 'browser'] };
const [mode = 'quick', ...only] = process.argv.slice(2);
const sets = SETS[mode];
if (!sets) { console.error('usage: ./verify.sh [quick|full|page|all] [row ...]'); process.exit(1); }
const unknown = only.filter((name) => !ROWS.some((r) => r.name === name));
if (unknown.length) { console.error(`no such row: ${unknown.join(', ')}\nrows: ${ROWS.map((r) => r.name).join(', ')}`); process.exit(1); }

const utc = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
function sources() {
  const sum = createHash('sha256');
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, e.name);
    if (e.isDirectory()) walk(path); else if (/\.(js|html|s|mjs)$/.test(e.name)) sum.update(path).update(readFileSync(path));
  } };
  walk('src'); walk('programs');
  return sum.digest('hex').slice(0, 12);
}

mkdirSync('verify-logs', { recursive: true });
mkdirSync('build', { recursive: true });
const stat = statSync('index.html');
console.log(`index.html: ${stat.size} bytes`);
// Other scripts can write a file by a name they are given. Checking anything else as "the page" would say nothing.
const start = readFileSync('index.html', 'utf8');
if (!/^\s*<!doctype html>/i.test(start) || !/<\/html>\s*$/i.test(start)) {
  console.error(`STOPPED: index.html is not the page. It begins with: ${JSON.stringify(start.slice(0, 60))}\nBuild it again with: node build.mjs`);
  process.exit(1);
}
copyFileSync('index.html', PAGE);
const about = { built: stat.mtime.toISOString().slice(0, 19).replace('T', ' ') + ' UTC', bytes: stat.size, sha256: hash(PAGE) };
const report = { mode, started: utc() + ' UTC', index: about, sources: sources(), rows: [] };
console.log(`${report.started}   index.html built ${about.built}, ${about.bytes} bytes, sha256 ${about.sha256.slice(0, 12)}`);

// Pictures of an earlier run would be taken for this one's.
if (sets.includes('browser') && !only.length) rmSync(DIR, { recursive: true, force: true });

let child = null;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { if (child) child.kill('SIGTERM'); process.exit(1); });

// Always WebKit: several tests can start Chrome when PAK_ENGINE says so, and the owner has not said that it may be started.
function run(row, log) {
  return new Promise((done) => {
    let text = '', late = false, waiting = false;
    child = spawn(row.cmd[0], row.cmd.slice(1), { cwd: row.cwd, env: { ...process.env, PAK_ENGINE: 'webkit', ...row.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    // The queue for a browser (test/browser.mjs, ten minutes at most) is not the row's own time: the limit starts anew after it.
    let timer = null;
    const allow = (seconds) => { clearTimeout(timer); timer = setTimeout(() => { late = true; child.kill('SIGTERM'); setTimeout(() => child && child.kill('SIGKILL'), 5000).unref(); }, seconds * 1000); };
    const add = (d) => {
      text += d;
      const queued = /waiting for one of \d+ browser slots[^\n]*\n?$/.test(text);
      if (queued || waiting) allow(row.limit + (queued ? 660 : 0));
      waiting = queued;
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    // Playwright closes its browser on SIGTERM.
    allow(row.limit);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      child = null;
      if (late) text += `\nstopped after the limit of ${row.limit} s\n`;
      else if (signal) text += `\nended by ${signal} from outside this run\n`;
      writeFileSync(log, text);
      done({ code: late ? 'limit' : signal ? 'killed' : code, text });
    });
  });
}

let failed = 0, missed = 0, same = null;
for (const row of ROWS) {
  const wanted = only.length ? only.includes(row.name) : row.sets.some((s) => sets.includes(s)) && !(row.not && sets.includes(row.not));
  if (!wanted) continue;
  if (row.unless === 'same' && same === null) { try { same = hash(TREE) === about.sha256; } catch { same = true; } }
  if (row.unless === 'same' && same && !only.length) { console.log(`${row.name.padEnd(20)} not needed: src/ builds this same index.html`); continue; }
  process.stdout.write(row.name.padEnd(20));
  if (row.sets.includes('browser')) mkdirSync(DIR, { recursive: true });
  const log = `verify-logs/${row.name}.log`, tries = [];
  let out, result, seconds;
  for (;;) {
    const from = Date.now(), at = utc(), load = loadavg()[0].toFixed(1);
    out = await run(row, log);
    seconds = Math.round((Date.now() - from) / 1000);
    try { result = row.judge && typeof out.code !== 'string' ? row.judge(out.text, out.code) : { ok: out.code === 0 }; } catch (e) { result = { ok: false, say: `the log could not be read: ${e.message}` }; }
    if (row.judge && out.code !== 0 && !row.soft) result.ok = false;
    tries.push({ at, load, seconds, code: out.code, ok: result.ok });
    // WebKit's own crash (design/reports/shell.md) is not the page's failure: once more, and both are reported.
    const stopped = out.code === 'killed' || out.code === 130 || out.code === 143;
    if (result.ok || tries.length > 1 || !(stopped || /Target crashed|Target page, context or browser has been closed/.test(out.text))) break;
    process.stdout.write(stopped ? 'stopped from outside, once more ... ' : 'browser crashed, once more ... ');
  }
  const late = result.missed || [], state = !result.ok ? 'FAIL' : late.length ? 'MISSED' : 'ok';
  if (state === 'FAIL') failed++;
  if (late.length) missed++;
  console.log(`${state.padEnd(7)}${String(seconds).padStart(4)} s  ${result.say || ''}${state === 'FAIL' ? `  see ${log}` : ''}`);
  // A test saved after the page may ask for something the page does not have yet.
  const script = row.cmd.find((w) => /\.mjs$/.test(w) && !w.startsWith('./') && !w.startsWith('..'));
  const newer = state === 'FAIL' && row.sets.includes('browser') && !script?.startsWith('test/verify/') && script && statSync(script).mtime > stat.mtime;
  if (newer) console.log(`${''.padEnd(22)}the test is newer than the page (${statSync(script).mtime.toISOString().slice(11, 16)} against ${about.built.slice(11, 16)} UTC): run it again on the next build`);
  for (const line of late.slice(0, 12)) console.log(`${''.padEnd(22)}budget missed: ${line}`);
  if (late.length > 12) console.log(`${''.padEnd(22)}and ${late.length - 12} more, see verify-logs/results-${mode}.json`);
  report.rows.push({ name: row.name, state, command: [...Object.entries(row.env || {}).map((e) => e.join('=')), ...row.cmd].join(' '), tries, say: result.say || '', missed: late, testNewerThanPage: !!newer });
  if (row.name === 'build') {
    try { same = hash(TREE) === about.sha256; } catch { same = false; }
    console.log(`${''.padEnd(20)}${same ? 'src/ builds this same index.html, byte for byte' : 'NOTE   src/ now builds a different page: the rows on src/ do not speak for this index.html'}`);
  }
  if (row.name === 'page-suite') tidy(join(DIR, 'suite'));
}

/** The suite's pictures are large; its numbers and accessibility trees are kept. */
function tidy(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile() && /\.(png|html)$/.test(e.name)) rmSync(join(e.parentPath, e.name));
}

report.ended = utc() + ' UTC';
report.sameAsSources = same;
report.sourcesChanged = sources() !== report.sources;
report.indexChanged = hash('index.html') !== about.sha256;
report.copyChanged = hash(PAGE) !== about.sha256;
if (report.copyChanged) { failed++; report.rows.push({ name: 'the copy of the page', state: 'FAIL', say: `${PAGE} was changed while this ran: two runs at once?` }); console.log(`FAIL   ${PAGE} was changed while this ran: the page rows speak of two pages`); }
writeFileSync(`verify-logs/results-${only.length ? 'some' : mode}.json`, JSON.stringify(report, null, 1));
if (report.sourcesChanged) console.log('NOTE   src/ or programs/ changed while this ran: a failure above may be a half-saved edit');
if (report.indexChanged) console.log('NOTE   index.html was rebuilt while this ran: the page rows speak of the copy taken at the start');
console.log(failed ? `${report.ended}   SOME CHECKS FAILED: ${report.rows.filter((r) => r.state === 'FAIL').map((r) => r.name).join(', ')}`
  : `${report.ended}   ALL CHECKS PASSED${missed ? `, but a budget was missed in ${missed} rows` : ''}${same === false ? ', but index.html is not what src/ builds now' : ''}`);
process.exitCode = failed ? 1 : missed ? 2 : 0;
