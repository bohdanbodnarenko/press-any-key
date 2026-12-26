// Is this file the page, and does it expose what the outside checks need?
//   PAK_PAGE=build/lead.html node test/lead/hooks.mjs
// Exit 1 when the file is not a full HTML page, when a verify hook is missing, when the tour
// hooks do not answer, or when the page logs an error. Reads the page only; writes nothing.
import { launch, open, ROOT } from '../browser.mjs';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const file = resolve(ROOT, process.env.PAK_PAGE || 'index.html');
const fail = [];
const size = statSync(file).size;
const text = readFileSync(file, 'utf8');
if (size < 500000) fail.push(`file is ${size} bytes: under 500,000, not the page`);
if (!text.slice(0, 200).trimStart().toLowerCase().startsWith('<!doctype html')) fail.push('file does not start with <!doctype html>');
if (/https?:\/\//.test(text)) fail.push('file contains an http(s):// reference');

let seen = {};
if (!fail.length) {
  const browser = await launch();
  try {
    const page = await open(browser, { width: 1440, height: 900, scale: 1 });
    await page.waitForTimeout(2500);
    seen = await page.evaluate(() => {
      const v = globalThis.pressAnyKeyVerify, a = globalThis.pressAnyKeyApp;
      const stops = v && v.tour && v.tour.stops;
      return {
        verify: v ? Object.keys(v) : null,
        stops: Array.isArray(stops) ? stops.length : -1,
        read: !!(v && v.tour && typeof v.tour.read === 'function'),
        textVersion: a && a.tour && a.tour.textVersion ? a.tour.textVersion().length : -1,
      };
    });
    for (const k of ['ready', 'positions', 'goTo', 'readState', 'takeFrameWork', 'contrastSamples', 'tour']) {
      if (!seen.verify || !seen.verify.includes(k)) fail.push(`pressAnyKeyVerify.${k} is missing`);
    }
    if (seen.stops < 10) fail.push(`pressAnyKeyVerify.tour.stops has ${seen.stops} entries (need at least 10)`);
    if (!seen.read) fail.push('pressAnyKeyVerify.tour.read is not a function');
    if (seen.textVersion < 10) fail.push(`tour.textVersion() has ${seen.textVersion} entries (need at least 10)`);
    // The tour must start from a key and report its first stop through the hook.
    if (seen.read) {
      await page.keyboard.press('g', { delay: 60 });
      await page.waitForTimeout(2000);
      await page.keyboard.press('Alt+Enter');
      await page.waitForTimeout(2500);
      const first = await page.evaluate(() => {
        const r = globalThis.pressAnyKeyVerify.tour.read();
        return r ? String(r.id || JSON.stringify(r).slice(0, 80)) : null;
      });
      if (!first) fail.push('pressAnyKeyVerify.tour.read() gave nothing after a key and "Follow it"');
      seen.firstStop = first;
    }
    // When goTo(id) answers, the camera has arrived: it stands where it stands a tenth of a second later.
    // On a page of its own: the first flight, away from the opening, is the one that once answered too early.
    if (seen.verify?.includes('goTo') && seen.verify.includes('readState')) {
      const fresh = await open(browser, { width: 1440, height: 900, scale: 1 });
      await fresh.waitForTimeout(2500);
      const moved = await fresh.evaluate(async () => {
        const v = globalThis.pressAnyKeyVerify, out = [];
        for (const id of v.positions) {
          await v.goTo(id);
          const a = v.readState().camera;
          await new Promise((ok) => setTimeout(ok, 100));
          const b = v.readState().camera;
          if (a.x !== b.x || a.y !== b.y || a.scale !== b.scale) out.push(`${id}: scale ${a.scale.toFixed(4)}, then ${b.scale.toFixed(4)}`);
        }
        return out;
      });
      for (const m of moved) fail.push(`goTo() answered before the camera had arrived at ${m}`);
    }
    if (page.problems.length) fail.push('page errors: ' + page.problems.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
}
console.log(`hooks: ${file.replace(ROOT + '/', '')}  ${size} bytes  stops ${seen.stops}  text version ${seen.textVersion}  first stop ${seen.firstStop}`);
if (fail.length) { console.log('HOOKS FAIL\n  ' + fail.join('\n  ')); process.exit(1); }
console.log('HOOKS OK');
