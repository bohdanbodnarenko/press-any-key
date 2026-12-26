// From the first view on: does a lit signal stand out from the ground, and does the amber of the reader's key?
//   PAK_PAGE=build/name.html [PAK_ENGINE=chrome] node test/render/lit.test.mjs        about 15 s
// A fresh page is sent to "machine" through the hook the verification tools use. When that answers, the camera must have arrived at the
// whole machine; the places the hook names are then read from pictures of the page, at once and half a second later, while the machine plays.
// The hook names a place of 3 x 3 px of one colour. On a phone a pixel of the machine's screen is smaller than that: there the test asks the
// machine for one that is lit (amber: that carries the key) and reads its middle from a picture of three dots for each px.
import { launch, open } from './engine.mjs';
const LIT = 'A signal that is on', KEY = 'The followed key';
let bad = 0;
const browser = await launch();
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const light = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
for (const [w, h, phone] of [[1440, 900], [390, 844, true]]) {
  const page = await open(browser, { width: w, height: h, scale: phone ? 3 : 1, phone: !!phone }, {}), size = `${w}x${h}`;
  await page.waitForFunction(() => globalThis.pressAnyKeyVerify?.ready && globalThis.pressAnyKeyApp?.scene?.live);
  await page.evaluate(() => pressAnyKeyVerify.ready);
  for (const pressed of [false, true]) {
    if (pressed) { // a key held down, so that its amber is on its way through the machine
      await page.evaluate(() => { const { runtime } = pressAnyKeyApp; runtime.transport.setSpeed(innerWidth < 700 ? 5 : 3); runtime.key(107); });
      await page.waitForTimeout(500);
    }
    const at = await page.evaluate(async () => {
      await pressAnyKeyVerify.goTo('machine');
      const { camera } = pressAnyKeyApp.app, { x, y, s } = camera, moving = camera.moving;
      const samples = await pressAnyKeyVerify.contrastSamples();
      if (innerWidth < 700) {
        const { runtime } = pressAnyKeyApp, a = runtime.netlist.arrays.find((e) => e.id === 'vram'), was = samples.map((e) => e.label);
        const add = (label, min, want) => {
          const i = a.qNet.findIndex((net) => runtime.getVal()[net] && !!runtime.accent[net] === want), p = i >= 0 && camera.worldToScreen(a.x + (i % a.cols + 0.5) * a.cw, a.y + (Math.floor(i / a.cols) + 0.5) * a.ch);
          if (p && !was.includes(label)) samples.push({ label, min, foreground: [p.x, p.y], background: [2, innerHeight / 3] });
        };
        add('A signal that is on', 3, false); add('The followed key', 4.5, true);
      }
      return { x, y, s, moving, samples };
    });
    for (const later of [0, 500]) {
      await page.waitForTimeout(later);
      const png = (await page.screenshot({ scale: 'device' })).toString('base64');
      const got = await page.evaluate(async ({ png, samples }) => {
        const image = new Image(); image.src = 'data:image/png;base64,' + png; await image.decode();
        const g = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d', { willReadFrequently: true });
        g.drawImage(image, 0, 0);
        const k = image.width / innerWidth, read = ([x, y]) => [...g.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data].slice(0, 3);
        return samples.map((e) => ({ label: e.label, at: e.foreground, min: e.min, a: read(e.foreground), b: read(e.background) }));
      }, { png, samples: at.samples });
      const { x, y, s } = await page.evaluate(() => pressAnyKeyApp.app.camera);
      const still = !at.moving && Math.abs(s / at.s - 1) < 1e-6 && Math.hypot(x - at.x, y - at.y) * s < 0.5;
      const wanted = pressed ? KEY : LIT, seen = got.find((e) => e.label === wanted), r = seen && ratio(seen.a, seen.b);
      const ok = still && seen && r >= seen.min;
      if (!ok) bad++;
      console.log(`${ok ? 'ok ' : 'NOT ok '} ${size} whole machine at ${s.toFixed(3)}, ${later} ms: ${still ? 'the camera had arrived' : `THE CAMERA WAS STILL MOVING (${at.s.toFixed(3)} when the hook answered)`}; "${wanted}" ${seen ? `${r.toFixed(2)}:1 at ${seen.at}` : 'not found in the picture'}`);
    }
  }
  if (page.problems.length) { console.log('PAGE ERRORS', page.problems); bad++; }
  await page.context().close();
}
await Promise.race([browser.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
process.exit(bad ? 1 : 0);
