// The rename from forward-compaction: at session start one shell process moves the old plugin's state folder and its
// plugin log folder to this plugin's, for a user without pfm (pfm install does the same, by the same rules).
import { STATE_DIR } from './disk';
import { pluginLogDir, type PluginLogLevel } from './plugin-log';

/** The plugin's name before it was renamed handoff-compaction. */
export const RENAMED_FROM = 'forward-compaction';

/**
 * Moves each old folder ($1, $3, …) to its new one ($2, $4, …): renamed when the new one is absent; else each entry the
 * new one lacks moves in, a folder both hold merges the same way, a `*.jsonl` log both hold becomes the old lines then the
 * new ones not already there (a rewritten journal repeats its lines), and any other entry both hold stays the new one's (the newer); then the old folder goes. Each folder moved is
 * printed; one that fails, or is a link or a file, stays, is named on stderr, and the run exits 1. An entry another session moved meanwhile is no failure.
 */
export const RENAME_SCRIPT = `merge() {
  if [ ! -e "$2" ] && [ ! -L "$2" ]; then mkdir -p "\${2%/*}" && { mv "$1" "$2" || [ ! -e "$1" ]; }; return; fi
  for e in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    [ -e "$e" ] || [ -L "$e" ] || continue
    t=$2/\${e##*/}
    if [ ! -e "$t" ] && [ ! -L "$t" ]; then mv "$e" "$t" || [ ! -e "$e" ] || return
    elif [ -d "$e" ] && [ ! -L "$e" ] && [ -d "$t" ] && [ ! -L "$t" ]; then ( merge "$e" "$t" ) || return
    else case $e in *.jsonl) if [ -f "$e" ] && [ ! -L "$e" ] && [ -f "$t" ] && [ ! -L "$t" ]; then awk '!seen[$0]++' "$e" "$t" > "$e.merged" && mv "$e.merged" "$t" || { rm -f "$e.merged"; return 1; }; fi;; esac
    fi
  done
  rm -rf "$1"
}
s=0
while [ $# -ge 2 ]; do
  old=$1; new=$2; shift 2
  [ -e "$old" ] || [ -L "$old" ] || continue
  if [ -d "$old" ] && [ ! -L "$old" ] && ( merge "$old" "$new" ); then printf '%s\\n' "$old"; else printf 'could not move %s into %s\\n' "$old" "$new" >&2; s=1; fi
done
exit $s`;

/** The rename's process: the old state folder to this plugin's, and, when PLUGIN_LOG_DIR (`override`) puts the plugin logs outside it, the old plugin log folder to this plugin's. */
export function renameArgv(home: string, override: string | undefined, plugin: string): string[] {
  const root = home.replace(/\/+$/, ''), pairs = [`${root}/.local/state/${RENAMED_FROM}`, `${root}/${STATE_DIR}`];
  const oldLogs = pluginLogDir(override, home, RENAMED_FROM), newLogs = pluginLogDir(override, home, plugin);
  if (override && oldLogs !== undefined && newLogs !== undefined) pairs.push(oldLogs, newLogs);
  return ['/bin/sh', '-c', RENAME_SCRIPT, 'rename', ...pairs];
}

/**
 * Runs the rename through the adapter's `run` before anything is written to this plugin's folders, and returns the rows
 * to say: an info row per folder moved; on a failure an error row, shown, the old folders staying for the next session's run.
 */
export async function renameFolders(run: (argv: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>, home: string, override: string | undefined, plugin: string): Promise<{ line: string; level: PluginLogLevel; event: string }[]> {
  const rows: { line: string; level: PluginLogLevel; event: string }[] = [];
  try {
    const out = await run(renameArgv(home, override, plugin));
    for (const old of out.stdout.split('\n').filter(Boolean)) rows.push({ line: `${plugin}: moved ${old} into this plugin's folder: ${RENAMED_FROM} was renamed ${plugin}`, level: 'info', event: 'rename-moved' });
    if (out.exitCode !== 0) throw new Error(out.stderr.split('\n').filter(Boolean).at(-1)?.trim() || `the move exited ${out.exitCode}`);
  } catch (error) {
    rows.push({ line: `${plugin}: moving ${RENAMED_FROM}'s folders into this plugin's failed: ${error instanceof Error ? error.message : String(error)}; they stay, and the move runs again next session, or move them by hand (README, Renamed from forward-compaction)`, level: 'error', event: 'rename-failed' });
  }
  return rows;
}
