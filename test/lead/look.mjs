// Quick look at the built page: node test/lead/look.mjs <out-prefix> [script-of-steps]
// Steps (separated by ' | '): key:a  wait:500  shot:name  eval:<js>  size:1440x900  speed:N  fly:x,y,s
import { launch, PAGE } from '../browser.mjs';
import { mkdirSync } from 'node:fs';
const [prefix = 'shots/look', script = 'wait:1200,shot:open'] = process.argv.slice(2);
mkdirSync(prefix.replace(/\/[^/]*$/, ''), { recursive: true });
const browser = await launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack || e)));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning' || m.type() === 'log') console.log('[' + m.type() + ']', m.text()); });
const t0 = Date.now();
await page.goto(PAGE + (process.env.HASH || ''));
for (const step of script.split(' | ')) {
  const i = step.indexOf(':');
  const cmd = step.slice(0, i), arg = step.slice(i + 1);
  if (cmd === 'wait') await page.waitForTimeout(+arg);
  else if (cmd === 'key') { await page.keyboard.down(arg); await page.waitForTimeout(60); await page.keyboard.up(arg); }
  else if (cmd === 'press') await page.keyboard.press(arg);
  else if (cmd === 'shot') await page.screenshot({ path: `${prefix}-${arg}.png` });
  else if (cmd === 'size') { const [w, h] = arg.split('x').map(Number); await page.setViewportSize({ width: w, height: h }); }
  else if (cmd === 'eval') console.log('eval', arg.slice(0, 60), '=>', JSON.stringify(await page.evaluate(arg)));
  else if (cmd === 'click') { const [x, y] = arg.split(',').map(Number); await page.mouse.click(x, y); }
  else if (cmd === 'dbl') { const [x, y] = arg.split(',').map(Number); await page.mouse.dblclick(x, y); }
  else if (cmd === 'wheel') { const [x, y, d] = arg.split(',').map(Number); await page.mouse.move(x, y); await page.mouse.wheel(0, d); }
}
console.log('errors:', errors.length ? errors.join('\n') : 'none', ' total ms', Date.now() - t0);
await browser.close();
