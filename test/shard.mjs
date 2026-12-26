// One long test as several processes: PAK_SHARD=i/n (i from 0) lets this process run only its share of the test's cases.
// The test asks about every case, in every process, and runs only the ones that are its own:
//   next()      for cases that come in a fixed order and are asked about once each: the k-th case goes to share k mod n;
//   mine(name)  for cases with a name that may be asked about several times or in any order: a hash of the name decides.
// Either way every case belongs to exactly one share, so the n processes together run each case once. Without PAK_SHARD
// every case is this process's own and nothing is printed. At its end a sharing process says what it took, and the fast
// gate (test/lead/gate-fast.mjs) checks that the shares add up to the whole: a test that shared wrongly fails there.
const [i, n] = (process.env.PAK_SHARD || '0/1').split('/').map(Number);
if (!(Number.isInteger(i) && Number.isInteger(n) && n >= 1 && i >= 0 && i < n)) throw new Error(`PAK_SHARD=${process.env.PAK_SHARD}: write it as i/n with 0 <= i < n`);
const hash = (s) => { let h = 2166136261; for (let k = 0; k < s.length; k++) { h ^= s.charCodeAt(k); h = Math.imul(h, 16777619); } return h >>> 0; };
let asked = 0, taken = 0;
const names = new Map(); // name -> mine?
/** The next case, in the order the test names them: is it this process's? Ask exactly once per case. */
export const next = () => { const own = asked++ % n === i; if (own) taken++; return own; };
/** The case with this name: is it this process's? */
export const mine = (name) => {
  const key = String(name);
  if (!names.has(key)) names.set(key, hash(key) % n === i);
  return names.get(key);
};
export const SHARD = { i, n, label: n > 1 ? ` (share ${i + 1} of ${n})` : '' };
if (n > 1) process.on('exit', () => {
  const own = [...names.values()].filter(Boolean).length;
  console.log(`share ${i + 1} of ${n}: took ${taken + own} of ${asked + names.size} cases`);
});
