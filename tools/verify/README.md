# Verify PRESS ANY KEY

Run from the project root with Node 24.

```sh
node tools/verify/run-all.mjs tools/verify/dummy/index.html
PAK_ALLOW_PARTIAL=1 node tools/verify/run-all.mjs proto/camera/index.html
```

Each command accepts `PAGE.html [OUTPUT_DIRECTORY]`. By default `run-all` writes `tools/verify/results/<parent>/<page>/run-all/REPORT.md`. It links the PNGs, accessibility tree and per-tool JSON from both motion settings. Use distinct output directories when comparing builds of the same page. The runner exits nonzero if a tool throws, browser motion emulation fails, or an exposed tour claim fails. Measured misses and unavailable samples stay in the report for review.

| Command | What it writes |
| --- | --- |
| `node tools/verify/shots.mjs PAGE.html` | Screenshots at 1440×900, 1024×768 and 390×844 for each named position, plus camera settle times. |
| `node tools/verify/firstrun.mjs PAGE.html` | Opening PNGs at all three viewports requested at 0, 1 and 5 seconds, actual capture request/return times, page readiness, paint entries and page errors. Time zero is the first screenshot request after document commit. |
| `node tools/verify/frames.mjs PAGE.html` | Blank-page baseline, raw rAF deltas and median, p95 and worst at each position. Runs wheel zoom and drag at both larger sizes, keyboard at all three sizes, and trusted two-finger pinch on mobile. Reports the frame callback work distribution and its 8 ms p95 budget. Includes camera movement, touch delivery and any measured main-thread work over 50 ms. |
| `node tools/verify/a11y.mjs PAGE.html` | Playwright ARIA snapshots at all three viewports, default Tab and WebKit Option+Tab traversal, reverse Tab, and Enter, Escape, Home and Space. Records focus, viewport intersection, outline and hook state. |
| `node tools/verify/contrast.mjs PAGE.html` | Composited foreground and background pixels from screenshots, their WCAG contrast ratio and the supplied minimum. |
| `node tools/verify/tour.mjs PAGE.html` | Sends a trusted `A` keystroke and checks the ordered machine claims at all three viewports. Writes an unavailable result if the page lacks proof hooks. |
| `node tools/verify/sheet.mjs PAGE.html` | A self-contained HTML contact sheet plus PNGs at all three sizes, grouped by opening, zoom stop and tour stop. The current demo shell supports a visual fallback through its public camera and tour controls. |
| `node tools/verify/motion.mjs PAGE.html` | The same capture and verification tools with reduced motion emulated, plus `motion.json`. |

The dummy deliberately blocks its first wheel event handler for about 56 ms. The workload is outside the frame callback and exercises the timeline’s attribution. The normal and reduced reports should both detect it, so the dummy is expected to fail the strict verdict. The camera prototype currently exposes `cameraDemo`, which the harness adapts in its own browser context. Its three contrast pairs cover the machine view. The production page integration is documented in [PAGE-HOOKS.md](PAGE-HOOKS.md).

## Local WebKit

The exact working ES module import is below.

```js
import { locate } from '../../test/browser.mjs'; // then createRequire(import.meta.url)(locate().pkg).webkit
```

The `playwright-core` package used here (1.61.1) expects WebKit revision 2311. The cache held only `~/Library/Caches/ms-playwright/webkit-2359`, so the browser is launched with `executablePath` pointing to that directory’s `pw_run.sh`; `engine.mjs` takes both from `test/browser.mjs`. The tools were exercised with that combination. Pinch and timeline use the installed package’s in-process WebKit inspector sessions. Retest those reporters if either component changes.

The browser opens the supplied HTML as `file:`. The harness blocks HTTP, HTTPS and WebSocket traffic and disables service workers. It uses no server, download or install. WebKit’s context offline flag rejects even local-file navigation in this combination.

## Reviewing the results

Check the opening images against the five-second discovery and one-second rendering targets. Check all named positions for continuity, wire weights, hierarchy and responsive layout. The keyboard report surfaces the observed focus order and outlines. A reviewer still needs to judge focus visibility, labels and navigation. The contrast audit covers the declared pixel pairs.

Frame timings reflect the host’s headless refresh cadence. Compare the blank-page baseline before attributing a missed 16.7 ms target to the page. The WebKit build does not expose the Long Tasks API. Its timeline identifies instrumented event callbacks and rendering work, and profiling can affect frame timings. A rAF gap by itself indicates late drawing, with no task attribution.

## Two-engine release check

Copy the current product build into `tools/verify/results/` and use the same immutable copy for both runs.

```sh
mkdir -p tools/verify/results/dual
cp -p index.html tools/verify/results/dual/page.html
node tools/verify/run-all.mjs tools/verify/results/dual/page.html tools/verify/results/dual/webkit
PAK_ENGINE=chrome node tools/verify/run-all.mjs tools/verify/results/dual/page.html tools/verify/results/dual/chrome
```

Chrome is the installed Google Chrome executable launched headless with Playwright’s temporary profile and `--disable-features=MacAppCodeSignClone`. The runner closes on SIGTERM, SIGINT, SIGHUP, and loss of its parent. A detached guard looks only for Chrome holding this run’s uniquely rooted Playwright temporary profile if the runner disappears. The clone-disable switch is the runner’s only added Chrome argument. `chrome-clones.json` lists the clone directory after closing and highlights entries newer than launch. `chrome-processes.json` lists any owned headless Chrome processes still present. Both audits only inspect the owner’s existing clone directory. Chrome uses DPR 2 at 1440×900 and 1024×768, and DPR 3 at 390×844. WebKit defaults to DPR 1. Set `PAK_DPR` to an explicit positive scale to override these defaults. The report lists the actual settings and Chrome renderer.

`run-all` exits nonzero on a failing verdict and writes the reasons in `verdict.json`. It requires valid HTML and product hooks, passing tour claims at every size and motion setting, passing declared pixel samples, cold 1440×900 first contentful paint below 1,000 ms, callback-work p95 at or below 8 ms, and no observed post-ready task above 50 ms. Page and console errors fail. A frame interval above 50 ms fails in either engine. Chrome also fails an interaction when more than 2% of intervals exceed 25 ms and at least two intervals exceed that threshold. The report includes median, p95 and worst intervals, raw counts above 25 and 50 ms, and the camera scale at the end of each Chrome stall. WebKit’s shorter intervals are diagnostic alongside the blank-page baseline. `PAK_ALLOW_PARTIAL=1` allows missing product hooks or absent tour claims for prototypes. Observed errors or failed checks still fail.

Each timing tool checks the first number from `sysctl -n vm.loadavg` and waits up to three minutes if it exceeds 12. Each timing row records load before and after measurement. A timing breach from a row marked “taken under load” is excluded from the fail decision. Product, tour, console and contrast checks still apply.

Cold startup uses a new context. Reload reuses the context and clears any camera fragment written during cold startup. Both collect available browser paint entries, `pak:*` marks and work attributed before and after `ready`. Chrome uses the browser Long Tasks API. WebKit aligns instrumented timeline work to the page’s ready marker. WebKit does not expose a native `first-paint` entry on this machine. When an aligned Paint record precedes FCP, the probe labels it as a timeline estimate. Timeline Composite spans can include idle time between screenshots. The verdict counts attributable main-thread activity and excludes standalone Composite spans. The raw data identifies which source supplied each observation.

## Flash screening

`node tools/verify/flash.mjs COPY.html [OUT]` requests 2.3 seconds of composited viewport frames at each named camera position and each visible guided stop at real time and the lowest transport setting. The suite repeats it with reduced motion. Flash screening uses 1440×900 CSS pixels so positions are comparable with review 3. The browser scales the compositor stream to up to 960×600 JPEG pictures. The JSON reports sample dimensions, cadence, capture gaps, the worst CSS coordinate and scale, view area, reference-window area, and whether camera or playback changed. A two-pixel low-contrast heartbeat requests frames even while the scene is still. Its luminance swing is below the measurement threshold.

As in review 3, a large change swings at least 0.10 in linear relative luminance with the darker value below 0.80. The running high or low extreme lets fades count. Two opposite changes are one flash. The screen fails when seven or more changes in a sliding one-second window cover **more than 25% of any 341×256 CSS-pixel reference window**. Windows advance by 100 ms. The area combines affected pixels within the same second, a conservative approximation which may include changes at different instants. The reference window approximates the general-flash area in WCAG 2.3.1 at typical viewing distance. Resampling, dropped frames and camera movement affect the result. An observed rate is limited by capture cadence. For example, resolving 17 flashes per second needs more than 34 evenly spaced frames per second. The screen measures general luminance flashes. Saturated-red flash classification and formal accessibility conformance require separate analysis.

`PAK_FLASH_ROWS=camera:machine:real,tour:pixel:real,tour:pixel:slowest` captures only those conditions and saves an actual compositor frame for each. Flash rows report the CSS bounds of threshold pixels in the worst reference window. Camera polling requires two identical position and scale readings 100 ms apart before sampling. The camera tools record the polling time and movement seen after completion of the page hook.

### WebKit interaction profiler stability

Wait at least 3,000 ms after the page’s `pak:ready` mark before starting any WebKit interaction timeline. The frame report lists the actual wait for each recorded viewport. Prototype fixtures can use the ready-hook observation as the reference. The startup tool arms its timeline before navigation so it can collect pre-ready work. A WebKit page-process crash triggers one fresh-context attempt with both timelines off. A crash that recovers is recorded as a harness incident in the report and verdict JSON. A second crash without the timeline fails the browser check. Callback and frame-interval measurements still run on a timeline-off retry, and browser-level task attribution is unavailable where WebKit exposes no Long Tasks API.

## Long-session soak

Use the exact release-check copy. Run Chrome first, then WebKit. Each run checks the one-minute host load before launch and before navigation and waits for a reading below 8.

```sh
PAK_ENGINE=chrome node tools/verify/soak.mjs tools/verify/results/dual-2787979/page.html tools/verify/results/soak-2787979/chrome
node tools/verify/soak.mjs tools/verify/results/dual-2787979/page.html tools/verify/results/soak-2787979/webkit
```

The 1440×900 session covers ten minutes at opening speed, 600 trusted keystrokes over five minutes, 30 rounds of camera and panel navigation with two full tours, and 90 seconds away. It checks the last glyph against live video memory. Every 30 seconds it records post-GC heap where supported, DOM and canvas counts and backing sizes, three seconds of frame intervals, and the app’s callback timings. Chrome uses its CDP heap counter at DPR 2. WebKit reports the Web Inspector JavaScriptCore heap snapshot total after requesting garbage collection. Its probe records capture time and unavailable measurements. The different heap metrics support within-engine comparisons. The report also records the browser’s observed visibility and lifecycle state.

Each engine writes `samples.jsonl`, `events.jsonl` and a phase checkpoint while running. The combined `REPORT.md` and per-engine `soak.json` include heap slopes, first and last two-minute frame statistics, recovery from the away interval and the outcome. A process crash fails the single-page soak. Set `PAK_SOAK_SMOKE=1` for a short wiring check and use a separate output directory for its results.
