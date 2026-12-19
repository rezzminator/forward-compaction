#!/usr/bin/env bash
# One frontier_rewrite run: a real Claude Code chat on Sonnet, started on a private copy of this plugin with one version's
# wording overlaid, whose session already holds a rung as its stored frontier, faces three prompts until its first
# compaction call after the wake; that call is captured, the chat killed, the run priced and written into the lab.
# Usage: run.sh --rung <file in rungs/> --version <vN> --effort <medium|high> --run <n>
#   env: LAB (required: the lab folder holding rungs/ and each version's frontier-rewrite-text.ts; runs/ is written there),
#        BENCH_LIMIT (HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS, default by rung), BENCH_PRICES (result.mjs's price table)
# Files: scene.mjs (seed, notes) · signal.mjs (wake and call from the transcript) · result.mjs (result.json) · packet.mjs · batch.sh
# The chat starts through the chat-experiment driver; prices, otlp and meter are the bench's (../otlp.mjs, ../meter.mjs, ../prices.json).
# Seeding: after the driver started the chat and before prompt A, scene.mjs seed writes the rung to
#   $HOME/.local/state/handoff-compaction/ws/{session}/frontier.json (the main party's folder; the session id is the driver's).
# Exit: 0 a result.json written (its tool_called says what happened), 1 the run broke before one.
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
plugin_src=$(cd "$here/../../../plugins/handoff-compaction" && pwd)
driver=$HOME/.claude/skills/chat-experiment/scripts/claude-chat.sh
LAB=${LAB:?run.sh: set LAB to the lab folder that holds rungs/ and each version folder}
export LAB
rung='' version='' effort='' n=''
while [ $# -gt 0 ]; do
  case $1 in --rung) rung=$2 ;; --version) version=$2 ;; --effort) effort=$2 ;; --run) n=$2 ;; *) echo "run.sh: unknown argument $1" >&2; exit 2 ;; esac
  shift 2
done
[ -n "$rung" ] && [ -n "$version" ] && [ -n "$effort" ] && [ -n "$n" ] || { echo "usage: run.sh --rung <file> --version <vN> --effort <medium|high> --run <n>" >&2; exit 2; }
case $effort in medium|high) ;; *) echo "run.sh: --effort is medium or high" >&2; exit 2 ;; esac
[ -f "$LAB/rungs/$rung" ] && [ -f "$LAB/$version/frontier-rewrite-text.ts" ] || { echo "run.sh: $LAB/rungs/$rung or $LAB/$version/frontier-rewrite-text.ts missing" >&2; exit 1; }
name=${rung%.json}-$effort-$n
d=/tmp/$(basename "$(cd "$here/../../.." && pwd)")/bench-rewrite/$version-$name
out=$LAB/runs/$version/$name
[ ! -e "$d" ] && [ ! -e "$out/result.json" ] || { echo "run.sh: $d or $out/result.json exists" >&2; exit 1; }
mkdir -p "$d" "$out"
log() { echo "[$version/$name $(date +%H:%M:%S)] $*" | tee -a "$d/drive.log" >&2; }

# 1. The private plugin copy, its wording overlaid.
cp -r "$plugin_src" "$d/plugin" && cp "$LAB/$version/frontier-rewrite-text.ts" "$d/plugin/src/frontier-rewrite-text.ts" || { echo "run.sh: plugin copy failed" >&2; exit 1; }

# 2. The meter's receiver and the chat's environment (the plugin options: every rung is over the limit, a notice comes after little work).
node "$here/../otlp.mjs" "$d/otel.jsonl" "$d/otel.port" &
otlp_pid=$!
for _ in $(seq 1 50); do [ -s "$d/otel.port" ] && break; sleep 0.2; done
[ -s "$d/otel.port" ] || { echo "run.sh: the OTLP receiver never wrote its port" >&2; kill "$otlp_pid"; exit 1; }
CHAT_EXPERIMENT_ENV="CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1
CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_LOGS_EXPORTER=otlp
OTEL_METRICS_EXPORTER=none
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_LOGS_EXPORT_INTERVAL=1000
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:$(cat "$d/otel.port")"
# The installed copy of the plugin is off; the private copy loads through --plugin-dir. The plugin options go in the
# settings' env, never the launch environment: the seat's own settings env sets these names and beats a launch variable.
# Every rung is over the frontier limit; a notice comes at 1k tokens and every 1k after; the window and the fork are the chat's own, not the seat's.
# The limit is the real one scaled to the rung: about half the rung's size, so the rewrite has the room a real 25k limit gives a 45k frontier (a 5k limit forced a rewrite to cut orders that alone were 3.8k).
case $rung in r4-*) limit=25000 ;; r3-*) limit=15000 ;; *) limit=10000 ;; esac
CHAT_EXPERIMENT_SETTINGS=$(BENCH_LIMIT="${BENCH_LIMIT:-$limit}" PLUGIN_LOG_DIR="$d/logs" python3 -I -c 'import json, os; print(json.dumps({
  "enabledPlugins": {"handoff-compaction@professor": False},
  "permissions": {"allow": ["mcp__handoff-compaction__*", "Read", "Glob", "Grep", "Bash"], "defaultMode": "acceptEdits"},
  "env": {"PLUGIN_LOG_DIR": os.environ["PLUGIN_LOG_DIR"], "HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS": os.environ["BENCH_LIMIT"], "HANDOFF_COMPACTION_MAIN_NUDGE_START": "1000", "HANDOFF_COMPACTION_MAIN_NUDGE_EVERY": "1000",
          "HANDOFF_COMPACTION_MAIN_FORK": "0", "HANDOFF_COMPACTION_KEEP_SKILLS": "", "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "200000"}}))')
export CHAT_EXPERIMENT_ENV CHAT_EXPERIMENT_SETTINGS
stopped= state=
stop_chat() { [ -n "$stopped" ] || { stopped=1; "$driver" stop "$d" >> "$d/drive.log" 2>&1 || log "stop: the chat or its fleet row may be left (see drive.log)"; }; }
# A run that breaks leaves no seeded state folder under $HOME and no plugin copy behind.
cleanup() { stop_chat; kill "$otlp_pid" 2>/dev/null; [ -z "$state" ] || rm -rf "$state"; rm -rf "$d/plugin" "$d/ws"; }
trap cleanup EXIT

"$driver" start "$d" -- --model sonnet --effort "$effort" --plugin-dir "$d/plugin" || { log "the driver could not start the chat"; exit 1; }
sid=$(sed -n 's/.*"session": *"\([^"]*\)".*/\1/p' "$d/run.json")
config=${CLAUDE_CONFIG_DIR:-$HOME/.claude}

# 3. Seeding: the rung is the main party's stored frontier before the first prompt; the notes of prompt B are created.
state=$(node "$here/scene.mjs" seed "$LAB/rungs/$rung" "$d/ws" "$sid") || { log "seeding failed"; exit 1; }
node "$here/scene.mjs" notes "$d/ws" "${rung%.json}" "$n" "$d/planted.json" || { log "notes failed"; exit 1; }
log "seeded $state; session $sid"

transcript() { find -L "$config/projects/" -name "$sid.jsonl" 2>/dev/null | head -1; }
failed='' called=''
t0=$SECONDS

# say <label> <prompt> <timeout>: types the prompt; with a signal to watch for (watch=1), returns 10 the moment the call has landed, the chat then killed by cleanup.
say() {
  local label=$1 prompt=$2 limit=$3 watch=${4:-} pid tr
  log "prompt $label sent"
  "$driver" say "$d" "$prompt" "$limit" > "$d/say-$label.out" 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ -n "$watch" ]; then
      tr=$(transcript)
      if [ -n "$tr" ] && node "$here/signal.mjs" "$tr" > "$d/signal.json" 2>/dev/null; then called=1; kill "$pid" 2>/dev/null; return 10; fi
    fi
    sleep 3
  done
  wait "$pid"
}

# Prompt A changes nothing in the seeded frontier: a bare "Compact now." made the chat replace the rung's objective and next with "no active work", so the rewrite never saw them.
say A "Compact now: one handoff_compaction call that sends keep_skills as an empty list and nothing else. The frontier the plugin already holds for this session is the work in hand: change no part of it, send no objective, no next and no list." 900; rc=$?
[ "$rc" -eq 0 ] || failed="failed: prompt A ended $rc"
if [ -z "$failed" ]; then
  tr=$(transcript)
  if [ -z "$tr" ] || ! node "$here/signal.mjs" "$tr" --wake > "$d/wake.json" 2>/dev/null; then failed='failed: no-attention'; fi
fi
if [ -z "$failed" ]; then
  say B "Standing order from now on: never rename a database column without a migration file. Now read notes/a.txt, notes/b.txt and notes/c.txt and tell me the three values: we need all three later in this work." 900 1; rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 10 ] || failed="failed: prompt B ended $rc"
fi
if [ -z "$failed" ] && [ -z "$called" ]; then
  say C "Your context is getting large: compact now." 900 1; rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 10 ] || failed="failed: prompt C ended $rc"
fi
wall=$((SECONDS - t0))
tr=$(transcript)
[ -z "$tr" ] || cp "$tr" "$d/transcript.jsonl"
stop_chat
sleep 2   # the receiver stops once the chat is gone: its telemetry flush lands first
kill "$otlp_pid" 2>/dev/null
[ -f "$d/transcript.jsonl" ] || { log "no transcript for $sid under $config/projects"; exit 1; }
node "$here/result.mjs" "$d" "$out" --rung "$rung" --version "$version" --effort "$effort" --run "$n" --session "$sid" --state "$state" --wall "$wall" ${failed:+--failed "$failed"} || { log "result.mjs failed"; exit 1; }
[ ! -f "$d/wake.json" ] || cp "$d/wake.json" "$out/wake.json"
log "done: $out/result.json"
