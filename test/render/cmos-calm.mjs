// The transistor level for a reader who asked for less motion, and for one who does not see it.
//   PAK_PAGE=build/cmos.html [PAK_ENGINE=chrome] node test/render/cmos-calm.mjs      about 40 s; exit 1 if something is wrong
// Motion: the page's own loop runs, the machine makes one step, and every frame of the scene is compared with the one before it for
// half a second. With reduced motion the last change must come within LIMIT; without it the same steps are the control, which must take longer.
// Words: with the keyboard alone (Tab to "Zoom in", then Enter) the reader comes from the symbols to the transistors, and there the legend's
// two sentences must be told, in English and in Ukrainian: as the description of the scene and as a text of their own, which a screen
// reader meets when it reads on. In Chrome this is asked of the accessibility tree; WebKit gives no tree here, so the elements are read.
import { launch, open, CHROME } from './engine.mjs';
const LIMIT = 200, browser = await launch(), soon = (p) => Promise.race([p, new Promise((ok) => setTimeout(ok, 3000))]);
setTimeout(() => { console.log('gave up after 100 s'); process.exit(2); }, 100000).unref();
let bad = 0;
const say = (ok, line) => { if (!ok) bad++; console.log(ok ? 'ok   ' : 'WRONG', line); };
async function ready(options) {
  const page = await open(browser, { width: 1440, height: 900, scale: 1 }, options);
  await page.waitForTimeout(700);
  await page.keyboard.press('a', { delay: 60 });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const { app, runtime, tour } = pressAnyKeyApp, N = runtime.netlist, b = N.blockList.find((x) => x.id === 'adder'), own = [];
    if (tour.active) tour.exit();
    runtime.transport.pause(); runtime.toGate();
    for (let g = 0; g < N.nGates; g++) if (N.gType[g] === 1 && N.gX[g] >= b.x && N.gX[g] < b.x + b.w && N.gY[g] >= b.y && N.gY[g] < b.y + b.h) own.push(g);
    const g = own[own.length >> 1], val = runtime.getVal(), pins = [...N.gIn.subarray(N.gInStart[g], N.gInStart[g + 1]), N.gOut[g]];
    // Steps until something changes at this gate; all but the last of them pass unseen.
    globalThis.stepSeen = (step) => { const old = pins.map((n) => val[n]); for (let i = 0; i < 4000; i++) { runtime[step](); if (pins.some((n, k) => val[n] !== old[k])) return; } };
    globalThis.spot = { x: N.gX[g] + 2, y: N.gY[g] + 2 };
    app.flyTo({ ...spot, s: 70 }, { duration: 0 });
    // Runs `act`, then watches the scene for `ms`: when it changed first and last, in ms after the act.
    globalThis.watch = async (act, ms = 520) => {
      const scene = document.querySelector('#scene'), veil = document.querySelector('#veil'), small = Object.assign(document.createElement('canvas'), { width: 360, height: 225 }), c = small.getContext('2d', { willReadFrequently: true });
      const look = () => { c.globalAlpha = 1; c.drawImage(scene, 0, 0, 360, 225); const o = +getComputedStyle(veil).opacity; if (veil.width && o > 0 && getComputedStyle(veil).display !== 'none') { c.globalAlpha = o; c.drawImage(veil, 0, 0, 360, 225); } return c.getImageData(0, 0, 360, 225).data; };
      const next = () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok)));
      await next(); let was = look(), first = 0, last = 0, times = 0; const t0 = performance.now(); act();
      while (performance.now() - t0 < ms) {
        await next(); const t = performance.now() - t0, d = look(); let most = 0;
        for (let i = 0; i < d.length; i++) { const e = Math.abs(d[i] - was[i]); if (e > most) most = e; }
        if (most > 2) { first ||= t; last = t; times++; }
        was = d;
      }
      return { first, last, times };
    };
  });
  await page.waitForTimeout(900);
  return page;
}
const longest = {};
for (const reduced of [true, false]) {
  const page = await ready({ reduced }), what = reduced ? 'reduced motion' : 'full motion   ';
  const seen = await page.evaluate(async () => {
    const { runtime, app } = pressAnyKeyApp, out = {}, most = (list) => list.reduce((a, b) => (b.last > a.last ? b : a));
    for (const step of ['stepPhase', 'stepDelay']) { const l = []; for (let i = 0; i < 8; i++) l.push(await watch(() => stepSeen(step), 520)); out[step] = { ...most(l), seen: l.filter((x) => x.times).length }; }
    const t = runtime.transport;
    t.setSpeed(5); t.play(); await new Promise((ok) => setTimeout(ok, 900));
    out['pause from real time'] = await watch(() => t.pause());
    t.setSpeed(0);
    out['zoom from the gate in'] = await watch(() => app.flyTo({ ...spot, s: 110 }));
    out['zoom out to the symbol'] = await watch(() => app.flyTo({ ...spot, s: 25 }));
    return out;
  });
  for (const [name, r] of Object.entries(seen)) {
    longest[name] = [...(longest[name] || []), r.last];
    say(!reduced || r.last <= LIMIT, `${what} ${name}: last change ${Math.round(r.last)} ms after it, ${r.times} frames changed${r.seen === undefined ? '' : `, ${r.seen} of 8 steps seen`}`);
    if (r.seen !== undefined) say(r.seen > 5, `${what} ${name}: there was something to see`);
  }
  say(!page.problems.length, `${what} no page errors ${page.problems.join(' ')}`);
  await page.context().close();
}
say(longest.stepPhase[1] > longest.stepPhase[0], 'control: a step is longer in full motion');
for (const lang of ['en', 'uk']) {
  const page = await ready({ lang });
  const zoom = lang === 'uk' ? /^Наблизити/ : /^Zoom in/;
  await page.evaluate(() => { pressAnyKeyApp.app.flyTo({ ...spot, s: 20 }, { duration: 0 }); document.activeElement?.blur?.(); });
  await page.waitForTimeout(400);
  let tabs = 0, name = '';
  while (tabs < 40 && !zoom.test(name)) { await page.keyboard.press('Tab'); tabs++; name = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || ''); }
  let turns = 0, scale = 0;
  while (turns < 12 && scale < 60) { await page.keyboard.press('Enter'); turns++; await page.waitForTimeout(700); scale = await page.evaluate(() => pressAnyKey.camera.s); }
  say(zoom.test(name) && scale >= 60, `${lang}: with the keyboard alone from the symbols to the transistors: Tab ${tabs} times to "${name.trim()}", Enter ${turns} times, ${Math.round(scale)} px a unit`);
  const want = await page.evaluate(() => document.querySelector('#scene-legend').textContent);
  say(want.length > 40 && (lang === 'uk') === /[іїє]/.test(want), `${lang}: "${want}"`);
  const told = async () => { // [what describes the scene, the texts of the page]
    if (!CHROME) return page.evaluate(() => {
      const seen = (e) => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden' && !e.closest('[aria-hidden=true],[inert]') ? e.textContent : ''; };
      return [document.querySelector('#scene').getAttribute('aria-describedby').split(' ').map((id) => seen(document.getElementById(id))).join(' '), seen(document.querySelector('#scene-legend'))];
    });
    const cdp = await page.context().newCDPSession(page), nodes = (await cdp.send('Accessibility.getFullAXTree')).nodes.filter((n) => !n.ignored);
    return [nodes.map((n) => n.description?.value || '').join(' '), nodes.filter((n) => n.role?.value === 'StaticText').map((n) => n.name?.value || '').join('\n')];
  };
  const [described, text] = await told();
  say(described.includes(want), `${lang}: ${CHROME ? 'in the accessibility tree it describes the scene' : 'the elements that describe the scene hold it'}`);
  say(text.includes(want), `${lang}: and it stands there as a text of its own`);
  await page.evaluate(() => pressAnyKeyApp.app.flyTo({ ...spot, s: 20 }, { duration: 0 }));
  await page.waitForTimeout(500);
  say(!(await told()).join(' ').includes(want), `${lang}: at the gates' symbols it is gone`);
  await page.context().close();
}
await soon(browser.close());
process.exit(bad ? 1 : 0);
