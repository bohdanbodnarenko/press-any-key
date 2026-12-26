import { execFileSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { locate } from '../../test/browser.mjs';

// The same Playwright and the same WebKit build as the tests in test/ (see test/browser.mjs).
const found = locate(), { chromium, webkit } = createRequire(import.meta.url)(found.pkg);

const chromePath = process.env.PAK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// Chrome on a Mac keeps its code-sign clones beside this user's cache folder.
const userFolder = () => { try { return dirname(execFileSync('getconf', ['DARWIN_USER_CACHE_DIR'], { encoding: 'utf8' }).trim()); } catch { return dirname(tmpdir()); } };
const clonePath = join(userFolder(), 'X', 'com.google.Chrome.code_sign_clone');

export function engineSettings(env = process.env) {
  const engine = env.PAK_ENGINE ?? 'webkit';
  if (!['webkit', 'chrome'].includes(engine)) throw new Error('PAK_ENGINE must be webkit or chrome');
  const scale = env.PAK_DPR === undefined ? null : Number(env.PAK_DPR);
  if (scale !== null && (!Number.isFinite(scale) || scale <= 0)) throw new Error('PAK_DPR must be a positive number');
  return { engine, scale, allowPartial: env.PAK_ALLOW_PARTIAL === '1' };
}

export function density({ engine, scale }, mobile) {
  return scale ?? (engine === 'chrome' ? (mobile ? 3 : 2) : 1);
}

export async function launch({ engine, profileRoot }) {
  const signals = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };
  if (engine === 'webkit') {
    return webkit.launch({ ...signals, executablePath: found.executablePath, headless: true, timeout: 15_000 });
  }
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = profileRoot;
  try {
    return await chromium.launch({ ...signals, executablePath: chromePath, headless: true, timeout: 30_000,
      args: ['--disable-features=MacAppCodeSignClone'] });
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
}

export async function graphics(browser, { engine }) {
  if (engine !== 'chrome') return null;
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { gpu } = await cdp.send('SystemInfo.getInfo');
    return gpu.auxAttributes?.glRenderer ?? gpu.devices?.[0]?.deviceString ?? null;
  } finally {
    await cdp.detach();
  }
}

export async function chromeClones(startedMs) {
  try {
    const entries = [];
    for (const name of (await readdir(clonePath)).sort()) {
      try {
        const info = await stat(join(clonePath, name));
        entries.push({ name, createdAt: info.birthtime.toISOString(), modifiedAt: info.mtime.toISOString(), newer: Math.max(info.birthtimeMs, info.mtimeMs) > startedMs });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return { directory: clonePath, startedAt: new Date(startedMs).toISOString(), entries };
  } catch (error) {
    return { directory: clonePath, error: error.message };
  }
}
