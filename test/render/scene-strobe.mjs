// Does anything flash while the machine plays? PAK_PAGE=build/scene.html node test/render/scene-strobe.mjs [--out file.json]
// "big": the measure of review/2/13-strobe.mjs: frames in two seconds in which more than 1% of the picture changes by more than
//   40 of 255 (360x225 samples). "lum": frames in which more than 1% changes by 0.1 or more in relative luminance (09-flash.mjs).
// "flash": a flash is a pair of opposing swings of 0.1 or more in relative luminance, each from the last extreme, so slow pulsing
//   counts too. The share of the picture with more than three flashes in the worst second.
// "exact" says whether the wires drawn are the wires' own values. ONLY=<regexp> picks views, SPEEDS=5,4 speeds, REDUCED=1 calm.
// TYPE=1 types two keys in turn all the time, so that the amber comes and goes; "amber" is the most nets that carried it.
import { launch, open } from './engine.mjs';
import { jsonOut } from './out.mjs';
import { places } from './places.mjs';
const save = jsonOut();
const VIEWS = [ // name, block, shares of it, scale, speeds
  ['adder 17', 'adder', 0.84, 0.3, 17, [5, 4, 3, 2, 1]], ['home .2', 'machine', 0.5, 0.5, 0.21, [5, 4]], ['blocks 1.2', 'alu', 0.5, 0.4, 1.2, [5, 4]],
  ['cells 3', 'alu', 0.5, 0.2, 3, [5, 4, 3]], ['cells 5.4', 'regs', 0.3, 0.5, 5.4, [5, 4]], ['gates 9', 'adder', 0.6, 0.5, 9, [5, 4]], ['registers 6', 'regs', 0.8, 0.5, 6, [5, 4]],
  ['gates 34', 'adder', 0.84, 0.3, 34, [5, 4]], ['transistors 90', 'adder', 0.838, 0.13, 90, [5, 4]], ['control 5', 'control', 0.6, 0.5, 5, [5, 4]], ['memories 1.6', 'rom', 0.5, 1.2, 1.6, [5, 4]]];
const browser = await launch();
const page = await open(browser, { width: 1440, height: 900, scale: 1 }, { reduced: !!process.env.REDUCED });
await page.waitForTimeout(1200);
await places(page);
await page.keyboard.press('a', { delay: 60 });
await page.waitForTimeout(700);
const rows = [];
for (const [name, block, u, v, s, speeds] of VIEWS) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) continue;
  for (const speed of process.env.SPEEDS ? process.env.SPEEDS.split(',').map(Number) : speeds) {
    const r = await page.evaluate(async ({ block, u, v, s, speed, type }) => {
      const [x, y] = placeOf(block, u, v);
      const { app, runtime, scene } = pressAnyKeyApp, cam = app.camera;
      cam.stop?.(); Object.assign(cam, { x, y, s }); app.invalidate();
      runtime.transport.setSpeed(speed); runtime.transport.play();
      let turn = 0, amber = 0;
      const typing = type && setInterval(() => runtime.key([97, 0, 98, 0][turn++ % 4]), 150);
      await new Promise((ok) => setTimeout(ok, 700));
      const src = document.querySelector('canvas'), c = document.createElement('canvas'), W = 360, H = 225, N = W * H;
      c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true });
      const lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
      let was = null, wasLum = null;
      const ext = new Float32Array(N), dir = new Int8Array(N), swings = [];
      const out = { frames: 0, big: 0, lum: 0, most: 0 };
      const end = performance.now() + 2000;
      await new Promise((done) => {
        const f = () => {
          g.drawImage(src, 0, 0, W, H);
          amber = Math.max(amber, runtime.accent.reduce((n, v) => n + v, 0));
          const d = g.getImageData(0, 0, W, H).data, mean = new Uint8Array(N), lum = new Float32Array(N);
          let a = 0, b = 0;
          for (let i = 0; i < N; i++) {
            mean[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
            lum[i] = 0.2126 * lin[d[i * 4]] + 0.7152 * lin[d[i * 4 + 1]] + 0.0722 * lin[d[i * 4 + 2]];
            if (was) { if (Math.abs(mean[i] - was[i]) > 40) a++; if (Math.abs(lum[i] - wasLum[i]) >= 0.1) b++; }
          }
          const list = [];
          for (let i = 0; i < N; i++) {
            const l = lum[i];
            if (!was) { ext[i] = l; continue; }
            if (dir[i] >= 0 ? l > ext[i] : l < ext[i]) ext[i] = l;
            else if (Math.abs(l - ext[i]) >= 0.1) { list.push(i); dir[i] = l > ext[i] ? 1 : -1; ext[i] = l; }
            if (!dir[i] && l - ext[i] >= 0.1) { list.push(i); dir[i] = 1; ext[i] = l; }
          }
          swings.push([performance.now(), list]);
          if (was) { out.frames++; if (a > N / 100) out.big++; if (b > N / 100) out.lum++; out.most = Math.max(out.most, (a / N) * 100); }
          was = mean; wasLum = lum;
          if (performance.now() < end) requestAnimationFrame(f); else done();
        };
        requestAnimationFrame(f);
      });
      clearInterval(typing);
      if (type) out.amber = amber;
      const count = new Uint16Array(N);
      out.flash = 0;
      for (let from = 0, to = 0; to < swings.length; to++) {
        for (const i of swings[to][1]) count[i]++;
        while (swings[to][0] - swings[from][0] > 1000) for (const i of swings[from++][1]) count[i]--;
        let n = 0;
        for (let i = 0; i < N; i++) if (count[i] > 6) n++;
        out.flash = Math.max(out.flash, +((n / N) * 100).toFixed(2));
      }
      return { ...out, most: +out.most.toFixed(2), blending: !!scene.blending, playing: runtime.transport.playing };
    }, { block, u, v, s, speed, type: !!process.env.TYPE });
    rows.push({ name, speed, ...r });
    console.log(name.padEnd(15), `speed ${speed}  big ${String(r.big).padStart(3)} of ${r.frames}   lum ${String(r.lum).padStart(3)}   most changed ${r.most}%   flash ${r.flash}%   ${r.amber == null ? '' : 'amber ' + r.amber + '   '}${r.blending ? 'blending' : 'exact'}${r.playing ? '' : '  NOT PLAYING'}`);
  }
}
if (page.problems.length) console.log('PAGE ERRORS', page.problems);
save(rows);
await browser.close();
