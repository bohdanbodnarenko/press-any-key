// What a large sheet shows of a wire while the machine runs faster than anybody can read.
//
// A bit that has stood still for a moment shows its digit. One that keeps changing shows no digit but a steady
// level: the share of the last moments in which it was 1. The wire is looked at in every frame and nothing is
// invented; the level only follows slowly, so that no point of the sheet flashes more than three times a second.
// The same for anything else on a sheet that comes and goes: `share`.
// At the slower speeds a digit changes with its bit, as when the machine stands, until a bit keeps changing.
// While a stop of the tour plays there are always digits: each is what the wire was a moment ago at most (`held`).
const FOLLOW = 0.3; // seconds, each of two stages one behind the other
const STILL = 0.6; // seconds without a change before a digit is written: it can come and go less than twice a second
const FADE = 0.25; // seconds of a digit's coming or going
const BUSY = 2.5; // changes within about a second from which a bit keeps changing, at the slower speeds
const HOLD = 0.2; // seconds a digit stands at least while a stop of the tour plays: never more than 2.5 flashes a second
const SAID = 1.5; // seconds the words about it stay at least

export function createSteady() {
  let all = new Map(), on = '', slow = false, dt = 0, words = 0, clock = 0;
  const towards = (k, to) => {
    const part = 1 - Math.exp(-dt / FOLLOW);
    k.mid += (to - k.mid) * part;
    k.level += (k.mid - k.level) * part;
    return k.level;
  };
  return {
    /** Once a frame, before the sheet is drawn. pace: 'fast', whole cycles or more; 'slow', less; 'held', a stop of the tour plays; '' the machine stands, and everything is exact at once. */
    begin(sheet, pace, step) {
      const now = pace ? sheet + pace : '';
      if (now !== on) { all = new Map(); words = 0; }
      on = now;
      slow = pace === 'slow';
      dt = Math.min(step || 0, 0.1);
      clock += dt;
    },
    /** { digit, seen: 0..1 how far the digit is there, level: 0..1 the share at 1, own: 0..1 the share in the key's
        colour } of a wire that is `value` now, and is lit as the key's own bit or not. */
    bit(id, value, key) {
      let k = all.get(id);
      if (!k) all.set(id, (k = { mid: value, level: value, own: +key, ownMid: +key, key, value, digit: value, still: STILL, seen: 1, busy: 0 }));
      k.busy *= Math.exp(-dt);
      if (k.value !== value || (slow && k.key !== key)) { // at the slower speeds a change of colour is as sudden as one of the digit
        k.value = value;
        k.key = key;
        k.busy++;
        if (!slow || k.busy > BUSY || k.seen < 1) k.still = 0;
        else k.digit = value;
      } else k.still += dt;
      towards(k, value);
      const part = 1 - Math.exp(-dt / FOLLOW);
      k.ownMid += (key - k.ownMid) * part;
      k.own += (k.ownMid - k.own) * part;
      const there = k.still >= STILL && !(slow && k.seen < 1 && k.busy > 1) && (k.digit === value || k.seen <= 0);
      if (there) k.digit = value; else words = clock + SAID;
      k.seen = Math.max(0, Math.min(1, k.seen + (there ? dt : -dt) / FADE));
      if (slow && k.seen === 1) { // the cell is drawn as it is: the light goes on from there
        k.mid = k.level = value;
        k.ownMid = k.own = +key;
      }
      return k;
    },
    /** What to write for the wire while a stop plays: its value and whose it is, but no new one before the last has stood. */
    held(id, value, key) {
      let k = all.get(id);
      if (!k) all.set(id, (k = { value, key, at: clock }));
      if ((k.value !== value || k.key !== key) && clock - k.at >= HOLD) Object.assign(k, { value, key, at: clock });
      return k;
    },
    /** The share of the last moments in which something was so. */
    share(id, so) {
      let k = all.get(id);
      if (!k) all.set(id, (k = { mid: +so, level: +so }));
      return towards(k, +so);
    },
    /** May the sheet still say what is only true when `so`? No longer at once when it is not; again a moment after, so
        that the words do not come and go while the machine plays. */
    says(id, so) {
      let k = all.get(id);
      if (!k) all.set(id, (k = { off: -SAID }));
      if (!so) k.off = clock;
      return so && (!on || clock - k.off >= SAID);
    },
    /** Is the machine too fast to be read, and was anything on the sheet a moment ago? At the slower speeds only single bits
        are, for a while: they stand without a digit, and the sheet keeps its title, because the rest of it can be read. */
    get tooFast() { return !!on && !slow && clock < words; },
  };
}
