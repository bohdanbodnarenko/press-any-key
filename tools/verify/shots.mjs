import { hostLoad, loadRow, waitForCalm } from './load.mjs';
import { join } from 'node:path';
import { goTo, inspectHooks, open, positionFile, standalone, viewports, withPage, writeJson } from './common.mjs';

export async function shots(options) {
  await waitForCalm();
  const images = [];
  const notes = new Set();
  for (const viewport of viewports) {
    const imageOffset = images.length;
    await withPage(options, viewport, async page => {
      images.length = imageOffset;
      await open(page, options.url);
      const { ids, note, adapted } = await inspectHooks(page);
      if (note) notes.add(note);
      if (adapted) notes.add('This page was measured through its existing cameraDemo interface.');
      for (const [index, position] of ids.entries()) {
        const startLoad = hostLoad();
        const timing = await goTo(page, position, !note);
        const size = `${viewport.width}x${viewport.height}`;
        const file = `shot-${size}-${positionFile(index, position)}.png`;
        await page.screenshot({ path: join(options.out, file) });
        images.push({ size, position, file, settleMs: null, ...timing, load: loadRow(startLoad) });
      }
    });
  }
  return writeJson(options.out, 'shots', { images, notes: [...notes] });
}

await standalone(import.meta.url, 'shots', shots);
