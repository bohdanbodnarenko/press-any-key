// After a step by one gate delay the ringed gates are exactly those whose output differs: node --test test/render/gate-rings.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRuntime } from '../../src/runtime.js';
import { createRings } from '../../src/render/gate-rings.js';
import { T } from '../../src/ui/tokens.js';
import * as loader from '../../programs/load.mjs';

test('rings are the real switchings of one step by gate', async () => {
  const runtime = createRuntime({ programs: await loader.loadPrograms() });
  const { netlist, transport } = runtime;
  const chain = (x, y) => {
    const out = [];
    for (let b = netlist.blocks; b; b = (b.children || []).find((c) => x >= c.x && y >= c.y && x < c.x + c.w && y < c.y + c.h)) out.push({ id: b.id, label: b.id });
    return out;
  };
  let told = null;
  const rings = createRings({ netlist, tokens: T, transport, sim: runtime.gm.sim, path: chain });
  transport.subscribe(() => { told = rings.lastSwitched(); }); // the shell listens after the scene
  transport.pause();
  assert.equal(rings.lastSwitched(), null);
  let some = 0;
  for (let i = 1; i <= 200; i++) {
    const was = runtime.getVal().slice();
    transport.step('delay');
    const now = runtime.getVal(), want = [];
    for (let net = 0; net < now.length; net++) if (now[net] !== was[net] && netlist.driver[net] >= 0) want.push(netlist.driver[net]);
    const got = rings.lastSwitched();
    assert.equal(got.step, i);
    assert.equal(told.step, i, 'a listener is told about this step, not the one before');
    assert.equal(got.count, want.length, `step ${i}`);
    assert.equal(got.blocks.reduce((n, b) => n + b.count, 0), want.length);
    for (const { at, id } of got.blocks) {
      assert.ok(want.some((g) => netlist.gX[g] >= at.x && netlist.gY[g] >= at.y && netlist.gX[g] + 4 <= at.x + at.w && netlist.gY[g] + 4 <= at.y + at.h), `${id}: a gate that switched is in the box`);
    }
    if (want.length) some++;
  }
  assert.ok(some > 100);
  transport.step('phase');
  assert.equal(rings.lastSwitched(), null, 'a step by phase has no rings');
  transport.step('delay');
  assert.ok(rings.lastSwitched());
  transport.back('delay');
  assert.equal(rings.lastSwitched(), null, 'going back takes them away');
});
