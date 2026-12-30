// First steps: what a new reader has done on this page, what comes next, and what the browser remembers of it.
// Only the counting is here; the shell (app.js) draws the button, the list and the ring around a control.

/** In the order they are offered. Each is ticked by doing it, wherever and however the reader does. */
export const STEPS = ['key', 'tour', 'gates', 'time', 'program'];
const KEY = 'steps', MARK = 'v1';

/**
 * createSteps({ get(key), set(key, value) }) -> {
 *   total, count, complete      how many there are, how many are done, whether all are
 *   next                        the first one not done, or null
 *   hidden, seen, told          the reader put them away; has opened the list; has been shown the last words
 *   list()                      [{ id, done }]
 *   done(id)                    true when it is news
 *   see(), tell()               the list was opened; the last words were shown: true when it is news
 *   hide(), show()              true when it changed something
 *   reset()
 * }
 * Remembered as "v1:key,gates:hs": the steps done, then h hidden, s seen, t told. Anything else is a first visit.
 * Two windows of the page share that text: before one writes, it takes in what the other has done since.
 */
export function createSteps({ get, set }) {
  const done = new Set();
  let hidden = false, seen = false, told = false;
  /** What the browser holds now, or null where it holds nothing of this kind. */
  const read = () => {
    const [mark, ids = '', flags = ''] = String(get(KEY) || '').split(':');
    return mark === MARK ? { ids: ids.split(',').filter((id) => STEPS.includes(id)), flags } : null;
  };
  const first = read();
  if (first) {
    for (const id of first.ids) done.add(id);
    hidden = first.flags.includes('h');
    seen = first.flags.includes('s');
    told = first.flags.includes('t') && done.size === STEPS.length;
  }
  const write = () => set(KEY, `${MARK}:${STEPS.filter((id) => done.has(id)).join(',')}:${hidden ? 'h' : ''}${seen ? 's' : ''}${told ? 't' : ''}`);
  const keep = () => {
    const there = read(); // another window may have written since this one read
    if (there) {
      for (const id of there.ids) done.add(id);
      if (there.flags.includes('s')) seen = true;
      if (there.flags.includes('t') && done.size === STEPS.length) told = true;
    }
    write();
  };
  const change = (is, to) => {
    if (is) return false;
    to();
    keep();
    return true;
  };
  return {
    total: STEPS.length,
    get count() { return done.size; },
    get complete() { return done.size === STEPS.length; },
    get next() { return STEPS.find((id) => !done.has(id)) || null; },
    get hidden() { return hidden; },
    get seen() { return seen; },
    get told() { return told; },
    list: () => STEPS.map((id) => ({ id, done: done.has(id) })),
    done: (id) => STEPS.includes(id) && change(done.has(id), () => done.add(id)),
    see: () => change(seen, () => { seen = true; }),
    tell: () => done.size === STEPS.length && change(told, () => { told = true; }),
    hide: () => change(hidden, () => { hidden = true; }),
    show: () => change(!hidden, () => { hidden = false; }),
    reset() {
      done.clear();
      hidden = seen = told = false;
      write(); // the one change that takes nothing in
    },
  };
}
