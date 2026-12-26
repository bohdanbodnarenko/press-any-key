// How bright every net is drawn, in one place for the wires, the gates, the cells and the board.
//
// While the machine stands still, or is stepped by hand, a net is drawn as its value: exact, at once.
// While it plays by itself, the brightness of a net follows its value, and so does the amber of the
// followed keystroke. No point of the picture may flash more than three times a second, so how fast it
// follows depends on the speed:
//
//   cycles or more in a frame   0.4 s. A net that keeps switching rests at the middle, as bright as the
//                               share of the time in which it is 1
//   gate delays and phases      0.11 s, a soft edge on every change. A net that switches again and again
//                               (a clock) goes over to 0.6 s by itself after its first flash
//
// The pixels of the machine's screen are apart from this: they are read, and a word that fades into another is
// a jumble of both. A pixel shows its new value in the next frame, but never changes sooner than PIXEL_HOLD
// after its last change; one that is still waiting then shows the value it has at that moment.
//
// The others follow in two equal stages, one behind the other: they swallow flicker far better than a single
// stage that takes as long.
//
// A look is a number: key step * (VALUES + 1) + value step. Exact drawing uses only the four corners
// 0, VALUES, KEYS * (VALUES + 1) and LOOKS - 1, so both ways of drawing go through the same code.
export const VALUES = 8, KEYS = 4;
export const LOOKS = (KEYS + 1) * (VALUES + 1);
const FOLLOW = 0.2; // seconds, each of the two stages
const EDGE = 0.055; // the same at the slow speeds
const BUSY_REST = 0.3; // for a net that keeps switching at a slow speed: two of them may cross in one point
export const BUSY = [1.2, 2.2]; // changes within about a second from which, and by which, a net counts as one that keeps switching (test/render/crossings.test.mjs)
const HOLD = 0.75; // steps the level must move before the look does: a net that rests keeps one look
const NEAR = 0.004;
export const PIXEL_HOLD = 1 / 3; // seconds: three changes a second are one and a half flashes
export const valueOf = (look) => (look % (VALUES + 1)) / VALUES;
export const keyOf = (look) => Math.floor(look / (VALUES + 1)) / KEYS;

/** Share of the way to go in `dt` seconds. */
export const follow = (dt) => 1 - Math.exp(-dt / FOLLOW);
/** The same on a soft edge. When frames are late it takes longer instead of taking larger steps. */
export const edge = (dt) => 1 - Math.exp(-Math.min(dt, 0.025) / EDGE);

/** The same for something that keeps switching at a slow speed. */
export const rest = (dt) => 1 - Math.exp(-dt / BUSY_REST);
/** From the quick share to the calm one as `busy`, the changes within about a second, goes up. */
export const shareOf = (busy, quick, calm) => quick + (calm - quick) * Math.max(0, Math.min(1, (busy - BUSY[0]) / (BUSY[1] - BUSY[0])));

/** `pixels`: the nets of the machine's screen. */
export function createLevels(nNets, accents, pixels = []) {
  const value = new Float32Array(nNets), valueMid = new Float32Array(nNets);
  const key = new Float32Array(nNets), keyMid = new Float32Array(nNets);
  const look = new Uint8Array(nNets);
  const goal = new Uint8Array(nNets); // value + 2 * amber, as last seen
  const resting = new Uint8Array(nNets).fill(1);
  const busy = new Float32Array(nNets); // changes, fading out over a second
  const changed = new Float64Array(nNets);
  const isPixel = new Uint8Array(nNets), shownAt = new Float64Array(nNets).fill(-PIXEL_HOLD);
  for (const net of pixels) isPixel[net] = 1;
  let clock = 0;

  function step(level, shown, most, hold) {
    if (level === 0) return 0;
    if (level === 1) return most;
    return Math.abs(level * most - shown) > hold ? Math.round(level * most) : shown;
  }

  /** Draws net `i` as its value, at once. */
  function show(i, v, k) {
    value[i] = valueMid[i] = v;
    key[i] = keyMid[i] = k;
    const exact = k * KEYS * (VALUES + 1) + v * VALUES;
    if (look[i] !== exact) shownAt[i] = clock;
    look[i] = exact;
    goal[i] = v + 2 * k;
    resting[i] = 1;
  }

  /** Once per frame, before anything is drawn. `blending`: many changes in one frame; `playing`: by itself, at any speed. */
  function update(val, dt, blending, playing = blending) {
    levels.blending = blending;
    levels.playing = playing;
    clock += dt;
    if (!playing) {
      for (let i = 0; i < nNets; i++) {
        const v = val[i] & 1, k = accents[i] ? 1 : 0, now = v + 2 * k;
        if (resting[i] && goal[i] === now) continue;
        show(i, v, k);
        busy[i] = 0;
      }
      return;
    }
    const calm = blending ? follow(dt) : rest(dt), quick = blending ? calm : Math.max(calm, edge(dt));
    for (let i = 0; i < nNets; i++) {
      const v = val[i] & 1, k = accents[i] ? 1 : 0, now = v + 2 * k;
      if (isPixel[i]) {
        if (goal[i] === now && resting[i]) continue;
        if (clock - shownAt[i] >= PIXEL_HOLD) show(i, v, k);
        else { goal[i] = now; resting[i] = 0; } // looked at again in every frame until it may change
        continue;
      }
      if (goal[i] !== now) {
        busy[i] = busy[i] * Math.exp(changed[i] - clock) + 1;
        changed[i] = clock;
        goal[i] = now;
        resting[i] = 0;
      } else if (resting[i]) continue;
      const share = shareOf(busy[i], quick, calm);
      valueMid[i] += (v - valueMid[i]) * share;
      value[i] += (valueMid[i] - value[i]) * share;
      keyMid[i] += (k - keyMid[i]) * share;
      key[i] += (keyMid[i] - key[i]) * share;
      if (Math.abs(value[i] - v) < NEAR && Math.abs(valueMid[i] - v) < NEAR) value[i] = valueMid[i] = v;
      if (Math.abs(key[i] - k) < NEAR && Math.abs(keyMid[i] - k) < NEAR) key[i] = keyMid[i] = k;
      if (value[i] === v && key[i] === k && valueMid[i] === v && keyMid[i] === k) resting[i] = 1;
      const hold = share > calm ? 0.5 : HOLD; // on a quick edge a held step would only come late and double
      const shownKey = Math.floor(look[i] / (VALUES + 1));
      look[i] = step(key[i], shownKey, KEYS, hold) * (VALUES + 1) + step(value[i], look[i] % (VALUES + 1), VALUES, hold);
    }
  }

  const levels = { look, value, key, update, blending: false, playing: false };
  return levels;
}

function channels(css) {
  if (css[0] === '#') {
    const n = Number.parseInt(css.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }
  return css.match(/[\d.]+/g).slice(0, 3).map(Number);
}

/** Mean of solid colours, each with its weight. A colour that stands alone is returned as it was. */
export function mean(inks, weights) {
  let sum = 0;
  const out = [0, 0, 0];
  for (let i = 0; i < inks.length; i++) {
    if (weights[i] <= 0) continue;
    if (weights.every((w, j) => j === i || w <= 0)) return inks[i];
    sum += weights[i];
    channels(inks[i]).forEach((c, k) => { out[k] += c * weights[i]; });
  }
  return '#' + out.map((c) => Math.round(c / sum).toString(16).padStart(2, '0')).join('');
}

/** How much of each corner is in a look: [0, 1, followed 0, followed 1]. */
export function corners(look) {
  const v = valueOf(look), k = keyOf(look);
  return [(1 - k) * (1 - v), (1 - k) * v, k * (1 - v), k * v];
}

/** One colour per look, from the colours of the four corners. */
export const inksOf = (four) => Array.from({ length: LOOKS }, (_, look) => mean(four, corners(look)));

/** Sorts what is in view by a small number, so that each look is one path and nothing is scanned twice. */
export class Buckets {
  constructor(kinds, size = 1024) {
    this.starts = new Int32Array(kinds + 1);
    this.kinds = kinds;
    this.items = new Int32Array(size);
    this.kind = new Uint16Array(size);
    this.order = new Int32Array(size);
    this.n = 0;
  }
  clear() { this.n = 0; }
  add(item, kind) {
    if (this.n === this.items.length) {
      for (const name of ['items', 'kind', 'order']) {
        const grown = new this[name].constructor(this.n * 2);
        grown.set(this[name]);
        this[name] = grown;
      }
    }
    this.items[this.n] = item;
    this.kind[this.n++] = kind;
  }
  sort() {
    const { starts, kind, kinds, items, order, n } = this;
    starts.fill(0);
    for (let i = 0; i < n; i++) starts[kind[i] + 1]++;
    for (let i = 1; i <= kinds; i++) starts[i] += starts[i - 1];
    for (let i = 0; i < n; i++) order[starts[kind[i]]++] = items[i];
    for (let i = kinds; i > 0; i--) starts[i] = starts[i - 1];
    starts[0] = 0;
    return this;
  }
}
