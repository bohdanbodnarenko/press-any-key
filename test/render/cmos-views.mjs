// Pictures of the transistor level: PAK_PAGE=build/x.html [PAK_ENGINE=chrome] node test/render/cmos-views.mjs <out-prefix>
// The tour's transistor stop, a NAND in the adder, an inverter in control and a gate of a latch of the screen, on a desk and a phone.
// ONLY=desk or ONLY=phone takes one size. Each gate is caught in the middle of a slow step: one gate delay after an input changed, the machine then held.
import { launch, open } from './engine.mjs';
const prefix = process.argv[2] || 'shots/cmos/view';
const browser = await launch(); // may wait for its turn
setTimeout(() => { console.log('gave up after 80 s'); process.exit(2); }, 80000).unref();
for (const [size, width, height] of [['desk', 1440, 900], ['phone', 390, 844]]) {
  if (process.env.ONLY && process.env.ONLY !== size) continue;
  const page = await open(browser, { width, height, scale: 2 }, {});
  await page.waitForTimeout(900);
  await page.keyboard.press('a', { delay: 60 });
  await page.waitForTimeout(500);
  const stop = await page.evaluate(async () => {
    const { tour, app } = pressAnyKeyApp;
    if (!tour.active) tour.start();
    for (let i = 0; i < 60 && tour.stops[tour.index].id !== 'transistor'; i++) { tour.next(); await new Promise((ok) => setTimeout(ok, 60)); }
    if (tour.busy) tour.next();
    await new Promise((ok) => setTimeout(ok, 2200));
    return { stop: tour.stops[tour.index].id, scale: app.camera.s };
  });
  await page.screenshot({ path: `${prefix}-${size}-tour.png` });
  console.log(size, JSON.stringify(stop));
  await page.evaluate(() => pressAnyKeyApp.tour.exit());
  for (const [name, block, type] of process.env.GATE_OF ? [[process.env.GATE_OF, 'vram', null]] : [['nand', 'adder', 1], ['inv', 'control', 0], ['latch', 'vram', null]]) {
    const got = await page.evaluate(async ([block, type, size]) => {
      const { app, runtime } = pressAnyKeyApp, N = runtime.netlist, b = N.blockList.find((x) => x.id === block);
      runtime.transport.pause();
      const cells = type === null ? new Set(N.arrays.filter((a) => a.id.includes(block)).flatMap((a) => Array.from(a.qNet))) : null; // outputs of latch cells
      const own = [];
      for (let g = 0; g < N.nGates; g++) if ((cells ? cells.has(N.gOut[g]) : N.gType[g] === type) && N.gX[g] >= b.x && N.gX[g] < b.x + b.w && N.gY[g] >= b.y && N.gY[g] < b.y + b.h) own.push(g);
      const bits = (g) => Array.from(N.gIn.slice(N.gInStart[g], N.gInStart[g + 1]), (n) => runtime.getVal()[n]).join('');
      runtime.toGate();
      let found = null;
      if (cells) { // a cell of the screen changes only when a letter is drawn: the first of its gates whose output is one delay behind its inputs (all are NANDs)
        runtime.key(98);
        const store = runtime.program.labels.tour_store, behind = (g) => +!/^1+$/.test(bits(g)) !== runtime.getVal()[N.gOut[g]];
        for (let line = 0; line < 20 && found === null; line++) {
          if (!runtime.runUntil((r) => r.gm.pc === store && r.gm.state === 2 && r.gm.phaseElapsed === 0, 60000)) throw new Error('the letter was never stored');
          runtime.stepDelay();
          for (let i = 0; i < 90 && found === null; i++) { runtime.stepDelay(); found = own.find(behind) ?? null; }
          if (found === null) runtime.stepPhase();
        }
      } else {
        let was = own.map(bits);
        for (let steps = 0; steps < 400 && found === null; steps++) {
          runtime.stepDelay();
          const now = own.map(bits), i = now.findIndex((v, k) => v !== was[k]);
          if (i >= 0) found = own[i];
          was = now;
        }
      }
      const moved = found !== null, g = found ?? own[own.length >> 1];
      app.flyTo({ x: N.gX[g] + 2, y: N.gY[g] + 2, s: size });
      await new Promise((ok) => setTimeout(ok, 1500));
      return { own: own.length, gate: g, type: N.gType[g], turned: N.gRot[g], in: bits(g), out: runtime.getVal()[N.gOut[g]], moved, scale: app.camera.s };
    }, [block, type, size === 'desk' ? 90 : name === 'nand' ? 58 : width / 4.6]); // 58: the tour stop on a phone
    await page.screenshot({ path: `${prefix}-${size}-${name}.png` });
    console.log(size, name, JSON.stringify(got));
  }
  await Promise.race([page.close(), new Promise((ok) => setTimeout(ok, 3000))]); // WebKit sometimes does not answer
}
await Promise.race([browser.close(), new Promise((ok) => setTimeout(ok, 3000))]);
process.exit(0);
