// The name of the part one is in waits at the top left of the free view, and scene.pinName(false) takes it away until it is
// asked for again. scene.pinnedBox is the ground it stands on, for the shell, and null while there is no name: PAK_PAGE=build/name.html node test/render/board-pinned.test.mjs
import assert from 'node:assert/strict';
import { STR } from '../../src/strings.js';
import { launch, open } from './engine.mjs'; // PAK_ENGINE=chrome runs it in the installed Chrome, headless
const browser = await launch(), bad = [];
for (const [lang, width, height] of [['en', 1440, 900], ['uk', 390, 844]]) {
  const page = await open(browser, { width, height, scale: 1 }, { lang });
  await page.waitForFunction(() => globalThis.pressAnyKeyApp?.scene);
  await page.getByRole('button', { name: /on my own|самостійно|сам/i }).first().click({ timeout: 3000 }).catch(() => {});
  const got = await page.evaluate(async (name) => {
    const { scene, app: { camera } } = pressAnyKeyApp, proto = CanvasRenderingContext2D.prototype, fill = proto.fillText, b = scene.places.block('adder');
    let line = null, at = null;
    proto.fillText = function (text, x, y, ...rest) { if (line && this.canvas.id === 'scene' && String(text) === name && this.globalAlpha > 0.05) { line.push(+this.globalAlpha.toFixed(2)); at = [x, y, this.measureText(text).width]; } return fill.call(this, text, x, y, ...rest); };
    const look = async () => {
      pressAnyKey.invalidate?.();
      for (let i = 0; i < 40; i++) { line = []; await new Promise(requestAnimationFrame); pressAnyKey.invalidate?.(); }
      return line;
    };
    camera.set({ x: b.x + b.w / 2, y: b.y + b.h / 2, s: 6 });
    const before = await look(), box = scene.pinnedBox, holds = !!box && box.a === 1 && box.x < at[0] && box.x + box.w > at[0] + at[2] && box.y + 5 < at[1] && box.y + box.h - 5 > at[1];
    scene.pinName(false);
    const off = await look(), none = scene.pinnedBox === null;
    scene.pinName(true);
    return { before, off, after: await look(), box, holds, none };
  }, STR[lang]['block.adder'].toUpperCase());
  console.log(`  ${lang} ${width}: ${JSON.stringify(got)}`);
  if (got.before.at(-1) !== 1 || got.off.length || got.after.at(-1) !== 1 || !got.holds || !got.none) bad.push(`${lang} ${width}: ${JSON.stringify(got)}`);
  bad.push(...page.problems.map((p) => `${lang}: ${p}`));
  await Promise.race([page.close(), new Promise((r) => setTimeout(r, 1500))]);
}
assert.deepEqual(bad, []);
console.log('ok');
process.exit(0);
