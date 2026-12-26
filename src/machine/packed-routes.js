// Keep the screen procedural and bake the more expensive processor routes.
// The packet stores unsigned 16-bit world coordinates and net IDs.
export function routeSignature(hdl) {
  let code = 0x811c9dc5;
  function mix(value) {
    code = Math.imul(code ^ value, 0x01000193);
  }
  for (const { type, out, inputs, x, y, rot } of hdl.gates) {
    mix(type);
    mix(out);
    mix(x);
    mix(y);
    mix(rot & 3);
    for (const input of inputs) mix(input);
  }
  for (const pin of hdl.pinPorts) for (const value of pin) mix(value);
  for (const [net, paths] of hdl.tracePaths) {
    mix(net);
    for (const path of paths) for (const [x, y] of path) {
      mix(x);
      mix(y);
    }
  }
  return code >>> 0;
}

export function isPixel(gate, screen) {
  return gate.y >= screen.y && gate.y < screen.y + screen.rows * screen.ch
    && gate.x >= screen.x && gate.x < screen.x + screen.cols * screen.cw;
}

export function gateTerminals(gates, screen, gatePort) {
  return gates.map(gate => {
    const { x, y, rot, inputs } = gate;
    const compact = !isPixel(gate, screen);
    const points = new Array((inputs.length + 1) * 2);
    for (let port = 0; port <= inputs.length; port++) {
      const [px, py] = gatePort(x, y, rot, port, inputs.length, compact);
      points[2 * port] = px;
      points[2 * port + 1] = py;
    }
    return points;
  });
}

export function unpackRoutes(hdl, gatePort, plan) {
  const screen = hdl.arrays.find(array => array.id === 'vram');
  const signature = routeSignature(hdl);
  if (signature !== plan.signature) throw new Error('The routing plan needs to be regenerated for this circuit and placement');
  const { automatic, junctions, tape } = plan;
  const bytes = atob(tape);
  let read = 0;
  const take = () => bytes.charCodeAt(read++) | (bytes.charCodeAt(read++) << 8);
  let stencil = 0;
  for (const paths of hdl.tracePaths.values()) for (const path of paths) stencil += path.length - 1;
  const segNet = new Int32Array(stencil + automatic);
  const segs = new Float32Array(segNet.length * 4);
  let segment = 0;
  for (const [net, paths] of hdl.tracePaths) for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const [x, y] = path[i - 1];
      const [nx, ny] = path[i];
      if (x === nx && y === ny) throw new Error('Degenerate screen stencil lead');
      segNet[segment] = net;
      const at = 4 * segment++;
      segs[at] = x;
      segs[at + 1] = y;
      segs[at + 2] = nx;
      segs[at + 3] = ny;
    }
  }
  for (; segment < segNet.length; segment++) {
    segNet[segment] = take();
    for (let axis = 0; axis < 4; axis++) segs[segment * 4 + axis] = take();
  }
  const dots = new Float32Array(junctions * 2);
  const dotNet = new Int32Array(junctions);
  for (let junction = 0; junction < junctions; junction++) {
    dotNet[junction] = take();
    dots[junction * 2] = take();
    dots[junction * 2 + 1] = take();
  }
  if (read !== bytes.length) throw new Error('The routing packet has the wrong size');
  return { segNet, segs, dots, dotNet, automaticStart: stencil, routeSignature: signature,
    gateTerminals: gateTerminals(hdl.gates, screen, gatePort) };
}
