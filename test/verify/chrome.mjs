// Runs a test that only knows WebKit in the engine PAK_ENGINE names, without changing the test:
//   PAK_ENGINE=chrome PAK_PAGE=copy.html node --import ./test/verify/chrome.mjs test/lead/hooks.mjs
// Its import of test/browser.mjs is answered by test/verify/both.mjs (Chrome headless, a temporary profile, never index.html).
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (process.env.PAK_ENGINE === 'chrome' && /(^|\/)browser\.mjs$/.test(specifier) && !/\/(engine|both)\.mjs$/.test(context.parentURL || '')) return next(new URL('./both.mjs', import.meta.url).href, context);
    return next(specifier, context);
  },
});
