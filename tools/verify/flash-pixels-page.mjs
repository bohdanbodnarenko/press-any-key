// The page for flash-pixels.mjs: opens it in WebKit and measures the work of every frame.
import { createRequire } from 'node:module';
import { locate } from '../../test/browser.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const found = locate(), { webkit } = createRequire(import.meta.url)(found.pkg);
export const here = dirname(fileURLToPath(import.meta.url));
export const url = pathToFileURL(join(here, process.env.PAGE || '../../index.html')).href;
export const browser = await webkit.launch({ executablePath: found.executablePath, timeout: 15000 });
export async function openPage({ w = 1440, h = 900, reduced = false, touch = false, dpr = 1, hash = '' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: reduced ? 'reduce' : 'no-preference', hasTouch: touch, deviceScaleFactor: dpr, serviceWorkers: 'block' });
  await ctx.route(/^https?:\/\//, r => r.abort());
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  page.on('console', m => m.type() === 'error' && page.errors.push(m.text()));
  // work per frame: time inside every rAF callback, summed by frame timestamp
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.__work = []; let ts = -1;
    window.requestAnimationFrame = fn => raf(t => { const a = performance.now(); try { fn(t); } finally { const d = performance.now() - a; if (t === ts) window.__work[window.__work.length - 1].d += d; else { ts = t; window.__work.push({ t, d }); if (window.__work.length > 5000) window.__work.shift(); } } });
  });
  await page.goto(url + hash, { waitUntil: 'commit' });
  page.st = () => page.evaluate(() => { const { app, runtime } = window.pressAnyKeyApp; const c = app.camera, s = runtime.transport.status(); return { x: +c.x.toFixed(2), y: +c.y.toFixed(2), s: +c.s.toFixed(4), playing: runtime.transport.playing, speed: runtime.transport.speedIndex, cycle: s.cycle, phase: s.phase, pc: s.pc, time: s.time, mode: s.mode, text: s.text, held: runtime.held, canBack: runtime.transport.canBack, crumbs: [...document.querySelectorAll('nav li')].map(e => e.innerText || e.querySelector('button')?.getAttribute('aria-label')).join(' > '), hash: location.hash }; });
  page.drain = () => page.evaluate(() => { const w = window.__work.slice(); window.__work.length = 0; return w; });
  return page;
}
export function stats(a) { const s = [...a].sort((x, y) => x - y); const q = p => +(s[Math.min(s.length - 1, Math.ceil(s.length * p) - 1)] ?? NaN).toFixed(1); return { n: s.length, median: q(.5), p95: q(.95), worst: q(1) }; }
export function frameStats(w) { return { work: stats(w.map(x => x.d)), gap: stats(w.slice(1).map((x, i) => x.t - w[i].t)) }; }
export const wait = ms => new Promise(r => setTimeout(r, ms));
