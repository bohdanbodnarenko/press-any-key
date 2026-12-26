// Design tokens (SPEC section 6). The only place where a colour, size, stroke or duration is written.
// `size` holds layout measures the SPEC does not list; they are built from the space scale.

export const T = {
  color: {
    ground: '#0a0d13',
    panel: 'rgba(16,21,30,.92)',
    panelSolid: '#10151e',
    border: '#1f2836',
    ink1: '#161d28',
    ink2: '#2b3648',
    ink3: '#5b6880',
    frame: '#3b4860', // structure that must be seen but stay quiet, 2:1 on the ground: outlines, idle local wires
    gate: '#4e5d77', // outline of a gate whose output is 0, one step above its idle wires
    text: '#d3dae6',
    text2: '#8d99ad',
    light: '#d7e6ff',
    lightFar: '#98a7c1', // a stored 1 seen from afar: behind the letters on the screen and behind the amber of the pressed key
    glow: 'rgba(130,175,255,.35)',
    accent: '#ffb347',
    accentDim: '#7a5524',
    accentGlow: 'rgba(255,179,71,.28)',
    select: '#ffffff',
    selectOff: '#76839b', // a selected wire that is 0: clear, 5:1 on the ground, and not the colour of a 1
  },
  type: {
    sans: 'ui-sans-serif, -apple-system, "Segoe UI", system-ui, sans-serif',
    mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    size: [12, 13, 15, 18, 24, 34],
    line: 1.4,
    track: 0.08, // em, for canvas labels and small capitals
  },
  space: [4, 8, 12, 16, 24, 32, 48],
  radius: [6, 10],
  stroke: { hair: 1, wire: 1.25, bold: 2, min: 1, max: 3 },
  motion: {
    fast: 120,
    base: 240,
    camMin: 400,
    camMax: 900,
    camCurve: [0.65, 0, 0.35, 1],
    uiCurve: [0.2, 0.8, 0.2, 1],
    inertia: 325,
    zoom: 55, // settles as fast as the prototype camera (90% within about 120 ms), without its jerk at the start
    reduced: 110, // with the frame before it and the one after, a move is over well within 200 ms on a busy phone too
    breath: 2800, // one idle press of the key cap on the opening card
    frameBudget: 16.7,
  },
  lod: { blocks: 0.6, cells: 2.5, gates: 7, transistors: 45, fade: 0.25, hysteresis: 0.1 },
  dim: 0.62, // how far everything outside the explained part steps back
  size: {
    hit: 44, // smallest pointer target
    play: 48,
    icon: 20,
    card: 360,
    cardSmall: 320, // the same on tablets
    inspector: 296,
    side: 420, // a docked panel: the program, the editor
    intro: 760, // the opening card
    cap: 64, // the key cap on it
    caplet: 32, // the same on a phone
    travel: 4, // how far a pressed key goes down
    menu: 200,
    dialog: 680,
    corner: 160, // what the breadcrumb leaves free for the top right controls
    clear: 200, // height kept free above and below a side panel
    sheet: '46%', // tallest sheet on a phone, of the window
    narrow: 720, // below: sheets instead of side panels
    compact: 1024, // below: the time bar drops its readouts
    medium: 1160, // below: corner controls sit above the time bar
    low: 480, // lower than this and wider than high: a phone held sideways, the tour's card stands beside the drawing
  },
};

/** The same tokens as CSS custom properties; build.mjs puts them in the page's <style>. */
export function cssVars() {
  const out = [];
  const put = (name, value) => out.push(`--${name}:${value}`);
  const kebab = (name) => name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  for (const k in T.color) put(kebab(k), T.color[k]);
  put('sans', T.type.sans);
  put('mono', T.type.mono);
  put('line', T.type.line);
  put('track', T.type.track + 'em');
  for (const n of T.type.size) put('fs-' + n, n + 'px');
  for (const n of T.space) put('sp-' + n, n + 'px');
  for (const n of T.radius) put('r-' + n, n + 'px');
  for (const k of ['hair', 'wire', 'bold']) put(k, T.stroke[k] + 'px');
  for (const k of ['fast', 'base', 'reduced', 'breath']) put(k, T.motion[k] + 'ms');
  put('ease-ui', `cubic-bezier(${T.motion.uiCurve})`);
  put('ease-cam', `cubic-bezier(${T.motion.camCurve})`);
  for (const k in T.size) put(kebab(k), typeof T.size[k] === 'number' ? T.size[k] + 'px' : T.size[k]);
  return `:root{${out.join(';')}}`;
}
