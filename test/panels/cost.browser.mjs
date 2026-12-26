// What the panel costs: PAK_PAGE=build/panels.html node test/panels/cost.browser.mjs
// WebKit's clock has steps of 1 ms, so a single update cannot be timed. Each sample here is the mean of
// ten updates, and the machine is moved between them exactly as the page moves it.
import { launch, PAGE } from './engine.mjs';
const browser = await launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
await page.goto(PAGE);
await page.waitForFunction(() => window.pressAnyKeyApp && window.pressAnyKeyApp.panels);
await page.keyboard.press('a');
await page.waitForTimeout(600);
const stats = (list) => { const s = [...list].sort((a, b) => a - b), at = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))]; return { n: s.length, median: +at(0.5).toFixed(2), p95: +at(0.95).toFixed(2), max: +s[s.length - 1].toFixed(2) }; };

for (const program of ['boot', 'game']) for (const [name, speed] of [['real time', 5], ['a hundred cycles a second', 3], ['slow motion', 1]]) {
  const samples = await page.evaluate(async ({ speed, program }) => {
    const { runtime: r, panels } = pressAnyKeyApp;
    if (r.program.name !== program) r.load(program);
    panels.show('source');
    r.transport.setSpeed(speed);
    r.transport.pause();
    r.transport.play();
    r.key(100);
    const out = [];
    for (let s = 0; s < 60; s++) {
      let spent = 0;
      for (let i = 0; i < 10; i++) {
        r.transport.tick(speed === 5 ? 0.1 : 1 / 60);
        // The page's own refresh is left to its queue; this one is measured, layout included.
        const t = performance.now();
        panels.update();
        panels.element.offsetHeight;
        spent += performance.now() - t;
      }
      out.push(spent / 10);
      await new Promise((ok) => setTimeout(ok));
    }
    r.key(0);
    return out;
  }, { speed, program });
  console.log(`${program}, ${name}:`, JSON.stringify(stats(samples)));
}

// The editor with a line lit: the same measurement.
const again = 'let line = 0;\nwhile (1) {\n  say(line & 7, line, "HELLO");\n  line = line + 1;\n}\n';
await page.evaluate((source) => {
  pressAnyKeyApp.panels.show('editor');
  const f = document.querySelector('.prog textarea');
  f.focus(); f.select(); document.execCommand('insertText', false, source);
  [...document.querySelectorAll('.prog .run')].pop().click();
}, again);
for (const [name, speed] of [['real time', 5], ['a hundred cycles a second', 3], ['slow motion', 1]]) {
  const samples = await page.evaluate(async (speed) => {
    const { runtime: r, panels } = pressAnyKeyApp, out = [];
    r.transport.setSpeed(speed); r.transport.pause(); r.transport.play();
    for (let s = 0; s < 60; s++) {
      let spent = 0;
      for (let i = 0; i < 10; i++) {
        r.transport.tick(speed === 5 ? 0.1 : 1 / 60);
        const t = performance.now();
        panels.update();
        panels.element.offsetHeight;
        spent += performance.now() - t;
      }
      out.push(spent / 10);
      await new Promise((ok) => setTimeout(ok));
    }
    return out;
  }, speed);
  console.log(`editor, line lit, ${name}:`, JSON.stringify(stats(samples)));
}

// Whole frames, as the shell counts its own work: panel closed, and each view open.
for (const [name, speed] of [['real time', 5], ['a tenth', 4]]) for (const part of [null, 'programs', 'source', 'editor']) {
  await page.evaluate(({ part, speed }) => {
    const { panels, app, runtime: r } = pressAnyKeyApp;
    if (part) panels.show(part); else panels.hide();
    r.transport.setSpeed(speed); r.transport.play();
    app.takeFrameWork(); panels.takeWork();
  }, { part, speed });
  await page.waitForTimeout(3500);
  const { frames, updates, lit } = await page.evaluate(() => ({ frames: pressAnyKeyApp.app.takeFrameWork(), updates: pressAnyKeyApp.panels.takeWork(), lit: !document.querySelector('.prog .run-row').hidden }));
  console.log(`${name}, ${part || 'panel closed'}${part === 'editor' ? (lit ? ' (line lit)' : ' (NOT LIT)') : ''}: frame work`, JSON.stringify(stats(frames)), 'panel updates', JSON.stringify(stats(updates.length ? updates : [0])));
}
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]); // closing can hang in this WebKit
process.exit(0);
