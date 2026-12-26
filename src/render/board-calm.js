// A number that changes many times a second cannot be read, and only flickers. While the machine plays, the readings
// are taken two and a half times a second at most: all of them from one moment, so that they belong together, and
// each with the true value of that moment. When the machine stands, they are exact at once.
export const PACE = 0.4; // seconds between two readings while the machine plays

export function createCalm() {
  const written = {};
  let since = Infinity;
  return {
    /**
     * What to write now, given the values as they are: the last reading, or a new one if it is time for it.
     * `also`: takes what else belongs to the reading, and tells whether any of it is new.
     */
    take(values, dt, playing, also) {
      since += dt;
      if (playing && since < PACE - 0.001) return written;
      let changed = also ? also() : false;
      for (const id in values) if (written[id] !== values[id]) { written[id] = values[id]; changed = true; }
      if (changed) since = 0;
      return written;
    },
  };
}
