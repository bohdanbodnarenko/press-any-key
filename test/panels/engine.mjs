// The browser of the panel tests: headless WebKit, or with PAK_ENGINE=chrome the installed Chrome, headless,
// with a temporary profile. PAK_PAGE names a private build or a copy, as in ../browser.mjs.
import { createRequire } from 'node:module';
import { launch as webkit, locate, PAGE } from '../browser.mjs';

export { PAGE };
export const CHROME = process.env.PAK_ENGINE === 'chrome';
export const launch = !CHROME ? webkit : () => {
  if (!process.env.PAK_PAGE) throw new Error('Chrome gets a copy of the page: set PAK_PAGE');
  return createRequire(import.meta.url)(locate().pkg).chromium.launch({
    executablePath: process.env.PAK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, timeout: 30000, args: ['--disable-features=MacAppCodeSignClone'],
  });
};
