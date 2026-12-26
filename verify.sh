#!/bin/sh
# One command that re-checks everything in VERIFY.md. Needs Node 24. Installs nothing, uses no network.
#   ./verify.sh          quick: every check that needs no browser (about two minutes)
#   ./verify.sh full     quick, with one million random instructions and two long co-simulations
#   ./verify.sh page     quick, and index.html in headless WebKit, one browser at a time
#   ./verify.sh all      full and page
#   ./verify.sh page page-offline page-reader     only the rows named
# The rows, their commands and time limits: test/verify/plan.mjs. A test that is on disk but not in that
# list fails the row "inventory", so none is skipped in silence. Logs and results: verify-logs/.
# Exit 0: all passed. 1: a check failed. 2: all passed, but a time budget was missed.
cd "$(dirname "$0")" || exit 1
exec node test/verify/run.mjs "$@"
