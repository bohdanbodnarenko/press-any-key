import { createRequire } from 'node:module';
import { join } from 'node:path';
import { locate } from '../../test/browser.mjs';

// The picture decoder that comes with Playwright.
const codecs = createRequire(import.meta.url)(join(locate().pkg, 'lib/utilsBundle.js'));

export const areaLimitPct = 25;
export const durationMs = 2_300;
const linear = Float32Array.from({ length: 256 }, (_, byte) => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

function areaOfWindow(counts, width, height, clipWidth, clipHeight, prefix) {
  const stride = width + 1;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = 0; x < width; x++) {
      sum += Number(counts[y * width + x] >= 7);
      const p = (y + 1) * stride + x + 1;
      prefix[p] = sum + prefix[p - stride];
    }
  }
  let best = { size: 0, x: 0, y: 0 };
  for (let y = clipHeight; y <= height; y++) {
    for (let x = clipWidth; x <= width; x++) {
      const end = y * stride + x;
      const top = end - clipHeight * stride;
      const size = prefix[end] - prefix[top] - prefix[end - clipWidth] + prefix[top - clipWidth];
      if (size > best.size) best = { size, x: x - clipWidth, y: y - clipHeight };
    }
  }
  return best;
}

function affectedBounds(counts, width, height, viewport, window, clipWidth, clipHeight, windowMs) {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = window.y; y < window.y + clipHeight; y++) {
    for (let x = window.x; x < window.x + clipWidth; x++) {
      if (counts[y * width + x] < 7) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  }
  return {
    left: Math.floor(left * viewport.width / width), top: Math.floor(top * viewport.height / height),
    right: Math.ceil(right * viewport.width / width), bottom: Math.ceil(bottom * viewport.height / height), windowMs
  };
}

export function countFlashes(captures, viewport) {
  if (captures.length < 2) return { frames: captures.length, note: 'The compositor delivered fewer than two pictures.' };
  const first = captures[0].ts;
  const times = captures.map(frame => frame.ts - first);
  const duration = times.at(-1);
  let gapsOver50 = 0;
  let worstGapMs = 0;
  let width;
  let height;
  let extreme;
  let direction;
  const events = [];
  for (const [index, capture] of captures.entries()) {
    const { data, width: w, height: h } = codecs.jpegjs.decode(capture.buffer, { useTArray: true });
    if (index === 0) {
      width = w;
      height = h;
      extreme = new Float32Array(w * h);
      direction = new Int8Array(w * h);
    } else {
      if (w !== width || h !== height) return { frames: captures.length, note: 'Composited image dimensions changed during capture.' };
      const gap = times[index] - times[index - 1];
      if (gap > 50) gapsOver50++;
      worstGapMs = Math.max(worstGapMs, gap);
    }
    const changed = [];
    for (let i = 0, byte = 0; i < extreme.length; i++, byte += 4) {
      const light = .2126 * linear[data[byte]] + .7152 * linear[data[byte + 1]] + .0722 * linear[data[byte + 2]];
      if (index === 0) {
        extreme[i] = light;
        continue;
      }
      const delta = light - extreme[i];
      const dir = direction[i];
      if (dir <= 0 && delta >= .1 && extreme[i] < .8) {
        direction[i] = 1;
        extreme[i] = light;
        changed.push(i);
      } else if (dir >= 0 && delta <= -.1 && light < .8) {
        direction[i] = -1;
        extreme[i] = light;
        changed.push(i);
      } else if (dir * delta > 0) {
        extreme[i] = light;
      }
    }
    events.push(changed);
  }
  const clipWidth = Math.min(width, Math.max(1, Math.round(341 * width / viewport.width)));
  const clipHeight = Math.min(height, Math.max(1, Math.round(256 * height / viewport.height)));
  const counts = new Uint16Array(width * height);
  const prefix = new Uint32Array((width + 1) * (height + 1));
  let largest = 0;
  let over3 = 0;
  let worstWindow = 0;
  let affectedCssBounds = null;
  let at = null;
  for (let start = 0; start + 1000 <= duration; start += 100) {
    counts.fill(0);
    let area = 0;
    for (let i = 1; i < times.length; i++) {
      if (times[i] < start || times[i] >= start + 1000) continue;
      for (const pixel of events[i]) {
        const count = ++counts[pixel];
        if (count === 7) area++;
        if (count > largest) {
          largest = count;
          at = { x: Math.floor((pixel % width) * viewport.width / width), y: Math.floor(Math.floor(pixel / width) * viewport.height / height), windowMs: start };
        }
      }
    }
    if (area > worstWindow) {
      const window = areaOfWindow(counts, width, height, clipWidth, clipHeight, prefix);
      if (window.size > worstWindow) {
        worstWindow = window.size;
        affectedCssBounds = affectedBounds(counts, width, height, viewport, window, clipWidth, clipHeight, start);
      }
    }
    over3 = Math.max(area, over3);
  }
  return {
    frames: captures.length, durationMs: duration, fps: duration > 0 ? (captures.length - 1) * 1000 / duration : 0,
    worstGapMs, gapsOver50, width, height, maxFlashesPerSecond: largest / 2, at, affectedCssBounds,
    percentViewOver3: 100 * over3 / counts.length, percentWindowOver3: 100 * worstWindow / (clipWidth * clipHeight),
    overAreaLimit: 100 * worstWindow / (clipWidth * clipHeight) > areaLimitPct,
    ...(duration < 1_500 ? { note: 'The compositor covered less than 1.5 seconds.' } : {})
  };
}
