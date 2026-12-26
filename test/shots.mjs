// Screenshots of the shell at the standard sizes, into shots/shell/. Phones are real touch pages here.
//   PAK_PAGE=build/shell.html node test/shots.mjs [filter...]       the standard set, e.g. "390" or "offer paused"
//   PAK_PAGE=build/shell.html node test/shots.mjs --do 390 name "key:a | wait:400 | shot"   anything else
// Steps: wait:ms  key:a (held 60 ms)  press:Alt+Enter  tap:x,y  click:x,y  dbl:x,y  sel:<css> (click it)
//        wheel:x,y,delta  eval:js  shot[:suffix]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from '../build.mjs';

// Always a private page, never the lead's index.html. browser.mjs reads this when it is loaded.
process.env.PAK_PAGE = process.env.PAK_PAGE || 'build/shell.html';
const { launch, open, ROOT, SIZES } = await import('./browser.mjs');
const PATIENCE = 4000; // ms to wait for an element; everything here is on the page within one second

export const SHOTS = [
  { name: 'open', steps: 'wait:900 | shot' },
  { name: 'offer', steps: 'wait:900 | key:a | wait:500 | shot' },
  { name: 'explore', steps: 'wait:900 | key:a | wait:300 | sel:.intro .go .btn:first-child | wait:1200 | shot', hinted: false },
  { name: 'paused', steps: 'wait:900 | key:a | wait:300 | sel:.intro .go .btn:first-child | wait:900 | sel:.play | wait:300 | key:b | wait:300 | shot' },
  { name: 'tour-1', steps: 'wait:900 | key:a | wait:400 | sel:.intro .solid.btn:not(.mono) | wait:1500 | shot' },
  { name: 'text', steps: 'wait:900 | sel:.corner .icon | wait:400 | shot' },
  { name: 'open-uk', lang: 'uk', steps: 'wait:900 | shot | key:k | wait:500 | shot:key' },
];

export async function runSteps(page, script, file) {
  for (const step of script.split(' | ')) {
    const i = step.indexOf(':'), cmd = i < 0 ? step.trim() : step.slice(0, i), arg = i < 0 ? '' : step.slice(i + 1);
    const nums = arg.split(',').map(Number);
    if (cmd === 'wait') await page.waitForTimeout(+arg);
    else if (cmd === 'key') { await page.keyboard.down(arg); await page.waitForTimeout(60); await page.keyboard.up(arg); }
    else if (cmd === 'press') await page.keyboard.press(arg);
    else if (cmd === 'tap') await page.touchscreen.tap(...nums);
    else if (cmd === 'click') await page.mouse.click(...nums);
    else if (cmd === 'dbl') await page.mouse.dblclick(...nums);
    else if (cmd === 'sel') await page.locator(arg).first().click();
    else if (cmd === 'wheel') { await page.mouse.move(nums[0], nums[1]); await page.mouse.wheel(0, nums[2]); }
    else if (cmd === 'eval') console.log(' ', arg.slice(0, 50), '=>', JSON.stringify(await page.evaluate(arg)));
    else if (cmd === 'shot') await page.screenshot({ path: file(arg) });
    else throw new Error(`no such step: ${step}`);
  }
}

async function take(browser, size, shot) {
  // Phones are captured at 2x to keep the files small.
  const page = await open(browser, size, { hash: shot.hash || '', lang: shot.lang, hinted: shot.hinted !== false, scale: 2 });
  page.setDefaultTimeout(PATIENCE);
  const file = (suffix) => join(ROOT, 'shots/shell', `${size.name}-${shot.name}${suffix ? '-' + suffix : ''}.png`);
  await runSteps(page, shot.steps, file).catch((e) => { page.problems.push(e.message.split('\n')[0]); process.exitCode = 1; });
  console.log(size.name, shot.name, page.problems.length ? `PROBLEMS: ${page.problems.join(' | ')}` : 'ok');
  await page.context().close();
}

async function main() {
  const args = process.argv.slice(2);
  // Builds the private page under test, never index.html.
  if (!process.env.NO_BUILD) await build({ out: process.env.PAK_PAGE || 'build/test-page.html', quiet: true });
  mkdirSync(join(ROOT, 'shots/shell'), { recursive: true });
  const browser = await launch();
  try {
    // One browser, one page per size at the same time: pictures do not depend on timing, so this is safe
    // here. (Measurements of speed must not do this; test/perf.mjs runs its pages one by one.)
    const jobs = (size) => {
      if (args[0] !== '--do') return SHOTS.filter((shot) => !args.length || args.some((a) => `${size.name}-${shot.name}`.includes(a)));
      const [, where, name, steps] = args;
      if (where !== 'all' && !size.name.startsWith(where)) return [];
      return [{ name, steps, hash: process.env.HASH, lang: process.env.PAK_LANG, hinted: !process.env.FRESH }];
    };
    await Promise.all(SIZES.map(async (size) => { for (const shot of jobs(size)) await take(browser, size, shot); }));
  } finally {
    // A browser that does not close holds up nobody: ten seconds, then this says so and the end of the process ends it.
    const closed = await Promise.race([browser.close().then(() => true), new Promise((r) => { setTimeout(r, 10000, false).unref(); })]);
    if (!closed) { console.log('close timed out'); setTimeout(() => process.exit(), 1000); }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
