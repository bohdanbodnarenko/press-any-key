#!/bin/sh
# The lead's gate before index.html is replaced.
#   sh test/lead/gate.sh            build the tree to build/lead.html and test it; index.html untouched
#   sh test/lead/gate.sh --promote  the same, then move a checked copy of the tested file over index.html (old one kept in build/)
# The file that was tested is the file that is promoted: no second build in between.
# Rule learned 19:48 UTC 23 Dec: never pass index.html as an argument to a test. Several scripts take
# an argument as a file to WRITE. Tests choose their page with PAK_PAGE only.
cd "$(dirname "$0")/../.." || exit 1
HOME_DIR=$(pwd)
mkdir -p verify-logs build
# The lead's own runs may use two more browser slots than the builders' (test/browser.mjs), so the gate is not starved.
PAK_BROWSERS=4; export PAK_BROWSERS
promote() {
  # The page is never written in place. The tested file is copied to a temporary name beside index.html,
  # checked there (bytes equal to the tested file, hooks answering), and only then renamed over index.html.
  # A rename inside one folder is a single step, so a reader opens the old page or the new one, never a half.
  stamp=$(date -u +%H%M)
  cp index.html "build/index-before-$stamp.html"
  cp build/lead.html "build/index-$stamp.html"
  next="index.next-$stamp.html"
  cp build/lead.html "$next" || return 1
  cmp -s "$next" build/lead.html || { echo "the copy differs from the tested file; index.html left as it is"; rm -f "$next"; return 1; }
  PAK_PAGE="$next"; export PAK_PAGE
  node test/lead/hooks.mjs > verify-logs/gate-hooks-index.log 2>&1 || { echo "the copy FAILED the hooks check; index.html left as it is"; rm -f "$next"; unset PAK_PAGE; return 1; }
  unset PAK_PAGE
  /usr/bin/grep -v "^note:" verify-logs/gate-hooks-index.log
  mv -f "$next" index.html || return 1
  cmp -s index.html "build/index-$stamp.html" || { echo "index.html differs from the tested file after the move"; return 1; }
  echo "PROMOTED $(date -u +%H:%M) UTC: index.html $(wc -c < index.html | tr -d ' ') bytes; copy build/index-$stamp.html; previous build/index-before-$stamp.html"
}
# sh test/lead/gate.sh --promote-only  promotes build/lead.html as it is, and only if it is byte for byte the file
# the last passing gate run tested (its checksum is in build/lead.ok). For looking at a tested build by eye first.
if [ "$1" = "--promote-only" ]; then
  [ -f build/lead.ok ] && shasum -c build/lead.ok > /dev/null 2>&1 || { echo "build/lead.html is not the file the gate passed; nothing promoted"; exit 1; }
  promote; exit $?
fi
# The builders keep saving while the gate runs. The gate therefore works on a frozen copy of the tree
# (source, programs and tests taken in the same second), so the page and its tests always belong together.
SNAP="$HOME_DIR/build/gate-tree"
case "$SNAP" in */press-any-key/build/gate-tree) rm -rf "$SNAP" ;; *) echo "unexpected snapshot path $SNAP"; exit 1 ;; esac
mkdir -p "$SNAP/build" "$SNAP/verify-logs"
# PAK_GATE_FROM=build/some-frozen-tree gates a tree a builder froze inside the project (when the live tree is
# in the middle of somebody's edit). The lead's own gate files (test/lead) always come from the live tree.
FROM=${PAK_GATE_FROM:-.}
case "$FROM" in /*|*..*) echo "PAK_GATE_FROM must be a folder inside the project"; exit 1 ;; esac
[ -d "$FROM/src" ] && [ -d "$FROM/test" ] && [ -f "$FROM/build.mjs" ] || { echo "no tree in $FROM"; exit 1; }
[ "$FROM" = "." ] || echo "tree taken from $FROM"
cp -R "$FROM/src" "$FROM/programs" "$FROM/test" "$FROM/build.mjs" "$SNAP/" || exit 1
[ -d "$FROM/lang" ] && cp -R "$FROM/lang" "$SNAP/"
[ "$FROM" = "." ] || { rm -rf "$SNAP/test/lead"; cp -R test/lead "$SNAP/test/lead" || exit 1; }
cd "$SNAP" || exit 1
finish() { cp "$SNAP"/verify-logs/* "$HOME_DIR/verify-logs/" 2>/dev/null; }
trap finish EXIT
fail=0
run() { # name, command...
  name=$1; shift
  "$@" > "verify-logs/gate-$name.log" 2>&1
  code=$?
  echo "$name exit $code"
  [ $code -ne 0 ] && fail=1
}
node build.mjs --out build/lead.html > verify-logs/gate-build.log 2>&1 || { echo "build failed"; /usr/bin/tail -5 verify-logs/gate-build.log; exit 1; }
/usr/bin/tail -1 verify-logs/gate-build.log
if /usr/bin/grep -qi "warn\|missing" verify-logs/gate-build.log; then echo "build warned:"; /usr/bin/grep -i "warn\|missing" verify-logs/gate-build.log | head -5; fail=1; fi
# Every test that opens a page opens the private build, not index.html.
PAK_PAGE=build/lead.html; export PAK_PAGE
run runtime node test/lead/runtime.test.mjs 300
run tour node test/tour/tour.test.mjs
run explain node test/render/explain.test.mjs
run pins node test/render/gate-pins.test.mjs
run names node test/render/gate-names.test.mjs
run scene-names node test/render/scene-names.test.mjs
run wires node test/render/wire-geometry.test.mjs
run cmos node test/render/cmos.mjs
# Found by the lead on the 05:03 page: a selection drew a frame's edges through gates like wires. 320 selections at
# five scales; every pixel a selection adds must lie on that net's segments or leads, or on a gate's frame.
run select node test/render/scene-select.test.mjs
# Review 3: nothing on the page may flash more than three times a second at any speed (the script exits 1 when a view does).
# test/lead/flash-gate.mjs runs it: a row over the limit fails; a row a loaded Mac could not measure is run again alone.
run flash node test/lead/flash-gate.mjs
# 24 Dec: the flash rows have no row for the last tour stop, where the running count flashed 14 times a second in
# Chrome. The tour's own test counts with the verifier's thresholds there (four rows, 1440x900). And every tour card
# must be seen whole at 390x844 in both languages after a change of words (360x740 at stop 6 is a known limit).
run ending node test/tour/ending.mjs
# 24 Dec, the phone pass: every card whole at all nine phone sizes of the test (upright and sideways), not only 390x844.
run cards node test/tour/cards.mjs
# 24 Dec, review 8: one frame of a third of a second as the ending started (stop 10 to 11: the wires of the whole
# screen were collected in one frame). No step of the tour may stop the picture: no frame's work over 50 ms, no gap
# over 100 ms, walking and hurrying, 1440x900 and 390x844 (a slow step is walked once more, fails if slow again).
run stall node test/tour/stall.mjs
# 24 Dec, the phone pass, step 5: a page at rest paints only when its picture can have changed (src/ui/still.js).
# Every picture that would be left out is painted all the same and compared with the one before: none may differ.
run still node test/verify/still.mjs
# 25 Dec, step 7 ("Finish what's left!"): a phone that is turned keeps what it showed, also when a card changes in the
# same frame; a move of the drawing by hand never ends over bare board; and the smallest phones (one row of controls
# sideways under 370 px, the strip and the fields of "Instruction", the lamps, the pill, the tip on a long press).
run turn node test/tour/turn.mjs
run by-hand node test/render/by-hand.mjs
run small node test/panels/small.browser.mjs
# 30 Dec, step 9 ("add some tutorial/intro/onboarding"): the first steps of a new reader, from the first key to the last
# words, at a desk, on a tablet and on phones both ways up.
run steps node test/ui/steps.browser.mjs
# 30 Dec ("follow the device selected language by default"): the page opens in the first of the device's languages that
# it speaks; a pressed language is kept only while it differs from the device's; a device that changes is followed.
run lang node test/ui/lang.browser.mjs
/usr/bin/grep "^flash gate:" verify-logs/gate-flash.log | cut -c1-600
node test/shell.test.mjs > verify-logs/gate-shell.log 2>&1; code=$?
if [ $code -ne 0 ]; then
  # A test that fails in the full run is run once more alone (the Mac is loaded and some tests time
  # the page). It counts as passed only if it passes alone, and the gate says so.
  /usr/bin/grep -E "^✖ " verify-logs/gate-shell.log | /usr/bin/grep -vE "^✖ (shell|failing tests|without a browser)" | sed -E 's/^✖ //; s/ \([0-9.]+ms\)$//' | sort -u > verify-logs/gate-shell-failed.txt
  code=0
  [ -s verify-logs/gate-shell-failed.txt ] || code=1
  while IFS= read -r name; do
    pattern=$(printf '%s' "$name" | sed -E 's/[][().*+?^$|\\{}]/./g')
    if node --test --test-name-pattern="$pattern" test/shell.test.mjs > verify-logs/gate-shell-again.log 2>&1; then echo "  shell: \"$name\" failed in the full run, passed alone"; else echo "  shell: \"$name\" FAILS alone too"; code=1; fi
  done < verify-logs/gate-shell-failed.txt
fi
echo "shell exit $code"
[ $code -ne 0 ] && fail=1
/usr/bin/grep -E "^ℹ (tests|pass|fail)" verify-logs/gate-shell.log | tr '\n' ' '; echo
node test/lead/hooks.mjs > verify-logs/gate-hooks.log 2>&1; code=$?
/usr/bin/grep -v "^note:" verify-logs/gate-hooks.log
[ $code -ne 0 ] && fail=1
if [ $fail -ne 0 ]; then echo "GATE FAILED: index.html left as it is"; exit 1; fi
finish
cp "$SNAP/build/lead.html" "$HOME_DIR/build/lead.html"
cd "$HOME_DIR" || exit 1
shasum build/lead.html > build/lead.ok
echo "GATE OK on build/lead.html ($(wc -c < build/lead.html | tr -d ' ') bytes), built from the snapshot of $(date -u -r "$SNAP/build.mjs" +%H:%M 2>/dev/null) UTC or later"
if [ "$1" = "--promote" ]; then promote; fi
