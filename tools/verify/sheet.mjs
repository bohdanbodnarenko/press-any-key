import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { goTo, inspectHooks, open, positionFile, standalone, viewports, waitCameraRest, withPage, writeJson } from './common.mjs';
import { nextTourStop, tourStops, waitTourStop } from './tour.mjs';

const escapeHtml = text => String(text).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

async function capture(page, options, images, viewport, group, index, id, title = id, cameraRest = null) {
  const file = `${group}-${viewport.width}x${viewport.height}-${positionFile(index, id)}.png`;
  const png = await page.screenshot({ path: join(options.out, file) });
  images.push({ viewport, group, index, id, title, file, png, cameraRest });
}

async function captureNativeTour(page, captureTour, stops) {
  if (!stops.length) return;
  await page.keyboard.down('A');
  try {
    await waitTourStop(page, stops[0].id);
  } finally {
    await page.keyboard.up('A');
  }
  await captureTour(0, stops[0].id, stops[0].label, await waitCameraRest(page));
  for (const [index, stop] of stops.entries()) {
    if (!index) continue;
    await nextTourStop(page);
    const { cameraRest } = await waitTourStop(page, stop.id);
    await captureTour(index, stop.id, stop.label, cameraRest);
  }
}

async function settleShell(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.waitForFunction(() => !globalThis.pressAnyKey.camera.moving);
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity);
    let timeout;
    try {
      await Promise.race([
        Promise.allSettled(finite.map(animation => animation.finished)),
        new Promise(resolve => { timeout = setTimeout(resolve, 1_000); })
      ]);
    } finally {
      clearTimeout(timeout);
    }
  });
  const rest = await waitCameraRest(page, true);
  if (rest && !rest.atRest) throw new Error('The demo camera did not come to rest');
  return rest;
}

// The current root build exposes a demo shell camera and an ordinary three-stop tour UI.
// Keep this separate from the native hook path so its pictures cannot imply machine proof.
async function captureDemoShell(page, zoom, tour) {
  const card = page.locator('section.card');
  const start = page.locator('.pill button');
  if (!await card.isVisible() && await start.isVisible()) await start.click();
  await card.waitFor({ state: 'visible' });
  const views = [];
  const advance = card.locator('.go button.solid');
  for (let index = 0; index < 40; index++) {
    const cameraRest = await settleShell(page);
    const heading = await card.locator('h2').innerText();
    await tour(index, heading, heading, cameraRest);
    views.push(await page.evaluate(() => {
      const cam = globalThis.pressAnyKey.camera;
      const free = cam.free;
      const point = cam.screenToWorld(free.x + free.w / 2, free.y + free.h / 2);
      return { ...point, s: cam.s };
    }));
    await advance.click();
    await settleShell(page);
    if (!await card.isVisible()) break;
    if (await card.locator('h2').innerText() === heading) throw new Error(`Demo tour stopped advancing at ${heading}`);
  }
  if (await card.isVisible()) throw new Error('Demo tour did not finish within 40 stops');
  const end = views.at(-1);
  // The demo latch is 30×22 world units. Frame its upper-right NAND at the two deep zooms.
  const nand = { x: end.x + 6.4, y: end.y - 6 };
  const targets = [
    ['machine', views[0]], ['block', views[1] ?? end], ['latch', end],
    ['gates', { ...nand, s: 24 }], ['transistors', { ...nand, s: 62 }]
  ];
  for (const [index, [id, view]] of targets.entries()) {
    await page.evaluate(view => {
      const app = globalThis.pressAnyKey;
      const cam = app.camera;
      const { x, y, w, h } = cam.free;
      return app.flyTo({
        x: view.x - (x + w / 2 - cam.w / 2) / view.s,
        y: view.y - (y + h / 2 - cam.h / 2) / view.s,
        s: view.s
      });
    }, view);
    const cameraRest = await settleShell(page);
    await zoom(index, id, undefined, cameraRest);
  }
}

export async function sheet(options) {
  const images = [];
  const notes = new Set();
  for (const viewport of viewports) {
    const imageOffset = images.length;
    await withPage(options, viewport, async page => {
      images.length = imageOffset;
      await open(page, options.url);
      const hooks = await inspectHooks(page);
      const zoom = (index, id, title, rest) => capture(page, options, images, viewport, 'zoom', index, id, title, rest);
      const tour = (index, id, title, rest) => capture(page, options, images, viewport, 'tour', index, id, title, rest);
      await capture(page, options, images, viewport, 'opening', 0, 'opening');
      const demoShell = hooks.note && await page.evaluate(() => typeof globalThis.pressAnyKey?.flyTo === 'function' && !!document.querySelector('section.card .go button.solid'));
      if (demoShell) {
        notes.add('Zoom uses the demo shell’s exposed camera. Tour pictures use the visible demo controls.');
        await captureDemoShell(page, zoom, tour);
        return;
      }
      if (hooks.note) notes.add(hooks.note);
      else {
        for (const [index, id] of hooks.ids.entries()) {
          const timing = await goTo(page, id, true);
          await zoom(index, id, undefined, timing?.cameraRest);
        }
      }
      const stops = await tourStops(page);
      if (Array.isArray(stops) && stops.length) await captureNativeTour(page, tour, stops);
      else notes.add('No tour stops were exposed.');
    });
  }
  const sections = [];
  for (const group of ['opening', 'zoom', 'tour']) {
    const captured = images.filter(image => image.group === group);
    if (!captured.length) continue;
    const indices = new Set(captured.map(image => image.index));
    const rows = [];
    for (const index of indices) {
      const members = captured.filter(image => image.index === index);
      const figures = members.map(({ viewport, title, png }) => `<figure><img width="${viewport.width}" height="${viewport.height}" loading="lazy" alt="${escapeHtml(title)} at ${viewport.width} by ${viewport.height}" src="data:image/png;base64,${png.toString('base64')}"><figcaption>${viewport.width} × ${viewport.height}</figcaption></figure>`);
      rows.push(`<section><h3>${escapeHtml(members[0].title)}</h3><div class="row">${figures.join('\n')}</div></section>`);
    }
    sections.push(`<section><h2>${group[0].toUpperCase() + group.slice(1)}</h2>${rows.join('\n')}</section>`);
  }
  const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>PRESS ANY KEY contact sheet</title>
<style>
  :root { color-scheme: dark; font: 16px/1.4 system-ui; }
  body { margin: auto; padding: clamp(12px, 2vw, 32px); max-width: 1600px; }
  section section { margin-bottom: 36px; }
  .row { display: grid; grid-template-columns: 1.2fr 1fr .55fr; align-items: start; gap: 12px; }
  figure { margin: 0; min-width: 0; }
  img { display: block; width: 100%; height: auto; border: 1px solid #555; }
  figcaption { margin-top: 6px; }
  @media (max-width: 720px) { .row { grid-template-columns: 1fr; } figure { max-width: 100%; } }
</style>
<h1>PRESS ANY KEY contact sheet</h1>
<p>${escapeHtml(options.file)} · ${options.reducedMotion === 'reduce' ? 'Reduced motion' : 'Standard motion'}</p>
${[...notes].map(note => `<p>${escapeHtml(note)}</p>`).join('\n')}
${sections.join('\n')}
</html>\n`;
  const file = 'contact-sheet.html';
  const path = join(options.out, file);
  await writeFile(path, html);
  const evidence = images.map(({ png, ...metadata }) => metadata);
  await writeJson(options.out, 'sheet', { file, images: evidence, notes: [...notes] });
  return { path, file, images: evidence, notes: [...notes] };
}

await standalone(import.meta.url, 'sheet', sheet);
