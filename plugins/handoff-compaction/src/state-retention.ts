// The state retention: each session's folder (disk.ts `partyRoot`) unchanged for `STATE_RETENTION_DAYS` is removed at
// session start, by one shell process, never the running session's own.
import { segment, STATE_DIR } from './disk';

/** Days a session's folder is kept after its last change: Claude Code keeps a transcript 30 days by default (`cleanupPeriodDays`), so a chat that can still be resumed keeps its stored frontier. */
export const STATE_RETENTION_DAYS = 30;

/**
 * Removes each session folder (`{project}/{session}`) under the state root none of whose entries changed within the age:
 * never the running session's own, the log folder (`logs/`) or a symlinked folder. One `find` lists the folders whose own
 * mtime is old (a folder with a recent entry changed its own mtime only when that entry was added or removed, so a recent
 * folder is kept without a look inside); one deep `find` per candidate then stops at its first recent entry, so the process
 * count follows the old folders, not every folder. A folder `find` cannot read stays, and the run exits 1.
 */
export const STATE_RETENTION_SCRIPT = `root=$1; self=$2; minutes=$3; s=0
[ -d "$root" ] || exit 0
# the listing exits 1 when another session removes a folder while it runs: not a failure, the folder is gone
old=$(find -H "$root" -mindepth 2 -maxdepth 2 -type d ! -mmin -"$minutes" 2>/dev/null) || :
while IFS= read -r d; do
  [ -n "$d" ] && [ -d "$d" ] && [ ! -L "$d" ] && [ ! -L "\${d%/*}" ] || continue
  case $d in "$root"/logs/*|*/"$self") continue;; esac
  if recent=$(find "$d" -mmin -"$minutes" -print -quit 2>/dev/null); then [ -n "$recent" ] || rm -rf "$d" || s=$?; else s=1; fi
done <<EOF
$old
EOF
exit $s`;

/** The state retention process for the session `session`, run from `/`. */
export function stateRetentionArgv(home: string, session: string, days: number = STATE_RETENTION_DAYS): string[] {
  return ['/bin/sh', '-c', STATE_RETENTION_SCRIPT, 'state-retention', `${home.replace(/\/+$/, '')}/${STATE_DIR}`, segment(session), String(days * 1440)];
}
