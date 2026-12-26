// The browser of the tour's page tests: headless WebKit, or with PAK_ENGINE=chrome the installed Chrome, headless,
// started the way test/shell.test.mjs starts it. The page is always a private build, named by PAK_PAGE.
import { createRequire } from 'node:module';
import { launch as webkit, locate } from '../browser.mjs';
export { PAGE, SIZES } from '../browser.mjs';

if (!process.env.PAK_PAGE || /(^|\/)index\.html$/.test(process.env.PAK_PAGE)) throw new Error('name a private build: PAK_PAGE=build/tour.html');
export const CHROME = process.env.PAK_ENGINE === 'chrome';
/** Closing Chrome may never come back: Playwright waits for the end of its output, and a helper that outlives Chrome can keep that
    open (Google's updater, it seems). So after three seconds, if Chrome has gone, its output is let go; after ten the test goes on
    without it and says so. Only the process started here is ever ended, and only if it has the test's own temporary profile. */
async function chrome() {
  const before = new Set(process._getActiveHandles()), browser = await createRequire(import.meta.url)(locate().pkg).chromium.launch({
    executablePath: process.env.PAK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, timeout: 30000, args: ['--disable-features=MacAppCodeSignClone'],
  });
  const close = browser.close.bind(browser), child = process._getActiveHandles().find((h) => h.spawnfile && !before.has(h));
  browser.close = async (...how) => {
    const gone = () => (child.exitCode ?? child.signalCode) !== null, letGo = () => child.stdio.forEach((pipe) => pipe?.destroy());
    const soon = setTimeout(() => { if (child && gone()) letGo(); }, 3000);
    let limit = 0;
    const late = new Promise((done) => { limit = setTimeout(() => {
      console.log('close timed out');
      if (child && !gone() && child.spawnargs.some((arg) => /^--user-data-dir=.*playwright_chromiumdev_profile-/.test(arg))) child.kill('SIGKILL');
      if (child) letGo();
      done();
    }, 10000); });
    await Promise.race([close(...how), late]);
    clearTimeout(soon);
    clearTimeout(limit);
  };
  return browser;
}
export const launch = CHROME ? chrome : webkit;
