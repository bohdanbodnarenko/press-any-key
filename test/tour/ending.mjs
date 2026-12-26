// Does anything flash at the last stop of the tour, from the moment it has arrived until its own end is over? Every picture of
// the page's canvas is read as tools/verify does it: a change of 0.1 or more of the relative luminance, the darker side below 0.8;
// two opposite ones are a flash; seven or more changes of a point within a second are too many. The window: 341 x 256 CSS px.
// The end is watched left alone, and with the machine set to real time at three moments, as the verifier and an impatient reader do.
//   PAK_PAGE=build/name.html [PAK_ENGINE=chrome] [SIZE=390x844] [ONLY=alone] node test/tour/ending.mjs [out-prefix: a picture of where, per row]
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { launch, PAGE } from './engine.mjs';
const [W, H] = (process.env.SIZE || '1440x900').split('x').map(Number), SMALL = Math.min(720, W), OVER = 7, AREA = 0.02; // % of the window that may be over: a few points at an edge
const [out] = process.argv.slice(2), only = process.env.ONLY && new RegExp(process.env.ONLY);

/** In the page: reads every picture until `until()` or `most` ms, then counts. */
function watch([size, over, most]) {
  const app = window.pressAnyKeyApp, page = document.querySelector('canvas'), w = size, h = Math.round((size * innerHeight) / innerWidth);
  const small = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  const linear = Float32Array.from({ length: 256 }, (_, b) => (b / 255 <= 0.04045 ? b / 255 / 12.92 : ((b / 255 + 0.055) / 1.055) ** 2.4));
  const last = new Float32Array(w * h), way = new Int8Array(w * h), events = [], times = [];
  return new Promise((done) => {
    const from = performance.now();
    let ended = 0;
    requestAnimationFrame(function look() {
      const now = performance.now(), first = !times.length, changed = [];
      small.drawImage(page, 0, 0, w, h);
      const { data } = small.getImageData(0, 0, w, h);
      for (let i = 0, k = 0; i < last.length; i++, k += 4) {
        const light = 0.2126 * linear[data[k]] + 0.7152 * linear[data[k + 1]] + 0.0722 * linear[data[k + 2]], d = light - last[i];
        if (first) last[i] = light;
        else if (way[i] <= 0 && d >= 0.1 && last[i] < 0.8) { way[i] = 1; last[i] = light; changed.push(i); }
        else if (way[i] >= 0 && d <= -0.1 && light < 0.8) { way[i] = -1; last[i] = light; changed.push(i); }
        else if (way[i] * d > 0) last[i] = light;
      }
      events.push(changed);
      times.push(now - from);
      if (app.tour.ended && !ended) ended = now;
      if (now - from < most && !(ended && now - ended > 1800)) return requestAnimationFrame(look);
      // The worst second.
      const cw = Math.round((341 * w) / innerWidth), ch = Math.round((256 * h) / innerHeight);
      let worst = { most: 0, share: 0 };
      const peak = new Uint16Array(w * h);
      for (let start = 0; start + 1000 <= times.at(-1) + 100; start += 100) {
        const n = new Uint16Array(w * h);
        let top = 0, where = 0, any = 0;
        times.forEach((at, i) => { if (at >= start && at < start + 1000) for (const p of events[i]) { if (++n[p] > top) { top = n[p]; where = p; } if (n[p] === over) any++; if (n[p] > peak[p]) peak[p] = n[p]; } });
        let share = 0;
        if (any) {
          const sum = new Uint32Array((w + 1) * (h + 1));
          for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) { row += n[y * w + x] >= over; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row; }
          for (let y = ch; y <= h; y++) for (let x = cw; x <= w; x++) share = Math.max(share, sum[y * (w + 1) + x] - sum[(y - ch) * (w + 1) + x] - sum[y * (w + 1) + x - cw] + sum[(y - ch) * (w + 1) + x - cw]);
        }
        if (top > worst.most || (share * 100) / cw / ch > worst.share) worst = { most: Math.max(top, worst.most), share: Math.max(worst.share, (share * 100) / cw / ch), at: [Math.round(((where % w) * innerWidth) / w), Math.round((Math.floor(where / w) * innerHeight) / h)], ms: start };
      }
      const map = new OffscreenCanvas(w, h).getContext('2d'), image = map.createImageData(w, h);
      peak.forEach((v, i) => { image.data.set([v >= over ? 255 : v * 18, v >= over ? 60 : v * 18, v * 18, 255], i * 4); });
      map.putImageData(image, 0, 0);
      map.canvas.convertToBlob().then((blob) => blob.arrayBuffer()).then((b) => done({ ...worst, pictures: times.length, seconds: times.at(-1) / 1000, ended: ended ? (ended - from) / 1000 : 0, fps: (times.length * 1000) / times.at(-1), map: btoa([...new Uint8Array(b)].map((c) => String.fromCharCode(c)).join('')) }));
    });
  });
}

const browser = await launch(), wrong = [];
try {
  for (const [name, press] of [['left alone', -1], ['real time at once', 0], ['real time after 0.7 s', 700], ['real time after 1.3 s', 1300]]) {
    if (only && !only.test(name)) continue;
    const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage();
    await page.goto(PAGE);
    await page.waitForFunction(() => window.pressAnyKeyApp?.tour);
    await page.keyboard.press('A', { delay: 60 });
    await page.waitForFunction(() => window.pressAnyKeyApp.tour.offer);
    await page.evaluate(async () => { const { tour } = window.pressAnyKeyApp; tour.start(); while (tour.index < tour.stops.length - 1) { tour.next(); await new Promise((done) => setTimeout(done, 0)); } }); // on a busy Mac a step takes several turns
    await page.waitForFunction(() => { const { tour, app } = window.pressAnyKeyApp; return !tour.busy && !app.camera.moving; });
    if (press >= 0) {
      await page.waitForTimeout(press);
      await page.evaluate(() => { const { transport } = window.pressAnyKeyApp.runtime; transport.setSpeed(transport.speeds.findIndex((s) => s.id === 'real')); transport.play(); });
    }
    const r = await page.evaluate(watch, [SMALL, OVER, 11000]);
    if (out) writeFileSync(`${out}-${name.replace(/\W+/g, '-')}.png`, Buffer.from(r.map, 'base64'));
    console.log(`${name.padEnd(22)} worst point ${(r.most / 2).toFixed(1)} a second at ${r.at}, ${r.ms} ms in; over the limit: ${r.share.toFixed(2)} % of the window   ${r.fps.toFixed(0)} pictures a second for ${r.seconds.toFixed(1)} s, the end after ${r.ended.toFixed(1)} s`);
    if (r.share > AREA) wrong.push(`${name}: ${r.share.toFixed(1)} %`);
    if (r.fps < 40) wrong.push(`${name}: not measured, ${r.fps.toFixed(0)} pictures a second`);
    if (!r.ended) wrong.push(`${name}: the end never came`);
    await page.context().close();
  }
  if (wrong.length) console.log('wrong:', wrong); // written before the browser is closed
} finally { await browser.close(); }
assert.deepEqual(wrong, []);
console.log('ending: nothing flashes while the tour ends');
