// The look of the Program panel, from the same tokens as the shell. The frame, the ground and the place
// of the panel are the shell's (.panel, .side): only what is inside is written here.
export const PANEL_CSS = `
.prog { --row: 20px; --line-h: 21px; --pad: var(--sp-16); display: flex; flex-direction: column; min-height: 0; overflow: hidden; padding: 0; contain: layout style; }
.prog button { font: inherit; }
.prog h3 { font-size: var(--fs-13); font-weight: 600; color: var(--text); }
.prog .quiet { font-size: var(--fs-12); color: var(--text2); }
.prog .head { flex: none; display: flex; align-items: center; gap: var(--sp-4); padding: var(--sp-4) var(--sp-4) 0 var(--sp-8); }
.prog .head .shut { margin-left: auto; }
.prog .chip {
  min-height: var(--sp-32); padding: 0 var(--sp-8); border-radius: var(--r-6); color: var(--text2); white-space: nowrap;
  transition: background-color var(--fast), color var(--fast);
}
.prog .chip[aria-selected="true"], .prog .chip[aria-checked="true"], .prog .chip[aria-pressed="true"] { background: var(--ink2); color: var(--text); }
.prog .chip[aria-disabled="true"] { color: var(--ink3); cursor: default; }
@media (pointer: coarse) { .prog .chip { min-height: var(--hit); } }
@media (hover: hover) { .prog .chip:not([aria-disabled="true"]):hover { color: var(--text); background: var(--ink1); } .prog .chip:is([aria-selected="true"], [aria-checked="true"], [aria-pressed="true"]):hover { background: var(--ink2); } }
.prog .view { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.prog .parts { display: flex; gap: var(--sp-4); }
.prog .parts { display: none; flex: none; padding: 0 var(--sp-8) var(--sp-8); }
.prog .body { flex: 1; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; display: flex; flex-direction: column; }

/* listing */
.prog .code { position: relative; flex: 1 0 calc(var(--row) * 7); display: flex; flex-direction: column; min-height: calc(var(--row) * 7); border-block: var(--hair) solid var(--border); }
.prog .lines {
  flex: 1; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; font: var(--fs-12)/var(--row) var(--mono); padding: var(--sp-4) 0;
  contain: strict; scrollbar-width: thin; scrollbar-color: var(--ink2) transparent; font-variant-ligatures: none;
  flex: 0 0 round(down, 100%, var(--row)); /* whole lines: the last one is not cut through its letters */
}
.prog .code:has(> .said:not([hidden])) .lines { flex-basis: round(down, 100% - 42px, var(--row)); } /* room for the strip that says "Running to…" */
@media (pointer: coarse) { .prog .code:has(> .said:not([hidden])) .lines { flex-basis: round(down, 100% - 54px, var(--row)); } }
.prog .lines:focus-visible { outline-offset: calc(-1 * var(--bold)); }
.prog .r { position: relative; display: flex; height: var(--row); padding-inline: var(--pad) var(--sp-8); white-space: pre; color: var(--text2); }
.prog .r[data-key]::before { content: ""; position: absolute; left: var(--sp-4); top: var(--hair); bottom: var(--hair); width: var(--bold); background: var(--accent); }
.prog .r[data-to] { cursor: pointer; }
.prog .r .at { flex: none; width: 4ch; }
.prog .r .by { flex: none; width: 13ch; }
.prog .r code { flex: 1; min-width: 0; overflow: hidden; font: inherit; color: var(--text2); }
.prog .ruler { position: absolute; left: var(--pad); visibility: hidden; width: 100ch; height: var(--row); font: var(--fs-12)/var(--row) var(--mono); }
.prog .r[data-wide] .by { width: 25ch; }
.prog .r[data-k="code"] code { padding-left: 2ch; color: var(--text); }
.prog .r[data-k="data"] code { padding-left: 2ch; }
.prog .r[data-k="note"] code { padding-left: 0; }
.prog .r .l { color: var(--text); font-weight: 600; }
.prog .r .c { color: var(--text2); }
.prog .r[data-now] { background: var(--ink2); color: var(--text); }
.prog .r[data-now] .c { color: var(--text); opacity: .85; }
.prog .r[data-next]::after { content: attr(data-next); position: absolute; right: 0; top: 0; padding: 0 var(--sp-12) 0 var(--sp-8); background: var(--panel-solid); color: var(--text2); }
.prog .r[data-cursor] { box-shadow: inset 0 0 0 var(--hair) var(--ink3); }
@media (hover: hover) { .prog .r[data-to]:not([data-now]):hover { background: var(--ink1); } .prog .r[data-to]:hover .at { color: var(--text); } }
.prog .r .run { position: absolute; right: var(--sp-8); top: calc(-1 * var(--bold)); height: calc(var(--row) + 2 * var(--bold)); padding: 0 var(--sp-12); border-radius: var(--r-6); background: var(--text); color: var(--ground); font: 600 var(--fs-12)/1 var(--sans); z-index: 1; }
.prog .follow { position: absolute; right: var(--sp-12); bottom: var(--sp-12); background: var(--ink2); color: var(--text); }
[data-size="narrow"] .prog .code[data-under] .follow { display: none; } /* the chosen line lies there: its "Run to here" comes first */
html:not([data-size="narrow"]) .prog .follow { right: 136px; } /* left of "Run to here" on the lowest lines, not over it */
.prog .said { flex: none; display: flex; align-items: center; gap: var(--sp-8); padding: var(--sp-4) var(--sp-8) var(--sp-4) var(--pad); border-top: var(--hair) solid var(--border); font-size: var(--fs-12); color: var(--text); }
.prog .code:has(> .said:not([hidden])) .follow { bottom: calc(42px + var(--sp-12)); } /* above the strip, not over it */
@media (pointer: coarse) { .prog .code:has(> .said:not([hidden])) .follow { bottom: calc(54px + var(--sp-12)); } }
.prog .said .chip { margin-left: auto; color: var(--text); background: var(--ink2); }

/* where it is in the machine */
.prog .goes { flex: none; padding: var(--sp-8) var(--pad); border-top: var(--hair) solid var(--border); font-size: var(--fs-12); line-height: var(--sp-16); color: var(--text2); }
.prog .goes[data-place] { color: var(--text); }
.prog .goes .heard { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

/* the instruction */
.prog .word { flex: none; padding: var(--sp-8) var(--pad); }
.prog .word header { display: flex; align-items: baseline; gap: var(--sp-12); }
.prog .word header .mono { color: var(--text); font-size: var(--fs-15); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.prog .word header .quiet { margin-left: auto; white-space: nowrap; }
/* The opening card has a .bits of its own (index.template.html): without nowrap, gap, font-size and border-radius set here its rule reached in and the 32nd bit fell into a second row. */
.prog .bits { display: flex; flex-wrap: nowrap; gap: 0; margin: var(--sp-8) 0; font: var(--fs-12)/var(--sp-24) var(--mono); text-align: center; color: var(--text2); cursor: default; }
.prog .bits i { flex: 1; font-style: normal; font-size: inherit; border-radius: 0; background: var(--ink1); min-width: 0; box-shadow: inset 0 calc(-1 * var(--bold)) 0 var(--ink2); }
.prog .bits i[data-cut] { margin-left: var(--sp-4); }
.prog .bits i[data-on] { color: var(--light); background: var(--ink2); font-weight: 600; }
.prog .bits i[data-key] { color: var(--accent); }
.prog .bits i[data-lit] { box-shadow: inset 0 calc(-1 * var(--bold)) 0 var(--select); }
.prog .rows { min-height: calc(var(--line-h) * 6); }
.prog .f { display: flex; align-items: baseline; gap: var(--sp-8); width: 100%; min-height: var(--line-h); padding: 0 var(--sp-4); margin: 0 calc(-1 * var(--sp-4)); border-radius: var(--sp-4); text-align: left; color: var(--text); }
.prog .f .n { flex: none; width: 8ch; font-family: var(--mono); font-size: var(--fs-12); color: var(--text2); }
.prog .f b { flex: none; min-width: 3ch; font: var(--fs-12) var(--mono); color: var(--text); }
.prog .f .w { flex: 1; min-width: 0; }
.prog .f .s { flex: none; font: var(--fs-12) var(--mono); color: var(--text2); }
.prog .f[data-lit], .prog .do[data-lit] { background: var(--ink1); }
.prog .f .s[data-key] { color: var(--accent); }

/* clock by clock */
.prog .steps { flex: none; padding: var(--sp-8) var(--pad) var(--sp-8); border-top: var(--hair) solid var(--border); }
.prog .steps .all { min-height: calc(var(--line-h) * 9 + var(--sp-8) * 2); margin-top: 0; }
.prog .cy { display: flex; gap: var(--sp-4); padding: var(--sp-4) 0; }
.prog .cy .st { flex: none; width: calc(var(--sp-48) + var(--sp-24)); font-size: var(--fs-13); line-height: var(--line-h); color: var(--text2); }
.prog .cy[data-now] .st { color: var(--text); font-weight: 600; }
.prog .cy .is { flex: 1; min-width: 0; }
.prog .do { display: flex; align-items: baseline; gap: var(--sp-8); width: 100%; min-height: var(--line-h); text-align: left; color: var(--text2); border-radius: var(--sp-4); }
.prog .do::before { content: ""; flex: none; align-self: center; width: var(--sp-8); height: var(--sp-8); border-radius: 50%; box-shadow: inset 0 0 0 var(--hair) var(--ink3); visibility: hidden; }
.prog .cy[data-now] .do::before { visibility: visible; }
.prog .cy[data-now] .do[data-one]::before { background: var(--light); box-shadow: 0 0 var(--sp-4) var(--glow); }
.prog .do[data-live], .prog .steps[data-whole] .do { color: var(--text); }

/* the tour has its own words: only the program itself stays */
[data-tour] .prog .head .tabs { display: none; }
.prog .head .name { display: none; padding-left: var(--sp-8); }
[data-tour] .prog .head .name { display: block; }

/* your own program */
.prog .edit { --code: var(--fs-15); --row: var(--sp-24); flex: 1; min-height: 0; display: flex; flex-direction: column; }
.prog .edit[data-language="assembly"] { --code: var(--fs-12); --row: 20px; }
.prog .edit > .go { flex: none; padding: var(--sp-12) var(--pad); font-size: var(--fs-15); line-height: var(--line); color: var(--text); text-wrap: pretty; }
.prog .edit .tools { flex: none; display: flex; flex-wrap: wrap; gap: var(--sp-4) var(--sp-16); padding: var(--sp-4) var(--sp-8); }
.prog .edit .group { display: flex; align-items: center; gap: var(--sp-4); }
.prog .edit .group .quiet { padding-left: var(--sp-8); }
.prog .edit .group:last-child { gap: 0; }
.prog .edit .group:last-child .quiet { margin-right: var(--sp-4); } /* six Ukrainian words in one row, with air at its end */
.prog .edit .back { margin-left: auto; }
.prog .edit .send { flex: none; margin: 0 auto 0 calc(var(--sp-8) * -1); min-height: var(--hit); color: var(--text); }
.prog .edit .send svg { display: none; width: var(--icon); height: var(--icon); margin: 0 auto; }
.prog .edit[data-offer] .check { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.prog .edit .link { flex: 1 1 0; min-width: 0; padding: var(--sp-8); background: var(--ground); color: var(--text); border: var(--hair) solid var(--border); border-radius: var(--r-6); font-size: var(--fs-12); }
.came { padding: var(--sp-12); max-width: 44ch; pointer-events: auto; }
.came header { display: flex; align-items: flex-start; gap: var(--sp-4); }
.came p { flex: 1; padding: var(--sp-8); font-size: var(--fs-15); line-height: var(--line); color: var(--text); text-wrap: pretty; }
.came div { display: flex; flex-wrap: wrap; gap: var(--sp-4); }
.prog .edit .hints { flex: none; padding: var(--sp-8) var(--pad) var(--sp-12); }
.prog .paper {
  flex: 1; min-height: calc(var(--row) * 5); overflow: auto; overscroll-behavior: contain; display: flex; align-items: flex-start; position: relative; border-block: var(--hair) solid var(--border);
  font: var(--code)/var(--row) var(--mono); font-variant-ligatures: none; tab-size: 8; scrollbar-width: thin; scrollbar-color: var(--ink2) transparent;
}
.prog .paper:focus-within { border-color: var(--ink3); }
.prog .nums { flex: none; position: sticky; left: 0; z-index: 1; padding: var(--sp-8) var(--sp-8) var(--sp-8) var(--sp-12); min-width: calc(var(--digits, 2) * 1ch + var(--sp-24)); min-height: 100%; background: var(--panel-solid); color: var(--text2); text-align: right; white-space: pre; user-select: none; -webkit-user-select: none; }
.prog .sheet { flex: 1 0 auto; min-height: 100%; display: grid; position: relative; }
.prog .sheet > * { position: relative; grid-area: 1 / 1; margin: 0; border: 0; padding: var(--sp-8) var(--sp-16) var(--sp-8) var(--sp-4); font: inherit; letter-spacing: normal; white-space: pre; tab-size: inherit; text-align: left; }
.prog .sheet pre { color: var(--text); pointer-events: none; }
.prog .sheet .c { color: var(--text2); }
.prog .sheet .l { font-weight: 600; }
.prog .sheet .x { text-decoration: underline dotted; }
.prog .sheet textarea { width: 100%; height: 100%; min-width: 0; resize: none; overflow: hidden; background: transparent; color: transparent; caret-color: var(--text); border-radius: 0; outline: none; appearance: none; -webkit-appearance: none; }
.prog .sheet textarea::selection { background: var(--text); color: var(--ground); }
.prog .edit:is([data-plain], [data-composing]) .sheet textarea { color: var(--text); }
.prog .edit:is([data-plain], [data-composing]) .sheet pre { visibility: hidden; }
.prog .paper[data-bad] .sheet .c { color: var(--text); }
.prog .paper[data-bad] .sheet::before { content: ""; position: absolute; left: 0; right: 0; top: calc(var(--sp-8) + var(--bad) * var(--row)); height: var(--row); border-bottom: var(--bold) solid var(--text); } /* underlined: the filled row is the one that runs */
.prog .edit .foot { flex: none; display: flex; align-items: center; gap: var(--sp-12); padding: var(--sp-8) var(--sp-8) var(--sp-8) var(--pad); }
.prog .edit .check { flex: 1; min-width: 0; font-size: var(--fs-12); color: var(--text2); overflow-wrap: anywhere; }
.prog .edit[data-byhand] .foot { flex-wrap: wrap; }
.prog .edit[data-byhand] .check { flex-basis: 100%; }
.prog .edit .check[data-bad] { color: var(--text); }
.prog .edit .run { flex: none; min-height: var(--hit); padding: 0 var(--sp-16); border-radius: var(--r-6); background: var(--text); color: var(--ground); font-weight: 600; }
@media (pointer: coarse) { .prog .edit, .prog .edit[data-language="assembly"] { --code: var(--fs-18); --row: var(--sp-24); } .prog .edit .link { font-size: var(--fs-18); } } /* under 16 px a phone zooms the page into the field */
@media (hover: hover) { .prog .edit .run:hover { background: var(--light); } }

/* the three views, and the programs as cards */
.prog .tabs { display: flex; gap: var(--sp-4); min-width: 0; }
.prog .deck { flex: 1; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: var(--sp-8); padding: var(--sp-8) var(--sp-12) var(--sp-12); }
.prog .tile { flex: none; display: grid; grid-template-columns: 1fr auto; gap: var(--sp-4) var(--sp-12); width: 100%; padding: var(--sp-12); text-align: left; border: var(--hair) solid var(--border); border-radius: var(--r-6); color: var(--text); transition: background-color var(--fast), border-color var(--fast); }
.prog .tile b { font-size: var(--fs-13); font-weight: 600; }
.prog .tile i { font-style: normal; font-size: var(--fs-12); color: var(--text2); }
.prog .tile p { grid-column: 1 / -1; font-size: var(--fs-13); line-height: var(--line); color: var(--text2); text-wrap: pretty; }
.prog .tile[aria-current] { background: var(--ink1); border-color: var(--ink3); }
.prog .tile[aria-current] i { color: var(--light); }
.prog .tile[aria-current] p { color: var(--text); }
.prog .tile[aria-disabled="true"] { cursor: default; }
@media (hover: hover) { .prog .tile:not([aria-disabled="true"]):hover { background: var(--ink1); border-color: var(--ink3); } .prog .tile:hover i { color: var(--text); } }

/* the line that is running, and a mistake beside its line */
.prog .sheet .v { color: var(--light); font-weight: 600; }
.prog .sheet .run-row { position: absolute; left: 0; right: 0; top: calc(var(--sp-8) + var(--at, 0) * var(--row)); height: var(--row); padding: 0; background: var(--ink2); box-shadow: inset var(--bold) 0 0 var(--light); pointer-events: none; }
.prog .sheet .here { background: var(--ink2); border-radius: var(--sp-4); box-shadow: 0 0 0 var(--bold) var(--ink2), 0 0 0 calc(var(--bold) + var(--hair)) var(--text2); }
.prog .edit[data-picked] .here { background: none; box-shadow: none; } /* there the selection marks the word; both at once smudge it */
.prog .edit[data-ran] .here { background: none; box-shadow: 0 0 0 var(--hair) var(--text2); }
.prog .sheet .wrong { position: sticky; left: calc(var(--digits, 2) * 1ch + var(--sp-24)); z-index: 2; justify-self: start; align-self: start; margin: calc(var(--sp-8) + (var(--bad, 0) + 1) * var(--row)) var(--sp-12) 0 calc(var(--sp-4) + var(--from, 0px)); width: max-content; max-width: min(42ch, var(--seen, 42ch)); height: max-content; padding: var(--sp-4) var(--sp-8); white-space: normal; font: var(--fs-13)/var(--line) var(--sans); color: var(--ground); background: var(--text); border-radius: var(--sp-4); pointer-events: none; }
.prog .edit[data-peek] .wrong { visibility: hidden; }
.prog .edit .check .all { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.prog .edit[data-peek] .check .all { position: static; width: auto; height: auto; clip-path: none; white-space: normal; }
.prog .edit[data-peek] .check .brief { display: none; }

/* what the lit line is doing */
.prog .doing { --row: 20px; flex: none; padding: var(--sp-8) var(--sp-8) var(--sp-8) var(--pad); border-bottom: var(--hair) solid var(--border); }
.prog .doing .top { display: flex; align-items: center; gap: var(--sp-4); }
.prog .doing .top p { flex: 1; min-width: 0; min-height: calc(var(--fs-12) * var(--line) * 2); display: flex; align-items: center; font-size: var(--fs-12); color: var(--text); font-variant-numeric: tabular-nums; }
.prog .doing .chip { flex: none; background: var(--ink1); color: var(--text); }
.prog .doing .mono { font: var(--fs-12)/var(--row) var(--mono); color: var(--text2); white-space: pre; overflow: hidden; text-overflow: ellipsis; min-height: var(--row); }
.prog .doing .became { height: calc(var(--row) * 5); overflow: hidden; }
.prog .doing .became button { display: flex; width: 100%; height: var(--row); font: var(--fs-12)/var(--row) var(--mono); text-align: left; white-space: pre; color: var(--text2); border-radius: var(--sp-4); }
.prog .doing .became button span { flex: none; width: 6ch; padding-left: var(--sp-4); }
.prog .doing .became button[data-now] { background: var(--ink2); color: var(--text); }
@media (hover: hover) { .prog .doing .became button:hover { color: var(--text); text-decoration: underline; } }
.prog .edit .hints .mono { display: flex; flex-wrap: wrap; gap: 0 var(--sp-16); margin-top: var(--sp-4); font: var(--fs-12)/var(--line) var(--mono); color: var(--text); white-space: nowrap; }
/* lines, fields and steps a finger can hit: 24 px each, one under the other; "Run to here" reaches over its neighbours */
@media (pointer: coarse) {
  .prog, .prog .doing { --row: var(--sp-24); --line-h: var(--sp-24); }
  .prog .r .run::before { content: ""; position: absolute; inset: calc(-1 * var(--sp-8)) 0; }
}
[data-size="narrow"] .prog .edit .hints { display: none; }
[data-size="narrow"] .prog .edit > .go { padding: var(--sp-4) var(--pad) var(--sp-8); }
/* one of the two: what the running program does, or what to try with a text not yet run */
[data-size="narrow"] .prog .edit[data-ran] > .go, [data-size="narrow"] .prog .edit:not([data-ran]) > .doing { display: none; }
[data-size="narrow"] .prog .doing :is(.became, .mono) { display: none; }
[data-size="narrow"] .prog .doing { padding-block: var(--sp-4); border-bottom: 0; }
[data-size="narrow"] .prog .edit .tools { flex-wrap: nowrap; overflow: auto hidden; scrollbar-width: none; padding-block: 0; padding-inline-end: var(--sp-32); scroll-padding-inline: var(--sp-8) var(--sp-32); mask-image: linear-gradient(to left, transparent, #000 var(--sp-32)); } /* it goes on to the right: the edge fades, and the last button comes clear of it */
[data-size="narrow"] .corner .extra:has(> [aria-pressed="true"]) { display: none; } /* the shell hides the pressed button there, but not its box */
[data-size="narrow"] .prog .edit .tools > * { flex: none; }
[data-size="narrow"] .prog .edit .foot { padding-block: var(--sp-4); }
[data-size="narrow"] .prog .paper { min-height: 0; }

@media (max-height: 820px) { .prog .edit .doing:not([hidden]) ~ .hints { display: none; } }

/* low windows: the listing stays, the other two take turns */
@media (max-height: 820px) {
  html:not([data-size="narrow"], [data-low]) .prog .parts { display: flex; order: 1; padding: var(--sp-4) var(--sp-8) 0; }
  html:not([data-size="narrow"], [data-low]) .prog .parts [data-to="source"], html:not([data-size="narrow"], [data-low]) .prog .steps h3 { display: none; }
  html:not([data-size="narrow"], [data-low]) .prog .parts [data-to="fields"]:not([data-show="cycles"] *) { background: var(--ink2); color: var(--text); }
  html:not([data-size="narrow"], [data-low]) .prog .word, html:not([data-size="narrow"], [data-low]) .prog .steps { order: 2; border: 0; min-height: calc(var(--line-h) * 9 + var(--sp-32)); }
  html:not([data-size="narrow"], [data-low]) .prog[data-show="cycles"] .word, html:not([data-size="narrow"], [data-low]) .prog:not([data-show="cycles"]) .steps { display: none; }
}

/* a low window (a phone held sideways, a desk at 200%): the editor scrolls as a whole and "Run" stays in sight */
[data-low] .prog.side { overflow: hidden auto; top: calc(var(--sp-8) + env(safe-area-inset-top)); right: var(--edge-r, max(var(--sp-16), env(safe-area-inset-right))); bottom: calc(var(--bar-h) + var(--sp-24)); }
/* it takes the height up to the window's edge: the corner's buttons come back when it is closed, with its own button that is always there */
[data-low][data-side]:not([data-part]) .corner { visibility: hidden; }
[data-low][data-side]:not([data-part]) .where { max-width: calc(100% - var(--side) - var(--edge-l) - var(--edge-r) - var(--sp-8)); }
html[data-low][data-side]:not([data-part]) .zoom { right: calc(var(--side) + var(--edge-r, max(var(--sp-16), env(safe-area-inset-right))) + var(--sp-16)); }
@media (max-width: 599px) { [data-low] { --side: 408px; } } /* the way home beside it keeps its two words */
[data-low] .prog .head { position: sticky; top: 0; z-index: 3; padding-bottom: var(--sp-4); background: var(--panel-solid); }
[data-low] .prog .goes { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); } /* the drawing beside it shows the place */
[data-low] .prog .code { flex-basis: calc(var(--row) * 3); min-height: calc(var(--row) * 3); }
[data-low] .prog .edit > :is(.go, .doing, .hints, .tools) { order: 1; } /* the text first */
[data-low] .prog .edit .foot { order: 2; }
[data-low] .prog :is(#prog-write, .edit) { flex: none; }
[data-low] .prog .edit .paper { overscroll-behavior: auto; }
[data-low] .prog .edit .foot { position: sticky; bottom: 0; z-index: 1; background: var(--panel-solid); }
/* a phone held sideways: "Next line" and "Slow down" stand whole over "Run", and the text passes behind both rows */
@media (pointer: coarse) and (min-height: 370px) { /* lower than that the two rows would hide the line that runs */
  [data-low] .prog .edit .foot { padding-block: var(--sp-4); }
  html[data-low]:not([data-keyboard]) .prog .edit .doing:not([hidden]) { display: contents; }
  [data-low] .prog .edit .doing .top { position: sticky; bottom: calc(var(--hit) + var(--sp-8)); z-index: 1; padding: 0 var(--sp-8) 0 var(--pad); background: var(--panel-solid); box-shadow: 0 calc(-1 * var(--hair)) var(--border); }
  [data-low] .prog .edit .doing .mono { flex: none; margin-inline: var(--pad) var(--sp-8); }
  [data-low] .prog .edit .doing .became { flex: none; margin: 0 var(--sp-8) var(--sp-8) var(--pad); }
}
/* lower still, with the browser's bars in sight: one row for all of them (editor.js puts the two there), and the text scrolls by itself, so that the line that runs is in sight */
@media (pointer: coarse) and (orientation: landscape) and (max-height: 369.98px) {
  [data-low] .prog .edit .foot { gap: var(--sp-8); padding: var(--sp-4) var(--sp-8); }
  .prog .edit .foot > .chip:not(.send) { flex: 1 1 0; min-width: 0; padding: 0 var(--sp-4); white-space: normal; line-height: 1.15; background: var(--ink1); color: var(--text); }
  .prog .edit:is(:has(> .doing[hidden]), [data-ran]:not([data-offer])) .foot > .chip:not(.send), [data-keyboard] .prog .edit .foot > .chip:not(.send) { display: none; }
  .prog .edit[data-offer]:has(> .foot > .chip:not(.send, [hidden])) .run { flex: 1.6 1 0; padding: 0 var(--sp-4); line-height: 1.15; }
  .prog .edit .send { flex: none; width: var(--hit); margin: 0 auto 0 0; padding: 0; }
  .prog .edit .send svg { display: block; }
  .prog .edit .send span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  html[data-low]:not([data-keyboard]) .prog .edit[data-ran] .paper { flex: none; min-height: 0; height: calc(100dvh - env(safe-area-inset-top) - var(--bar-h) - var(--sp-32) - 2 * (var(--hit) + var(--sp-8)) - 2 * var(--hair)); }
}

@media (max-width: 379px) { /* the lit line says which one runs; the words about it would push the text and "Run" out of the panel */
  [data-size="narrow"] .prog .doing .top p { position: absolute; width: 1px; height: 1px; min-height: 0; overflow: hidden; clip-path: inset(50%); }
  [data-size="narrow"] .prog .doing .chip { flex: 1; }
}

/* a short phone: the drawing needs the room of "+" and "-" while the panel is open; two fingers still do it */
@media (max-height: 600px) { [data-size="narrow"][data-side] .zoom { display: none; } }

/* phones: one part at a time */
[data-size="narrow"] .prog { --pad: var(--sp-12); }
[data-size="narrow"] .prog .code { flex-basis: calc(var(--row) * 4); min-height: calc(var(--row) * 4); } /* on a short phone four lines, all in sight, are better than seven under the footer */
[data-size="narrow"] .prog { height: 46vh; } /* the same for every part, so the drawing above stays put */
@media (max-height: 600px) { /* a short phone: the fields first; under them one line, and only once a place is marked. The other two parts keep the whole strip */
  [data-size="narrow"] .prog[data-show="fields"] .goes:not([data-place]) { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
  [data-size="narrow"] .prog[data-show="fields"] .goes[data-place] { padding-block: var(--bold); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  [data-size="narrow"] .prog .word { padding-top: 0; }
  [data-size="narrow"] .prog .bits { margin-block: var(--sp-4); }
}
:is([data-size="narrow"], [data-low]) .prog .parts { display: flex; padding-top: 0; position: sticky; top: 0; z-index: 2; background: var(--panel-solid); }
:is([data-size="narrow"], [data-low]) .prog .body { scroll-padding-top: calc(var(--hit) + var(--sp-8)); } /* nothing comes to lie under them */
[data-size="narrow"] .prog .tabs { overflow: auto hidden; scrollbar-width: none; }
[data-size="narrow"] .prog .tabs { gap: 0; }
[data-size="narrow"] .prog .tabs .chip { white-space: normal; line-height: 1.15; } /* 320 px: the third in two lines, not cut */
[data-size="narrow"] .prog .edit .send { flex: 0 1 auto; white-space: normal; line-height: 1.15; text-align: left; }
:is([data-size="narrow"], [data-low]) .prog [data-part-of] { display: none; border: 0; }
:is([data-size="narrow"], [data-low]) .prog[data-show="source"] [data-part-of="source"] { display: flex; }
:is([data-size="narrow"], [data-low]) .prog[data-show="fields"] [data-part-of="fields"], :is([data-size="narrow"], [data-low]) .prog[data-show="cycles"] [data-part-of="cycles"] { display: block; }
:is([data-size="narrow"], [data-low]) .prog :is(.rows, .steps .all) { min-height: 0; }
:is([data-size="narrow"], [data-low]) .prog .steps h3 { display: none; }

/* a phone's own keyboard is up (keyboard.js): the panel is what is left of the window, with the text and "Run" */
[data-keyboard] .prog.side {
  position: fixed; z-index: 1; top: var(--seen-top); left: 0; right: 0; bottom: auto; width: auto; height: var(--seen-h); max-height: none; border-width: 0; border-radius: 0; overflow: hidden; animation: none;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);
}
[data-keyboard] .prog :is(.head, .edit > .go, .tools, .doing, .hints) { display: none; }
[data-keyboard] .prog :is(#prog-write, .edit) { flex: 1; }
[data-keyboard] .prog .paper { min-height: 0; border-top: 0; }
[data-keyboard] .prog .edit .foot { padding-block: var(--sp-4); }
[data-keyboard] .prog .edit .check { max-height: calc(var(--fs-12) * var(--line) * 3); overflow: hidden auto; }
[data-keyboard] :is(.where, .corner, .zoom, .bar, .pill, .notes, .pad) { visibility: hidden; opacity: 0; } /* they would lie over it */

/* forced colours: the system paints over grounds and shadows, so the marks of a line are frames there */
@media (forced-colors: active) {
  .prog .r[data-cursor] { outline: var(--hair) dashed CanvasText; outline-offset: calc(-1 * var(--bold)); }
  .prog .r[data-now], .prog .sheet .run-row, .prog .doing .became button[data-now] { outline: var(--bold) solid Highlight; outline-offset: calc(-1 * var(--bold)); }
  .prog .r[data-now][data-cursor] { outline: calc(2 * var(--bold)) double Highlight; outline-offset: calc(-2 * var(--bold)); }
  .prog .r[data-key]::before { forced-color-adjust: none; background: Highlight; }
}
`;
