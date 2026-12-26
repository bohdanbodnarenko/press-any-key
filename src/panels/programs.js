// Which keys each program of the machine acts on, as the codes the machine receives. The drawn keyboard
// marks them. null: any key. test/panels/play.test.mjs checks the lists against the machine.
export const PROGRAM_KEYS = {
  boot: null,
  monitor: null,
  game: [97, 100, 13], // a, d, Enter. (Esc also starts the game again; it is left out: Enter is enough.)
  automaton: [32, 110, 114, 115], // Space, n, r, s
  own: null, // the reader's program: the letters its source names, set at every Run
};

/** The codes to mark for the program now in the machine, or null when any key will do. */
export const programKeys = (name) => PROGRAM_KEYS[name] || null;
export function setOwnKeys(codes) { PROGRAM_KEYS.own = codes && codes.length ? codes : null; }
