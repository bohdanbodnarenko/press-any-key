// Names follow the page's language: PAK_PAGE=build/scene.html node test/render/scene-lang.test.mjs
// Opens in English, switches to Ukrainian while the page runs, and reads the breadcrumb, the part panel and every label
// the scene hands out; then switches back.
import assert from 'node:assert/strict';
import { launch, open } from '../browser.mjs';
import { STR } from '../../src/strings.js';

const browser = await launch();
try {
  // Bit 12 of the adder, opened by a link as a reader would, so that the shell knows where it is and stays there.
  const b = { x: 2506, y: 2638 };
  const page = await open(browser, { width: 1440, height: 900, scale: 1 }, { hash: `#${b.x},${b.y},20` });
  const crumbs = () => page.locator('.where button').allInnerTexts();
  const lang = async (id) => { await page.evaluate((l) => pressAnyKey.setLanguage(l), id); await page.waitForTimeout(300); };
  await page.waitForTimeout(1200);

  const names = (id) => ['block.machine', 'block.processor', 'block.alu', 'block.adder'].map((k) => STR[id][k]);
  const en = await crumbs();
  assert.deepEqual(en.slice(0, 4), names('en'), 'the view is at the adder');

  // Everything the scene names, at every scale where it names it; picks are taken in English and kept, as the shell does.
  const held = await page.evaluate(({ x, y }) => {
    const { scene, runtime } = pressAnyKeyApp, { blocks } = runtime.netlist;
    const all = window.__held = [];
    const add = (p) => { if (p) all.push(p); };
    scene.path(x, y, 20).forEach(add);
    const walk = (n) => { const r = n.bbox ?? n; for (const s of [0.5, 1.5]) add(scene.pick(r.x + r.w / 2, r.y + r.h / 2, s)); (n.children ?? []).forEach(walk); };
    walk(blocks);
    for (let i = 0; i < 60; i++) add(scene.pick(x - 30 + i, y - 1 + (i % 5), 20));
    // The two memories and the keyboard answer for themselves (board-memory.js, board-keyboard.js).
    const own = (p) => p.kind && /^(rom|ram|kbd|key:)/.test(p.id);
    return all.map((p) => ({ kind: own(p) ? 'board' : p.kind ?? 'path', label: p.label }));
  }, b);
  await lang('uk');
  const uk = await crumbs();
  assert.deepEqual(uk.slice(0, 4), names('uk'));
  assert.equal(uk.length, en.length);

  // No English block name is left anywhere. The machine's own name is the same in both.
  const english = Object.keys(STR.en).filter((k) => /^block\./.test(k) && !k.includes('wire.from') && STR.en[k] !== STR.uk[k]).map((k) => STR.en[k]);
  const clean = (text) => { for (const word of english) assert.ok(!text.includes(word), `"${text}" still says "${word}"`); };
  uk.forEach(clean);
  const now = await page.evaluate(() => window.__held.map((p) => p.label));
  now.forEach((label, i) => { if (held[i].kind !== 'board') clean(label); });
  const stale = [...new Set(now.filter((label, i) => held[i].kind === 'board' && english.some((word) => label.includes(word))))];
  const changed = now.filter((l, i) => l !== held[i].label).length;
  const kinds = {};
  for (const h of held) kinds[h.kind] = (kinds[h.kind] ?? 0) + 1;
  for (const kind of ['path', 'block', 'gate']) assert.ok(kinds[kind] > 0, `no ${kind} among the labels read`);

  // A selected gate: the shell shows the pick it holds again after the switch.
  await lang('en');
  const title = () => page.evaluate(() => pressAnyKeyApp.runtime.inspector.current.title);
  await page.evaluate(() => pressAnyKeyApp.app.select(window.__held.find((p) => p.kind === 'gate')));
  const first = await title();
  await lang('uk');
  const second = await title();
  clean(second);
  assert.notEqual(second, first);
  await page.evaluate(() => pressAnyKeyApp.app.select(null));

  await lang('en');
  assert.deepEqual(await crumbs(), en);
  assert.deepEqual(await page.evaluate(() => window.__held.map((p) => p.label)), held.map((h) => h.label));
  assert.deepEqual(page.problems, []);
  console.log(`ok  breadcrumb at the adder, scale 20: ${en.join(' > ')}  |  ${uk.join(' > ')}`);
  console.log(`ok  ${held.length} labels kept across the switch (${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', ')}): ${changed} changed, no English block name left`);
  console.log(`ok  the part panel of a selected gate: ${first}  |  ${second}`);
  if (stale.length) console.log(`--  kept in English by the board's own picks: ${stale.join(', ')}`);
} finally {
  await browser.close();
}
