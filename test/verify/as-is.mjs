// node --import ./test/verify/as-is.mjs test/shell.test.mjs
// Some tests build the page before they open it. With this, build.mjs does nothing for them, so they test
// the file in PAK_PAGE as it is, and nothing is written over it.
import { registerHooks } from 'node:module';
const real = new URL('../../build.mjs', import.meta.url).href;
registerHooks({
  load(url, context, next) {
    return url === real ? { format: 'module', shortCircuit: true, source: 'export async function build() { return {}; }' } : next(url, context);
  },
});
