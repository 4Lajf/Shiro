#!/bin/bash
# Master against this branch: does the torrent engine's process die (0xC0000005) in a new profile whose window is loaded again a
# few seconds into its first start? Each round runs the same minute (scripts/engine-walk.mjs pdebugger, nothing connected to
# the engine's process) once on another build and once on this checkout's build, and prints one line per run.
#
# usage: bash scripts/engine-walk-compare.sh <rounds> <other build dir> [work dir]
#   other build dir: a build of the other commit made with
#     node scripts/engine-walk.mjs build-old --old-checkout <its worktree> --old-build <dir>
#     (it must sit under this checkout, at the depth of .local/smoke/build, so the app finds its native modules)
#   work dir: throwaway profiles, fixtures and logs (default .local/engine-walk-compare)
# A run counts as crashed when its log holds "WebTorrent Crashed" (the window's own message), whatever else stopped it.
cd "$(dirname "$0")/.." || exit 9
rounds="${1:?rounds}"
other="${2:?the folder of the other build}"
work="${3:-.local/engine-walk-compare}"
mkdir -p "$work"
for i in $(seq 1 "$rounds"); do
  for b in other this; do
    extra=""; [ "$b" = "other" ] && extra="--probe-build $other"
    log="$work/cmp-$b-$(date +%H%M%S).log"
    node scripts/engine-walk.mjs pdebugger --no-worker-debug $extra --work "$work" > "$log" 2>&1
    echo "round $i $b crashed=$([ "$(grep -c 'WebTorrent Crashed' "$log")" != "0" ] && echo yes || echo no) $(grep -h '^PDEBUGGER' "$log" | tail -1) $(date +%H:%M:%S) $log"
  done
done
