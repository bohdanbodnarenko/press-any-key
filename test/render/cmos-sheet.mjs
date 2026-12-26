// Contact sheet of the transistor level: every gate type, several inputs, through the real drawing code.
// The same id at rising times (ms) shows a cross-fade.
//   node test/render/cmos-sheet.mjs <out.png> <px per gate> [type:bits[:out[:keys[:outKey[:turns[:id:now]]]]] ...]
import { launch, ROOT } from '../browser.mjs';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GATE_DEFS, GATE_TT } from '../../src/gates.js';

const [out, size = '180', ...asked] = process.argv.slice(2);
// The first argument is a file this script WRITES. It takes a picture name only, so it can never land on a page.
if (!out || !/\.png$/i.test(out)) { console.error(`the first argument is the picture to write and must end in .png: ${out}`); process.exit(2); }
const px = +size;
const list = asked.length ? asked.map((a) => a.split(':').map(Number))
  : GATE_DEFS.flatMap((d, type) => [0, 1, (1 << d.nIn) - 1].filter((b, i, all) => all.indexOf(b) === i).map((bits) => [type, bits]));
const cases = list.map(([type, bits, value = (GATE_TT[type] >> bits) & 1, keys = 0, outKey = 0, turns = 0, id = -1, now = 0]) => ({ type, bits, value, keys, outKey, turns, id, now }));
const browser = await launch();
const cols = Math.max(1, Math.floor(1440 / (px * 1.35)));
const w = 1440, h = Math.ceil(Math.ceil(cases.length / cols) * px * 1.35);
const page = await (await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 })).newPage();
page.on('pageerror', (e) => console.log('PAGE ERROR', e.stack));
// The modules are read from src/ through a made-up origin that never leaves this process.
await page.route('**/*', (route) => {
  const { pathname } = new URL(route.request().url());
  if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0a0d13">' });
  if (!/^\/src\/[\w/.-]+\.js$/.test(pathname) || pathname.includes('..')) return route.fulfill({ status: 404, body: '' });
  return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, pathname), 'utf8') });
});
await page.goto('http://sheet.test/');
await page.evaluate(async ({ cases, px, cols, w, h, lang }) => {
  const { makeTransistorCache } = await import('/src/render/transistor-cache.js');
  const { GATE_DEFS } = await import('/src/gates.js');
  const strings = await import('/src/strings.js'), { TOUR_TEXT } = await import('/src/tour/text.js');
  for (const id of ['en', 'uk']) Object.assign(strings.STR[id], TOUR_TEXT[id]);
  strings.setLang(lang);
  const draw = makeTransistorCache(GATE_DEFS);
  const canvas = document.createElement('canvas');
  canvas.style.cssText = `position:fixed;inset:0;width:${w}px;height:${h}px;z-index:99`;
  canvas.width = w * 2; canvas.height = h * 2;
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0a0d13'; ctx.fillRect(0, 0, w * 2, h * 2);
  cases.forEach((c, i) => {
    const s = px / 4;
    ctx.setTransform(2 * s, 0, 0, 2 * s, 2 * ((i % cols) + 0.5) * w / cols - px, 2 * (Math.floor(i / cols) + 0.5) * px * 1.35 - px);
    ctx.strokeStyle = '#161d28'; ctx.lineWidth = 1 / s; ctx.strokeRect(0, 0, 4, 4);
    if (c.turns) { ctx.translate(2, 2); ctx.rotate(c.turns * Math.PI / 2); ctx.translate(-2, -2); }
    draw(ctx, c.type, c.bits, c.value, s, { keys: c.keys, outKey: c.outKey, rotation: c.turns, id: c.id, now: c.now });
  });
}, { cases, px, cols, w, h, lang: process.env.PAK_LANG || 'en' });
mkdirSync(dirname(out), { recursive: true });
await page.screenshot({ path: out });
await browser.close();
