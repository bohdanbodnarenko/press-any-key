import { join } from 'node:path';
import { goTo, inspectHooks, open, positionFile, standalone, viewports, withPage, writeJson } from './common.mjs';

function luminance(rgb) {
  const channels = rgb.map(value => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

async function pixels(decoder, png, samples, viewport) {
  return decoder.evaluate(async ({ src, samples, viewport }) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    function sample(point) {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) throw new Error('Expected a finite [x, y] pair');
      const x = Math.floor(point[0] * canvas.width / viewport.width);
      const y = Math.floor(point[1] * canvas.height / viewport.height);
      if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) throw new Error(`Pixel [${x}, ${y}] is outside the viewport`);
      return Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
    }
    return samples.map(entry => {
      try {
        const { label, foreground, background, min } = entry;
        if (typeof label !== 'string' || !label || !Number.isFinite(min) || min < 1 || min > 21) {
          throw new Error('Expected a label and a minimum contrast from 1 to 21');
        }
        return { label, foreground, background, min, foregroundRgb: sample(foreground), backgroundRgb: sample(background) };
      } catch (error) {
        return { label: entry?.label ?? null, error: error.message };
      }
    });
  }, { src: `data:image/png;base64,${png.toString('base64')}`, samples, viewport });
}

export async function contrast(options) {
  const positions = [];
  const notes = [];
  for (const viewport of viewports) {
    const data = await withPage(options, viewport, async (page, context) => {
      await open(page, options.url);
      const { ids, note } = await inspectHooks(page);
      const available = await page.evaluate(() => typeof globalThis.pressAnyKeyVerify?.contrastSamples === 'function');
      if (!available) return { positions: [], note: 'No contrast samples were declared.' };
      const captures = [];
      for (const [index, position] of ids.entries()) {
        const camera = await goTo(page, position, !note);
        const samples = await page.evaluate(() => globalThis.pressAnyKeyVerify.contrastSamples());
        if (!Array.isArray(samples)) throw new Error('contrastSamples() must return an array');
        if (samples.length === 0) continue;
        const file = `contrast-${viewport.width}x${viewport.height}-${positionFile(index, position)}.png`;
        const png = await page.screenshot({ path: join(options.out, file), scale: 'device' });
        captures.push({ position, file, png, samples, camera });
      }
      if (!captures.length) return { positions: [], note: 'Contrast samples were empty at all positions.' };
      const decoder = await context.newPage();
      const positions = [];
      for (const { position, file, png, samples, camera } of captures) {
        const measured = await pixels(decoder, png, samples, viewport);
        const readings = measured.map(sample => {
          if (sample.error) return sample;
          const values = [luminance(sample.foregroundRgb), luminance(sample.backgroundRgb)];
          const ratio = (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
          return { ...sample, ratio, pass: ratio >= sample.min };
        });
        positions.push({ viewport, position, file, camera, readings });
      }
      return { positions, note: null };
    });
    positions.push(...data.positions);
    if (data.note) notes.push(`${viewport.width}×${viewport.height}. ${data.note}`);
  }
  return writeJson(options.out, 'contrast', { positions, notes });
}

await standalone(import.meta.url, 'contrast', contrast);
