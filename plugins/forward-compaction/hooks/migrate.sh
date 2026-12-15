#!/bin/sh
# forward-compaction was renamed handoff-compaction. This shim, installed as forward-compaction@professor, installs
# handoff-compaction@professor at each scope it is installed at, then uninstalls itself, through the claude CLI in the
# chat's own CLAUDE_CONFIG_DIR (inherited). Each session start says what it did, or what failed with the commands to run
# by hand: a step that fails leaves the shim installed, so the next session tries and tells again.

# say prints the hook's one systemMessage, the text escaped for JSON.
say() { printf '{"systemMessage": "%s"}\n' "$(printf '%s' "$1" | tr '\n\t' '  ' | tr -d '\000-\037\177' | sed 's/\\/\\\\/g; s/"/\\"/g')"; }
# scopes_of prints the scope of each install of plugin id $1 that `claude plugin list --json` ($2) names: the first
# "scope" after each match of the id, on its line or a later one, so a list printed on one line reads as a pretty one.
scopes_of() { printf '%s\n' "$2" | awk -v id="$1" '{
  s = $0
  while (s != "") {
    if (!f) { if (!match(s, "\"id\": *\"" id "\"")) break; f = 1; s = substr(s, RSTART + RLENGTH) }
    if (!match(s, /"scope": *"[^"]*"/)) break
    v = substr(s, RSTART, RLENGTH); s = substr(s, RSTART + RLENGTH); sub(/^"scope": *"/, "", v); sub(/"$/, "", v); print v; f = 0
  }
}'; }

old=forward-compaction@professor new=handoff-compaction@professor
by_hand() { printf 'claude plugin install %s --scope %s; claude plugin uninstall %s --scope %s' "$new" "$1" "$old" "$1"; }
if ! list=$(claude plugin list --json 2>&1); then
  say "forward-compaction is now handoff-compaction, but listing the installed plugins failed ($(printf '%s' "$list" | head -n 1)). Run by hand: $(by_hand user), then /reload-plugins."
  exit 0
fi
scopes=$(scopes_of "$old" "$list") have=$(scopes_of "$new" "$list")
[ -n "$scopes" ] || scopes=user # loaded but not listed (a --plugin-dir copy): the user scope is the default install
done_msg='' fail_msg=''
for scope in $scopes; do
  case " $(printf '%s ' $have)" in
    *" $scope "*) ;;
    *) if ! out=$(claude plugin install "$new" --scope "$scope" 2>&1); then
         fail_msg="$fail_msg installing $new at scope $scope failed ($(printf '%s' "$out" | tail -n 1)); run by hand: $(by_hand "$scope")."
         continue
       fi ;;
  esac
  if out=$(claude plugin uninstall "$old" --scope "$scope" 2>&1); then
    done_msg="$done_msg $new is installed at scope $scope and $old removed."
  else
    fail_msg="$fail_msg $new is installed at scope $scope, but removing $old failed ($(printf '%s' "$out" | tail -n 1)); run by hand: claude plugin uninstall $old --scope $scope."
  fi
done
if [ -n "$fail_msg" ]; then
  say "forward-compaction is now handoff-compaction.$done_msg$fail_msg Then run /reload-plugins."
else
  say "forward-compaction is now handoff-compaction:$done_msg Run /reload-plugins to load it; rename any FORWARD_COMPACTION_* variable to HANDOFF_COMPACTION_*."
fi
