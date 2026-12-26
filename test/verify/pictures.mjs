// The pictures for delivery, at three sizes and two pixels to a point, from the index.html on disk:
//   node test/verify/pictures.mjs [filter ...]      e.g. "390x844" or "carry"
// shots/final/<size>-<nn>-<subject>.png, and shots/final/FROM.json: which index.html they show.
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// A copy, so that a rebuild in between cannot mix two pages. test/browser.mjs reads PAK_PAGE when it is loaded.
process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
mkdirSync('build', { recursive: true });
copyFileSync('index.html', process.env.PAK_PAGE = 'build/final-index.html');
const { launch, SIZES, ROOT, openPage, key, tourState, settled, startTour } = await import('./kit.mjs');

const filters = process.argv.slice(2), dir = join(ROOT, 'shots/final');
mkdirSync(dir, { recursive: true });
const index = readFileSync(join(ROOT, 'build/final-index.html')), stat = statSync(join(ROOT, 'index.html'));
const wanted = (name) => !filters.length || filters.some((f) => name.includes(f));
const taken = [], problems = [];
const browser = await launch();

async function shoot(page, size, name, seen) {
  const file = `${size.name}-${name}.png`;
  // The state that the name promises, read from the page when the picture is taken.
  if (!seen) problems.push(`${file}: the page is not in the state that the name says`);
  await page.screenshot({ path: join(dir, file) });
  taken.push(file);
}
const fresh = (size, options = {}) => openPage(browser, size, { scale: 2, ...options });
async function shut(page, where) { if (page.problems.length) problems.push(`${where}: ${page.problems.join(' | ')}`); await page.context().close(); }
const explore = async (page) => { await key(page, 'a'); await page.waitForFunction(() => pressAnyKeyApp.tour.offer); await page.waitForTimeout(400); await page.evaluate(() => pressAnyKeyApp.app.explore()); await page.waitForTimeout(900); };

const SETS = {
  '01-opening 02-card-after-key': async (size) => {
    const page = await fresh(size);
    await page.waitForTimeout(1200);
    await shoot(page, size, '01-opening', true);
    await key(page, 'g');
    await page.waitForFunction(() => pressAnyKeyApp.tour.offer);
    await page.waitForTimeout(900);
    await shoot(page, size, '02-card-after-key', true);
    await shut(page, 'opening');
  },
  '03-tour-key 04-tour-decode 05-tour-carry 06-tour-transistor 07-tour-pixel 08-after-finish': async (size) => {
    const page = await fresh(size);
    await startTour(page);
    const ids = await page.evaluate(() => pressAnyKeyApp.tour.stops.map((x) => x.id)), carry = ids.indexOf('carry');
    const names = { [ids[0]]: '03-tour-key', [ids.includes('decode') ? 'decode' : 'fetch']: '04-tour-decode', transistor: '06-tour-transistor', [ids[ids.length - 1]]: '07-tour-pixel' };
    for (let i = 1; i <= ids.length; i++) {
      if (i === carry + 1) {
        // In mid-ripple: the carry has left the key's bits and has not arrived. Read from the wires.
        await page.waitForFunction(() => { const { tour, runtime: { probes } } = pressAnyKeyApp, v = pressAnyKeyApp.runtime.getVal(); const n = probes.carry.reduce((k, net) => k + v[net], 0); return tour.busy && tour.stops[tour.index].id === 'carry' && n >= 14 && n <= 20; }, null, { polling: 'raf', timeout: 20000 });
        const t = await tourState(page);
        await shoot(page, size, '05-tour-carry', t.busy && t.index === carry);
      }
      await settled(page, 25000);
      const t = await tourState(page), name = names[ids[i - 1]];
      if (name) { await page.waitForTimeout(500); await shoot(page, size, name, t.active && t.index === i - 1); }
      await page.keyboard.press('PageDown');
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(2200);
    await shoot(page, size, '08-after-finish', !(await tourState(page)).active);
    await shut(page, 'tour');
  },
  '09-explore-adder-gates 10-explore-one-transistor': async (size) => {
    const page = await fresh(size);
    await explore(page);
    // Slow enough to see single gates change; the middle of the adder, on its row of cells.
    await page.evaluate(() => pressAnyKeyApp.runtime.transport.setSpeed(2));
    const spot = await page.evaluate(() => { const a = pressAnyKeyApp.scene.places.adder; return { x: a.x + a.w * 0.6, y: a.y + a.h / 2, w: a.w, h: a.h }; });
    const s = size.phone ? 13 : 17;
    await page.evaluate(({ x, y, s }) => pressAnyKeyApp.app.flyTo({ x, y, s }), { ...spot, s });
    await page.waitForTimeout(2000);
    await shoot(page, size, '09-explore-adder-gates', await page.evaluate((s) => Math.abs(pressAnyKeyApp.app.camera.s / s - 1) < 0.2, s));
    const gate = await page.evaluate(({ x, y }) => { const p = pressAnyKeyApp.scene.places; let best = null; for (let dx = 0; dx < 40 && !best; dx++) for (const dy of [0, 2, -2, 4, -4, 6, -6]) { const hit = pressAnyKeyApp.scene.pick(x + dx, y + dy, 60); if (hit && hit.kind === 'gate') { best = p.gate(hit.id ?? hit.gate); break; } } return best; }, spot);
    if (gate) await page.evaluate(({ g, s }) => pressAnyKeyApp.app.flyTo({ x: g.x + g.w / 2 - 0.7, y: g.y + g.h / 2, s }), { g: gate, s: 140 }); // as deep as the page goes, one of the lower transistors in the middle
    await page.waitForTimeout(2000);
    await shoot(page, size, '10-explore-one-transistor', !!gate && await page.evaluate(() => pressAnyKeyApp.app.camera.s > 90));
    await shut(page, 'explore');
  },
  '11-program-panel-game': async (size) => {
    const page = await fresh(size);
    await explore(page);
    await page.evaluate(() => pressAnyKeyApp.panels.show('programs'));
    await page.locator('.prog .tile[data-id="game"]').click();
    await page.waitForTimeout(1500);
    for (const k of ['a', 'd']) { await key(page, k); await page.waitForTimeout(400); }
    await page.evaluate(() => pressAnyKeyApp.panels.show('source'));
    await page.waitForTimeout(1200);
    await shoot(page, size, '11-program-panel-game', await page.evaluate(() => pressAnyKeyApp.panels.visible && pressAnyKeyApp.runtime.program.name === 'game'));
    await shut(page, 'game');
  },
  '12-opening-ukrainian': async (size) => {
    const page = await fresh(size, { lang: 'uk' });
    await page.waitForTimeout(1200);
    await shoot(page, size, '12-opening-ukrainian', await page.evaluate(() => document.documentElement.lang === 'uk'));
    await shut(page, 'opening, Ukrainian');
  },
};
// The three sizes side by side in one browser; every picture checks the state it names.
await Promise.all(SIZES.map(async (size) => { for (const [names, take] of Object.entries(SETS)) {
  if (!names.split(' ').some((n) => wanted(`${size.name}-${n}`))) continue;
  try { await take(size); } catch (e) { problems.push(`${size.name} ${names}: ${e.message.split('\n')[0]}`); }
} }));
await browser.close();
const bytes = readdirSync(dir).filter((f) => f.endsWith('.png')).reduce((n, f) => n + statSync(join(dir, f)).size, 0);
let from = {}; try { from = JSON.parse(readFileSync(join(dir, 'FROM.json'), 'utf8')); } catch { /* the first time */ }
const sha256 = createHash('sha256').update(index).digest('hex');
for (const f of taken) from[f] = { index: sha256.slice(0, 12), built: stat.mtime.toISOString(), bytes: stat.size, taken: new Date().toISOString() };
writeFileSync(join(dir, 'FROM.json'), JSON.stringify(from, null, 1));
console.log(`${taken.length} pictures; the folder holds ${(bytes / 1e6).toFixed(1)} MB; index.html ${sha256.slice(0, 12)}`);
for (const p of problems) console.log('PROBLEM  ' + p);
process.exitCode = problems.length ? 1 : 0;
