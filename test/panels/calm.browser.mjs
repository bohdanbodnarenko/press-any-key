// Nothing in the panel changes more than 2.5 times a second while the machine plays, at any speed: text, bits, the band
// on the running line, scrolling. Paused or stepped by hand, it is exact at once.
//   PAK_PAGE=<page> [PAK_ENGINE=chrome] node test/panels/calm.browser.mjs [count]     "count" only prints the numbers
import assert from 'node:assert/strict';
import { launch, PAGE } from './engine.mjs';

const only = process.argv[2] === 'count', MOST = 3; // in any second: 2.5 a second is changes at 0, 400 and 800 ms
const browser = await launch(), page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(), errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp?.panels);
await page.keyboard.press('g'); await page.waitForTimeout(600);

/** In the page: how often is each thing one can see written anew, in its worst second? */
const watch = (ms) => new Promise((done) => {
  const seen = new Map(), owner = (e) => (e.closest('.prog') ? 'panel' : 'elsewhere');
  const note = (key, element, value) => {
    const box = element.getBoundingClientRect();
    if (!box.width || !element.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) return;
    const x = seen.get(element) ?? seen.set(element, new Map()).get(element), old = x.get(key) ?? x.set(key, { value: null, at: [] }).get(key);
    if (old.value !== value) { old.value = value; old.at.push(performance.now()); }
  };
  const observer = new MutationObserver((list) => { for (const m of list) {
    const e = m.target.nodeType === 3 ? m.target.parentElement : m.target;
    if (!e) continue;
    if (m.type === 'attributes') { if (/^(title|aria-.*|tabindex|id)$/.test(m.attributeName)) continue; note(m.attributeName, e, e.getAttribute(m.attributeName)); } else note('text', e, e.textContent);
  } });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  const scroll = (e) => { if (e.target.closest) note('scroll', e.target, e.target.scrollTop); };
  addEventListener('scroll', scroll, true);
  setTimeout(() => {
    observer.disconnect(); removeEventListener('scroll', scroll, true);
    const out = { panel: { most: 0, what: '' }, elsewhere: { most: 0, what: '' } };
    for (const [e, keys] of seen) for (const [key, { at }] of keys) {
      let n = 0;
      for (let i = 0, j = 0; i < at.length; i++) { while (at[i] - at[j] >= 1000) j++; n = Math.max(n, i - j + 1); }
      const o = out[owner(e)];
      if (n > o.most) { o.most = n; o.what = `${key} of ${e.localName}.${e.className}`; }
    }
    done(out);
  }, ms);
});
const NAMES = ['one gate', 'slow', 'four a second', 'a hundredth', 'a tenth', 'real time'], over = [];
const run = (f, a) => page.evaluate(f, a);
for (const view of ['programs', 'inside', 'editor']) {
  await run((v) => pressAnyKeyApp.panels.show(v === 'inside' ? 'source' : v), view);
  if (view === 'editor') await run(() => { // short lines, taken in turn for a long time
    const f = document.querySelector('.prog textarea'); f.focus(); f.select();
    document.execCommand('insertText', false, 'let n = 0;\nlet m = 1;\nwhile (n < 30000) {\n  m = m + n;\n  m = m ^ 5;\n  m = m << 1;\n  n = n + 1;\n}'); f.blur();
  }), await page.waitForTimeout(500), await page.locator('.prog .run').click();
  for (let speed = 5; speed >= 0; speed--) {
    await run((s) => { const { transport } = pressAnyKeyApp.runtime; transport.setSpeed(s); transport.play(); }, speed);
    assert.equal(await run(() => pressAnyKeyApp.runtime.transport.speedIndex), speed);
    await page.mouse.move(400, 500); await page.waitForTimeout(250);
    const { panel, elsewhere } = await run(watch, 2200);
    console.log(`${view.padEnd(9)} ${NAMES[speed].padEnd(14)} panel ${String(panel.most).padStart(3)} ${panel.what.padEnd(34)} elsewhere ${String(elsewhere.most).padStart(3)} ${elsewhere.what}`);
    if (!only && view !== 'programs' && speed > 1) assert.ok(panel.most > 0, `${view}, ${NAMES[speed]}: nothing moved, so nothing was measured`);
    if (panel.most > MOST) over.push(`${view}, ${NAMES[speed]}: ${panel.most} times in a second, ${panel.what}`);
  }
}
if (!only) {
  assert.deepEqual(over, []);
  // Exact at once: after a pause, and after every step by hand, the lit line is the machine's.
  await run(() => pressAnyKeyApp.panels.show('source'));
  for (const speed of [5, 4, 3]) {
    await run((s) => { const { transport } = pressAnyKeyApp.runtime; transport.setSpeed(s); transport.play(); }, speed);
    await page.waitForTimeout(537);
    const wrong = await run(async () => {
      const { runtime } = pressAnyKeyApp, bad = []; let checked = 0; const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      const same = () => {
        const { gm } = runtime, lit = document.querySelector('.prog .r[data-now] .at')?.textContent, at = gm.pc.toString(16).padStart(3, '0');
        return { lit, at, boundary: gm.atInstructionBoundary };
      };
      runtime.transport.pause(); await frame();
      for (let i = 0; i < 30; i++) {
        const s = same();
        if (s.boundary) checked++;
        if (!s.lit || (s.boundary && s.lit !== s.at)) bad.push([i, s]);
        runtime.transport.step('instr');
        await frame();
      }
      return { bad, checked };
    });
    assert.deepEqual(wrong.bad, []); assert.ok(wrong.checked >= 25, 'steps compared: ' + wrong.checked);
    console.log(`ok  after a pause at "${NAMES[speed]}" and ${wrong.checked} steps by hand the lit line is the machine's, within two frames`);
  }
}
assert.deepEqual(errors, []);
console.log(over.length ? `OVER: ${over.length}` : 'CALM OK: nothing in the panel changes more than 2.5 times a second');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(0);
