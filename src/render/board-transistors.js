// What is under the pointer inside a gate that is drawn as transistors: a transistor, or one of the gate's
// own leads, which is the wire that arrives there. The drawing itself is src/render/cmos/; only its layout is
// read here.
import { GATE_DEFS } from '../gates.js';
import { T } from '../ui/tokens.js';
import { layoutGate } from './cmos/layout.js';
import { SpatialIndex } from './spatial.js';
import { isWide } from './symbols.js';

const SIZE = 4, MIDDLE = 2; // a gate's square, in world units
const NEAR = 6; // CSS px around a lead that count as the lead
const FROM = T.lod.transistors * (1 - T.lod.fade / 2); // from this scale on the transistors are most of the picture
export const PINS = 'ABCD';

/** A point of the gate's own drawing on the board, and back. */
export function outOf(netlist, gate, u, v) {
  let dx = u - MIDDLE, dy = v - MIDDLE;
  for (let turn = 0; turn < netlist.gRot[gate]; turn++) [dx, dy] = [-dy, dx];
  return [netlist.gX[gate] + MIDDLE + dx, netlist.gY[gate] + MIDDLE + dy];
}
function into(netlist, gate, x, y) {
  let dx = x - netlist.gX[gate] - MIDDLE, dy = y - netlist.gY[gate] - MIDDLE;
  for (let turn = 0; turn < netlist.gRot[gate]; turn++) [dx, dy] = [dy, -dx];
  return [dx + MIDDLE, dy + MIDDLE];
}

export function createTransistors({ netlist, t }) {
  const { gX, gY, gType, gIn, gInStart, gOut } = netlist;
  let index = null; // made when somebody first comes this close

  function gateAt(x, y) {
    index ??= new SpatialIndex(netlist.nGates, (id, box) => { box[0] = gX[id]; box[1] = gY[id]; box[2] = gX[id] + SIZE; box[3] = gY[id] + SIZE; });
    const found = index.query(x, y, x, y);
    for (let i = 0; i < found; i++) {
      const id = index.results[i];
      if (x >= gX[id] && y >= gY[id] && x < gX[id] + SIZE && y < gY[id] + SIZE) return id;
    }
    return -1;
  }

  function onBoard(gate, u, v, w, h) {
    const [x1, y1] = outOf(netlist, gate, u, v), [x2, y2] = outOf(netlist, gate, u + w, v + h);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  }

  const blockName = (gate) => t('block.' + netlist.blockList[netlist.gateBlock[gate]].id);
  /** The words the scene uses for a wire: its own name, or the gate that drives it. */
  function wireName(net) {
    const gate = netlist.driver[net], name = netlist.netName(net);
    if (gate < 0 || !name.includes('@(')) return name;
    return t('block.wire.from').replace('{gate}', GATE_DEFS[gType[gate]].name).replace('{block}', blockName(gate));
  }

  const beyond = (b, u, v) => Math.hypot(Math.max(b.x - u, 0, u - b.x - b.w), Math.max(b.y - v, 0, v - b.y - b.h));

  return {
    pick(x, y, s) {
      if (s < FROM) return null;
      const gate = gateAt(x, y);
      if (gate < 0) return null;
      const layout = layoutGate(gType[gate], isWide(netlist, gate)), [u, v] = into(netlist, gate, x, y), reach = NEAR / s;
      let device = null, off = reach;
      for (const d of layout.transistors) {
        const away = beyond(d.bounds, u, v);
        if (away < off) { off = away; device = d; }
      }
      if (off > 0) {
        // Not on a transistor: a lead of an input or of the output that is as near is the wire outside.
        let lead = null;
        for (const w of layout.wires) {
          if (w.node !== undefined && w.node !== layout.output) continue;
          const box = { x: Math.min(w.a.x, w.b.x), y: Math.min(w.a.y, w.b.y), w: Math.abs(w.a.x - w.b.x), h: Math.abs(w.a.y - w.b.y) };
          const away = beyond(box, u, v);
          if (away <= off) { off = away; lead = { w, box }; }
        }
        if (lead) {
          const net = lead.w.node === undefined ? gIn[gInStart[gate] + lead.w.input] : gOut[gate];
          const { box } = lead;
          return { kind: 'net', id: net, get label() { return wireName(net); }, bbox: onBoard(gate, box.x, box.y, box.w, box.h) };
        }
      }
      if (!device) return null;
      const { x: bx, y: by, w, h } = device.bounds;
      return { kind: 'block', id: `fet:${gate}:${device.id}`, bbox: onBoard(gate, bx, by, w, h),
        label: `${layout.name} \u00b7 ${device.type === 'p' ? 'PMOS' : 'NMOS'} ${PINS[device.input]}` };
    },
  };
}
