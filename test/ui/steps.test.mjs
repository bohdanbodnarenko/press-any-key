// First steps, the counting: node --test test/ui/steps.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSteps, STEPS } from '../../src/ui/steps.js';

/** What a browser remembers, in a plain object. */
const memory = (start = {}) => {
  const kept = { ...start };
  return { kept, get: (k) => (k in kept ? kept[k] : null), set: (k, v) => { kept[k] = String(v); } };
};

test('a first visit: nothing is done, nothing is put away, the first step is next', () => {
  const s = createSteps(memory());
  assert.equal(s.total, 5);
  assert.equal(s.count, 0);
  assert.equal(s.complete, false);
  assert.equal(s.next, 'key');
  assert.deepEqual([s.hidden, s.seen, s.told], [false, false, false]);
  assert.deepEqual(s.list().map((e) => e.id), STEPS);
  assert.ok(s.list().every((e) => !e.done));
});

test('a step is news once, in any order; a step nobody knows is none', () => {
  const s = createSteps(memory());
  assert.equal(s.done('gates'), true);
  assert.equal(s.done('gates'), false);
  assert.equal(s.done('nothing'), false);
  assert.equal(s.count, 1);
  assert.equal(s.next, 'key'); // the first one still open, not the one after the last done
  assert.equal(s.done('key'), true);
  assert.equal(s.next, 'tour');
  assert.deepEqual(s.list().filter((e) => e.done).map((e) => e.id), ['key', 'gates']);
});

test('the last words are shown once, and only when all five are done', () => {
  const s = createSteps(memory());
  for (const id of STEPS.slice(0, 4)) s.done(id);
  assert.equal(s.tell(), false);
  assert.equal(s.told, false);
  s.done('program');
  assert.equal(s.complete, true);
  assert.equal(s.next, null);
  assert.equal(s.tell(), true);
  assert.equal(s.tell(), false);
  assert.equal(s.told, true);
});

test('what was done, seen and put away is there on the next visit', () => {
  const m = memory();
  const a = createSteps(m);
  a.done('tour');
  a.done('key');
  assert.equal(a.see(), true);
  assert.equal(a.see(), false);
  assert.equal(a.hide(), true);
  assert.equal(a.hide(), false);
  assert.equal(m.kept.steps, 'v1:key,tour:hs');
  const b = createSteps(m);
  assert.equal(b.count, 2);
  assert.equal(b.next, 'gates');
  assert.deepEqual([b.hidden, b.seen, b.told], [true, true, false]);
  assert.equal(b.show(), true);
  assert.equal(b.show(), false);
  assert.equal(createSteps(m).hidden, false);
});

test('starting over forgets all of it', () => {
  const m = memory();
  const s = createSteps(m);
  for (const id of STEPS) s.done(id);
  s.see();
  s.tell();
  s.hide();
  s.reset();
  assert.equal(s.count, 0);
  assert.equal(s.next, 'key');
  assert.deepEqual([s.hidden, s.seen, s.told], [false, false, false]);
  assert.equal(m.kept.steps, 'v1::');
  assert.equal(createSteps(m).count, 0);
});

test('two windows of the page: what one did is not lost when the other writes; starting over is', () => {
  const m = memory(), a = createSteps(m), b = createSteps(m); // both opened before anything was done
  a.done('key');
  a.done('time');
  a.see();
  assert.equal(b.count, 0); // a window shows what it knows
  assert.equal(b.done('tour'), true);
  assert.equal(m.kept.steps, 'v1:key,tour,time:s');
  assert.deepEqual([b.count, b.seen], [3, true]); // and knows the other's steps once it has written
  assert.equal(b.done('key'), false); // no news any more
  b.reset();
  assert.equal(m.kept.steps, 'v1::');
  assert.equal(createSteps(m).count, 0);
});

test('a remembered text of another kind, or a browser that remembers nothing, is a first visit', () => {
  for (const text of ['', 'v0:key', 'key,tour', 'v1', 'v1:nothing,,key:x', 'v1:key:t']) {
    const s = createSteps(memory({ steps: text }));
    assert.ok(s.count <= 1, text);
    assert.equal(s.hidden, false, text);
    assert.equal(s.told, false, text); // told without all five done is not believed
  }
  const s = createSteps({ get: () => null, set: () => {} }); // a private window: the page works, and forgets
  assert.equal(s.done('key'), true);
  assert.equal(s.count, 1);
});
