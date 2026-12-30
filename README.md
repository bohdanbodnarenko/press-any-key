# PRESS ANY KEY

One web page that holds a small working computer, simulated down to its logic gates. Press a key and follow it: from the
key switch, through the program that reads it and the adder that works on it, to one transistor, and back up to the pixel it
lights on the machine's own screen. Or leave the tour and zoom anywhere yourself.

**Open it: https://bohdanbodnarenko.github.io/press-any-key/**

![The whole machine, just after a key was pressed](docs/machine.png)

| One gate of the adder | The same gate as its four transistors |
| --- | --- |
| ![Step 7 of the tour: one NAND gate, its inputs and its output](docs/gate.png) | ![Step 8 of the tour: the four transistors of that gate, the conducting path glowing](docs/transistors.png) |

<img src="docs/phone.png" width="300" alt="Step 5 of the tour on a phone: the adder's bits written out">

## Open it
Follow the link above, on a computer or a phone. Or save `index.html` and double-click it: the page is that one file. It needs
no network, no server and no installation, and it asks the network for nothing.

It speaks English and Ukrainian and opens in the language of your device: the first of your device's languages that it
speaks, English when it speaks none of them. "EN" and "UK" in the top right corner change that. The browser keeps your choice
until you press your device's own language again; from then on the page follows the device.

## The first minute
1. Press a letter. The machine's program reads it and draws it on the screen at the top. A card shows the key as a number of eight bits.
2. Choose "Follow it". Eleven short stops lead from your key to its pixel. Next and Back move. "Explore on my own" leaves the tour.
3. Zoom in on any part and click it: a card says what it is and what it is doing now. "Whole machine" brings you back.
4. "Play something" starts a game, a typewriter or a growing pattern on the same machine, or opens a place to write your own.
   A program you wrote can be sent to somebody as a link.

The page counts these with you. "First steps", in the top right corner, lists five things to try: press a key, follow it,
zoom in to single gates, stop time and step through it, play or write a program. Each one is ticked when you have done it, in
whatever way. "Show me" starts a step, or draws a ring around the control it is done with. On a phone the ring around the menu's
button shows how far you are, and the list is the last line of that menu. What you have done is kept in this browser only, and
"Hide these steps" puts the list away.

![First steps: the list of five, the first one ticked](docs/steps.png)

## Controls
| To | Mouse or trackpad | Touch | Keys |
| --- | --- | --- | --- |
| Type into the machine | click a drawn key, once it is large enough to read | tap it | letters, digits, signs, Space, Enter, Backspace |
| Move the drawing | drag; on a trackpad also two fingers, see below | drag | Shift+arrows |
| Zoom | mouse wheel; pinch on a trackpad | pinch | Option+↑, Option+↓ |
| Go one level in | double-click a part (a drawn key is typed twice) | double-tap | Option+Enter |
| Go one level out, or close what is open | | | Esc |
| See the whole machine | "Whole machine" | | Home, or Option+0 |
| Ask what a part is | click it | tap it | Tab to the drawing, arrows to a part, Enter |
| Play or pause time | the play button | the play button | Option+Space |
| Step back and forward in time | the step buttons | the step buttons | Option+←, Option+→ |
| Next and previous stop of the tour | Next, Back | Next, Back | Page Down, Page Up |

On a trackpad a straight scroll with two fingers zooms at first. Once you have scrolled sideways or pinched, two fingers move the
drawing for the rest of the visit; a mouse wheel always zooms.

Without an Option key it is Alt. Space goes to the machine; it does not pause. After a click on the drawing the plain arrows move it.
The speed button has four speeds, from real time down to slow; the "Gate" button steps one gate delay at a time. On a computer too
slow for the chosen speed the machine runs slower than the label says, and stays exact. The button "More about this page" opens the
tour as plain text, the list of keys, and what is simulated. Safari's own setting decides whether Tab or Option+Tab reaches buttons;
both work here.

On a phone or tablet two fingers zoom the drawing and never the page, so the text pages have their own "Larger text" button. In
"Write your own" the phone's keyboard comes up, and the line being written and "Run on the machine" stay above it. Held sideways,
the page shows one thing at a time: an open panel hides the corner buttons, and the time bar goes while you type. A finger held
on a button that shows only a sign brings up its name.

## What is simulated and what is not
- **Simulated as gates:** the whole processor, the screen's 8,192 storage cells, the keyboard port and the cycle counter:
  42,783 gates, every one drawn. Each gate works out its output from its input wires and takes one unit of time to do so.
- **The processor** runs the 40 instructions of the RV32I set. It has no traps: a system call or an unknown instruction does nothing.
- **In real time** (10,000 clock cycles a second) a faster model runs the program one instruction at a time, and the gates show a
  sample of it in each frame. When you pause or slow down, the gates take over from the same state. `./verify.sh full` compares the
  two, and both with a third model written apart from them (`oracle/`), over a million random instructions.
- **Not gates:** the program memory and the working memory (64 KB each) are stored bytes, and the step from your key to its
  number is done by the page.
- **Transistors** are drawn as switches, on or off, worked out from the inputs of their gate: the simulation itself stops at the
  gate. Voltage, current and heat are not worked out.

`SPEC.md` describes the machine, the two models and the rules of the page.

## Rebuild and verify
The build and every check without a browser need Node 24 and nothing else.
- `node build.mjs --out build/name.html` builds a page from `src/`, `programs/` and `lang/`; without `--out` it writes
  `build/tree.html`. It never writes `index.html`, and it stops if a text is missing in either language. What it builds from this
  repository is `index.html`, byte for byte.
- `./verify.sh` runs every check that needs no browser, in about two minutes. `./verify.sh full` adds a million random
  instructions and two long comparisons of the models, about eleven minutes. `./verify.sh page` adds the checks of `index.html`
  in a browser, more than an hour. The rows, their commands and their time limits are in `test/verify/plan.mjs`.
- The checks with a browser drive headless WebKit (the engine of Safari), and headless Chrome where `PAK_ENGINE=chrome` stands in
  front, through the package `playwright-core`. Nothing is installed for you. Put `playwright-core` into a `node_modules` folder
  beside or above this one, or name the folder that holds it in `PAK_PLAYWRIGHT`, and let it fetch its WebKit once
  (`npx playwright-core install webkit`). Chrome is taken from `/Applications` on a Mac, or from the path in `PAK_CHROME`.
  The checks were written and run on a Mac; several of them measure time and fail on a computer that is busy with something else.
- One test alone: `PAK_PAGE=build/name.html node test/tour/stall.mjs`, for example (no step of the tour may hold the picture).
- The gate, which every change of the page has to pass: `sh test/lead/gate.sh` builds a frozen copy of the tree and runs its rows
  one after another, about seventeen minutes. `node test/lead/gate-fast.mjs` runs the same rows side by side, the long ones in
  shares, runs again alone whatever failed beside the others, and remembers each row that passed for the bytes it passed on.
  Either one leaves `index.html` alone; `sh test/lead/gate.sh --promote-only` then puts the tested file in its place.

## The folder
| Path | What it holds |
| --- | --- |
| `index.html` | the page |
| `src/` | its source: the machine, the drawing, the tour, the panels, the words |
| `programs/`, `lang/` | the machine's programs, and its small language |
| `test/`, `oracle/`, `tools/verify/` | the checks, and the independent models they compare with |
| `design/lead-engine/` | an earlier draft of the machine, kept because the checks compare the gate model with it |
| `build.mjs`, `verify.sh` | the build, and the one command that runs the checks |
| `SPEC.md` | the specification |
| `LICENSE` | the licence |

## Known limits
Known on the page of 26 December 2026.
- **It has been checked only without a window**, in headless WebKit and headless Chrome 159. The Safari and Chrome apps, a real
  mouse, trackpad, phone or tablet, and a screen reader have not been tried.
- **A phone was only imitated:** 17 window sizes of phones and tablets, upright and sideways, with a touch screen; in Chrome also
  the notch and the home indicator; and a stand-in for the phone's keyboard. Not known, therefore: the true height and timing of a
  real keyboard, Safari's sliding bars, the notch after the phone is turned, heat and battery, how the 12 and 13 px text reads in
  daylight.
- **On a phone, by choice:** the page cannot be pinched larger (two fingers zoom the drawing; the text pages have "Larger text";
  the browser's own zoom and the phone's magnifier are untouched). On phones under 780 px of height and on phones held sideways,
  six tour cards leave out their numbers, which stand in the drawing beside them and in the text version. In a window of 320x460
  the cards of stops 4, 5 and 8 have a shorter text, so that no card covers what it explains; the text version has them in full.
  A phone that reports four pixels to a point is drawn at three.
- **Small things left on small phones:** at 360x640 the pill "Back to your key" covers part of the name of the block under it.
  In Ukrainian at 568x320 the words "Тактів на секунду" take three lines in WebKit. Held sideways in a window lower than 370 px,
  where the browser gives no clipboard, the field with the link keeps "Next line" and "Slow down" out of sight until the text is
  changed or run again.
- **A narrow window on a computer** (under 500 px wide) that is made higher or lower than 568 px in the middle of the tour leaves
  the drawing 18 to 51 px off until the next stop.
- **Zooming by hand** no longer ends in an empty window: the nearest gate or cell decides how far in one can go, and a view that
  is left over bare ground opens by itself after about half a second. How that feels under a real finger is not known.
- **At 200% zoom on a computer** the tour's last card shows its sentence and every offer in a window of at least 640x320 px. A
  real browser zoom was not tried: the window was set to that size.
- **Zooming in from the whole machine with the wheel**, Chrome sometimes shows one picture about 50 ms late near the start of
  the zoom, at 1440x900. The page's own work per frame is 3.8 ms at p95 there; what holds that one picture has not been found.
- **A link made while the page stands inside a frame of another page** may not open for others; the page says so.
- **It is ready for a key about 0.3 to 0.4 seconds after opening** in headless Chrome on an Apple M5 Pro, and later on a slower
  or busy computer.
- The machine has no traps, no interrupts and no way to read the screen back.

## Licence
[MIT](LICENSE). The page carries the same notice in its source, so a copy of `index.html` alone is a whole copy.
