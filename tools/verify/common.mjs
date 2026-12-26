import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installCameraPrototypeAdapter, isCameraPrototype } from './camera-prototype.mjs';
import { auditChrome, cleanupProfileRoot } from './browser-guard.mjs';
import { hostLoad, loadRow } from './load.mjs';
import { density, engineSettings, graphics, launch } from './engine.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
export const desktop = { width: 1440, height: 900 };
export const mobile = { width: 390, height: 844 };
export const viewports = [desktop, { width: 1024, height: 768 }, mobile];


export function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'position';
}

export async function cli(name, run, beforeLaunch) {
  try {
    const [file, output, ...rest] = process.argv.slice(2);
    if (!file || rest.length) throw new Error(`Usage: node ${name}.mjs PAGE.html [OUTPUT_DIRECTORY]`);
    const input = resolve(file);
    const out = output ? resolve(output) : join(directory, 'results', slug(basename(dirname(input))), slug(basename(input, '.html')), name);
    await access(input);
    await mkdir(out, { recursive: true });
    const settings = engineSettings();
    await beforeLaunch?.();
    const startedMs = Date.now();
    const chrome = settings.engine === 'chrome';
    const profileRoot = chrome ? await realpath(await mkdtemp('/tmp/pkv-')) : null;
    const guard = chrome ? spawn(process.execPath, [join(directory, 'browser-guard.mjs'), 'watch', String(process.pid), profileRoot, out, String(startedMs)], {
      detached: true, stdio: 'ignore'
    }) : null;
    guard?.unref();
    const parent = process.ppid;
    let launching = launch({ ...settings, profileRoot });
    async function restartBrowser(disconnected) {
      if (finishing) throw new Error('Browser shutdown is in progress');
      const current = await launching;
      if (current !== disconnected || current.isConnected()) return current;
      launching = launch({ ...settings, profileRoot });
      return launching;
    }
    let finishing;
    function finish() {
      finishing ??= (async () => {
        try {
          const browser = await launching.catch(() => null);
          await browser?.close();
        } finally {
          if (chrome) {
            const { clones, left } = await auditChrome(out, profileRoot, startedMs);
            const entries = clones.entries?.map(entry => `${entry.name}${entry.newer ? ' (newer than start)' : ''}`).join(', ');
            console.log(`Chrome clone directory after close: ${clones.error ?? (entries || 'empty')}`);
            console.log(`Owned headless Chrome processes after close: ${left.length}`);
            if (left.length) process.exitCode = 1;
            else {
              await cleanupProfileRoot(profileRoot);
              guard?.kill();
            }
          }
        }
      })();
      return finishing;
    }
    let interrupted = false;
    const stop = code => {
      if (interrupted) return;
      interrupted = true;
      const deadline = setTimeout(() => process.exit(code), 12_000);
      void finish().catch(error => console.error(error.message)).finally(() => {
        clearTimeout(deadline);
        process.exit(code);
      });
    };
    const signals = { SIGTERM: 143, SIGINT: 130, SIGHUP: 129 };
    const handlers = Object.fromEntries(Object.entries(signals).map(([signal, code]) => [signal, () => stop(code)]));
    for (const [signal, handler] of Object.entries(handlers)) process.on(signal, handler);
    const watchParent = setInterval(() => {
      if (parent > 1 && process.ppid !== parent) stop(143);
    }, 400).unref();
    let result;
    try {
      const browser = await launching;
      const gpu = await graphics(browser, settings);
      result = await run({ ...settings, browser, getBrowser: () => launching, restartBrowser, gpu, file: input, url: pathToFileURL(input).href, out, reducedMotion: 'no-preference', errors: [], afterReadyTasks: [], harnessRetries: [], tool: name });
    } finally {
      try {
        await finish();
      } finally {
        clearInterval(watchParent);
        for (const [signal, handler] of Object.entries(handlers)) process.off(signal, handler);
      }
    }
    if (result?.incomplete) process.exitCode = 1;
    console.log(result?.path ?? join(out, `${name}.json`));
    if (result?.summary) console.log(result.summary);
  } catch (error) {
    console.error(error.stack ?? error);
    process.exitCode = 1;
  }
}

export function standalone(moduleUrl, name, run, beforeLaunch) {
  if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === moduleUrl) return cli(name, run, beforeLaunch);
}

class PageProcessCrash extends Error {}

export async function withPage(options, viewport, run) {
  const firstBrowser = options.getBrowser ? await options.getBrowser() : options.browser;
  try {
    return await pageAttempt({ ...options, browser: firstBrowser }, viewport, run, 0);
  } catch (first) {
    if (!(first instanceof PageProcessCrash) || options.engine !== 'webkit' || options.retryPageCrash === false) throw first;
    const event = { viewport, reducedMotion: options.reducedMotion, tool: options.tool ?? null,
      first: first.message, timelineOffOnRetry: true };
    try {
      const browser = firstBrowser.isConnected() ? firstBrowser : await options.restartBrowser(firstBrowser);
      const result = await pageAttempt({ ...options, browser }, viewport, run, 1);
      options.harnessRetries?.push({ ...event, recovered: true });
      return result;
    } catch (second) {
      options.harnessRetries?.push({ ...event, recovered: false, second: second.message, crashedWithoutTimeline: second instanceof PageProcessCrash });
      throw second;
    }
  }
}

async function pageAttempt(options, viewport, run, attempt) {
  const { browser, reducedMotion } = options;
  const touch = viewport === mobile;
  let context;
  let crashed = false;
  try {
    context = await browser.newContext({
      viewport, reducedMotion, deviceScaleFactor: density(options, touch), hasTouch: touch,
      ...(options.engine === 'chrome' ? { isMobile: touch } : {}), serviceWorkers: 'block'
    });
    await context.route(/^https?:\/\//, route => route.abort());
    await context.routeWebSocket(/^wss?:\/\//, socket => socket.close());
    const page = await context.newPage();
    const record = (kind, message) => options.errors?.push({ kind, message, viewport, reducedMotion, tool: options.tool ?? null, url: page.url() });
    page.on('console', message => { if (message.type() === 'error') record('console', message.text()); });
    page.on('pageerror', error => record('page', error.message));
    page.on('crash', () => { crashed = true; });
    page.setDefaultTimeout(5_000);
    const firstLoad = options.engine === 'chrome' && options.afterReadyTasks ? hostLoad() : null;
    const data = await run(page, context, { attempt, timeline: options.engine === 'webkit' && attempt === 0 });
    if (crashed) throw new PageProcessCrash('Browser page process crashed');
    if (options.engine === 'chrome' && options.afterReadyTasks && !page.isClosed()) {
      const tasks = await page.evaluate(() => {
        const startup = globalThis.__pakFirstRun;
        return startup?.readyMs == null ? [] : startup.tasks().filter(task => task.startTime >= startup.readyMs && task.durationMs > 50);
      }).catch(() => []);
      if (tasks.length) {
        const load = loadRow(firstLoad);
        options.afterReadyTasks.push(...tasks.map(task => ({ ...task, viewport, reducedMotion, tool: options.tool, load })));
      }
    }
    return data;
  } catch (error) {
    if (crashed || !browser.isConnected() || /(?:target|page|webcontent|browser)(?: process)? (?:has )?crashed/i.test(error.message)) {
      throw new PageProcessCrash(error.message, { cause: error });
    }
    throw error;
  } finally {
    await context?.close().catch(() => {});
  }
}

export async function open(page, url, { captureLongTasks = true } = {}) {
  await page.addInitScript(capture => {
    const tasks = [];
    let observer;
    if (capture && globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask')) {
      observer = new PerformanceObserver(list => tasks.push(...list.getEntries()));
      observer.observe({ type: 'longtask', buffered: true });
    }
    const initial = {
      readyMs: null, readyError: null, longTasksSupported: Boolean(observer),
      tasks() {
        tasks.push(...(observer?.takeRecords() ?? []));
        return tasks.map(({ startTime, duration }) => ({ startTime, durationMs: duration }));
      }
    };
    globalThis.__pakFirstRun = initial;
    const check = () => {
      const ready = globalThis.pressAnyKeyVerify?.ready;
      if (typeof ready?.then === 'function') {
        ready.then(() => { initial.readyMs = performance.now(); console.timeStamp('pak-verify-ready'); }, error => { initial.readyError = String(error); });
      } else if (performance.now() < 10_000) requestAnimationFrame(check);
    };
    check();
  }, captureLongTasks);
  if (isCameraPrototype(url)) await page.addInitScript(installCameraPrototypeAdapter);
  await page.goto(url, { waitUntil: 'commit' });
}

export async function inspectHooks(page) {
  await page.waitForLoadState('domcontentloaded');
  const hook = await page.evaluate(async () => {
    const hooks = globalThis.pressAnyKeyVerify;
    if (!hooks) return { ids: ['opening'], note: 'No camera hooks. Only the opening view is available.' };
    if (typeof hooks.ready?.then !== 'function') throw new Error('The ready hook must be a Promise');
    let timeout;
    try {
      await Promise.race([
        hooks.ready,
        new Promise((_resolve, reject) => { timeout = setTimeout(() => reject(new Error('The ready hook timed out')), 5_000); })
      ]);
    } finally {
      clearTimeout(timeout);
    }
    const { positions, goTo, readState } = hooks;
    if (!Array.isArray(positions) || positions.length === 0 || positions.some(id => typeof id !== 'string' || !id.trim()) || new Set(positions).size !== positions.length) {
      throw new Error('The positions hook must list unique, nonempty string IDs');
    }
    if (typeof goTo !== 'function' || typeof readState !== 'function') throw new Error('Camera hooks require goTo() and readState()');
    return { ids: positions, note: null, adapted: Boolean(globalThis.__pakUsedCameraAdapter) };
  });
  return hook;
}

export async function goTo(page, id, hooked) {
  if (!hooked) return null;
  const hookMs = await page.evaluate(async id => {
    const start = performance.now();
    let timeout;
    try {
      await Promise.race([
        globalThis.pressAnyKeyVerify.goTo(id),
        new Promise((_resolve, reject) => { timeout = setTimeout(() => reject(new Error(`Camera did not settle at ${id}`)), 5_000); })
      ]);
      return performance.now() - start;
    } finally {
      clearTimeout(timeout);
    }
  }, id);
  const rest = await waitCameraRest(page);
  if (rest && !rest.atRest) throw new Error(`Camera was still moving 3 s after goTo(${id}) resolved`);
  return { hookMs, settleMs: hookMs + (rest?.waitMs ?? 0), cameraRest: rest };
}

export async function waitCameraRest(page, demo = false) {
  return page.evaluate(async demo => {
    function camera() {
      const value = demo ? globalThis.pressAnyKey?.camera : globalThis.pressAnyKeyVerify?.readState?.()?.camera;
      if (!value) return null;
      const state = [value.x, value.y, value.scale ?? value.s];
      return state.every(Number.isFinite) ? state : null;
    }
    const start = performance.now();
    let previous = camera();
    if (!previous) return null;
    let hookResolvedEarly = false;
    for (let poll = 1; poll <= 30; poll++) {
      const elapsed = performance.now() - start;
      if (elapsed >= 3_000) break;
      await new Promise(resolve => setTimeout(resolve, Math.max(0, poll * 100 - elapsed)));
      const current = camera();
      if (!current) break;
      if (previous.every((value, index) => value === current[index])) return { atRest: true, waitMs: performance.now() - start, hookResolvedEarly, camera: current };
      hookResolvedEarly = true;
      previous = current;
    }
    return { atRest: false, waitMs: performance.now() - start, hookResolvedEarly, camera: previous };
  }, demo);
}

export const readState = page => page.evaluate(() => globalThis.pressAnyKeyVerify?.readState?.() ?? null);

export function webkitSessions(page) {
  const delegate = page._connection?.toImpl?.(page)?.delegate;
  if (!delegate?._session || !delegate?._pageProxySession) throw new Error('The installed Playwright package exposes no in-process WebKit inspector session');
  return { target: delegate._session, proxy: delegate._pageProxySession };
}

export async function writeJson(out, name, data) {
  await writeFile(join(out, `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);
  return data;
}

export function positionFile(index, id) {
  return `${String(index + 1).padStart(2, '0')}-${slug(id)}`;
}
