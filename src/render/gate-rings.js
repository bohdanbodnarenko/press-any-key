// After a step by one gate delay: a ring around every gate whose output switched in that step.
//
// The simulator keeps the wires that changed in its last delay; the rings are the gates that drive them, so
// they are real switchings and nothing else. A step by phase or instruction switches gates by the thousand:
// it gets no rings. They stand until the next step; playing, going back or another program takes them away.
//
// lastSwitched() -> null, or for the last step by one gate delay
//   { step, count, inView, blocks: [{ id, label, count, at: { x, y, w, h } }] }
//   step     grows with every such step, so that a caller can tell a new one
//   count    gates that switched; 0 is possible: a step can end with nothing switched
//   inView   how many of them were in the last picture
//   blocks   the most first; `at` is a box to fly to: gates that switched, close enough to see as gates
const MARGIN = 0.8; // world units between a gate and its ring
const LEAST = 10; // px: from afar a ring is no smaller than this
const FRAME = { w: 72, h: 45 }; // world units shown around the gates: about 20 px for a unit on a desk
const LOOKED = 400; // gates looked at to find where the most of them stand together

export function createRings({ netlist, tokens, transport, sim, path }) {
  const { gX, gY, driver } = netlist;
  const SIZE = 4;
  let step = 0;
  let gates = null;
  let blocks = null; // worked out when asked for
  let kind = null;
  let inView = 0;

  if (transport && sim) {
    // The transport tells its listeners from inside step(): by then it must be known which kind of step it was.
    const { step: go } = transport;
    transport.step = (what) => {
      kind = what || 'delay';
      try { go.call(transport, what); } finally { kind = null; }
    };
    transport.subscribe(() => {
      if (kind !== 'delay') { gates = blocks = null; return; }
      gates = [];
      for (let i = 0; i < sim.changedCount; i++) {
        const gate = driver[sim.changedNets[i]];
        if (gate >= 0) gates.push(gate);
      }
      step++;
      blocks = null;
      inView = 0;
    });
  }

  /** The place where the most of these gates stand together. */
  function together(list) {
    let best = -1, most = 0;
    for (const a of list.slice(0, LOOKED)) {
      let n = 0;
      for (const b of list) if (Math.abs(gX[a] - gX[b]) * 2 <= FRAME.w - SIZE && Math.abs(gY[a] - gY[b]) * 2 <= FRAME.h - SIZE) n++;
      if (n > most) { most = n; best = a; }
    }
    return { x: gX[best] + SIZE / 2 - FRAME.w / 2, y: gY[best] + SIZE / 2 - FRAME.h / 2, w: FRAME.w, h: FRAME.h };
  }

  function lastSwitched() {
    if (!gates) return null;
    if (!blocks) {
      const found = new Map();
      for (const gate of gates) {
        const chain = path(gX[gate] + SIZE / 2, gY[gate] + SIZE / 2);
        const block = chain[chain.length - 1];
        if (!found.has(block.id)) found.set(block.id, { block, list: [] });
        found.get(block.id).list.push(gate);
      }
      blocks = [...found.values()].sort((a, b) => b.list.length - a.list.length)
        .map(({ block, list }) => ({ id: block.id, get label() { return block.label; }, count: list.length, at: together(list) }));
    }
    return { step, count: gates.length, inView, blocks };
  }

  function draw(ctx, view, scale) {
    if (!gates) return;
    const half = Math.max(SIZE / 2 + MARGIN, LEAST / 2 / scale);
    inView = 0;
    ctx.beginPath();
    for (const gate of gates) {
      const x = gX[gate] + SIZE / 2, y = gY[gate] + SIZE / 2;
      if (x < view.left || x > view.right || y < view.top || y > view.bottom) continue;
      inView++;
      ctx.roundRect(x - half, y - half, half * 2, half * 2, half / 3);
    }
    if (!inView) return;
    // A dark edge parts the ring from the wires it crosses.
    ctx.globalAlpha = 1;
    ctx.strokeStyle = tokens.color.ground;
    ctx.lineWidth = tokens.stroke.bold * 2.5 / scale;
    ctx.stroke();
    ctx.strokeStyle = tokens.color.light;
    ctx.lineWidth = tokens.stroke.bold / scale;
    ctx.stroke();
  }

  return { draw, lastSwitched };
}
