#!/usr/bin/env bash
# Runs a list of runs in parallel (up to BATCH_PARALLEL, default 4) and waits for all.
# Usage: batch.sh <list-file>      one run a line: `<rung-file> <version> <effort> <run>` (blank lines and # lines skipped)
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
list=${1:?usage: batch.sh <list-file>}
max=${BATCH_PARALLEL:-4} failed=0
while read -r rung version effort n; do
  case $rung in ''|'#'*) continue ;; esac
  while [ "$(jobs -rp | wc -l)" -ge "$max" ]; do wait -n || failed=$((failed + 1)); done
  "$here/run.sh" --rung "$rung" --version "$version" --effort "$effort" --run "$n" &
  sleep 5
done < "$list"
while [ "$(jobs -rp | wc -l)" -gt 0 ]; do wait -n || failed=$((failed + 1)); done
[ "$failed" -eq 0 ] || { echo "batch: $failed run(s) failed; see each run's result.json and drive.log" >&2; exit 1; }
