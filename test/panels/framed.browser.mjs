// The page shown inside another page, in a frame as strict as a host makes it (no origin, no storage): it starts, takes a key,
// runs a program, and a link made there says that it may not open for someone else.
//   PAK_PAGE=<page> node test/panels/framed.browser.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch, PAGE } from './engine.mjs';
import { PANEL_TEXT } from '../../src/panels/text.js';
import { STR } from '../../src/strings.js';

const dir = mkdtempSync(join(tmpdir(), 'pak-framed-')), wrap = join(dir, 'wrap.html');
writeFileSync(wrap, `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>frame</title><style>html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style><iframe sandbox="allow-scripts" src="${PAGE}"></iframe>`);
const NAME = 'let line = 0;\nwhile (line < 8) {\n  say(line, line, "OLENA");\n  line = line + 1;\n}';
const browser = await launch();
try {
  for (const [w, h, phone] of [[1440, 900, false], [390, 844, true]]) for (const lang of ['en', 'uk']) {
    const T = { ...STR[lang], ...PANEL_TEXT[lang] }, errors = [];
    const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, deviceScaleFactor: 1, locale: lang === 'uk' ? 'uk-UA' : 'en-US' }), page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(pathToFileURL(wrap).href);
    await page.waitForFunction(() => window.frames.length === 1);
    const f = page.frames().find((x) => x !== page.mainFrame());
    await f.waitForFunction(() => window.pressAnyKeyApp?.panels);
    const where = await f.evaluate(() => { let store = 'open'; try { localStorage.getItem('x'); } catch { store = 'refused'; } return { framed: window.parent !== window, origin: self.origin, store, lang: document.documentElement.lang, wide: innerWidth }; });
    assert.deepEqual(where, { framed: true, origin: 'null', store: 'refused', lang, wide: w }); // the frame is as strict as this test says, and the page still chose its language and size
    await f.evaluate(() => window.focus());
    await page.mouse.click(4, h - 4);
    await page.keyboard.press('g', { delay: 60 });
    await f.waitForFunction(() => !!pressAnyKeyApp.tour.offer);
    await f.evaluate((l) => { pressAnyKeyApp.app.setLanguage(l); pressAnyKeyApp.panels.show('editor'); }, lang);
    await f.evaluate((s) => { const field = document.querySelector('.prog textarea'); field.focus(); field.select(); document.execCommand('insertText', false, s); field.blur(); }, NAME);
    await page.waitForTimeout(500);
    const press = async (sel) => { await (phone ? f.locator(sel).tap() : f.locator(sel).click()); await page.waitForTimeout(150); };
    await press('.prog .run'); await page.waitForTimeout(500);
    await f.waitForFunction(() => pressAnyKeyApp.runtime.emu.cyc > 60000);
    await press('.prog .send');
    const said = await f.locator('.prog .check').innerText();
    assert.ok(said.includes(T[phone ? 'send.framed.low' : 'send.framed']) && !said.includes(T['send.local']) && !said.includes(T['send.local.low']), said); // a phone has room for the short sentence only
    assert.deepEqual(errors, []);
    console.log(`ok  ${w}x${h} ${lang}: in a frame the page starts, takes a key, runs a program; the link's note: ${JSON.stringify(said.slice(0, 120))}`);
    await context.close();
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
