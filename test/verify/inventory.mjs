// Is every test on disk also in ./verify.sh? node test/verify/inventory.mjs   Exit 1 if one is not.
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROWS, FILES, FOLDERS, LEFT_OUT } from './plan.mjs';

process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const disk = [];
const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) {
  if (e.isDirectory()) { if (!['results', 'node_modules', 'expected'].includes(e.name)) walk(join(dir, e.name)); }
  else if (/\.(mjs|cjs|js|sh)$/.test(e.name)) disk.push(join(dir, e.name));
} };
FOLDERS.forEach(walk);

const known = new Map(FILES.map((f) => [f.file, f.use]));
for (const row of ROWS) for (const word of row.cmd) if (/\.mjs$/.test(word) && !word.startsWith('.') && word !== 'build.mjs') known.set(word, `row ${row.name}`);
const problems = [];
for (const file of disk) if (!known.has(file)) problems.push(`on disk, but ./verify.sh does not know it: ${file}`);
// A tool that is gone tests nothing, so it is only said; a test that is gone is a failure.
for (const [file, use] of known) if (!existsSync(file)) { if (use === 'tool') console.log(`  gone      ${file}: a tool, checks nothing`); else problems.push(`./verify.sh needs it, but it is not on disk: ${file}`); }
for (const { file, use } of FILES) if (use.startsWith('part of ') && !ROWS.some((r) => r.name.startsWith(use.slice(8)))) problems.push(`${file} is ${use}, which is no row`);

const count = (test) => [...known.values()].filter(test).length;
console.log(`${disk.length} scripts in ${FOLDERS.join(', ')}: ${count((u) => u.startsWith('row'))} run by a row, ${count((u) => u.startsWith('part'))} run as a part of one, ${count((u) => u === 'tool')} are tools`);
for (const { file, use, why } of FILES) if (use === 'tool') console.log(`  tool      ${file}: ${why}`);
for (const [what, why] of LEFT_OUT) console.log(`  left out  ${what}: ${why}`);
if (problems.length) { console.log(problems.join('\n')); process.exitCode = 1; }
