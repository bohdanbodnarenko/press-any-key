// Does the picture have to be painted in this frame? The one place where that is decided.
//
// A frame is painted when something it depends on is not what it was (`sign`, or the page said so: `woken`), and for a
// while after that, because fades, glows and names that change places go on by themselves: each takes a step per
// painted frame, and the longest takes less than SETTLES. Then the picture stands, and painting it again would only
// warm a phone. In case something was missed the picture is painted every CHECK ms all the same.
//
// createStill() -> { painted, skipped, always, due(now, dt, woken, sign) }
//   due: false, or the seconds by which the picture goes on: `dt`, and at a CHECK all the time since the last one
const SETTLES = 2; // seconds of painted frames after the last change. The longest: a press owed to a key cap, 1.5 (render/board-keyboard.js)
const CHECK = 500; // ms

export function createStill() {
  let seen = [], quiet = 0, last = -Infinity;
  const still = {
    painted: 0, skipped: 0,
    always: false, // paint every frame, as if nothing ever stood still: for tests that compare
    due(now, dt, woken, sign) {
      if (woken || sign.length !== seen.length || sign.some((v, i) => v !== seen[i])) quiet = 0;
      else quiet += dt;
      seen = sign;
      const waited = now - last, settling = quiet < SETTLES || still.always;
      if (!settling && waited < CHECK) {
        still.skipped++;
        return false;
      }
      still.painted++;
      last = now;
      return settling ? dt : waited / 1000;
    },
  };
  return still;
}
