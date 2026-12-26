#!/bin/zsh
# The slow measurements after round.sh, on the same private copy: the controls once more, time until ready, moving the drawing.
#   zsh test/verify/after.sh COPY.html OUTDIR
page=$1; out=$2
[[ -f $page && $page != index.html && -d $out ]] || { echo "a copy of the page and a folder for the logs are needed"; exit 2; }
export PAK_PAGE=$page
row() { name=$1; shift; from=$(date +%s); at=$(date -u '+%H:%M:%S'); "$@" > $out/$PAK_ENGINE-$name.log 2>&1; code=$?; printf '%s  %-7s %-10s exit %s  %4s s  %s\n' $at $PAK_ENGINE $name $code $(( $(date +%s) - from )) "$(grep -v '^note:' $out/$PAK_ENGINE-$name.log | tail -1 | cut -c1-150)"; }
for engine in webkit chrome; do
  export PAK_ENGINE=$engine
  row controls node test/verify/controls.mjs
  row startup node --import ./test/verify/as-is.mjs --import ./test/verify/chrome.mjs test/perf.mjs startup
  row pan node test/render/scene-pan.mjs
done
echo "AFTER DONE $(date -u '+%H:%M:%S')"
