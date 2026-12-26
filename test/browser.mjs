// Launches headless WebKit through a Playwright that is already on this machine. Installs nothing.
// The package "playwright-core" is looked for in the folders named in PAK_PLAYWRIGHT (node_modules folders,
// separated as in PATH), then in every node_modules from this project upwards; the WebKit build in
// Playwright's own store (PLAYWRIGHT_BROWSERS_PATH, or its usual place in the home folder).
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// PAK_PAGE=build/name.html tests a private build instead of index.html.
export const PAGE = pathToFileURL(resolve(ROOT, process.env.PAK_PAGE || 'index.html')).href;
export const SIZES = [
  { name: '1440x900', width: 1440, height: 900, scale: 2 },
  { name: '1024x768', width: 1024, height: 768, scale: 2 },
  { name: '390x844', width: 390, height: 844, scale: 3, phone: true },
];

const BROWSERS = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
const PLACES = (process.env.PAK_PLAYWRIGHT || '').split(delimiter).filter(Boolean).map((p) => resolve(p));
for (let at = ROOT; ; at = dirname(at)) { PLACES.push(join(at, 'node_modules')); if (dirname(at) === at) break; }

const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };

function packages() {
  const found = [];
  for (const base of PLACES) {
    const dirs = [base];
    for (const entry of list(join(base, '.pnpm'))) {
      if (/^playwright(-core)?@/.test(entry)) dirs.push(join(base, '.pnpm', entry, 'node_modules'));
    }
    for (const dir of dirs) {
      const path = join(dir, 'playwright-core');
      const manifest = join(path, 'browsers.json');
      if (!existsSync(manifest)) continue;
      const webkit = JSON.parse(readFileSync(manifest, 'utf8')).browsers.find((b) => b.name === 'webkit');
      if (webkit) found.push({ path, wants: webkit.revision });
    }
  }
  return found;
}

/** Which package drives which browser: an exact build match if there is one, else the newest build. */
export function locate() {
  const builds = list(BROWSERS).map((d) => /^webkit-(\d+)$/.exec(d)?.[1])
    .filter((b) => b && existsSync(join(BROWSERS, `webkit-${b}`, 'pw_run.sh'))).sort((a, b) => b - a);
  const found = packages();
  if (!builds.length) throw new Error(`No WebKit build in ${BROWSERS}. The browser tests need one; nothing is installed for you.`);
  if (!found.length) throw new Error(`No playwright-core package. Name its node_modules folder in PAK_PLAYWRIGHT, or put it in one of:\n  ${PLACES.join('\n  ')}`);
  const exact = found.find((p) => builds.includes(p.wants));
  const pkg = exact || found[0], build = exact ? exact.wants : builds[0];
  return { pkg: pkg.path, wants: pkg.wants, build, exact: !!exact, executablePath: join(BROWSERS, `webkit-${build}`, 'pw_run.sh') };
}

// At most PAK_BROWSERS (default 2) test processes hold a browser at the same time, across every
// builder: the Mac is in use. A process takes one slot (a folder in build/tmp with its pid) before its
// first launch and gives it back when it ends; a slot whose process is gone is taken over. A process
// that has waited ten minutes goes ahead anyway, so nothing can hang for ever.
const SLOTS = Math.max(1, +(process.env.PAK_BROWSERS || 2));
let slot = null;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function takeSlot() {
  if (slot) return;
  const base = join(ROOT, 'build', 'tmp');
  mkdirSync(base, { recursive: true });
  const t0 = Date.now();
  let said = false;
  for (;;) {
    for (let i = 0; i < SLOTS; i++) {
      const dir = join(base, `webkit-slot-${i}`);
      try {
        mkdirSync(dir);
      } catch {
        let pid = 0, age = 0;
        try { pid = +readFileSync(join(dir, 'pid'), 'utf8'); } catch { /* being written */ }
        try { age = Date.now() - statSync(dir).mtimeMs; } catch { /* just removed */ }
        if ((pid && !alive(pid)) || (!pid && age > 5000)) rmSync(dir, { recursive: true, force: true });
        continue;
      }
      writeFileSync(join(dir, 'pid'), String(process.pid));
      slot = dir;
      process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } });
      for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => process.exit(130));
      return;
    }
    if (Date.now() - t0 > 600000) return;
    if (!said && Date.now() - t0 > 3000) { said = true; console.warn(`note: waiting for one of ${SLOTS} browser slots (build/tmp/webkit-slot-*).`); }
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 600));
  }
}

let told = false;
export async function launch() {
  await takeSlot();
  const at = locate();
  if (!at.exact && !told) {
    told = true;
    console.warn(`note: playwright-core expects WebKit ${at.wants}, installed is ${at.build}; using ${at.build} by explicit path.`);
  }
  const { webkit } = createRequire(import.meta.url)(at.pkg);
  try {
    return await webkit.launch({ headless: true, executablePath: at.executablePath, timeout: 30000 });
  } catch (error) {
    throw new Error(`WebKit ${at.build} did not start with ${at.pkg} (expects ${at.wants}): ${error.message}`);
  }
}

/**
 * A page with index.html open. Collects page errors in page.problems.
 * phone: touch and mobile viewport (Playwright has no wheel there); hash: opening link.
 */
export async function open(browser, size, { hash = '', phone = !!size.phone, scale = size.scale, lang = 'en', reduced = false, hinted = true, init } = {}) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height }, deviceScaleFactor: scale,
    isMobile: phone, hasTouch: phone, locale: lang === 'uk' ? 'uk-UA' : 'en-US', reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  if (hinted) await context.addInitScript(() => { try { localStorage.setItem('press-any-key.hinted', '1'); } catch { /* private */ } });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.problems.push(m.text()); });
  await page.goto(PAGE + hash);
  await page.waitForFunction(() => !!globalThis.pressAnyKey);
  return page;
}
