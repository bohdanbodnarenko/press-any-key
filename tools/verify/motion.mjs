import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { a11y } from './a11y.mjs';
import { standalone, withPage, desktop, writeJson } from './common.mjs';
import { contrast } from './contrast.mjs';
import { firstrun } from './firstrun.mjs';
import { frames } from './frames.mjs';
import { flash } from './flash.mjs';
import { shots } from './shots.mjs';
import { sheet } from './sheet.mjs';
import { tour } from './tour.mjs';

export async function runSuite(options, reducedMotion) {
  await mkdir(options.out, { recursive: true });
  const settings = { ...options, reducedMotion };
  const mediaMatches = await withPage(settings, desktop, page => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
  const tools = {};
  for (const tool of [shots, firstrun, frames, a11y, contrast, tour, sheet, flash]) {
    try {
      tools[tool.name] = await tool({ ...settings, tool: tool.name });
    } catch (error) {
      tools[tool.name] = { error: error.message };
    }
  }
  return { ...tools, mediaMatches, incomplete: mediaMatches !== (reducedMotion === 'reduce') || Object.values(tools).some(result => result.error || result.incomplete) };
}

export async function motion(options) {
  const data = await runSuite(options, 'reduce');
  await writeJson(options.out, 'motion', data);
  return { ...data, path: join(options.out, 'motion.json') };
}

await standalone(import.meta.url, 'motion', motion);
