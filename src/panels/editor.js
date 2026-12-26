// "Write your own": a plain text field in mono type, two languages, a button that puts the result into
// the machine, and, while it runs, the line that is running.
//
// createEditor({ t, store, busy, run, font, runtime, speed, inside }) -> { element, texts(), shown(), follow() }
//   run(prepared)     loads the program and starts it; busy() is true while the tour owns the machine
//   font()            the bytes of the machine's letters
//   speed(id)         'real' or a slower speed; inside(address) opens the listing at one instruction
//   receive(language, source)  a program that came with a link: runs it, true; or false if it does not compile
//   invite()          the reader has just come: where there is a keyboard, the word to change is selected
//   follow()          after every change of the machine: which line is it on now? Returns nothing kept:
//                     the line is the one the program counter maps to (follow.js).
//
// The quiet colours are a second copy of the text under the field. Both lie in one grid cell inside one
// scroller, so there is a single scroll position and nothing to keep in step. While a letter is being
// composed (IME, dead keys) the field shows its own text and the copy hides.
import { h, setText, setAttr, flag, ICON } from '../ui/dom.js';
import { highlightTokens } from '../../lang/editor-model/index.js';
import { LANGUAGES, EXAMPLES, example, prepare } from './source.js';
import { masked, READY } from './wick.js';
import { where } from './follow.js';
import { present, busValue, listing, hex } from './model.js';
import { rove } from './watch.js';
import { lookAhead } from './loop.js';
import { pack, linkTo, copyOut, LINK_BYTES } from './send.js';
import { watchKeyboard } from './keyboard.js';

const CHECK_AFTER = 400; // ms without typing before the text is checked
const COLOUR_UP_TO = 40000; // characters; a longer text stays plain
const CLASS = { comment: 'c', label: 'l', invalid: 'x' };
const ROWS = 5; // instructions shown of the running line
const NEXT_RATE = 3000; // clock cycles a second on the way to the next line
const NEXT_FOR = 9000; // ms before giving up
const LOOP_AFTER = 4000; // ms at real time before a program is asked whether it goes round for ever, and between questions
const LOOP_CYCLES = 200000; // clock cycles it is followed ahead: twenty seconds of its time
const LOOP_WORK = 1; // ms a refresh may spend on that
const SAID_FOR = 2500, READ_FOR = 9000; // ms "Link copied" stands in the button's place; ms when there is more to read
const BESIDE = 160; // px, the narrowest a note may be beside the lines under a mistake

export function createEditor({ t, store, busy, run, font, runtime, speed, inside }) {
  let language = LANGUAGES.includes(store.get('language')) ? store.get('language') : LANGUAGES[0];
  // The example on show in each language, or null once the reader has changed the text.
  const shownExample = {}, text = {}, mine = {}; // mine: the reader's own text that an example took the place of
  for (const id of LANGUAGES) {
    text[id] = store.get('source.' + id);
    mine[id] = store.get('mine.' + id) || '';
    shownExample[id] = text[id] === null ? EXAMPLES[id][0] : null;
  }

  const languages = LANGUAGES.map((id) => ({ id, el: h('button', { type: 'button', class: 'chip', role: 'radio', onclick: () => speak(id) }) }));
  const languageBox = h('div', { class: 'group', role: 'radiogroup' }, ...languages.map((l) => l.el));
  rove(languageBox, (el) => el.click());
  const examplesName = h('span', { class: 'quiet' });
  const examplesBox = h('div', { class: 'group', role: 'group' });
  const backButton = h('button', { type: 'button', class: 'chip back', tabindex: 0, onclick: () => bringBack() });
  const go = h('p', { class: 'go' }), map = h('p', { class: 'quiet', id: 'prog-map' });
  const words = h('p', { class: 'mono' }, ...READY.map((w) => h('span', {}, `${w.name}(${w.args})`)));

  const numbers = h('div', { class: 'nums', 'aria-hidden': 'true' });
  const copy = h('pre', { 'aria-hidden': 'true' });
  const field = h('textarea', { spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', enterkeyhint: 'enter', wrap: 'off', rows: 1, 'aria-describedby': 'prog-map prog-check', oninput: (e) => { if (!replacing) { straighten(e); written(); } } });
  const band = h('div', { class: 'run-row', hidden: true }), wrong = h('div', { class: 'wrong', hidden: true, 'aria-hidden': 'true' });
  const paper = h('div', { class: 'paper' }, numbers, h('div', { class: 'sheet' }, band, copy, field, wrong));
  const more = h('div', { class: 'hints' }, map, words);
  const brief = h('span', { class: 'brief', 'aria-hidden': 'true' }), all = h('span', { class: 'all' });
  const check = h('p', { class: 'check', role: 'status', id: 'prog-check' }, brief, all);
  // After a run: a link that carries this program. What came of it is said in the same place.
  const sendText = h('span');
  const sendButton = h('button', { type: 'button', class: 'chip send', tabindex: 0, hidden: true, onclick: () => send(), html: ICON.send });
  sendButton.append(sendText); // the sign stands for the words where one row holds four buttons
  const linkField = h('input', { class: 'mono link', readonly: true, hidden: true });
  const runButton = h('button', { type: 'button', class: 'run', tabindex: 0, onclick: () => start() });

  // What the running line is doing.
  const now = h('p'), wordLine = h('div', { class: 'mono' });
  const nextButton = h('button', { type: 'button', class: 'chip', tabindex: 0, onclick: () => (goal ? endNext('') : nextLine()) });
  const speedButton = h('button', { type: 'button', class: 'chip', tabindex: 0, onclick: () => speed(runtime.mode === 'fast' ? 'instr' : 'real') });
  const became = Array.from({ length: ROWS }, () => {
    const at = h('span'), code = document.createTextNode('');
    const el = h('button', { type: 'button', tabindex: 0, onclick: () => inside(row.address) }, at, code);
    const row = { el, at, code, address: -1 };
    return row;
  });
  const becameBox = h('div', { class: 'became', role: 'group' }, ...became.map((r) => r.el));
  const doingTop = h('div', { class: 'top' }, now, nextButton, speedButton);
  const doing = h('div', { class: 'doing', hidden: true }, doingTop, wordLine, becameBox);

  const tools = h('div', { class: 'tools' }, languageBox, backButton, examplesBox);
  // On a phone the row scrolls: the two languages and the way back to one's own text come first, in sight. A button reached by keyboard comes out from under the faded edge. Not under a pointer: it would move away from it.
  tools.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }); });
  const foot = h('div', { class: 'foot' }, sendButton, check, linkField, runButton);
  const element = h('div', { class: 'edit' }, go, paper, doing, more, tools, foot);
  // A phone held sideways with its browser's bars in sight has no room for two rows: there the two buttons stand beside "Run" (style.js).
  const oneRow = matchMedia('(pointer: coarse) and (orientation: landscape) and (max-height: 369.98px)');
  function rows() {
    const had = document.activeElement;
    if (oneRow.matches) runButton.before(nextButton, speedButton); else doingTop.append(nextButton, speedButton);
    if (had === nextButton || had === speedButton) had.focus({ preventScroll: true });
  }
  rows();
  oneRow.addEventListener('change', rows);

  let replacing = false, result = null, timer = 0, lineCount = 0, badLine = 0, seen = false;

  // ── the text ──────────────────────────────────────────────────────────────────────────────────
  function put(source) {
    field.value = source;
    paper.scrollTo(0, 0);
    draw();
    judge();
  }
  function draw() {
    const source = field.value;
    const plain = source.length > COLOUR_UP_TO;
    flag(element, 'plain', plain);
    const out = document.createDocumentFragment();
    let at = 0;
    if (!plain) {
      for (const [start, end, cls] of colours(source)) {
        if (start < at) continue;
        out.append(source.slice(at, start), h('span', { class: cls }, source.slice(start, end)));
        at = end;
      }
    }
    out.append(source.slice(at) + '\n'); // the last line exists even when it is empty
    copy.replaceChildren(out);
    const lines = source.split('\n').length;
    if (lines !== lineCount) {
      lineCount = lines;
      numbers.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n');
      paper.style.setProperty('--digits', String(Math.max(2, String(lines).length)));
    }
  }
  // In Wick the things to change stand out: numbers and quoted letters.
  function colours(source) {
    const { text, quotes } = language === 'lantern' ? masked(source) : { text: source, quotes: [] };
    // The first program has one word to change: it is framed until something else is written.
    const list = quotes.map((q) => [q.start, q.end, shownExample[language] === 'word' ? 'v here' : 'v']);
    for (const k of highlightTokens(text, language)) {
      const cls = language === 'lantern' && k.kind === 'number' ? 'v' : CLASS[k.kind];
      if (cls && !quotes.some((q) => k.start < q.end && k.end > q.start)) list.push([k.start, k.end, cls]);
    }
    return list.sort((a, b) => a[0] - b[0]);
  }
  // A phone's keyboard gives curly quotes, which no program has. Only what was typed just now is changed.
  function straighten({ data, isComposing }) {
    if (mouse.matches || isComposing || !data || !/[“”„«»‘’]/.test(data)) return;
    const end = field.selectionEnd, plain = data.replace(/[“”„«»]/g, '"').replace(/[‘’]/g, "'");
    if (field.value.slice(end - data.length, end) === data) field.setRangeText(plain, end - data.length, end, 'end');
  }
  function written() {
    if (shownExample[language] === 'sent') keep(mine[language]); // from now on it is the reader's: what it took the place of is kept
    shownExample[language] = null;
    saysWhat();
    text[language] = field.value;
    store.set('source.' + language, field.value);
    draw();
    result = null;
    mark(0);
    last = -2;
    follow();
    clearTimeout(timer);
    timer = setTimeout(judge, CHECK_AFTER);
  }
  field.addEventListener('compositionstart', () => flag(element, 'composing', true));
  field.addEventListener('compositionend', () => { flag(element, 'composing', false); draw(); });

  // Letters typed here are text. They stop at the field, before the shell and the machine; releases
  // go on, so a key that was held when the field was entered comes up in the machine too.
  field.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); runButton.focus(); }
    // A text ends on its line, so Enter inside one can only mean: done, run it.
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey && !e.altKey && quoted())) { e.preventDefault(); start(); }
  });

  /** The text in quotes the caret is in: its [start, end] without the quotes, or null. */
  function quoted() {
    if (language !== 'lantern') return null;
    const { selectionStart: a, selectionEnd: b } = field;
    const q = masked(field.value).quotes.find((x) => a > x.start && b < x.end && field.value[x.start] === '"');
    return q ? [q.start + 1, q.end - 1] : null;
  }
  // The first tap on a word in quotes takes the whole word: what is typed then replaces it. A program just put in counts as not yet touched.
  let coming = false, untouched = false;
  field.addEventListener('pointerdown', () => { coming = untouched || document.activeElement !== field; untouched = false; });
  field.addEventListener('click', () => {
    if (!coming || field.selectionStart !== field.selectionEnd) return;
    coming = false;
    const word = quoted();
    if (word) field.setSelectionRange(...word);
  });
  // The frame round the word to change gives way to the selection, and to nothing else.
  const picked = () => {
    const here = document.activeElement === field;
    flag(element, 'picked', here && field.selectionStart !== field.selectionEnd);
    if (here && !mouse.matches) setAttr(field, 'enterkeyhint', quoted() ? 'go' : 'enter'); // what the key will do, on a phone's keyboard
  };
  document.addEventListener('selectionchange', picked);
  for (const kind of ['focus', 'blur', 'select']) field.addEventListener(kind, picked);
  const mouse = matchMedia('(pointer: fine)');
  function invite() {
    if (!mouse.matches || busy() || ran || shownExample[language] !== 'word') return;
    takeWord();
  }
  function takeWord() {
    const at = field.value.indexOf('"');
    field.focus({ preventScroll: true });
    field.setSelectionRange(at + 1, field.value.indexOf('"', at + 1));
  }

  // The shell gives Enter and Space to the machine when the last click was by pointer; here they press Run.
  for (const b of [runButton, sendButton]) b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  linkField.addEventListener('keydown', (e) => e.stopPropagation());

  // ── can it run ────────────────────────────────────────────────────────────────────────────────
  const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '\u202f');
  function judge() {
    clearTimeout(timer);
    result = prepare(field.value, language, font());
    say();
    last = -2;
    follow();
    return result;
  }
  function say() {
    if (!result) return;
    const { problem, line, key, vars, bytes, count } = result, bad = problem === 'line';
    setText(wrong, bad ? t(key, vars) : '');
    mark(bad ? line : 0);
    flag(check, 'bad', problem && problem !== 'empty');
    const plain = busy() ? t('prog.edit.tour')
      : problem === 'large' ? t('prog.edit.large', { bytes: thousands(bytes) })
        : problem === 'empty' ? t('prog.edit.empty')
          : result.made ? t('prog.edit.ready', { n: thousands(count) }) : bad ? '' : t('prog.edit.ok', { n: thousands(count), bytes: thousands(bytes) });
    setText(brief, plain); // a mistake is said once: beside its line, or down here where that is not possible
    setText(all, bad ? t('prog.edit.see', { n: line }) + ' ' + wrong.textContent : plain);
    setAttr(field, 'aria-invalid', String(!!problem && problem !== 'empty'));
  }
  function mark(line) {
    badLine = line;
    flag(paper, 'bad', line > 0);
    wrong.hidden = !line;
    if (!line) return flag(element, 'peek', false);
    paper.style.setProperty('--bad', String(line - 1));
    fits = beside();
    peek();
  }
  // The words stand under their line, to the right of the lines they reach down to, so that they cover nothing.
  let fits = false;
  const pen = document.createElement('canvas').getContext('2d');
  function beside() {
    const row = rowHeight(), lines = field.value.split('\n'), room = paper.clientWidth - numbers.offsetWidth - 24;
    const { fontSize, fontFamily } = getComputedStyle(field);
    pen.font = `${fontSize} ${fontFamily}`; // the short form is empty where ligatures are switched off
    for (let from = 0; ;) {
      const width = room - from;
      if (width < BESIDE) return false;
      paper.style.setProperty('--from', `${from}px`);
      paper.style.setProperty('--seen', `${width}px`);
      const reach = Math.ceil(wrong.offsetHeight / row);
      const need = Math.max(0, ...lines.slice(badLine, badLine + reach).map((l) => pen.measureText(l.trimEnd().replace(/\t/g, '        ')).width));
      if (need <= from) return true;
      from = Math.ceil(need) + 16;
    }
  }
  // Where they would cover something, or the reader works where they stand, or their line is out of sight, they are said below.
  function peek() {
    if (!badLine) return;
    const row = rowHeight(), at = document.activeElement === field ? field.value.slice(0, field.selectionStart).split('\n').length : 0;
    const under = at > badLine && (at - badLine - 1) * row < wrong.offsetHeight;
    const top = (badLine - 1) * row - paper.scrollTop, seen = top > -row / 2 && top + row + wrong.offsetHeight <= paper.clientHeight;
    flag(element, 'peek', !fits || under || !seen);
  }
  paper.addEventListener('scroll', peek, { passive: true });
  /** Over a phone's keyboard there are few lines: the one being written is always among them. */
  function showCaret() {
    const before = field.value.slice(0, field.selectionEnd).split('\n'), row = rowHeight(), top = (before.length - 1) * row;
    if (top < paper.scrollTop) paper.scrollTop = top;
    else if (top + 2 * row > paper.scrollTop + paper.clientHeight) paper.scrollTop = top + 2 * row - paper.clientHeight;
    const { fontSize, fontFamily } = getComputedStyle(field);
    pen.font = `${fontSize} ${fontFamily}`;
    const x = pen.measureText(before.at(-1).replace(/\t/g, '        ')).width, room = paper.clientWidth - numbers.offsetWidth - 2 * row;
    if (x < paper.scrollLeft) paper.scrollLeft = Math.max(0, x - row); else if (x > paper.scrollLeft + room) paper.scrollLeft = x - room;
  }
  const keyboardUp = () => document.documentElement.dataset.keyboard !== undefined;
  field.addEventListener('input', () => { if (keyboardUp()) showCaret(); });
  watchKeyboard(field, showCaret);
  if (window.ResizeObserver) new ResizeObserver(() => { if (badLine) requestAnimationFrame(() => { if (badLine) mark(badLine); }); }).observe(paper); // a frame later: it may change the size itself
  const rowHeight = () => parseFloat(getComputedStyle(field).lineHeight);
  for (const type of ['keyup', 'click', 'focus', 'blur']) field.addEventListener(type, peek);

  function start() {
    judge();
    if (busy()) return;
    if (!result.problem) return begin(result);
    field.focus({ preventScroll: true });
    if (badLine) {
      const lines = field.value.split('\n');
      const from = lines.slice(0, badLine - 1).join('\n').length + (badLine > 1 ? 1 : 0);
      field.setSelectionRange(from, from + lines[badLine - 1].length);
      paper.scrollTop = Math.max(0, (badLine - 3) * rowHeight());
    }
  }

  // ── the line that is running ──────────────────────────────────────────────────────────────────
  let ran = null; // the program made from the text by the last Run, and that text
  let last = -2, lastMode = '', lineNow = -1, scrolledAt = 0;
  function begin(made) {
    if (keyboardUp() && document.activeElement === field) runButton.focus({ preventScroll: true }); // the phone's keyboard goes: what runs is to be seen
    endNext('');
    stuck = 0;
    loops = ''; ahead = null; asked = performance.now();
    const source = field.value, spoken = language;
    run(made);
    if (oneRow.matches && element.closest('.prog')) element.closest('.prog').scrollTop = 0; // the line that runs is to be seen
    const program = runtime.program, list = listing(program), of = new Map();
    for (const address of list.rowAt.keys()) {
      const line = made.lineAt[address];
      if (line) { if (!of.has(line)) of.set(line, []); of.get(line).push(address); }
    }
    const text = (address) => {
      let i = list.rowAt.get(address);
      while (list.rows[i].kind === 'more') i--; // one written line, two instructions
      return list.rows[i].parts.filter((p) => p[0] !== 'c').map((p) => p[1]).join('').trim();
    };
    ran = { program, source, language: spoken, of, text, map: made.made || { lineAt: made.lineAt } };
    last = -2;
    follow();
  }
  /** Where the machine is in the reader's program, read from its own registers and memory. */
  function find(address, fast) {
    const { gm, emu, probes } = runtime, val = fast ? null : runtime.getVal();
    return where(ran.map, address, fast ? (n) => emu.x[n] : gm.atInstructionBoundary ? (n) => gm.x[n] : (n) => busValue(val, probes.reg[n]), runtime.mem32);
  }
  function follow() {
    const own = !!ran && runtime.program === ran.program;
    if (!own) doing.hidden = true;
    if (!own) { flag(element, 'ran', false); offerLink(false); if (goal) endNext(''); return light(0); }
    if (goal) watchNext();
    const fast = runtime.mode === 'fast', { address } = present(runtime);
    if (stuck && (runtime.transport.playing || address !== last && last >= 0)) { stuck = 0; last = -2; }
    if (address === last && runtime.mode === lastMode) return;
    last = address; lastMode = runtime.mode;
    const same = field.value === ran.source && language === ran.language;
    flag(element, 'ran', same);
    offerLink(same);
    // One note at a time: beside a mistake there is nothing to say about the program before it. While the text is
    // being typed (no result yet) all stays as it was.
    if (same || result) doing.hidden = !same && !!result.problem;
    const w = find(address, fast);
    light(same ? w.line : 0, !!w.word);
    const line = ran.map.lineAt[address], list = ran.of.get(line) || [], i = list.indexOf(address);
    setText(now, !same ? t('prog.run.changed') : stuck ? t('prog.run.stay', { n: stuck })
      : w.state === 'start' ? t('prog.run.start') : w.state === 'done' ? t('prog.run.done') : w.state === 'lost' ? ''
        : fast && loops ? t('prog.run.' + loops) : fast ? t('prog.run.fast', { n: w.line }) : t(w.word ? 'prog.run.called' : 'prog.run.line', { n: w.line, word: w.word, i: i + 1, k: list.length }));
    const slow = same && !fast && w.state === 'run';
    becameBox.hidden = !slow;
    wordLine.hidden = !slow || !w.word;
    setText(speedButton, t(fast ? 'prog.run.slow' : 'prog.run.full'));
    nextButton.hidden = !same || w.state === 'done' || fast && !!loops;
    speedButton.hidden = w.state === 'done';
    if (!slow) return;
    setText(wordLine, w.wordLine);
    const from = Math.max(0, Math.min(list.length - ROWS, i - 2));
    became.forEach((r, n) => {
      const a = list[from + n];
      r.el.hidden = a === undefined;
      if (a === undefined) return;
      if (a !== r.address) { r.address = a; setText(r.at, hex(a, 3).slice(2)); r.code.data = ran.text(a); }
      flag(r.el, 'now', a === address);
    });
  }
  // A program that goes round for ever says nothing of it itself. After a while a copy is followed ahead, a little at
  // every refresh (loop.js).
  let loops = '', ahead = null, asked = 0, foundAt = 0;
  /** Called more often than follow(): true when there is something new to say at once. */
  function think() {
    if (!ran || runtime.program !== ran.program || runtime.mode !== 'fast' || !runtime.transport.playing) return false;
    const was = loops;
    goesRound();
    return loops !== was;
  }
  function goesRound() {
    const { emu } = runtime, now = performance.now();
    if (loops && emu.cyc < foundAt) { loops = ''; ahead = null; asked = now; last = -2; } // started again
    if (loops === 'ever' || busy()) return;
    if (!ahead) {
      if (now - asked < LOOP_AFTER) return;
      ahead = lookAhead(emu, ran.map.halt ?? -1, LOOP_CYCLES);
    }
    const found = ahead(LOOP_WORK);
    if (found === null) return;
    ahead = null; asked = now; foundAt = emu.cyc;
    if (found === loops) return;
    loops = found;
    last = -2;
    if (loops) setText(all, t('prog.run.' + loops)); else say(); // read out once
  }
  function light(line, inWord) {
    band.hidden = !line;
    if (!line) { lineNow = 0; return; }
    flag(band, 'word', inWord);
    if (line === lineNow) return;
    lineNow = line;
    band.style.setProperty('--at', String(line - 1));
    // The page turns to the line, but never under the hands of a reader who is typing.
    if (document.activeElement === field || performance.now() - scrolledAt < 1000 && runtime.transport.playing) return;
    const row = rowHeight(), top = (line - 1) * row;
    if (top < paper.scrollTop || top + 2 * row > paper.scrollTop + paper.clientHeight) {
      scrolledAt = performance.now();
      paper.scrollTop = Math.max(0, top - paper.clientHeight * 0.38);
    }
  }

  // On to the next line of the reader's own, through everything the present one calls.
  let goal = null, stuck = 0; // stuck: the line it did not get away from, while time stands still there
  const pace = runtime.transport.speeds.findIndex((s) => s.id === 'tenth');
  function nextLine() {
    if (busy() || !ran) return;
    const from = lineNow, { lineAt, lines = Infinity, halt = -1 } = ran.map;
    const test = ({ gm }) => {
      if (!gm.atInstructionBoundary) return false;
      const line = lineAt[gm.pc];
      return line ? line !== from && line <= lines : gm.pc === halt;
    };
    stuck = 0;
    goal = { from, test, speed: runtime.transport.speedIndex, timer: setTimeout(() => endNext(runtime.stopWhen === test ? 'stay' : ''), NEXT_FOR) };
    runtime.playUntil(test, pace, NEXT_RATE);
    setText(nextButton, t('prog.run.stop'));
  }
  function endNext(why, goOn = false) {
    if (!goal) return;
    const { test, timer, from, speed: before } = goal, { transport } = runtime;
    clearTimeout(timer);
    goal = null;
    stuck = why === 'stay' ? from : 0;
    last = -2;
    if (runtime.stopWhen === test) { runtime.stopWhen = null; if (!goOn) transport.pause(); }
    // The speed is the reader's again, unless they chose another on the way or the tour is waiting for a moment.
    if (!runtime.stopWhen && !busy() && transport.speedIndex === pace) transport.setSpeed(before);
    setText(nextButton, t('prog.run.next'));
  }
  function watchNext() {
    // Arrived, or the reader paused or went back to real time, or the tour asked for another moment.
    if (runtime.stopWhen !== goal.test || !runtime.transport.playing || runtime.mode === 'fast') {
      endNext('', runtime.mode === 'fast');
    }
  }

  // ── a link that carries the program ───────────────────────────────────────────────────────────
  let sayUntil = 0, sayTimer = 0;
  function offerLink(on) {
    if (!on && sayUntil) unsay();
    const show = on && !sayUntil;
    if (sendButton.hidden === !show) return;
    sendButton.hidden = !show;
    flag(element, 'offer', show);
  }
  function unsay() {
    clearTimeout(sayTimer);
    sayUntil = 0;
    linkField.hidden = true;
    flag(element, 'byhand', false);
    say();
  }
  async function send() {
    const { dataset: win } = document.documentElement, low = win.low !== undefined || win.size === 'narrow'; // beside the button there is room for one short sentence
    const { packed, bytes } = pack(ran.language, ran.source), here = window.parent !== window ? t(low ? 'send.framed.low' : 'send.framed') : location.protocol === 'file:' ? t(low ? 'send.local.low' : 'send.local') : '';
    const url = packed && linkTo(packed), copied = packed && await copyOut(url);
    const words = !packed ? t('prog.send.long', { bytes: thousands(bytes), most: thousands(LINK_BYTES) }) : (copied ? [t('send.copied') + '.', here] : [here, t('send.copy')]).filter(Boolean).join(' ');
    const back = document.activeElement === sendButton || document.activeElement === document.body;
    clearTimeout(sayTimer);
    sayUntil = 1;
    offerLink(true);
    setText(brief, words);
    setText(all, words);
    linkField.hidden = !packed || copied;
    flag(element, 'byhand', !linkField.hidden); // the words get a line of their own
    if (!linkField.hidden) { linkField.value = url; linkField.focus({ preventScroll: true }); linkField.select(); return; } // it stays until the text changes or runs
    if (back) runButton.focus({ preventScroll: true });
    sayTimer = setTimeout(() => { unsay(); last = -2; follow(); }, packed && !here ? SAID_FOR : READ_FOR);
  }

  // ── language and examples ─────────────────────────────────────────────────────────────────────
  const sent = {}; // the program that came with a link, in its language
  const textOf = (id) => (id === 'sent' ? sent[language] : example(language, id, t));
  function receive(id, source) {
    if (prepare(source, id, font()).problem) return false;
    language = id;
    // It is shown like an example: the reader's own text is set aside, and nothing is stored until they change something.
    if (!shownExample[id] && text[id] && text[id].trim() && !EXAMPLES[id].some((x) => example(id, x, t) === text[id])) mine[id] = text[id];
    sent[id] = source;
    shownExample[id] = 'sent';
    seen = true;
    texts();
    begin(result);
    return true;
  }
  /** The text the reader has written, or '' while an example stands there as it was. */
  const own = () => (shownExample[language] || !field.value.trim() || EXAMPLES[language].some((id) => example(language, id, t) === field.value) ? '' : field.value);
  function keep(source) {
    mine[language] = source;
    store.set('mine.' + language, source);
    backButton.hidden = !source;
  }
  function replace(source) {
    const had = document.activeElement, typing = had === field;
    field.focus({ preventScroll: true });
    field.select();
    replacing = true; // Chrome reports every line it puts in
    document.execCommand('insertText', false, source); // so the browser's undo works too
    replacing = false;
    untouched = true;
    if (field.value !== source) field.value = source; // whatever the command answered
    field.setSelectionRange(0, 0);
    paper.scrollTo(0, 0);
    if (element.closest('.prog')) element.closest('.prog').scrollTop = 0; // a low window scrolls the whole panel: the text just put in is to be seen
    if (!typing && !mouse.matches) { field.blur(); if (had && had !== document.body) had.focus({ preventScroll: true }); } // to look at an example nobody needs a phone's keyboard
    written();
  }
  function bringBack() {
    const back = mine[language];
    keep(own()); // an example changed on the way can be had back in the same manner
    replace(back);
    draw();
    judge();
  }
  function showExample(id) {
    const before = own();
    if (before) keep(before);
    replace(example(language, id, t));
    shownExample[language] = id;
    saysWhat();
    draw();
    judge();
    if (id === 'word' && mouse.matches) takeWord(); // as on the first visit: one types, and it is one's own
  }
  function speak(id) {
    language = id;
    last = -2;
    store.set('language', id);
    texts();
  }
  // One sentence: what to do with the program on show.
  function saysWhat() {
    const id = shownExample[language];
    setText(go, t(id === 'sent' ? 'prog.edit.about.sent' : language === 'lantern' && id ? 'prog.edit.try.' + id : 'prog.edit.about.' + language));
  }
  function texts() {
    for (const l of languages) {
      setText(l.el, t('prog.edit.' + l.id));
      setAttr(l.el, 'aria-checked', String(l.id === language));
      l.el.tabIndex = l.id === language ? 0 : -1;
    }
    setAttr(languageBox, 'aria-label', t('prog.edit.language'));
    setAttr(examplesBox, 'aria-label', t('prog.edit.examples'));
    setText(examplesName, t('prog.edit.examples'));
    examplesBox.replaceChildren(examplesName, ...EXAMPLES[language].map((id) => h('button', { type: 'button', class: 'chip', tabindex: 0, onclick: () => showExample(id) }, t('prog.edit.example.' + id))));
    setText(backButton, t('prog.edit.back'));
    backButton.hidden = !mine[language];
    saysWhat();
    setAttr(element, 'data-language', language);
    words.hidden = language !== 'lantern';
    setText(map, t(language === 'lantern' ? 'prog.edit.words' : 'prog.edit.map'));
    setText(nextButton, t(goal ? 'prog.run.stop' : 'prog.run.next'));
    setAttr(becameBox, 'aria-label', t('prog.run.list'));
    becameBox.title = t('prog.run.list');
    setText(runButton, t('prog.edit.run'));
    setText(sendText, t('prog.send'));
    sendButton.title = t('prog.send.tip');
    setAttr(linkField, 'aria-label', t('send.copy'));
    runButton.title = t('prog.edit.keys');
    setAttr(field, 'aria-label', t('prog.edit.label'));
    // An example nobody has touched follows the page's language; the reader's own text stays.
    const source = shownExample[language] ? textOf(shownExample[language]) : text[language];
    if (!seen) return; // nothing is compiled for a page whose editor was never opened
    if (source !== field.value) put(source); else { draw(); judge(); }
    last = -2;
    follow();
  }

  /** The reader looks elsewhere: the way to the next line is given up, and time goes on as before. */
  const reset = () => endNext('', true);

  return { element, texts, follow, think, reset, invite, receive, shown: () => { seen = true; texts(); } };
}
