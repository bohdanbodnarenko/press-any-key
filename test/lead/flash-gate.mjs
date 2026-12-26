// The lead's flash row for the gate (test/lead/gate.sh). It runs the scene builder's test/render/flash.mjs on the
// page in PAK_PAGE and gives the gate one verdict:
//   - a row OVER the limit fails at once, in the full run or in a rerun;
//   - a row that was NOT MEASURED (a loaded Mac draws too few pictures a second) is run again alone, at most twice,
//     and counts only when it then measures under the limit;
//   - a row whose window held nothing that switched stays "not measured". At most two such rows are let through, and
//     only when the page was drawing at full rate in that row and nothing in it flashed. Each is named in the log.
// Everything else that stays unmeasured fails the gate. Nothing here writes to any page.
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, rmSync } from 'node:fs';

const LIMIT = 3;
const QUIET = 'nothing in the window switched';
const tag = process.env.PAK_SHARD && process.env.PAK_SHARD !== '0/1' ? `-${process.env.PAK_SHARD.replace('/', 'of')}` : ''; // a share of this row (test/shard.mjs) keeps its own files
const out = `verify-logs/gate-flash${tag}.json`;
const again = `verify-logs/gate-flash-again${tag}.json`;
const key = (r) => `${r.view} ${r.speed}`;
const over = (r) => r.at && (r.worst > LIMIT || r.text > LIMIT * 2);
const unmeasured = (r) => !r.at || !!r.wrong;

function run(file, only) {
  const env = { ...process.env };
  if (only) env.ONLY = only; else delete env.ONLY;
  rmSync(file, { force: true });
  const r = spawnSync('node', ['test/render/flash.mjs', '--out', file], { env, encoding: 'utf8', maxBuffer: 64 << 20 });
  process.stdout.write(r.stdout || '');
  process.stderr.write(r.stderr || '');
  if (!existsSync(file)) { console.log(`flash gate: FAILED, ${file} was not written (exit ${r.status})`); process.exit(1); }
  return JSON.parse(readFileSync(file, 'utf8'));
}

const rows = new Map();
for (const r of run(out)) rows.set(key(r), r);
const fail = (why) => { console.log(`flash gate: FAILED, ${why}`); process.exit(1); };
if (!rows.size) fail('no row was run');
const overNow = () => [...rows.values()].filter(over).map(key);
if (overNow().length) fail(`over the limit: ${overNow().join('; ')}`);

for (let turn = 1; turn <= 2; turn++) {
  // A window in which nothing switched twice will not switch a third time; the second rerun is for the others.
  const todo = [...rows.values()].filter(unmeasured).filter((r) => turn === 1 || r.wrong !== QUIET);
  if (!todo.length) break;
  console.log(`flash gate: rerun ${turn} alone: ${todo.map(key).join('; ')}`);
  await new Promise((done) => setTimeout(done, 5000));
  const only = '^(' + todo.map((r) => key(r).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$';
  for (const r of run(again, only)) rows.set(key(r), { ...r, rerun: turn });
  if (overNow().length) fail(`over the limit in a rerun: ${overNow().join('; ')}`);
}

const left = [...rows.values()].filter(unmeasured);
const bad = [], through = [];
for (const r of left) {
  if (r.at && r.wrong === QUIET && r.fps >= 50 && r.worst <= LIMIT && r.text <= LIMIT * 2) through.push(r);
  else bad.push(`${key(r)} (${r.wrong || 'not reached'}${r.at ? `, ${r.fps} pictures a second` : ''})`);
}
if (bad.length) fail(`not measured after reruns: ${bad.join('; ')}`);
if (through.length > 2) fail(`${through.length} rows watched windows where nothing switched: ${through.map(key).join('; ')}`);
for (const r of through) console.log(`flash gate: let through, ${key(r)}: nothing in its window switched (page at ${r.fps} pictures a second, worst point ${r.worst} a second, text written ${r.text} a second)`);
const reran = [...rows.values()].filter((r) => r.rerun && !unmeasured(r)).map(key);
console.log(`flash gate: OK, ${rows.size} rows, none over ${LIMIT} a second` + (reran.length ? `; measured only when run alone: ${reran.join('; ')}` : '') + (through.length ? `; let through with nothing switching: ${through.map(key).join('; ')}` : ''));
