#!/bin/zsh
# After a promote: the short round, in headless WebKit and in headless Chrome, one browser at a time, on a private copy.
#   zsh test/verify/round.sh COPY.html TREE OUTDIR [webkit|chrome|both] [row ...]
# TREE is the frozen tree the page was built from (it holds the tests that belong to it), with the page as build/page.html.
page=$1; tree=$2; out=$3; engines=${4:-both}; shift 4 2>/dev/null
[[ -f $page && -d $tree && $page != index.html ]] || { echo "a copy of the page and its tree are needed"; exit 2; }
cmp -s $page $tree/build/page.html || { echo "$tree/build/page.html is not $page"; exit 2; }
[[ $engines == both ]] && engines="webkit chrome"
here=$PWD; mkdir -p $out; only=" $* "
echo "$(date -u '+%Y-%m-%d %H:%M:%S') UTC  $page  $(wc -c < $page | tr -d ' ') bytes  sha256 $(shasum -a 256 $page | cut -c1-12)"
row() { # name, folder, command...
  name=$1; dir=$2; shift 2
  [[ $only == "  " || $only == *" $name "* ]] || return
  from=$(date +%s); at=$(date -u '+%H:%M:%S')
  (cd $dir && "$@") > $out/$engine-$name.log 2>&1; code=$?
  printf '%s  %-7s %-10s exit %s  %4s s  %s\n' $at $engine $name $code $(( $(date +%s) - from )) "$(grep -v '^note:' $out/$engine-$name.log | tail -1 | cut -c1-150)"
}
for engine in ${=engines}; do
  export PAK_ENGINE=$engine PAK_PAGE=$page
  row hooks . node --import ./test/verify/chrome.mjs test/lead/hooks.mjs
  row offline . node test/verify/offline.mjs
  row calm . node test/verify/reader.mjs calm
  row keys . node test/verify/reader.mjs keys
  row text . node test/verify/reader.mjs text
  row subjects . node test/verify/frame.mjs
  row controls . node test/verify/controls.mjs
  row work . node test/verify/work.mjs
  row moving . node test/verify/moving.mjs
  row startup . node --import ./test/verify/as-is.mjs --import ./test/verify/chrome.mjs test/perf.mjs startup
  export PAK_PAGE=build/page.html
  [[ $engine == webkit ]] && row tour $tree node test/tour/tour.test.mjs
  row select $tree node test/render/scene-select.test.mjs
  row tour-calm $tree node test/tour/calm.mjs
  row tour-camera $tree node test/tour/camera.mjs
  row tour-leave $tree node test/tour/leave.mjs
  row tour-count $tree node test/tour/count.mjs
  row tour-calls $tree node test/tour/timing.mjs calls
done
echo "ROUND DONE $(date -u '+%H:%M:%S')"
