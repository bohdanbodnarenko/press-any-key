#!/bin/sh
# Runs the shell tests and prints a short result; the full log stays in build/shell-test.log.
# Usage: sh test/run-shell.sh [name pattern]
cd "$(dirname "$0")/.." || exit 1
node --test --test-reporter=spec ${1:+--test-name-pattern="$1"} test/shell.test.mjs > build/shell-test.log 2>&1
code=$?
/usr/bin/grep -E "^ *(✔|ℹ) " build/shell-test.log | /usr/bin/grep -vE "suites|cancelled|skipped|todo" | cut -c1-240
awk '/failing tests:/{f=1} f' build/shell-test.log | /usr/bin/grep -vE "^ +at |node:internal|^ *$|generatedMessage|diff: |operator: |code: |^ +log:|retrying click|waiting [0-9]+ms|- (element|scrolling|done) " | cut -c1-240 | head -${LINES_MAX:-90}
exit $code
