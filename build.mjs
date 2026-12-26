#!/usr/bin/env node
// Bundles src/main.js and everything it imports into one self-contained page (build/tree.html unless --out names another;
// never index.html: see build()).
//
// Accepted module forms (SPEC section 9), each starting at column 0:
//   import { a, b } from './rel.js';
//   export function NAME   export class NAME   export const NAME   export { a, b };
// Anything else stops the build with the file and line. Modules are ordered by depth-first import
// order, so the same sources always give the same bytes.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC = join(ROOT, 'src');
const ENTRY = join(SRC, 'main.js');
const ASSETS_ID = join(SRC, 'assets.js');

// ─────────────────────────────────────────────────────────────────────────────────────────────
// HOOK FOR THE LEAD. Whatever JSON-safe object this returns (it may be async) is what
//   import { ASSETS } from './assets.js';
// gives inside src/ (there is no such file on disk). Read text files here, run the assembler, etc.
async function assets() {
  // The programs' source text. The page assembles it with its own assembler when it starts.
  const { programSource } = await import(pathToFileURL(join(ROOT, 'programs/load.mjs')).href);
  const programs = {};
  for (const name of ['boot', 'monitor', 'game', 'automaton']) programs[name] = { source: programSource(name) };
  return { programs };
}
// ─────────────────────────────────────────────────────────────────────────────────────────────

const IDENT = '[A-Za-z_$][\\w$]*';
const LIST = `\\{\\s*(?:${IDENT}\\s*,\\s*)*(?:${IDENT}\\s*,?\\s*)?\\}`;
const IMPORT = new RegExp(`^import\\s*(${LIST})\\s*from\\s*(['"])(\\.{1,2}/[^'"\\n]+\\.js)\\2;?`, 'gm');
const EXPORT_DECL = new RegExp(`^export\\s+(function|class|const)\\s+(${IDENT})`, 'gm');
const EXPORT_LIST = new RegExp(`^export\\s*(${LIST});?`, 'gm');
const names = (list) => list.slice(1, -1).split(',').map((n) => n.trim()).filter(Boolean);
const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const blankLines = (text) => '\n'.repeat(text.split('\n').length - 1);

function fail(file, line, message) {
  throw new Error(`${relative(ROOT, file)}:${line}: ${message}`);
}

function transform(file, source) {
  const deps = [];
  const exported = new Set();
  let code = source.replace(IMPORT, (all, list, _q, spec, index) => {
    deps.push({ file: resolve(dirname(file), spec), names: names(list), line: lineOf(source, index) });
    return `const { ${names(list).join(', ')} } = __mod[${deps.length - 1}];${blankLines(all)}`;
  });
  code = code.replace(EXPORT_DECL, (_all, kind, name) => (exported.add(name), `${kind} ${name}`));
  code = code.replace(EXPORT_LIST, (all, list) => (names(list).forEach((n) => exported.add(n)), blankLines(all)));

  const odd = /^(?:import|export)\b.*/m.exec(code);
  if (odd) fail(file, lineOf(code, odd.index), `unsupported form: ${odd[0].trim()}`);
  const dynamic = /^(?!\s*(?:\/\/|\*)).*?\bimport\s*(?:\(|\.\s*meta)/m.exec(code);
  if (dynamic) fail(file, lineOf(code, dynamic.index), 'dynamic import and import.meta are not supported');
  try {
    // Same wrapper as in the page, on one line, so the reported line is the source line.
    new vm.Script(`(function(__mod){'use strict';${code}\n})`, { filename: relative(ROOT, file) });
  } catch (error) {
    const at = /:(\d+)\n/.exec(error.stack);
    fail(file, at ? at[1] : 1, error.message);
  }
  return { file, code, deps, exported };
}

// Every string the page can show must exist, in both languages. The real build stops on a gap;
// a private `--out` build only warns, so one builder's half-written text never blocks another.
async function checkStrings(order) {
  const load = (file) => import(pathToFileURL(file).href + '?t=' + Date.now());
  const { STR } = await load(join(SRC, 'strings.js'));
  const en = { ...STR.en };
  const uk = { ...STR.uk };
  const used = new Map();
  for (const mod of order) {
    if (mod.file === ASSETS_ID) continue;
    const source = readFileSync(mod.file, 'utf8');
    for (const m of source.matchAll(/(?:\bt\(\s*|labelKey:\s*|textKey:\s*|titleKey:\s*)'([^'\n]+)'\s*[,)}]/g)) {
      if (!used.has(m[1])) used.set(m[1], `${relative(ROOT, mod.file)}:${lineOf(source, m.index)}`);
    }
    for (const name of mod.exported) {
      if (!name.endsWith('_TEXT')) continue;
      const table = (await load(mod.file))[name];
      Object.assign(en, table.en);
      Object.assign(uk, table.uk);
    }
  }
  const problems = [];
  for (const key of Object.keys(en)) if (!(key in uk)) problems.push(`no Ukrainian text for "${key}"`);
  for (const key of Object.keys(uk)) if (!(key in en)) problems.push(`no English text for "${key}"`);
  for (const [key, where] of used) if (!(key in en)) problems.push(`${where}: no text for "${key}"`);
  // Names built at run time: one per block of the machine, per gate type, per speed.
  const { GateMachine } = await load(join(SRC, 'gatemachine.js'));
  const netlist = new GateMachine(new Uint8Array(0x20000)).netlist;
  for (const block of netlist.blockList) {
    for (const key of [`block.${block.id}`, `ex.block.${block.id}`]) if (!(key in en)) problems.push(`no text for "${key}"`);
  }
  return problems;
}

export async function build({ quiet = false, out: outFile = null } = {}) {
  const started = performance.now();
  const data = JSON.stringify(await assets());
  const done = new Map();
  const order = [];

  const visit = (file, trail, from) => {
    if (trail.includes(file)) {
      fail(from.file, from.line, `import cycle: ${[...trail, file].map((f) => relative(SRC, f)).join(' -> ')}`);
    }
    if (done.has(file)) return done.get(file);
    if (file !== ASSETS_ID && !existsSync(file)) fail(from.file, from.line, `no such module: ${relative(ROOT, file)}`);
    const source = file === ASSETS_ID ? `export const ASSETS = ${data};` : readFileSync(file, 'utf8');
    const mod = transform(file, source);
    for (const dep of mod.deps) {
      const target = visit(dep.file, [...trail, file], { file, line: dep.line });
      const missing = dep.names.find((n) => !target.exported.has(n));
      if (missing) fail(file, dep.line, `${relative(SRC, dep.file)} does not export ${missing}`);
    }
    mod.id = order.length;
    order.push(mod);
    done.set(file, mod);
    return mod;
  };
  visit(ENTRY, [], { file: ENTRY, line: 1 });

  const parts = order.map((mod) => {
    const deps = mod.deps.map((d) => `__m${done.get(d.file).id}`).join(', ');
    return `// ${relative(SRC, mod.file)}\nconst __m${mod.id} = (function (__mod) {\n${mod.code.trim()}\n` +
      `return { ${[...mod.exported].join(', ')} };\n})([${deps}]);`;
  });
  // Inside strings, templates and regular expressions these escapes mean the same text; they keep
  // the HTML parser from ending the script early.
  const bundle = `(function () {\n'use strict';\n${parts.join('\n\n')}\n})();`
    .replace(/<\/(?=script)/gi, '<\\/').replace(/<!--/g, '<\\!--');
  new vm.Script(bundle, { filename: 'bundle.js' });

  const problems = await checkStrings(order);
  if (problems.length) {
    const list = problems.slice(0, 40).map((p) => `  ${p}`).join('\n');
    if (!outFile) throw new Error(`${problems.length} missing strings:\n${list}`);
    if (!quiet) console.warn(`warning: ${problems.length} missing strings (the real build will stop on these):\n${list}`);
  }

  const { cssVars } = await import(pathToFileURL(join(SRC, 'ui/tokens.js')).href);
  let html = readFileSync(join(SRC, 'index.template.html'), 'utf8');
  for (const [mark, text] of [['/*{{TOKENS}}*/', cssVars()], ['/*{{BUNDLE}}*/', bundle]]) {
    if (html.split(mark).length !== 2) throw new Error(`src/index.template.html must contain ${mark} exactly once`);
    html = html.replace(mark, () => text);
  }
  // `--out build/name.html` writes a private copy, so a builder never replaces the page others test.
  // With no `out` the build goes to build/tree.html. index.html is NEVER written here: the page is only ever replaced
  // by `sh test/lead/gate.sh --promote-only`, which copies a file that passed the gate. (On 24 Dec at 08:33 UTC a test
  // run without PAK_PAGE built the working tree straight into index.html while its gate was still running.)
  const out = resolve(ROOT, outFile || 'build/tree.html');
  if (out === join(ROOT, 'index.html')) throw new Error('build.mjs does not write index.html: build to build/<name>.html; only the gate promotes the page');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  const bytes = Buffer.byteLength(html);
  if (!quiet) {
    console.log(`${relative(ROOT, out)}  ${(bytes / 1024).toFixed(1)} KB  ${order.length} modules  ${Math.round(performance.now() - started)} ms`);
  }
  return { out, bytes, modules: order.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--out');
  build({ out: at > 0 ? process.argv[at + 1] : null }).catch((error) => {
    console.error(`build failed: ${error.message}`);
    process.exit(1);
  });
}
