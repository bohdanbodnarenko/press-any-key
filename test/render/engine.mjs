// The browser of the drawing tests: headless WebKit, or with PAK_ENGINE=chrome the installed Chrome, headless, started the way
// test/shell.test.mjs starts it. Chrome only ever gets a private build, named by PAK_PAGE. Run one of these at a time.
import { createRequire } from 'node:module';
import { launch as webkit, locate } from '../browser.mjs';
export { open, PAGE, ROOT } from '../browser.mjs';

export const CHROME = process.env.PAK_ENGINE === 'chrome';
if (CHROME && (!process.env.PAK_PAGE || /(^|\/)index\.html$/.test(process.env.PAK_PAGE))) {
  console.error('for Chrome name a private build: PAK_PAGE=build/scene.html');
  process.exit(2);
}
export const launch = !CHROME ? webkit : () => createRequire(import.meta.url)(locate().pkg).chromium.launch({
  executablePath: process.env.PAK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, timeout: 30000, args: ['--disable-features=MacAppCodeSignClone'],
});
