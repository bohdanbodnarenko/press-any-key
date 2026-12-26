#!/usr/bin/env node
// The lead's gate, fast. It asks what test/lead/gate.sh asks (the rows are read from that file, so the two cannot drift
// apart) and changes only HOW the rows are run:
//   1. Side by side. The rows run at the same time, up to --jobs processes, and the long ones in several shares
//      (PAK_SHARD, test/shard.mjs). The shares of a row must add up to all of its cases, or the gate fails.
//   2. Alone when in doubt. A row that fails beside the others is run once more ALONE, which is how gate.sh runs every
//      row. It passes only if it passes alone, and the gate says so. (gate.sh's own rule for its shell and flash rows.)
//   3. No row twice on the same bytes. A row that passed is remembered under a key made of everything it can depend
//      on: the page's bytes, the test's files (or the whole tree when the test reads the disk), its command, node, the
//      browser, and this file. Only passes are remembered. --fresh forgets them.
//
//   node test/lead/gate-fast.mjs [--from <tree inside the project>] [--jobs N] [--shares flash=5,shell=4] [--fresh] [--promote]
//   node test/lead/gate-fast.mjs --only cmos,small   some rows only, to look at them: no verdict, nothing written for a promotion
//
// It tests a frozen copy of the tree (build/gate-fast-tree), never index.html, and on a pass writes build/lead.html and
// build/lead.ok exactly as gate.sh does: `sh test/lead/gate.sh --promote-only` then promotes the file that was tested.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, loadavg, release } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const began = Date.now(), SELF = fileURLToPath(import.meta.url), HOME = resolve(dirname(SELF), '../..');
const argv = process.argv.slice(2), flag = (name) => argv.includes(name), value = (name, or) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : or);
const die = (why) => { console.log(why); process.exit(1); };
for (let k = 0; k < argv.length; k++) {
  if (['--from', '--jobs', '--shares', '--only'].includes(argv[k])) k++;
  else if (!['--fresh', '--promote'].includes(argv[k])) die(`unknown argument ${argv[k]}`);
}
const FROM = value('--from', process.env.PAK_GATE_FROM || '.');
// A row with a browser keeps about two processors busy, and a row that measures time fails when it has to wait for one:
// so no more rows at a time than half of what the computer has free right now, six at most.
const FREE = availableParallelism() - loadavg()[0];
const JOBS = Math.max(1, +value('--jobs', Math.max(2, Math.min(6, Math.floor(FREE / 2)))));
// In how many shares a long row runs. Its test must know PAK_SHARD (test/shard.mjs); one that does not fails the sum below.
const SHARES = { flash: 5, shell: 4, small: 3, stall: 2 };
for (const pair of (value('--shares', '') || '').split(',').filter(Boolean)) { const [name, n] = pair.split('='); SHARES[name] = Math.max(1, +n); }
const ONLY = (value('--only', '') || '').split(',').filter(Boolean);
const SNAP = join(HOME, 'build', 'gate-fast-tree'), CACHE = join(HOME, 'build', 'gate-cache'), LOCK = join(HOME, 'build', 'gate-fast.lock');
if (basename(HOME) !== 'press-any-key' || !SNAP.endsWith('/press-any-key/build/gate-fast-tree')) die(`unexpected snapshot path ${SNAP}`);
if (FROM.startsWith('/') || FROM.includes('..')) die('--from must be a folder inside the project');
const from = join(HOME, FROM);
if (!['src', 'test', 'build.mjs'].every((f) => existsSync(join(from, f)))) die(`no tree in ${FROM}`);
mkdirSync(CACHE, { recursive: true });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
if (existsSync(LOCK) && alive(+readFileSync(LOCK, 'utf8'))) die(`another fast gate is running (pid ${readFileSync(LOCK, 'utf8').trim()})`);
writeFileSync(LOCK, String(process.pid));
const children = new Set();
process.on('exit', () => { for (const c of children) c.kill(); try { if (+readFileSync(LOCK, 'utf8') === process.pid) rmSync(LOCK); } catch { /* gone */ } });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));

// ── the frozen tree and its page ──────────────────────────────────────────────────────────────────────────────────
rmSync(SNAP, { recursive: true, force: true });
mkdirSync(join(SNAP, 'build'), { recursive: true });
mkdirSync(join(SNAP, 'verify-logs'));
if (FROM !== '.') console.log(`tree taken from ${FROM}`);
for (const part of ['src', 'programs', 'test', 'build.mjs', 'lang']) if (existsSync(join(from, part))) cpSync(join(from, part), join(SNAP, part), { recursive: true });
if (FROM !== '.') { rmSync(join(SNAP, 'test', 'lead'), { recursive: true, force: true }); cpSync(join(HOME, 'test', 'lead'), join(SNAP, 'test', 'lead'), { recursive: true }); } // the lead's own files are always the live ones
const logOf = (name) => join(SNAP, 'verify-logs', `gate-${name}.log`);
let fail = false;
const built = spawnSync(process.execPath, ['build.mjs', '--out', 'build/lead.html'], { cwd: SNAP, encoding: 'utf8' });
writeFileSync(logOf('build'), (built.stdout || '') + (built.stderr || ''));
const buildLog = readFileSync(logOf('build'), 'utf8').trimEnd().split('\n');
if (built.status !== 0) die(`build failed\n${buildLog.slice(-5).join('\n')}`);
console.log(buildLog.at(-1));
const warned = buildLog.filter((l) => /warn|missing/i.test(l));
if (warned.length) { console.log(`build warned:\n${warned.slice(0, 5).join('\n')}`); fail = true; }

// ── what a row can depend on ──────────────────────────────────────────────────────────────────────────────────────
const sha = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest('hex'); };
const hashes = new Map(), fileHash = (path) => { if (!hashes.has(path)) hashes.set(path, sha(readFileSync(path))); return hashes.get(path); };
const walk = (dir, out = []) => {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.isDirectory()) walk(join(dir, e.name), out); else if (e.isFile()) out.push(join(dir, e.name));
  }
  return out;
};
const rel = (path) => relative(SNAP, path);
const treeFiles = ['src', 'programs', 'lang', 'test'].filter((d) => existsSync(join(SNAP, d))).flatMap((d) => walk(join(SNAP, d))).concat(join(SNAP, 'build.mjs'));
const treeHash = sha(treeFiles.map((f) => `${rel(f)}\0${fileHash(f)}\n`).join(''));
const pageHash = fileHash(join(SNAP, 'build/lead.html'));
// The files a test is made of: what it imports, and what those import. A file that reads the disk, starts a process or
// imports by a computed name can depend on anything: its row is keyed on the whole tree instead.
const CLEAN = new Set(['test/browser.mjs', 'test/tour/engine.mjs', 'test/panels/engine.mjs', 'test/render/engine.mjs', 'test/shard.mjs']); // read the disk only to find the browser and to take a slot
const READS = /\b(?:readFileSync|readFile|readdirSync|readdir|createReadStream|openSync|opendirSync|existsSync|statSync|lstatSync|globSync)\s*\(|['"](?:node:)?child_process['"]|\bimport\s*\(\s*(?!['"])/;
const IMPORTS = [/\b(?:import|export)\b[^'"`;()]*?\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g];
function depsOf(entry) {
  const seen = new Set(), todo = [join(SNAP, entry)];
  let open = false; // true: it can depend on more than the files found
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    if (!existsSync(file) || !file.startsWith(SNAP + '/')) { open = true; continue; }
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    if (READS.test(text) && !CLEAN.has(rel(file))) open = true;
    for (const re of IMPORTS) for (const m of text.matchAll(re)) if (m[1].startsWith('.')) todo.push(resolve(dirname(file), m[1]));
  }
  return open ? `tree ${treeHash}` : sha([...seen].sort().map((f) => `${rel(f)}\0${fileHash(f)}\n`).join(''));
}
const tools = [process.version, process.arch, release()];
try {
  const found = (await import(pathToFileURL(join(SNAP, 'test/browser.mjs')).href)).locate();
  tools.push(found.pkg, JSON.parse(readFileSync(join(found.pkg, 'package.json'), 'utf8')).version, String(found.build));
} catch (e) { tools.push(`no browser found: ${e.message}`); }
const selfHash = fileHash(SELF);
// Variables a test reads for a narrower or other run: the gate's rows never have them.
const env = { ...process.env, PAK_PAGE: 'build/lead.html', PAK_BROWSERS: String(Math.max(4, JOBS)) };
for (const name of ['ONLY', 'SECONDS', 'STOPS', 'SIZE', 'OUT', 'NO_CALM', 'PAK_SHARD', 'PAK_ENGINE', 'PAK_GATE_FROM']) delete env[name];
const keyOf = (unit) => sha(JSON.stringify([selfHash, unit.id, unit.args, unit.env, pageHash, depsOf(unit.args.find((a) => /^test\//.test(a))), tools]));

// ── the rows, from gate.sh ────────────────────────────────────────────────────────────────────────────────────────
const sh = readFileSync(join(SNAP, 'test/lead/gate.sh'), 'utf8');
const rows = [...sh.matchAll(/^run (\S+) node (.+)$/gm)].map(([, name, rest]) => ({ name, args: rest.trim().split(/\s+/) }));
// gate.sh runs two more things by hand, the shell tests and the hooks: they are added below. Anything else is new to this file.
const BY_HAND = [/^node test\/shell\.test\.mjs > verify-logs\/gate-shell\.log 2>&1; code=\$\?$/, /^if node --test --test-name-pattern="\$pattern" test\/shell\.test\.mjs > verify-logs\/gate-shell-again\.log /, /^node test\/lead\/hooks\.mjs > verify-logs\/gate-hooks(-index)?\.log 2>&1/, /^node build\.mjs --out build\/lead\.html /];
const unknown = sh.split('\n').map((l) => l.trim()).filter((l) => !l.startsWith('#') && /(^|[\s;|&(])node\s/.test(l) && !/^run \S+ node /.test(l) && !BY_HAND.some((re) => re.test(l)));
if (unknown.length || !rows.length) die(`test/lead/gate.sh runs something this file does not know, so it cannot stand in for it:\n${unknown.join('\n') || '(no row found)'}`);
rows.push({ name: 'shell', args: ['test/shell.test.mjs'] }, { name: 'hooks', args: ['test/lead/hooks.mjs'] });
if (ONLY.length) { const wrong = ONLY.filter((name) => !rows.some((r) => r.name === name)); if (wrong.length) die(`no such row: ${wrong.join(', ')}`); rows.splice(0, rows.length, ...rows.filter((r) => ONLY.includes(r.name))); }
const units = [];
for (const row of rows) {
  const n = SHARES[row.name] || 1;
  for (let i = 0; i < n; i++) {
    const unit = { id: n > 1 ? `${row.name}.${i + 1}` : row.name, row: row.name, args: row.args, env: {}, share: n > 1 ? [i, n] : null };
    if (n > 1) unit.env.PAK_SHARD = `${i}/${n}`;
    if (row.name === 'shell') unit.env.PAK_PAGE = `build/shell-${i + 1}.html`; // the shell tests build their page themselves: one each, compared with the gate's below
    units.push(unit);
  }
}

// ── running ───────────────────────────────────────────────────────────────────────────────────────────────────────
const LIMIT = 20 * 60e3; // ms: nothing may hang for ever
function run(unit, { name = unit.id, args = unit.args, more = {} } = {}) {
  return new Promise((done) => {
    const t0 = Date.now(), fd = openSync(logOf(name), 'w');
    const child = spawn(process.execPath, args, { cwd: SNAP, env: { ...env, ...unit.env, ...more }, stdio: ['ignore', fd, fd] });
    children.add(child);
    const timer = setTimeout(() => child.kill('SIGKILL'), LIMIT);
    child.on('close', (code, signal) => { clearTimeout(timer); children.delete(child); closeSync(fd); done({ code: signal ? 124 : code, seconds: (Date.now() - t0) / 1000 }); });
  });
}
const SIGNS = /^(flash gate:|ℹ (tests|pass|fail) |share \d+ of \d+: took |hooks: |HOOKS OK)/; // the lines of a log that the gate reads again
const signsOf = (name) => readFileSync(logOf(name), 'utf8').split('\n').filter((l) => SIGNS.test(l));
const readJSON = (path, or) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return or; } };
const times = readJSON(join(CACHE, 'times.json'), {});
const result = new Map(); // unit id -> { code, seconds, signs, kept, alone }
const remember = (unit, r) => {
  if (r.code !== 0) return;
  times[unit.id] = Math.round(r.seconds * 10) / 10;
  writeFileSync(join(CACHE, `${unit.key}.json`), JSON.stringify({ unit: unit.id, seconds: r.seconds, signs: r.signs, alone: !!r.alone, at: new Date().toISOString(), page: pageHash }));
};
const secs = (s) => `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
const todo = [];
for (const unit of units) {
  unit.key = keyOf(unit);
  const kept = flag('--fresh') ? null : readJSON(join(CACHE, `${unit.key}.json`), null);
  if (kept) { result.set(unit.id, { code: 0, seconds: 0, signs: kept.signs, kept }); console.log(`${unit.id} remembered: it passed on these bytes ${kept.at.slice(0, 16).replace('T', ' ')} UTC (${secs(kept.seconds)}${kept.alone ? ', alone' : ''})`); } else todo.push(unit);
}
todo.sort((a, b) => (times[b.id] ?? 60) - (times[a.id] ?? 60)); // the longest first
/** The shell tests built their own copy of the page: it must be the page the other rows tested. */
const samePage = (unit) => !unit.env.PAK_PAGE || (existsSync(join(SNAP, unit.env.PAK_PAGE)) && fileHash(join(SNAP, unit.env.PAK_PAGE)) === pageHash);
await new Promise((done) => {
  let running = 0;
  const pump = () => {
    while (running < JOBS && todo.length) {
      const unit = todo.shift();
      running++;
      run(unit).then((r) => {
        r.signs = signsOf(unit.id);
        if (r.code === 0 && !samePage(unit)) { r.code = 1; r.why = `it built a page that is not build/lead.html`; }
        result.set(unit.id, r);
        console.log(`${unit.id} exit ${r.code}  ${secs(r.seconds)}${r.why ? `  (${r.why})` : ''}`);
        remember(unit, r);
        running--;
        pump();
      });
    }
    if (!running && !todo.length) done();
  };
  pump();
});

// ── what failed beside the others is run again alone ──────────────────────────────────────────────────────────────
for (const unit of units) {
  const r = result.get(unit.id);
  if (r.code === 0 || r.why) continue;
  if (unit.row === 'shell') {
    // gate.sh's way: every test that failed is run again by its name, alone; all of them must pass.
    const names = [...new Set(readFileSync(logOf(unit.id), 'utf8').split('\n').filter((l) => /^✖ /.test(l) && !/^✖ (shell|failing tests|without a browser)/.test(l)).map((l) => l.replace(/^✖ /, '').replace(/ \([0-9.]+ms\)$/, '')))].sort();
    let ok = names.length > 0;
    for (const [k, name] of names.entries()) {
      const pattern = name.replace(/[\][().*+?^$|\\{}]/g, '.');
      const again = await run(unit, { name: `${unit.id}-again-${k + 1}`, args: ['--test', `--test-name-pattern=${pattern}`, 'test/shell.test.mjs'], more: { PAK_SHARD: '0/1', PAK_PAGE: 'build/shell-again.html' } });
      const passed = again.code === 0 && fileHash(join(SNAP, 'build/shell-again.html')) === pageHash;
      hashes.delete(join(SNAP, 'build/shell-again.html'));
      console.log(`  shell: "${name}" failed beside the others, ${passed ? 'passed alone' : 'FAILS alone too'}  ${secs(again.seconds)}`);
      if (!passed) ok = false;
    }
    if (!names.length) console.log(`  ${unit.id}: failed without naming a test (see verify-logs/gate-${unit.id}.log)`);
    if (ok) { r.code = 0; r.alone = true; remember(unit, r); }
    continue;
  }
  const again = await run(unit, { name: `${unit.id}-alone` });
  console.log(`  ${unit.id}: failed beside the others, ${again.code === 0 ? 'passed alone' : 'FAILS alone too'}  ${secs(again.seconds)}`);
  if (again.code === 0) { Object.assign(r, { code: 0, alone: true, seconds: again.seconds, signs: signsOf(`${unit.id}-alone`) }); remember(unit, r); }
}
writeFileSync(join(CACHE, 'times.json'), JSON.stringify(times));

// ── the verdict ───────────────────────────────────────────────────────────────────────────────────────────────────
for (const row of rows) {
  const mine = units.filter((u) => u.row === row.name), bad = mine.filter((u) => result.get(u.id).code !== 0);
  if (bad.length) { fail = true; console.log(`${row.name} FAILED${mine.length > 1 ? `: ${bad.map((u) => u.id).join(', ')}` : ''}  (verify-logs/gate-${bad[0].id}.log)`); continue; }
  const signs = mine.flatMap((u) => result.get(u.id).signs);
  if (mine.length > 1) {
    // The shares of a row must add up to all of its cases.
    const said = mine.map((u) => (result.get(u.id).signs.find((l) => /^share \d+ of \d+: took /.test(l)) || '').match(/^share (\d+) of (\d+): took (\d+) of (\d+) cases/));
    const whole = said.every((m, k) => m && +m[1] === k + 1 && +m[2] === mine.length && +m[4] === +said[0][4]) && said.reduce((sum, m) => sum + +m[3], 0) === +said[0][4];
    if (!whole) { fail = true; console.log(`${row.name} FAILED: its ${mine.length} shares do not add up to all of its cases (${said.map((m) => (m ? `${m[3]} of ${m[4]}` : 'nothing said')).join(', ')}): does its test know PAK_SHARD?`); continue; }
    console.log(`${row.name}: ${said[0][4]} cases in ${mine.length} shares (${said.map((m) => m[3]).join(' + ')})`);
  }
  if (row.name === 'flash') {
    // flash-gate.mjs lets at most two rows through that watched a window where nothing switched: that holds for the whole row.
    const through = signs.filter((l) => /^flash gate: let through/.test(l)), n = signs.reduce((sum, l) => sum + +(l.match(/^flash gate: OK, (\d+) rows/)?.[1] || 0), 0);
    if (through.length > 2) { fail = true; console.log(`flash FAILED: ${through.length} rows watched windows where nothing switched`); continue; }
    console.log(`flash gate: OK, ${n} rows, none over 3 a second${signs.some((l) => /measured only when run alone/.test(l)) ? `; ${signs.filter((l) => /measured only when run alone/.test(l)).map((l) => l.replace(/^.*?; (measured only when run alone: [^;]*).*$/, '$1')).join('; ')}` : ''}`);
    for (const l of through) console.log(l);
  }
  if (row.name === 'shell') {
    const count = (what) => signs.reduce((sum, l) => sum + +(l.match(new RegExp(`^ℹ ${what} (\\d+)`))?.[1] || 0), 0);
    console.log(`ℹ tests ${count('tests')} ℹ pass ${count('pass')} ℹ fail ${count('fail')}${mine.some((u) => result.get(u.id).alone) ? '  (failures passed alone, see above)' : ''}`);
  }
  if (row.name === 'hooks') for (const l of signs) console.log(l);
}
for (const f of readdirSync(join(SNAP, 'verify-logs'), { withFileTypes: true })) if (f.isFile()) copyFileSync(join(SNAP, 'verify-logs', f.name), join(HOME, 'verify-logs', f.name));
const ran = units.filter((u) => !result.get(u.id).kept), work = ran.reduce((sum, u) => sum + result.get(u.id).seconds, 0), alone = units.filter((u) => result.get(u.id).alone && !result.get(u.id).kept);
const tally = `${rows.length} rows as ${units.length} runs: ${ran.length} run now (${secs(work)} of work, ${JOBS} at a time), ${units.length - ran.length} remembered${alone.length ? `, ${alone.length} passed only alone (${alone.map((u) => u.id).join(', ')})` : ''}`;
if (ONLY.length) { console.log(`PARTIAL RUN (--only ${ONLY.join(',')}) in ${secs((Date.now() - began) / 1000)}: ${fail ? 'something FAILED' : 'these rows passed'}; no verdict, nothing written for a promotion. ${tally}`); process.exit(fail ? 1 : 0); }
if (fail) { console.log(`GATE FAILED in ${secs((Date.now() - began) / 1000)}: index.html left as it is. ${tally}`); process.exit(1); }
copyFileSync(join(SNAP, 'build/lead.html'), join(HOME, 'build/lead.html'));
writeFileSync(join(HOME, 'build/lead.ok'), spawnSync('shasum', ['build/lead.html'], { cwd: HOME, encoding: 'utf8' }).stdout);
console.log(`GATE OK on build/lead.html (${readFileSync(join(HOME, 'build/lead.html')).length} bytes) in ${secs((Date.now() - began) / 1000)}. ${tally}`);
console.log(`to promote: copy build/gate-fast-tree/{src,test,programs} over the live ones if the tree came from elsewhere, then sh test/lead/gate.sh --promote-only`);
if (flag('--promote')) process.exit(spawnSync('sh', ['test/lead/gate.sh', '--promote-only'], { cwd: HOME, stdio: 'inherit' }).status ?? 1);
