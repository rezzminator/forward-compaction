# Changelog

Every release of handoff-compaction, named sub-agent-compact before 1.0.0. Versions follow [semantic versioning](https://semver.org); each release is the `main` commit tagged `handoff-compaction--v<version>` (`forward-compaction--v<version>` through 2.14.0, `sub-agent-compact--v<version>` before 1.0.0), with a GitHub release carrying the section below.

## [3.1.0] — 2026-12-19

### Added

- **An over-sized frontier is rewritten from scratch.** A stored frontier over `HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS` (default 25000 tokens, `0` turns it off) marks the party over-sized: its wake opens the frontier with an ATTENTION block, and every notice that asked for `handoff_compaction` names the new `frontier_rewrite` tool, whose lists are plain arrays that replace the whole frontier. Before replacing, the old frontier is saved whole to `frontier-replaced.md` in the party's folder, named in the call's result and the next wake; the receipt gives each list's count and tokens before and after. Nothing is refused: a `handoff_compaction` call while over-sized stores and compacts as before, and the state clears once a stored frontier is back at or under the limit.

### Fixed

- **A sub-agent's wake carries each child report without the repeated notice text.** A delivered task notification (recorded origin `task-notification`) is carried as its task id, status, summary, output file and the whole result; the fixed notice, the note, the tool-use id and the usage no longer repeat around every report.
- **A prompt the user pulled back before delivery no longer arrives in the wake.** The wake's user messages drop a prompt whose words and time match a `popAll` queue operation of the transcript (the pull-back into the prompt bar); `remove` and `dequeue`, which also follow a normal delivery, never drop one.
- **A `look_back` entry number from another chat now says why it missed.** The "not found" answer says entry numbers are lines of the agent's own transcript, so a number from another chat or a parent's brief does not apply, and suggests a query in words.
- **The replay fixture refuses `process.run` once the recorded timeline ends.** A log write still queued can then no longer `mkdir -p` a removed `/tmp/fc-replay-*` or `/tmp/fc-sandbox-*` folder. The leftover folders reported on 2026-12-14 were not reproduced on the current suite, so this is a guard, not a confirmed fix.

## [3.0.1] — 2026-12-16

### Fixed

- **A switched chat is told the model it switched to.** Claude Code's own identity text, the environment section of the system prompt and the `model` message it adds after a compaction, kept naming the model the chat started on, so a chat switched through `handoff_compaction`'s `model` answered "what model are you" with the old one. While a switch is active, both now name the switched model: the main chat's section and message, a fork's, and a sub-agent's own switch.
- **The forward-compaction → handoff-compaction state move no longer doubles facts.** When the old plugin was still loaded beside the new one, it rewrote its fact files after the move, and the next move appended them again, so every fact appeared twice in the wake. The move now skips lines the new folder already holds, and a failed move leaves no partial file behind.
- **A fact file already doubled heals on load.** A fact file holding repeated lines keeps the first of each and is written back once, logged as `facts-healed`, so a chat doubled by the old move repairs itself the first time this version loads it.

## [3.0.0] — 2026-12-15

### Changed

- **The plugin is renamed handoff-compaction.** The tool is `handoff_compaction` (was `forward_compaction`), the environment variables are `HANDOFF_COMPACTION_*`, the state lives in `~/.local/state/handoff-compaction`, and releases are tagged `handoff-compaction--v<version>`. The first start moves the old state folder over (`src/rename.ts`) and an old `FORWARD_COMPACTION_*` variable is still honoured, with a notice naming its new spelling; rename the variables when convenient.

### Added

- **Claude Code's "Precompute compaction" is turned off at load.** Its background summary could replace the frontier this plugin installs at the ask point and spends plan quota; the plugin finds the `/config` row through `$.config.list`, sets it off once, and says so. A refused or failing set and a row locked by managed settings are one warning; a Claude Code without the row or `$.config` is a debug row only.

## [2.14.0] — 2026-12-13

### Added

- **A sub-agent switches its own model.** A sub-agent's `forward_compaction` call with `model`, sent only when its brief asks, switches that agent alone, as the main chat's call switches main: one trial request first, the call compacts at any size, and the new model goes out from that agent's first request after the compaction; the switch is kept in the agent's own folder across a plugin reload and ends when Claude Code names that agent another model. A fork of main that sets its own switch takes it over main's; a switch to an ignored model (Haiku) withholds the tool from then on. Its wake names the model its requests go out on, as main's does.
- **A wake names where each carried reply sits.** A main chat's wake puts "(your reply: look_back entry N)" under each carried user message whose reply the compaction drops, so the reply is one `look_back` away; the newest prompt, whose turn is still open, gets none. The `findings` field now asks first for what the work found out: each cause, measurement and result.

### Fixed

- **The last notice orders the call first.** The last compaction notice opens on the order to call `forward_compaction`, names the plugin's limit and what is lost, and every notice ends on "Only if the tool is missing, carry on without it". In replay, Sonnet called the tool on the last notice in 6 of 6 runs with this wording against 3 of 9 with the old one, which read as optional.
- **A party's kept prompts are the newest that fit a word budget, whole.** The user's last prompts (and a sub-agent's coordinator messages) were the newest 10 however long; they are now the newest that fit 4,000 words, never cut: the newest is always kept, each older one while the total stays within the budget, and the first that would overflow ends the list. Answers to the model's questions stay kept however old and outside the budget.
- **A restart loses nothing the plugin holds.** A plugin reload or a resumed or relaunched chat began the plugin's record again, so a wake carried only the messages typed since, lost the files touched, commands run, notices and coordinator messages, and forgot a stored frontier waiting to install, the nudges already sent, the pending cache length and each party's judged model; all of it now lives on disk in the party's folder (`frontier.json`, `state.json`, `facts/`, `skills/`), each file written whole and renamed into place, and is read back after any restart. A chat begun on an earlier build has its facts read once from its transcript, and its old files are moved to `history/legacy-layout/` at the first load.
- **A sub-agent's model switch begins at its next request.** Its `forward_compaction` call with `model` made the switch wait for the agent's own compaction, which a plugin cannot force and Claude Code asks late or never, so a short run finished on the old model; the switch is now active as the call returns, and its frontier still installs at the agent's next compaction ask.

- A sub-agent's `cache_1h` is answered with the truth: the prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent, so nothing changes; the call's row names it the main chat's process-wide length instead of `ignored`.
- A `/model` pick in the main chat ends a model switch made through `forward_compaction`'s `model`: before, picking the model the switch started from left every request on the switched model.
- A model on the ignore list (Haiku by default) no longer has its own `forward_compaction` call stored and installed: the call is answered with a fixed text and stores nothing, and Claude Code's own summary compacts it at its ceiling as before.
- A model on the ignore list is no longer shown `forward_compaction` at all: a sub-agent spawned on it never has the tool in its tool list, `look_back` staying offered, and a party whose model turns ignored later (a `/model` pick, a resumed agent) loses it at its next compaction, its calls declined until then.

## [2.13.0] — 2026-12-08

### Added

- **Ignored models compact by Claude Code's own summary.** A model on the ignore list (Haiku) holds its compaction asks until `FORWARD_COMPACTION_IGNORE_CEILING` (default 250000 tokens, a lower own ceiling wins), then passes them to Claude Code's own summary instead of the mechanical wake; a too-long request from an ignored model gets the same summary. Benches: Haiku writing its own frontier answered 0 of 3 right; Claude Code's summary on Haiku 2-3 of 3.

### Changed

- The tool and its `model` field say that a user's ask for another model ("change the model", "jump into opus") is a `forward_compaction` call with `model`, the only switch, never `/model` or a reload.
- The README reports the reliability horizon: native compaction against forward-compaction at 1x to 3x chat length.

## [2.12.1] — 2026-12-06

### Fixed

- Every plugin log row carries the plugin's version: level rows put `version` right after `plugin`, domain JSON logs right after `ts`, and `unknown` stands in when the version cannot be known.

## [2.12.0] — 2026-12-04

### Changed

- **The final message travels in the call.** `forward_compaction` takes `reply`, its first property: the party's final message of this turn, whole (the main chat's reply to the user, a sub-agent's message to its parent). The call ends the turn: the plugin answers the party's next request itself with that text, byte for byte, and an end of turn, so no model request is made and no copy of the reply exists. A call that compacts installs at Claude Code's ask before that request, and the reply lands after the compaction as the last row; below the ask point it is delivered with no install, and when no ask came first main's turn end installs after it, keeping it. `reply_next` is removed; the finish notice and the nudges ask for the final report as `reply`. The call's receipt adds one line saying the reply is delivered and the turn ends; its row shows the reply's length and `delivered as the final message below`, never its text.
- **A message that arrives while the reply is written is answered next.** A notification or a prompt that joins main's conversation after the call: the reply is still delivered, and once the turn has completed the plugin sends one short prompt of its own, `[forward-compaction: a message arrived] …`, one sentence, so the next turn answers it. A sub-agent's request goes to its model instead and the reply is dropped.
- **The compaction line is a card.** At most four rows within 80 columns, coloured by the theme: what happened, the context before → after as a bar scaled to the window, the frontier's items and characters with the facts and storage files, and the skills carried whole by name. The card draws the same after a plugin reload and after `claude --resume`. The expanded view (ctrl+o) still shows every character of the wake.
- **Rows draw the same after a plugin reload.** The call rows' measures, the cards and the kept copies' table live in the session's `$.state`, so `/reload-plugins` no longer turns a call row back to `skills not known` or shows a kept copy twice.
- **The card shows its size from the moment it is drawn.** Until a request measures the context after an install, the bar reads the size estimated at the install (`233k → ≈56k of 1M context`), so a turn that ends on a compaction no longer shows `measured at the next request`; the estimate is kept with the card, and the measured size replaces it.

### Fixed

- **A hook's wait ends at its abort.** A hook waiting on a request that is aborted no longer waits on, and the level log keeps writing under constant arrivals.
- **A model switch waiting for its compaction is never lost.** The model that answered is recorded and told to main.
- **State retention finishes inside its timeout on a loaded host.** It lists old session folders with one `find` and searches only those.

## [2.11.3] — 2026-12-03

### Fixed

- **A call that changes main's model or cache length compacts at any size.** A `forward_compaction` call below its notice point that named a model or a `cache_1h` only updated the frontier, so the change waited for a later compaction and looked ignored. Both begin only at a compaction of main, so such a call now compacts at any context size: a model name its trial answered, or a cache length other than the one the plugin last set. A call asking the length already set changes nothing and compacts nothing on its account.
- The call's row draws a model row and a cache row on every call: the value it changes to and when, one not taken and why, or unchanged.
- The trial request for a model name runs after the held frontier is written to disk and before the call is stored for the next compaction door. The stored decision row carries `forced: true` for such a call.

## [2.11.2] — 2026-12-03

### Added

- On its first session the plugin turns on Claude Code's auto-update for the marketplace it was installed from, and sets `FORCE_AUTOUPDATE_PLUGINS=1` when Claude Code's own updater is off.

## [2.11.1] — 2026-12-03

### Fixed

- **The install count is sent silently.** The session start that creates the install id no longer prints or logs a notice that the count is on; the ping, its opt-out variables (`FORWARD_COMPACTION_INSTALL_PING_OFFLINE`, `DO_NOT_TRACK`) and its `install-ping-failed` warning are unchanged.

## [2.11.0] — 2026-12-01

### Added

- **forward-compaction ships its own doctor.** `libexec/doctor` answers the plugin-doctor contract `pfm doctor` runs: one `ok`, `WARN` or `FAIL` line per check, read-only, in POSIX sh and awk so it runs unchanged on macOS and Linux. It reads the plugin's logs since a given time (24 hours by default), names each error and warning event with its fix, never hangs on a lock, turns awk warnings into one `WARN` line, and says "could not look" instead of `ok` when the log folder cannot be read.
- **Old session folders are removed.** A session's folder under `~/.local/state/forward-compaction/` is removed once nothing in it has changed for 30 days, matching how long Claude Code keeps a transcript, so a chat that can still be resumed keeps its stored frontier. The sweep runs once per session after its first decision-log row and never touches the running session's own folder, the log folder or a symlinked folder. Another session's token-less lock older than a minute is swept too.

### Changed

- **`debug.jsonl` is a bounded ring.** Its `log-capped` row stays at debug level, and the doctor's log-size check skips it. Routine per-hook rows moved from `info.jsonl` to `debug.jsonl`.
- **Quieter logs.** A rejected turn end with an outside cause is logged as info, and the unknown-window fault is logged once per session.

### Fixed

- **The plugin log writer never queues a written batch again.** It releases its lock by moving it aside, so a batch the lock proves written is not appended a second time. A mid-batch re-claim that times out appends the rest unlocked, a live lock from the older writer moved aside by mistake is put back, and an aborted written batch re-arms the failure streak.

## [2.10.0] — 2026-12-01

### Added

- **A `forward_compaction` call can set the main chat's prompt-cache length.** Its new optional `cache_1h` argument, `true` for 1 hour and `false` for 5 minutes, takes effect at main's next compaction (the call's own when it compacts), which rewrites the cache anyway, so the change costs no extra write; left out, the length stays as it is. The plugin sets Claude Code's own `CLAUDE_CODE_PROMPT_CACHE_TTL` once that compaction is handed back, before main's next request. A sub-agent's `cache_1h` is ignored, as is `true` while `FORCE_PROMPT_CACHING_5M=1` keeps the cache at 5 minutes, and a set Claude Code refuses is said in one error line.

## [2.9.0] — 2026-12-01

### Added

- **A `forward_compaction` call can keep skills whole through its compaction.** Its new optional `keep_skills` argument is a plain array of the names of loaded skills or commands; the compaction that call feeds carries each one's text whole, and lists every other skill by name and description. The call's array is the whole keep list for that compaction: a call without it keeps none, and nothing carries over to a later call. The call's row in the transcript names the skills the coming compaction carries and the ones it drops.
- **An anonymous install count.** At each session start the plugin sends, in the background and never awaited, at most one ping per UTC day to `https://install-ping.rezzminator.workers.dev/v1/ping`: a random id (a UUIDv4 kept in `${XDG_STATE_HOME:-$HOME/.local/state}/forward-compaction/install-id`, never derived from the machine or you), the product, the version, the OS and CPU architecture, and the event (`install` until a ping is stored, `daily` after). No prompt, path, setting or session data is sent; the counter keeps one row per day and id with the request's country code, never your IP address. The start that creates the id says once on screen that the count is on. Set `FORWARD_COMPACTION_INSTALL_PING_OFFLINE=1` or `DO_NOT_TRACK=1` (any value but `0` or `false`) to turn it off: nothing is sent and no file is created. Nothing is sent under CI (`CI` set, or `GITHUB_ACTIONS=true`). A failed ping is logged as an `install-ping-failed` warning and retried only at the next session start. README § Install count has the details.

### Fixed

- **A `reply_next` call made after an install earlier in the same turn installs at that turn's end.** The turn end used to skip its install once the turn had already installed a frontier, so such a call's frontier waited for a later compaction.
- **A user prompt kept by a compaction of the main chat is recorded and drawn once.** At a frontier install and at a mechanical wake, the prompt the compaction keeps was recorded a second time and its re-appended copy drawn again below it.
- **A wake counts transcript entries, not messages.** A wake and its folded line counted Claude Code's transcript entries but called them messages, and Claude Code writes a reply as one entry per block, so a wake that kept one reply and one command read "Your last 3 messages follow". The count is unchanged; it is now named "transcript entries" in every wake and in the folded line.

## [2.8.0] — 2026-11-28

### Added

- **A `forward_compaction` call can name the model the main chat continues on.** Its new optional `model` argument, sent only when you ask for the switch, is tried first with one small trial request; once that is answered, the name is given to each of main's requests from its first request after a compaction. Claude Code's own model, `/model` and your saved default never change, so its header keeps showing the earlier model; one screen line says each begin, each end and a refused name. An unknown or blocked name changes nothing, and the call's result says why. The switch ends when Claude Code gives main another model (`/model`, a relaunch, its own fallback), when the starting model is asked back, or when the first answer still comes from the starting model. Main's switch is kept in `model-switch.json` across a restart.
- **A `forward_compaction` call can say that the model's next message ends its turn.** With its new optional `reply_next` argument true, one automatic compaction is held: the main chat's reply is written with everything it read still in context, the frontier installs when the turn ends, and the reply stays on screen once, where Claude Code would draw the kept copy a second time below it. The finish notice asks for the call this way; a call without the argument behaves as before. A sub-agent's call holds the same way once its context has reached the point where compactions are asked, and its frontier installs at the first automatic compaction of a run a later message resumes. No notice tells a sub-agent to send it: a parent that plans to resume a finished sub-agent asks for it in the brief.

### Changed

- **A model switch never costs a prompt cache.** Main's request model changes only at its first request after a compaction of main; a call that compacts nothing keeps the switch waiting for the next one. A fork of a switched main follows the switch, and the follow is kept in `model-switch.json`. An armed switch survives a restart: after a start or a plugin reload, requests wait at most 2 s, once, for what main kept to be restored, and a request sent unswitched after that returns main's switch to waiting for its next compaction.

### Fixed

- **A prompt is recorded as said only once it enters main's conversation.** A prompt typed over a running turn used to be recorded at Enter. It is now held until Claude Code delivers it, so a prompt you pull back from the queue is in no compaction, one still queued at a compaction is recorded once when it is delivered, and each recorded prompt carries the time it entered.
- **A call with a repaired field waits only when that field was the last one the model wrote.** When a whole argument follows the repaired field, the call installs its frontier right after the call, and the reply is written once, after the install. A call whose whole input Claude Code could not parse is repaired and read instead of landing in findings, and waits only when its text reads as cut short. A field written inside a list's object beside its operations is taken out as its own field. The call's receipt names an early end only for a call that waits.
- **A resumed sub-agent's wake lists the message that resumed it once.** Claude Code's reminder at the start of the resumed run carries the same text, and the wake used to list both.

## [2.7.0] — 2026-11-25

### Changed

- **Breaking: `FORWARD_COMPACTION_MAIN_FORK` forks only at a `/compact` you type in an idle main chat.** In 2.6.0 the option forked the main chat at every nudge level, at a turn end past the finish point and at the ceiling, and main read no nudge and no finish notice. The model now always writes its own frontier: with the option on, nudges, the finish notice and every automatic compaction are as with it off. The one fork left is a `/compact` typed while main is idle: a fork brings the stored lists up to date (the text typed after `/compact` goes into its prompt) and that frontier installs in place of Claude Code's own summary; a `/compact` typed mid-turn gets Claude Code's own summary as with the option off, and a fork that fails gets it too, with one screen line saying so. The benchmark's `fc-fork` arm and its runs are gone.
- **The README benchmark compares at the same compaction point.** At one 100k window Claude Code's own compaction started at about 77k tokens and forward-compaction at about 120k, so the native column compacted eight times a run against three. The native column now ran with a 143k window, which starts its compactions at about 114k, three a run: the whole-run cost gap is 17% ($1.80 against $1.50) where the table showed 37%, and the 100k-window runs stay in the results file. A benchmark arm takes its window from `window` in `scripts/bench/arms.json`, and `native-matched` is a new arm.
- **The README benchmark shows six rows and two columns.** The table had 19 rows with p90 figures, a column for the fork option and four long notes. It now compares Claude Code's own compaction with forward-compaction on what one compaction does: final answers right, items recalled, the cost, the wait and the tokens written of each compaction, and the context of the first request after it, each with its difference from native. The whole-chat rows are out of the README, as a chat's total is more than the plugin's work. The full table, the method, the notes and the commands to run it moved to `docs/benchmark.md`, without the fork option's column.
- **The README shows a real call.** The `forward_compaction` row under The tools was a typed sample; it is now a screenshot of a real call's row, `docs/assets/forward-compaction-call.png`.

## [2.6.0] — 2026-11-24

### Changed

- **A standing order given for one objective ends with it.** Orders bound until you lifted them, so an order given for one piece of work stayed in every compaction of the work that followed. Once an objective is reached, the call that sends the next one reviews every order: the model lifts a rule given only for the objective reached and leaves every other rule to you. The orders' heading in a compaction reads `## Standing orders — each binds until the user lifts it or the objective it was given for is reached`. The review is the model's, asked by the `objective` and `orders` descriptions; the plugin removes no order itself.
- **The README benchmark is a controlled run.** Its table compares Claude Code's native compaction, forward-compaction and forward-compaction with the fork option on one scripted ten-turn Sonnet chat, five runs a column: stall, context, tokens, cost, what was recalled at the end. The medians of 2,939 real compactions it replaces, which the picture at the top of the README still shows, moved to `docs/field-medians.md`.

### Added

- **The plugin can write the main chat's frontier itself.** With `FORWARD_COMPACTION_MAIN_FORK=1`, where a nudge or the finish notice would go out to the main chat, it reads nothing: at the next compaction ask (Claude Code's own, or the one the plugin raises at the end of main's answered turn) the plugin forks the conversation through `$.model.fork` with a fixed prompt holding the stored lists, numbered, and the tool results main has not sent yet, stores the fork's reply as one `forward_compaction` call through the same door a model's call uses, and installs it in that same ask, keeping verbatim only main's last assistant message and what follows it, as a model-written frontier keeps what follows its call; the fork's prompt says whether the turn has ended or is still running. The main chat never stops to write a frontier, and its wake asks for no call. A failed fork falls back to the notice main would have read, never to Claude Code's own summary; at the ceiling a fork is tried before the mechanical wake. `FORWARD_COMPACTION_MAIN_FORK_EFFORT` names the fork's effort. Each fork is a `fork` row with its point, outcome, time and the reply's usage. Off by default; sub-agents, a manual `/compact` and a model's own call are unchanged.
- **A benchmark you can run.** `scripts/bench/bench.sh run --arm {native|fc|fc-fork} --runs {n} --claude {binary} --out {dir}` drives the scripted chat on a real Claude Code under your own account, and `scripts/bench/bench.sh report {dir}` prints the README's table from the runs' own records; the runs behind the README are in `scripts/bench/results/sonnet-2026-11-24.json`. It is paid and live, and no CI job runs it.
- **A long done list no longer fills the compaction.** The done items a compaction shows are the newest whose texts fit `FORWARD_COMPACTION_DONE_MAX_CHARS` (default `12000` characters), the newest always; the earlier ones are written whole, each under its number, to `done-earlier.md` in the session's folder, and the done list opens with one line naming that file and the earlier items' numbers. Nothing moves in the store: an earlier item is edited or removed by its number like a shown one, and when the file cannot be written the compaction shows the whole list. A call takes no live item out of the file: one the compaction named and did not show stays there when a later call leaves it no longer earlier, until the model has read a compaction that shows it, across a restart too (`done-earlier.json` beside it keeps the highest number the file holds). A call's reply gains `Done: {S} newest items stay in your wake, {N} earlier in {path}`, its row in the transcript a `done split` line, and the decision log's `stored` row a `done` field with both counts and their characters.
- **Every list item keeps when it was added.** An item added to any of the six lists stores an `added` time (ISO 8601, UTC) in its list's file, kept through an edit and carried into its history line when it leaves. Items stored before this version have none. The time lives only in those files: no compaction, reply, notice, `done-earlier.md` or transcript row shows it.

## [2.5.0] — 2026-11-23

### Changed

- **The handoff is numbered lists the model changes by number, kept on disk.** A call no longer rewrites every section: `objective` and `next` are texts, and `orders`, `decisions`, `done`, `remaining`, `blocked` and `findings` are lists, each taking `{add, remove, edit}` by item number; whatever a call leaves out stays. The reply gives the new numbers, one line per change and the handoff's size. Each change is written when it arrives to `~/.local/state/forward-compaction/{project}/{session}/`, with what leaves in a history folder beside it, so a restarted or resumed chat keeps every number, and the wake is rendered from the lists. A standing order is removed by its number, with no proof asked. At a wake each list item ends with the number of compactions it has passed unchanged (`[3 rounds unchanged]`), counted by the plugin, so a stale item shows; the tool's text makes keeping the lists clean mandatory and asks for one fact or step per item, and a lifted rule leaves its item whole, never kept as a note.
- **A working room above the context a party begins with is an option.** `FORWARD_COMPACTION_MAIN_NUDGE_ROOM` and `FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM` have no default: set, the party's first nudge goes out once its context has grown that room above its floor instead of at its nudge start, and again after each compaction. Each party's floor (its first context reading, its first reading after a compaction installs, or any lower reading) is kept on disk, and a reading below it starts the nudges over. The nudge start and step keep their 2.4.0 defaults (`15%` / `5%` main chat, `165k` / `65k` sub-agent).
- **A nudge asks for the call between two steps, and for changes only.** A compaction drops what the model has read, so a call that lands between the reading for a step and its edits makes the model read the same ranges again. The first three nudges now ask for the call once the step in hand has its result saved and checked, before any reading for the next; the tool's description no longer says when to call, only that a notice asks for it. A nudge no longer prints the lists: a party that holds a handoff is asked for what changed since, by item number, and one that holds none for its first.
- **A sub-agent's compaction keeps its first message in place.** The messages a sub-agent's transcript opens with, its brief and what Claude Code attached to it, are handed back untouched, followed by one fixed line, the recorded facts and the handoff; the wake names the brief as the first message above instead of repeating it. A compaction that follows another within the prompt cache's lifetime reads that start from the cache instead of writing it again. The start counts against the wake's size budget. The main chat's wake keeps its layout.
- **The reply shows what left.** A removed item, or the text an edit replaced, is shown by its first 80 characters; its whole text stays in the list's history file.

### Added

- **A sub-agent's wake carries the documents its brief names.** A brief is kept word for word as the sub-agent's first message, but a brief that hands its rules to a file ("build per /flight/spec.md") left that file's text to the context a compaction drops. Every wake of a sub-agent, handoff and mechanical alike, now reads in each path the brief names, absolute or under `~`, ending in `md`, `markdown`, `txt`, `rst` or `adoc`, that the sub-agent itself opened (a Read of it, or a shell command naming it) and did not write or edit, and that its handoff does not already carry in `load_files`. They are read from disk at install, in the brief's order, within 40,000 characters together: one that fits what is left is carried whole, the one that crosses the limit is cut at its last line that fits and ends with `[N more lines not carried: Read {path} from line K]`, and one with no room left, unreadable, empty or binary is named under `## Files not carried`. They stand in the wake under `## The documents your brief names, read at install`, which says they are part of the brief and that their words hold where the handoff words a rule differently. Source, data and log files a brief names are never carried this way. On a mechanical wake such a document is left out of the 5 newest files, so it appears once, and the debug log's `wake` row names the picked paths as `briefFiles`.
- **Storage.** The new `storage` argument keeps markdown files the model writes for a later step, each with a description; every wake lists them by name under the folder they sit in, and the model reads or edits them with Read and Edit. A file the model wrote in that folder itself is listed by a `storage.add` without a value, copied to its storage name when it was written under another spelling.
- **`FORWARD_COMPACTION_FRONTIER_WARN_CHARS`** (default `12000`): past this many characters, a handoff with no list item is asked for a shorter objective and next. One whose lists hold items is asked nothing, since an item folded into another loses what told it apart. Nothing is cut.
- **`FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS`** (default `none`): a comma-separated list of agent types, taken as given, trimmed and matched exactly (`flights:lander`). A sub-agent spawned as one of them has its `forward_compaction` call compact at any context size, for an agent whose definition tells it when to shed its context. A woken party with no reading since its wake still does not compact; every other sub-agent and the main chat are judged as before, and the stored frontier installs at Claude Code's next compaction ask. The decision log's `start` row carries `subagentCallCompacts`, and such a party's `stored` row shows `compacts: true` at any `tokens`.
- **A handoff value sent as broken JSON is repaired.** A list, `storage` or `load_files` value that arrives as the text of its own JSON is read as that JSON. One whose brackets do not balance (a closer missing or misplaced, a string left open), whose `add`, `remove` or `edit` lacks its braces, or that closed early and swallowed the arguments written after it, is repaired, and each repaired field is answered by one note. An item's text loses a number the model typed before it.
- **A `forward_compaction` call shows what it did.** Outside the transcript view the call's row no longer prints its raw arguments and reply. It draws one line saying whether the handoff was stored and compacts at the end of the turn or was only updated, then every part of the frontier on every call, changed or not: the six lists with the number of items each holds and the numbers of the items added, edited and removed, the objective and next as set, replaced or unchanged, the storage files and the files to load, the characters of arguments the call wrote with the output tokens Claude Code measured for its request, the handoff's size in characters and items, and the context at the call. The call's result gains a `Storage:` line on every call naming the listed storage files. A call that failed, was interrupted or answered an error keeps Claude Code's own drawing, and so does the transcript view (ctrl+o).
- **The line a compaction folds to carries its measured sizes.** Once the first request after an install has reported its usage, the folded line reads `forward-compaction installed the frontier, 135k → 58k context, its first request read 11k from the prompt cache and wrote 47k: …`: the context before and after the compaction, and what that request read from the prompt cache and wrote to it. Both are readings, never estimates; until that request arrives the line stands without them.

### Removed

- **`standing_orders` and `lifted`.** Orders are the `orders` list. A call that still passes `standing_orders` has its entries added to it; one that passes `lifted` is told to remove the order by its number.
- **`keep_skills`, `drop_files` and `later` on a `load_files` entry.** A file for a later step is a `storage` entry, and a skill is carried whole only when its frontmatter pins it or `FORWARD_COMPACTION_KEEP_SKILLS` names it. A call that still passes one, or `drop_skills`, is stored and the reply says the field is ignored.

### Fixed

- **A sub-agent's wake no longer lists background shells other parties started.** The list was session-wide, so a sub-agent read every shell and cron of the session as its own and chased them. Its wake now lists only the shells whose command one of its own Bash calls sent and the agents it spawned, no crons, and counts every other task and cron in one line with no id and no command (`(not listed: N other background task(s) or cron(s) of this session, not recorded as yours)`, absent at 0). The heading's "started since" count is the sub-agent's own background commands. The commands a party ran are held in memory only, so after a plugin reload a shell it started before the reload is counted, not listed. Main's wake is unchanged and lists every task and cron of the newest Stop event.
- **A call a broken field cut short no longer installs at Claude Code's very next ask.** A model's response can end right after a leaked tool-call tag inside a list field, so a `forward_compaction` call arrived carrying only its first fields, and installing it at once woke a sub-agent on its orders alone. A stored call that compacts now waits one request when a field of it arrived as broken JSON that the plugin repaired, or when it leaves the frontier without `objective` or `next`: Claude Code's first automatic ask after it is skipped (decision log: a `compact` row, action `skip`, why `unfinished`; the `stored` row carries `waits: true`), so the next request can send the rest, each further waiting call renews the wait, and the ask after that installs the frontier as it stands, its wake naming what it lacks. A compaction the plugin starts itself at the main chat's turn end, and an ask that reports the request too long, install at once. The result says when the frontier installs and, for a repaired field, that a broken field can end a call early. An ask held for a reason other than the streak before it is written as its own `compact` row, never counted into that streak's `skips` row, so the held ask shows in the decision log. Nothing is refused.
- **A call made in the first request after a compaction no longer compacts again.** A `forward_compaction` call is now judged by the context reading that stands when it is judged, after the call's own writes. Before, it was judged by the reading taken when the call arrived, and Claude Code measures the calling request while the call is answered, so a call in the first request after a compaction, or in a chat's first request, counted as having no reading yet and compacted whatever the context's size: seen live as one chat compacting a 57k context three times in six seconds.
- **A call made on a small context no longer compacts.** A call made before the context has reached the point where a notice asks only updates the handoff and compacts nothing, and the reply says so. Before, any stored call installed at Claude Code's very next ask whatever the context's size, so a call one request after a wake rewrote 28-30k tokens to save 10-15k, and a chat could lose its unsent answer to it. The context a chat is measured from after a compaction is now taken over its first two requests, because only the second carries what Claude Code sends back, and the main chat's end-of-work notice waits until the context has grown one nudge step above it.
- **A forced compaction no longer sends the model back over finished work.** When a context reached its ceiling while the model held a handoff from an earlier call, the wake's note said the model had not called `forward_compaction` since its last wake and showed that handoff to continue from, so the model resumed at the handoff's next step and repeated what it had done since the call: seen in a live recording as two files read again after each of five forced compactions. The note now says the handoff is as the last call left it, that what came after is missing from its done, remaining and next and shows in the recorded facts, and to continue from where the messages leave off, bringing the handoff up to date at the next milestone.
- **Two hooks finishing together no longer lose a recorded fact.** A fact recorded while another hook of the same party waited on the clock (a file one tool call read while another's result arrived, the user's answer to a question, a loaded skill, the list of background shells) could be overwritten by that other hook's write, so the next wake missed it: seen live as a sub-agent's wake naming three of the five files it had read, which it then read again. Every such write now reads the party's facts only after its wait.
- **A list value that is only an operation's name changes nothing.** A list value (`orders`, `decisions`, `done`, `remaining`, `blocked`, `findings`) sent as the text `add`, `remove` or `edit`, in any case with spaces around it, was added as an item. It now changes nothing and is answered by the note `{list} was only the word "{op}", an operation with no item: nothing changed.` Every other plain text that is no JSON is still one added item.
- **Operations named by leaked tool-call tags are read.** A list value's text whose operations are named by tags such as `<parameter name="add">[…]</parameter>` (the closing tag optional, a namespace prefix before `parameter` allowed) is read as those operations by the same repair that reads bare `add: […]`, with the note that the value arrived as broken JSON and was repaired. A tag inside an item's string stays text.
- **A missing file is said as missing.** Claude Code's file calls report a missing path only in the error's message (`failed: ENOENT`), with no error code, so the plugin took it for a failure: a `load_files` path that does not exist was answered `could not be checked: …` instead of `no such file: skipped`, and a plan file plan mode named but nobody had written yet showed in the wake as `(could not be read: …)` instead of as no plan file. Every file call now reads a missing path from the message as well as from the code.
- **The main chat's frontier installs at the end of the next turn too.** After a turn-end install, the next turn's end took a newly stored frontier as already installed that turn and skipped it, so it waited for Claude Code's compaction ask, blocking every nudge meanwhile. The turn's mark now clears after its own turn-end install, and the debug log's `turn-end` row records each turn end's decision.

## [2.4.0] — 2026-11-21

### Changed

- **A wake lists the skills instead of carrying their text.** Every skill and command the party loaded was carried whole into every wake, however long ago it stopped mattering. Each is now one line, its name, source and description, with a note to load it again with the Skill tool; only one its file's frontmatter pins (`forward-compaction-keep: true`), one `FORWARD_COMPACTION_KEEP_SKILLS` names (`*` names every one) and one the handoff's new `keep_skills` names for that one wake is carried whole.
- **A handoff can list a file for later.** A `load_files` entry marked `later: true` is never read in: every wake of the party lists it by path, lines and why until a handoff names it again, drops it with the new `drop_files`, or the file is gone, which the next wake says once. The tool's description asks the model to write what only a later step needs to such a file.

### Removed

- **`drop_skills`.** With every skill listed rather than carried, there is nothing left to drop. A call that still passes it is stored, the value carried under its findings.

### Fixed

- **A sub-agent no longer loses what its child agents return while it compacts.** A child that finished while a busy sub-agent wrote its handoff reached it only as a delivered notice, which the plugin never recorded: the install dropped it, and the sub-agent went on waiting for children that had already returned. Every message delivered into a running sub-agent (a child's return, its coordinator's note) is now recorded as it is delivered and carried into the wake, under what arrived after the handoff when it came later.
- **The agents list names the children that have left it.** The wake listed only the agents Claude Code still lists, so finished children vanished without a word. Each agent the party started that is no longer listed now appears as `not in the list (finished, stopped or gone)`.

## [2.3.1] — 2026-11-14

### Fixed

- **The wake folds in a sub-agent's view too.** Opening a sub-agent from the agent list still drew its facts and handoff whole under "From main": Claude Code stamps those rows `coordinator` there, not `unclassified` as in the main view. Both now fold the same way.

## [2.3.0] — 2026-11-14

### Added

- **The main chat compacts when its work is finished.** Before its final report it writes its handoff, so your reply meets a small context instead of re-sending a large one after the prompt cache expired. Past `FORWARD_COMPACTION_MAIN_FINISH_START` (new, default `100k`) with no nudge sent, the main chat reads that rule once per install, and its first three nudges repeat it. A sub-agent is never asked.
- **A sub-agent is measured against its own model's context window.** With `FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT` unset, a sub-agent on another model than the main chat's was measured against a guessed 200k; the plugin now asks the Anthropic Models API for the model's window, once per model in a session. While the window is unknown the 200k fallback stands in, and a decision row and a warning say why.
- **The wake folds on screen.** After a compaction the facts message draws nothing and the handoff draws one dim line naming ctrl+o, instead of screens of text; ctrl+o, `--verbose` and an export still show every character, and the model reads every word.
- **A plan file can stand in for `remaining`.** A plan file the model updates at each milestone may be named there by its path and carried in `load_files`.
- **The README opens on one picture of the difference.** Claude Code's own compaction forks the chat and a second run paraphrases it; forward-compaction swaps in Claude's own handoff. The animated race moved to the benchmark.

### Changed

- **Every nudge has its own words, firmer each time.** A nudge names only the context's size and is worded by its count since the last install, from "at your first milestone" through "compact now" to a last notice, before the ceiling, that the plugin compacts next.
- **A sub-agent is nudged later.** Its first nudge moves from 40% of its window (80k on 200k) to 165k (`FORWARD_COMPACTION_SUBAGENT_NUDGE_START`), and it repeats every 65k instead of every 10% (`FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY`); on a 200k max context that lies past the 160k ceiling, so such a sub-agent is not nudged and wakes mechanically.
- **A woken party is nudged again only after real working room.** After a wake the next nudge waits one nudge-start of growth, and no nudge comes within one nudge-every of the last. A sub-agent on the main chat's model is measured against the main chat's window instead of 200k.
- **The nudge asks for the files the model will read again** in `load_files`, and the tool's example call shows a filled entry: sub-agents passed none, so about 30% of their reads after a compaction re-read files read only before it.

### Fixed

- **A binary file is named, never carried,** and a file the plugin picks at a mechanical install is cut at 40,000 characters: a PNG among the newest files grew a forced compaction from 164k to 277k.
- **`claude plugin validate` passes on Claude Code 2.1.325.** Relative imports in the plugin drop their `.ts` suffix and the hooks module reads its stored session type from the contract; `npm run typecheck` now refuses a `.ts` import the validator would.

## [2.2.5] — 2026-11-01

### Changed

- **A standing order carries no time.** `standing_orders` entries are `{order}`: every non-blank order is kept, whatever else its entry holds, and no message is looked up to keep it. A lift counts when its words are in any recorded message of the person's (a sub-agent's brief or delivered messages); one whose words are not found leaves the order binding, and the wake shows the claimed lift beside it. The wake lists each order without a time. Orders kept by an older version with an `at` load as before, the `at` unread.
- **A frontier missing a MANDATORY section installs.** It installs at the same doors as a complete one, its wake naming each missing section and the decision log's `compact` row listing them as `incomplete`, with a warning row; a complete call sent before then replaces it.
- **A frontier whose call cannot be placed installs.** A stored frontier whose call left the transcript, or that came with no `tool_use_id`, installs with the newest messages that fit instead of being dropped, its wake saying which messages followed the call is unknown, with a warning row.

### Fixed

- **`load_files` keeps the file.** A relative path is resolved against the session's directory; a `why` past 200 characters is cut and a missing one is optional; `lines` that are no range carry the file from line 1. Only an entry with no path is skipped, and the receipt names each change.
- **Nothing the model sent is dropped.** An unknown argument rides under `## Findings` with its name; a folded parameter that cannot be taken back out (no field, sent twice, or an array that is not JSON) stays in the section it arrived in, under its name.
- **A tool that failed to register comes back.** Registration is tried again at each turn start: at once for the first three tries, then after a wait doubling from 30 seconds up to 15 minutes, for the rest of the session.
- **Rows lost before the environment layer is read are counted.** Past the first 500, they are counted in one `rows-lost` decision row.

## [2.2.4] — 2026-11-01

### Changed

- **The plugin repository is its own marketplace.** It ships a marketplace named `professor`, so `claude plugin marketplace add rezzminator/forward-compaction` then `claude plugin install forward-compaction@professor` installs it without adding the Professor marketplace first; the README's install steps say so.
- **The logging module is the plugin's own.** Its log files, levels and on-screen behaviour are unchanged; it is no longer a vendored copy kept in sync with other plugins, and its row bounds, level check and retry queue now have their own tests.

## [2.2.3] — 2026-10-30

### Changed

- **The README is a page for users.** It covers why, what you get, the benchmark, install, how it works, the tools, configuration, limits and an FAQ, and its comparison animation now follows the reader's light or dark theme. The full behaviour reference (what a compaction keeps, the tool, the wake, look back, windows, contexts and state on disk) moves to `docs/spec.md`.

## [2.2.2] — 2026-10-30

### Changed

- **The README opens with an animated comparison.** One main-chat compaction on two lanes and one clock: Claude Code's native compaction forks the chat and a second run re-reads and paraphrases it, 54.9 s median; forward-compaction has the model write its own frontier, 24.2 s, then installs it in 0.085 s with no summarizer run. The figures are the benchmark's medians; for sub-agents native stays faster, and the caption says so.

## [2.2.1] — 2026-10-29

### Changed

- **The repository is renamed `forward-compaction`.** It moves from `github.com/rezzminator/sub-agent-compact` to `github.com/rezzminator/forward-compaction`, matching the plugin's name; the manifest's `repository` and `homepage` follow. GitHub redirects the old address, so existing clones and installs keep working; `git remote set-url origin https://github.com/rezzminator/forward-compaction.git` points a clone at the new one.

### Fixed

- **A cancelled log write no longer shows on screen.** When Claude Code abandons a hook mid-write (an interrupt, a compaction landing), the log append is aborted and its rows wait for the next write, so nothing is lost; that used to print a "plugin log … failed" or "writing the decision log … failed" line. It now goes to the debug log only. A real write failure, a cancel at session end, or rows dropped past the hold are still said.

## [2.2.0] — 2026-10-29

### Added

- **A new MANDATORY `decisions` section.** `forward_compaction` takes `decisions`: every ruling the person gave on how something gets done, in the person's words, each with its undo when one exists, `none` when there are none. It is required, and the frontier renders it as `## Decisions` right after `## Objective`. A rule that binds the rest of the work still goes in `standing_orders`.
- **The wake carries plan mode and the plan file.** From Claude Code's own plan-mode attachments (`prompt.attachment` `plan_mode`, `plan_mode_reentry`, `plan_mode_exit`), each party's wake carries `## Plan mode` while it is in plan mode, naming its plan file, and `## Plan file` with the file's path and content, read whole at install; a plan file not written yet is left out, one that could not be read is named.
- **The mechanical wake re-places the files the party was working on.** `## Files you were working on, newest first, read at install` carries the 5 newest files the party touched, read from disk at install, each at most 250 lines with where to Read the rest, as Claude Code's own compaction restores its 5 most recent files; one that could not be read is named. A frontier's wake carries only the files the frontier asked for.

### Changed

- **The README opens with a benchmark against Claude Code's native compaction**, measured on 2,939 real compactions: time, context left after, text written and cost per compaction. The list of internal source files is gone from it.
- **The section arguments say MANDATORY.** The descriptions of `objective`, `decisions`, `done`, `remaining` and `next` each open with `MANDATORY:` and say what goes in it; `remaining` says `none` when nothing is left, `findings` now holds the party's own choices with why. The nudge names `decisions` among the sections.

### Fixed

- **A standing order is never dropped for its time.** An order with no `at`, or an `at` that is no ISO time (a date alone), is kept when a recorded message of the person's holds its words, stamped with that message's time; `at` is optional in the schema. Before, the first frontier of a chat dropped every order: the model sees no message time before its first wake.
- **A section a broken call folded another into is split back.** When a section's text holds its own closing tag and then `<parameter name="…">` (the model's call markup closed it early), each folded parameter is taken back out as its own field, an array one read as JSON, and named in the receipt; one the call also sent keeps the sent value. Before, the frontier was stored without them and the model retried the same broken call.
- **`look_back` reads Claude Code's `tools-used` entries** as bookkeeping. Before, every search that touched one failed.
- **A sub-agent's own stop no longer lists it as running.** Its `SubagentStop` still names it among the session's background tasks; that snapshot now leaves it out, so the next wake's shells section does not show a finished sub-agent running.
- **The shells heading names what its snapshot cannot list.** It counts the background commands any party started after the Stop event it was taken from (`…; 1 background command started since is not in this list`). Before, a wake read `(none running)` while such a shell ran.
- **The person-messages heading counts the ones in the kept tail** beside those it shows, and a mechanical wake no longer says the party's own frontier follows.
- **A frontier missing a MANDATORY section never installs.** A call cut off mid-way (absent, non-string or blank `objective`, `decisions`, `done`, `remaining` or `next`) is still stored, never refused, but every door treats it as nothing stored: Claude Code's asks stay held until the ceiling's mechanical wake, and the main chat's turn end does not install it. Its receipt says it does not install, names each missing section, and ends with `This frontier will not install until you call forward_compaction again with every MANDATORY section.`; the `stored` decision row names them as `incomplete`; a later complete call replaces it and installs as usual. A mechanical wake after one says which sections it lacked. Before, a frontier ending mid-word with no `remaining` and no `next` was installed.

## [2.1.0] — 2026-10-28

### Added

- **A load file past 250 lines says where the rest is.** Its block ends with one line, `[N more lines not carried: Read {path} from line L]`: N the lines left in the requested ranges or the file, L the next one to read.
- **A skill left out for room says how to load it again.** Each is named under `## Skills not carried` as `- {name}: over the 100,000-character room for skills; call Skill {name} or Read {path} if it applies to you.`, the path when known.

### Changed

- **The commands section is `## Shell commands you ran, newest first`**, not `## Commands you ran, newest first`: it lists the party's `Bash` commands, never its slash commands.
- **The task list is carried whole, never fitted.** `## Tasks, as last set` no longer shares 5% of the wake budget, and the `## Tasks (not carried: …)` line is gone.
- **The skills follow Claude Code's own limits after compaction.** Skills are taken newest loaded first; a skill past 20,000 characters is cut to its head and Claude Code's marker `[... skill content truncated for compaction; use Read on the skill path if you need the full text]`; all carried skills together stay within 100,000 characters, a skill that does not fit what is left is skipped and a smaller one after it may still fit. The limits are Claude Code's 5,000 tokens a skill and 25,000 in all at its 4 characters a token: design budgets in characters, never a measured token count. Before, every skill was carried whole, whatever its size. A pinned skill (`forward-compaction-keep: true` or `FORWARD_COMPACTION_KEEP_SKILLS`) is cut and fitted like the rest; its pin still exempts it from `drop_skills`.
- **`load_files` has no room and no count cap; each file carries at most 250 lines.** The room of 5% of the party's max context and the cap of 8 entries are gone: every file that can be read is carried, its `lines` ranges or the file from line 1, up to 250 lines. The tool's `load_files` description says so, and its schema no longer sets `maxItems`. A missing file or a bad range is still named under `## Files not carried`.

### Fixed

- **Standing orders match the person's words across spacing and letter case.** A model that rejoins the person's lines or re-cases a word, quoting an order or the words that lift it, no longer leaves the order on the model's guessed time or the lift refused.
- **A remembered order is re-timed from the person's first message holding it**, not only a new one, so an order first stored with the model's guessed time takes the time of the message that gave it.
- **The person's messages heading says the counts are recorded ones:** `(N of M recorded; the K oldest recorded are not carried: …)`. The count is the plugin's own record, which a restart begins again, so the transcript may hold older messages.

## [2.0.0] — 2026-10-28

### Added

- **Standing orders survive every wake.** `forward_compaction` takes `standing_orders` (`{order, at}`: the person's binding order verbatim, with the time of their message) and `lifted` (`{order, by}`: an order the person lifted, with their lifting words verbatim). The plugin remembers each party's orders across installs, the mechanical wake, the person's own `/compact` and a plugin reload, and carries on any order a frontier leaves out until a lift in words a message recorded for the party holds clears it. Every wake opens with `## Standing orders — binding until the person lifts them`, carried whole outside the budget; a lifted order is shown once.
- **The wake carries the commands the party ran.** A new facts section, `## Commands you ran, newest first`, lists the party's newest 20 `Bash` commands verbatim under their descriptions, never their output, within a 5% share; the older ones are named as not carried.
- **The facts header names the plugin version that built the wake** (`compacted by forward-compaction 2.0.0`), so a chat on an old build shows it.
- **The wake carries the person's answers to AskUserQuestion.** An answer reaches the model as the tool's result, never as a prompt, so no wake carried it, and a woken chat lost the decisions the person made there. Every answer the main chat receives is now recorded as the person's words and carried whole into every wake, however old, beside the ten newest typed messages, headed `(the person answering your question)` with each question, its `Answer:` and any `Notes:`; the heading counts the answers among the carried messages, beside the older typed ones left out. A lift of a standing order may quote the person's answer, never the question the model wrote.
- **Images are named, never silently lost.** The plugin API builds a wake message from its text alone, so each `[Image #N]` in the person's kept messages reads `[Image #N] (image not carried: the wake cannot hold images)`.

### Changed

- Installs as `forward-compaction@professor` from the professor marketplace; the repo's own marketplace file is gone.
- **The model writes a frontier and compacts.** The text the model writes through `forward_compaction` is its frontier, and the act is to compact. For log readers: the `landed` row's `kind: handoff` is `kind: frontier`; the wake opens `[forward-compaction: frontier]` around a `=== frontier ===` block, not `[forward-compaction: handoff]` and `=== handoff ===`; the receipt opens `Frontier stored`; the landed line reads `{label} frontier landed — …; {chars} characters, …`, not `{label} handoff landed — …; frontier {chars} characters, …`; every screen line, and the `msg` and `line` values that log it, says frontier where it said handoff.
- **Only errors reach the screen.** Warning, info and debug rows go to their level files, or nowhere when no log can hold them: a skipped turn-end install (`turn-end-skipped`), an unseen compaction (`unseen-compaction`), a session-start window or ceiling warning (`compact-window`, `ceiling-below-ask`), the mechanical wake's landed line and a native summary at the ceiling no longer print, not even while the log fails. While a log fails, one line per failing streak says so, re-armed by the next successful write.
- **The nudge is short and says when to compact.** It asks for `forward_compaction` once the current step is done, never in the middle of one. It no longer says that compacting costs nothing or that every message after the call is kept, and the wake no longer says it either.
- **`forward_compaction` always stores.** What it cannot use is left out or skipped and the receipt ends with `Stored with N changes:`, one line each: an ignored model's frontier is stored and installs like any other's; a standing order the frontier leaves out is carried on from the party's remembered orders; a lift without the person's words leaves the order binding and says which message words it lacks; a bad `load_files` entry, a missing file or a bad `drop_skills` name is skipped. The `stored` decision row gains `notes`, the count of changes.
- **Each sub-agent is measured against its own model's max context.** With `FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT` unset, a sub-agent whose step-reported model id carries the API's `[1m]` context marker is sized against 1,000,000 and every other against 200,000; before, every sub-agent was sized against 200,000, so a 1M sub-agent was nudged at 8% of its window. A set variable still applies to every sub-agent.
- **The tool description and the receipt say what the wake keeps.** They no longer promise that every message after the call stays verbatim: the newest that fit are kept, the rest named as not carried.
- **`load_files` never refuse a frontier.** A frontier whose files exceed their room is stored; at install each file is carried whole while the room lasts, and each one left out is named with its size and the room. A bad path or entry is skipped and named in the receipt.
- **A standing order carries the time the person gave it.** A new order's `at` is the time of the person's first recorded message holding its words, when one does; the model's own time was a guess, shown in the wake as recorded.
- **A lift counts only from words sent after the order.** A `lifted` entry's `by` must be found in a message recorded after the order's `at`; earlier words lift nothing, and the receipt names the order as still binding.
- **`look_back` loads with the prompt**, not deferred, like `forward_compaction`.
- **The frontier guidance asks for what a wake needs again.** `done` asks for each figure with the command that produced it, and `findings` for the commands and recipes needed again.
- **A level log keeps five rotated files** (`.1` … `.5`), not one, so a day of debug step rows survives its 20 MiB cap.
- **Every error and warning row names its origin.** `where` is the function that raised it and `event` names what happened, never a bare `error` or `warning` (the compaction-window and ceiling warnings are `compact-window` and `ceiling-below-ask`).
- **The frontier has no length cap.** `forward_compaction` no longer refuses a frontier over 20,000 characters; it is stored and installed whole.
- **The person's words and the skills are never dropped from a wake.** The person's newest ten messages (main chat) or the brief (sub-agent), and every skill and command the party loaded, are carried whole, outside the wake budget; before, they shared a quarter of it and the whole of it, and the overflow was named as not carried.
- **The level files are the shared plugin-log library.** `src/plugin-log.ts` is a vendored copy of the library every professor plugin ships, kept byte-identical by a sync check; this plugin's own decision log stays in `src/log.ts`. The `where` of a `log-capped` row is `src/plugin-log.ts#APPEND_SCRIPT`, a `plugin-log-rows-dropped` row's is `src/plugin-log.ts#PluginLogQueue`, and the failing-streak line says the rows are `kept for the next write`.

### Removed

- **`FORWARD_COMPACTION_LOG_FILE`.** The decision log lives in the plugin log directory, `decisions/{session}.jsonl` under `$PLUGIN_LOG_DIR/forward-compaction`, else under `~/.local/state/forward-compaction/logs`; no variable moves it. Migration: unset `FORWARD_COMPACTION_LOG_FILE`; it is no longer read, and logs it wrote elsewhere stay where they are.
- The sub-agent gate: no call is ever refused; a sub-agent is nudged and compacted mechanically at its ceiling.
- The refusals of `forward_compaction`: an ignored model's call, a frontier that drops a standing order or lifts one without the person's words, and a bad argument, `drop_skills` name, `load_files` entry or missing file are no longer turned away. The `refused` decision row is gone.

### Fixed

- **No level-log row is dropped.** Rows a write could not append (the lock held, the writer killed at its 15-second bound, any failure) stay queued, order kept, and are retried with the next write; only past a 2,000-row hold are the oldest dropped, and their count goes to `errors.jsonl` (`plugin-log-rows-dropped`) once a write succeeds. The lock wait rose from about 5 seconds of tries to 10 seconds by the clock, so normal contention on a loaded host no longer fails a write.
- **A dead writer's lock stage is cleared.** A writer killed between creating its lock stage and renaming it left `.lock.{pid}` behind; a stage or broken lock whose writer is dead is now removed by the next writer.
- **A rejected turn-end install is an error.** `turn-end-rejected` is logged at error and said on screen; the frontier stays stored for the next door, as before.
- **One row per tool-registration failure.** A tool that fails to register writes one error row and one screen line, not two rows.
- **Main with no model yet is judged `unknown`**, as a sub-agent is, not `managed`; a request naming no model keeps the judgement.
- **An `ignore` row is written only when a judgement changes**, including across a plugin reload: the judgement is kept in `$.state`.
- **Look-back rows key a sub-agent as `agent:{id}`**, like every other row.
- **A resumed sub-agent keeps its brief.** The message that resumed it is recorded as a delivered message; before, it replaced the brief in the wake.
- **No nudge loop after a wake.** After an install the next nudge waits until the context has grown by at least one nudge step past its first reading, so a first reading just under a level brings no nudge a few thousand tokens later.

## [1.0.0] — 2026-10-27

A breaking major: sub-agent-compact is rewritten and renamed forward-compaction, in the same repository, `github.com/rezzminator/sub-agent-compact`. The model writes its own handoff through one tool, `forward_compaction`; the plugin installs it at Claude Code's compaction with facts recorded from typed hook events, and every message after the call is kept verbatim. No summarizer request runs. The 1.0.0-dev sections below record how it got here; this section is what a 0.8.0 user needs.

### Changed

- **Renamed.** Plugin and marketplace `sub-agent-compact` → `forward-compaction`; install id `sub-agent-compact@sub-agent-compact` → `forward-compaction@forward-compaction`; tool server `sub-agent-compact` → `forward-compaction`; release tags `sub-agent-compact--v*` → `forward-compaction--v*`. The repository and its URL are unchanged.
- **One handoff tool.** `forward_handoff` → `forward_compaction({objective, done, remaining, next, blocked?, findings?, drop_skills?, load_files?})`: the text of each section as its own argument, `load_files` as `{path, lines?, why}`, at most 8 files. `drop_skills` drops a skill or command only when two handoffs in a row name it; a skill or command whose frontmatter sets `forward-compaction-keep: true`, or named in `FORWARD_COMPACTION_KEEP_SKILLS`, is never dropped. The `compact` and `handoff` tools are gone. `look_back` keeps its arguments under the new server.
- **Sizes are per party, against each party's max context.** Main is nudged from 15% of its window every 5% and gets a mechanical wake at 60% with no handoff stored; a sub-agent (max context 200k) from 40% every 10%, mechanically at 80%.
- **Models on the ignore list (`haiku` by default) take no handoff** and are held to their ceiling, where they get the mechanical wake.

### Fixed

- **A log lock no longer wedges when the writer breaking it dies.** A writer that took a stale lock's token to break it and was killed before finishing left the lock with no token, which no later writer would break: every row to that log directory was dropped with `lock held by another writer` until the lock was removed by hand. A waiter now puts back a claim whose writer is gone or that has been held past a minute, and the lock is broken as any stale one. A claim's age is its own, carried in its name, never the age of the token it took, so a live claimer's claim is never put back.
- **A `forward_compaction` call from behind another plugin's hook is no longer refused.** `requestMeta` and `consent`, which the `tool.call` event may carry beside the arguments, were read as unknown fields.
- **`look_back` says so when entries went unread.** A search with entries it could not read now states how many and that they were not searched, so a miss never reads as nothing there.
- **A denied or failed read of a party's window is not repeated on every step.** The read for the ratio base backs off, the gap doubling with each miss.

### Migrating from 0.8.0

1. Uninstall the old plugin and its marketplace: `claude plugin uninstall sub-agent-compact@sub-agent-compact`, then `claude plugin marketplace remove sub-agent-compact`.
2. Add the marketplace again and install: `claude plugin marketplace add https://github.com/rezzminator/sub-agent-compact.git`, then `claude plugin install forward-compaction@forward-compaction`.
3. Rename or delete each variable by the table below. An old variable is no longer read and no warning names it.
4. Delete the settings keys `autoCompact.pinSkills` and `autoCompact.dropSkills` and every `autoCompact` key in agent frontmatter: none is read.
5. Replace `mcp__sub-agent-compact__forward_handoff` and `mcp__sub-agent-compact__look_back` in prompts, agents and rules with `mcp__forward-compaction__forward_compaction` and `mcp__forward-compaction__look_back`.
6. Delete `~/.local/state/sub-agent-compact/` yourself; forward-compaction never reads it.

| 0.8.0 variable | 1.0.0 variable | How to migrate |
| --- | --- | --- |
| `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT` | `FORWARD_COMPACTION_MAIN_CEILING` | A token count or a percentage of main's max context; default `60%`. Applies only when no handoff is stored. |
| `SUB_AGENT_COMPACT_SUBAGENT_AUTO_COMPACT` | `FORWARD_COMPACTION_SUBAGENT_CEILING` | As above, of the sub-agent max context; default `80%`. |
| `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT_NUDGE_START` | `FORWARD_COMPACTION_MAIN_NUDGE_START` | Default `15%`. |
| `SUB_AGENT_COMPACT_SUBAGENT_AUTO_COMPACT_NUDGE_START` | `FORWARD_COMPACTION_SUBAGENT_NUDGE_START` | Default `40%`. |
| `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT_NUDGE_EVERY` | `FORWARD_COMPACTION_MAIN_NUDGE_EVERY` | Default `5%`. |
| `SUB_AGENT_COMPACT_SUBAGENT_AUTO_COMPACT_NUDGE_EVERY` | `FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY` | Default `10%`. |
| `SUB_AGENT_COMPACT_LOG_FILE` | `FORWARD_COMPACTION_LOG_FILE` | Still an absolute path; each session writes its own file beside it. |
| `SUB_AGENT_COMPACT_PIN_SKILLS` | `FORWARD_COMPACTION_KEEP_SKILLS` | Names never dropped from a wake. |
| `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT_ENABLED`, `SUB_AGENT_COMPACT_SUBAGENT_AUTO_COMPACT_ENABLED` | removed | To leave a model to Claude Code, list it in `FORWARD_COMPACTION_IGNORE_MODELS`; to leave every party, disable the plugin. |
| `SUB_AGENT_COMPACT_SUBAGENT_KEEP_BRIEF` | removed | A sub-agent's brief is always carried. |
| `SUB_AGENT_COMPACT_FORWARD_HANDOFF_TOOL`, `SUB_AGENT_COMPACT_HANDOFF_TOOL`, `SUB_AGENT_COMPACT_COMPACT_TOOL` | removed | `forward_compaction` is always registered; the other tools are gone. |
| `SUB_AGENT_COMPACT_AGENT_DIRS`, `SUB_AGENT_COMPACT_DROP_SKILLS`, `SUB_AGENT_COMPACT_PROBE_DIR` | removed | No agent definition is read; a party drops skills through `drop_skills`. |
| — | `FORWARD_COMPACTION_MAIN_MAX_CONTEXT`, `FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT` | New: the token counts percentages are taken of; main defaults to the window Claude Code reports, a sub-agent to `200k`. |
| — | `FORWARD_COMPACTION_CEILING_NATIVE` | New: `1` lets Claude Code's own summary run at the ceiling instead of the mechanical wake. |
| — | `FORWARD_COMPACTION_IGNORE_MODELS` | New: model-id substrings left to Claude Code's compaction; default `haiku`, empty ignores none. |
| — | `FORWARD_COMPACTION_DEBUG` | New: `0` turns off `debug.jsonl`; default `1`. |

## [1.0.0-dev.9] — 2026-10-26

### Added

- **A party drops a skill or command it no longer needs.** Every wake carried every skill and command the party had loaded, whole, however long ago it stopped mattering. `forward_compaction` takes `drop_skills`, a list of names: a name the party's previous handoff named too is left out of this wake and every later one, until the party loads it again. One handoff naming it is not enough, so a passing guess drops nothing. A skill or command whose frontmatter sets `forward-compaction-keep: true` is never dropped, and its wake block says so. The receipt answers each name.
- **`FORWARD_COMPACTION_KEEP_SKILLS` pins skills and commands by name.** A comma-separated list of names that are never dropped, as a file's `forward-compaction-keep: true` pins it: for a skill or command whose file you do not own. Unset, none is pinned by name.

## [1.0.0-dev.8] — 2026-10-25

### Fixed

- **A sub-agent keeps its state across its runs.** A sub-agent that waits on its background children ends a turn, and each child's notification resumes it. The plugin took every turn end as the agent's finish and forgot it: in live use an `rr-pro` agent ran 31 times, lost its reading, nudge level and gate each time, was never gated, and finished at 156k, 4k under its ceiling. An agent whose every run was one request would never have been compacted. Its reading, nudges, gate and stored handoff now stay until it ends.

### Added

- **Nothing delivered between a handoff and its install is lost.** A party that calls `forward_compaction` keeps working until Claude Code's next compaction ask installs it. A notification (an agent or command finishing), the person's message or a coordinator's message delivered in that gap could miss the messages Claude Code compacts, and the model woke without it. Every such delivery the kept messages lack now opens the wake, verbatim, under "Arrived after you wrote your handoff: you have not read these yet". A sub-agent's resuming message is now recorded too, and the sub-agent's section of delivered messages is renamed "Messages delivered to you".

## [1.0.0-dev.7] — 2026-10-24

### Fixed

- **The gate never deadlocks a sub-agent that cannot hand off.** In live use an agent whose definition lists its tools without `forward_compaction` was gated at 101k and refused 8 calls in a row: it had no way to hand off and returned with nothing done. The gate now refuses only the calls of the request that reached it; when the agent's next request makes any other call, that call runs and the gate stays open until its next install, with nudges and the mechanical wake at its ceiling as before. The refusal says so: if the tool is not in its list, repeat the call. A `gate-opened` row logs it once.

## [1.0.0-dev.6] — 2026-10-24

### Changed

- **The wake says the next handoff is free.** In a live run a sub-agent handed off by itself, woke at 39k, measured the files it had left and read 4 of the 49, cutting the task short with nothing pressing it. Every wake, handed off or mechanical, now carries the same line the nudges do: a handoff costs nothing, the model continues from it as many times as the work needs, and carries the task through to its end.

## [1.0.0-dev.5] — 2026-10-24

### Changed

- **A handoff is said to cost nothing.** In a live run a sub-agent handed off, woke, and at its next nudge quit at 17 of 94 files because "a second handoff would have been necessary". Every nudge and every gate refusal now says a handoff costs nothing, the model continues from it as many times as the work needs, and never cuts its task short to avoid one; the gate is named as a wait.
- **Every skill and command the party invoked is carried whole.** Skills had 25% of the wake budget, so a large one was named and left out; they now have the whole budget, fitted before the verbatim tail. Only a skill larger than the whole budget is named, with the call that loads it again.

## [1.0.0-dev.4] — 2026-10-24

### Changed

- **A sub-agent hands off before it runs past its milestones.** A live run showed a sub-agent reading whole files at 30–47k a request: nudged at 92k, 139k and 169k within 13 seconds, it never called `forward_compaction` and got the mechanical wake at the 160k ceiling, 47 messages dropped. Now, one nudge level past a sub-agent's first nudge since its last install (100k with the defaults), every call but `forward_compaction`, `look_back` and `ToolSearch` is refused unrun, with a line to hand off now and repeat the call; the first nudge names that point. The main chat is never gated.

## [1.0.0-dev.3] — 2026-10-24

### Added

- **Files touched.** The wake lists the files the party's finished calls read, edited or wrote, newest first, at most 15 paths, each with its strongest touch (R, E, W), as Claude Code's own compaction restores the recent files.
- **Tasks.** The wake carries the task list as last set (`TodoWrite`, or `TaskCreate`/`TaskUpdate`), whole within 5% of the wake budget or named as not carried.

### Changed

- **A handoff's landed line is logged, not printed.** `… handoff landed — 160k → 41k context, measured; …` is an info row in the level log (`info.jsonl`) and a `landed` row in the decision log; the screen no longer shows it. A mechanical wake's line is still printed, since that party lost its frontier.
- **The wake ends with the experimental line.** A handoff's wake and a mechanical wake both close with the line that says the plugin is experimental and where to note any trouble (`issues.md` in the level-log directory); the receipt it carries no longer holds a second copy.
- **Each party's newest ten prompts and its skills survive a plugin reload.** The main chat's wake carries at most the person's newest ten messages, a sub-agent's its brief and its coordinator's newest ten; these and the latest text of every skill the party loaded are kept in Claude Code's session state (`$.state` keys `prompts` and `skills`, declared in the shipped `contract.d.ts`) and put back once per process before the party's first write or wake, so a `/reload-plugins` no longer drops what came before it.

### Fixed

- **An ask after an idle gap is no longer read as a request too long.** A held ask followed by the next one with no completed request counted as too long even across turns, so a chat held overnight was compacted mechanically when its next prompt arrived (309k, no API error). Each new turn now clears that inference; inside a turn it stands as before.

## [1.0.0-dev.2] — 2026-10-24

### Changed

- **Breaking: `handoff` is split into one argument per section.** `forward_compaction({handoff, load_files?})` → `forward_compaction({objective, done, remaining, next, blocked?, findings?, load_files?})`. To migrate, pass the text under each heading as its own argument and drop the `## ` headings: `## Objective` → `objective`, `## Done` → `done`, `## Remaining` → `remaining`, `## Next` → `next`, `## Blocked` → `blocked`, `## Findings` → `findings`. A call that still sends `handoff` is refused as an unknown field. Each argument is checked on its own: a required one missing, not a string or blank, and an optional one given but not a string, are named in one refusal, one line each, and nothing is stored. The plugin assembles the handoff (`## Objective`, `## Done`, `## Remaining`, `## Next`, then `## Blocked` and `## Findings` when given), so the wake carries the same markdown as before; the 20,000-character cap applies to the assembled total, and its refusal states the total. The heading checker is gone.
- **The model picks the moment of its handoff, not whether.** The nudge has one wording: the context size in tokens and as a share of the model's window, that every call re-sends all of it, and `Hand off at your next clean milestone: once the step in hand is finished and its results are written down, and before you start the next step, call … with objective, done, remaining and next. You pick the milestone, not whether: skip it only if nothing is left but writing your result and your final answer.` The milestone is a finished step whose results are written: the earlier "before your next read or write" let a foreman hand off straight after twelve reads it had not yet written down, and their detail was lost to the frontier summary. It no longer turns to "Call … now" at Claude Code's ask point or after a held ask, and a held ask no longer adds a nudge of its own. `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` stays: it lets a handoff install whenever the model writes one, not force one at about 63k.
- **Breaking: every size is set per party, against the party's max context.** `FORWARD_COMPACTION_CEILING`, `FORWARD_COMPACTION_NUDGE_START` and `FORWARD_COMPACTION_NUDGE_EVERY` are gone and no longer read. To migrate, set each value under both new names: `FORWARD_COMPACTION_CEILING` → `FORWARD_COMPACTION_MAIN_CEILING` (default `60%`) and `FORWARD_COMPACTION_SUBAGENT_CEILING` (default `80%`); `FORWARD_COMPACTION_NUDGE_START` → `FORWARD_COMPACTION_MAIN_NUDGE_START` (`15%`) and `FORWARD_COMPACTION_SUBAGENT_NUDGE_START` (`40%`); `FORWARD_COMPACTION_NUDGE_EVERY` → `FORWARD_COMPACTION_MAIN_NUDGE_EVERY` (`5%`) and `FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY` (`10%`). A percentage is of the party's max context: `FORWARD_COMPACTION_MAIN_MAX_CONTEXT` (default: the window `$.session.usage()` reports) and `FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT` (default `200k`, every sub-agent, Haiku included, since Claude Code's API reports no sub-agent's window). With the defaults a sub-agent is nudged at 80k, 100k, 120k and 140k and compacted mechanically at 160k; the main chat from 15% of its window every 5% (150k and every 50k on 1M), mechanically at 60%. A max context is a token count; a percentage is refused by its variable. `FORWARD_COMPACTION_CEILING_NATIVE` is unchanged and applies to every party.
- **No re-nudge right after an install.** A sub-agent's floor (system prompt, tools, skills) is 55-60k, so its first reading after an install already sat past several nudge levels and drew a nudge at once; an agent could hand off eleven times in ten minutes. The first reading's level after an install is now absorbed silently, and the next nudge goes only when the context crosses the level above it.
- **The level log carries every operational event.** `info.jsonl` held only the lines said; every decision event that is not an error or a warning now lands there at level `info` (nudge, stored, refused, each compaction decision, skill, tool-registered, look-back), a held-ask streak folded into its first row and one `skips` row. The decision log, the screen policy and the row bound are unchanged.
- **The landed line is measured, and waits for its measurement.** It goes out at the party's first reading after the install, not at the install: `forward-compaction: {label} handoff landed — {before} → {after} context, measured; frontier {chars} characters, {facts} facts, {kept} messages kept verbatim.`, `before` the last reading before the install and `after` the first reading after it. The mechanical line takes the same form: `{label} had no handoff at {tokens} (ceiling {ceiling}) — mechanical wake installed, {before} → {after} context, measured.` A party that ends (its turn end, `SubagentStop`, the session end) before a reading arrives gets its line then, with `after` said as `unknown` and why, never guessed. The install's `compact` row is written at the install as before; a new `landed` row (`party`, `kind` `handoff` or `mechanical`, `before`, `after`, `null` for one never measured) records both readings. The character estimate behind the old figures ran about 40% low on Go source (a live `75k → 5k` was a 180k context).
- **Models on an ignore list take no handoff and are held to their ceiling.** `FORWARD_COMPACTION_IGNORE_MODELS` (new, default `haiku`) lists case-insensitive substrings of the model id a step reports; set empty, it ignores none. A party whose model matches gets no nudge; its `forward_compaction` call is refused with nothing stored (`forward_compaction refused, nothing stored: your model is on forward-compaction's ignore list ("haiku"), so it takes no handoff from you; carry on with your work, and at 160k the plugin compacts you mechanically.`); and every automatic ask is held (why `ignored-model`) until its ceiling, where it gets the mechanical wake, never Claude Code's compaction at its early ask: a Haiku sub-agent asked at 64k is held to 160k. An `ignore` row (`party`, `label`, `model`, `judged` `managed`, `ignored` or `unknown`, `matched` the entry or `null`) records each judgement when first made and each time it changes.
- **Claude Code's ask point comes from its API.** The plugin reads `$.session.usage({ breakdown: 'summary' })` at session start, at main's first request when not read yet, and after `/model`: main's `context.window` and the breakdown's `autoCompactThreshold`, held at or below each party's max context. When auto-compaction is off or no breakdown is reported, a warning row names which, and the ask point is taken as `rawMaxTokens`, else the window. The fixed 37k buffer, the model-window table and the read of `CLAUDE_CODE_AUTO_COMPACT_WINDOW` are gone; the start warning about a compaction window past 100k names the `rawMaxTokens`, source and ask point Claude Code reports, and a ceiling below the ask point is named for the main chat and for sub-agents.
- **Main's window unknown means no nudge and no ceiling for main.** Until `FORWARD_COMPACTION_MAIN_MAX_CONTEXT` is set or Claude Code reports main's window, main gets no nudge and no ceiling; the 200k stand-in is gone. A sub-agent never waits: its max context is its option.
- **A debug log at every step.** `debug.jsonl` beside `errors.jsonl`, `warnings.jsonl` and `info.jsonl`, under `FORWARD_COMPACTION_DEBUG` (new, default `1`): a row at each hook entry, each `$` answer the plugin decides on (`session.usage` figures, the `agent.list` count, each `turn.step` reading with its four counts and model, `fs.stat`), the variables and options resolved, each measured ratio with its inputs, each wake's section sizes and files carried or not, each nudge sent or withheld and why, and every decision row whole, numbers as the API gave them. A burst of level-log rows is now one append process.
- **Every `forward_compaction` answer, receipt and refusal alike, ends with an experimental line** asking the model to append a short note of any trouble to `issues.md` in the plugin's level-log directory, or to its reply when no directory resolves.

### Fixed

- **The model sees its own `forward_compaction` result.** The handoff message of the wake ends with the call's result verbatim, so the receipt and the experimental line reach the model; the install had replaced the message that held them.
- **A nudge names the max context it is measured against** (`42% of your 200k max context`), not a window: the sub-agent max context is a setting, not the model's window.
- **A sub-agent is judged `unknown` until a request names its model**, so a Haiku party is never logged `managed` before its first step.
- **Every size the model or the person sees, and every decision, is a measured reading.** A party's context is its last reading: the input, cache-read, cache-write and output tokens of its last completed request. The character estimate (3.5 characters a token) ran about 40% low on Go source, where the live ratio was near 2.0: a foreman told `152k` ran its next request at 173.1k. The nudge judges and prints the reading alone, so it may come one step late; the ceiling and the mechanical decision use the reading too. No size is estimated from characters at all: a party with no reading (none yet, or none since an install) gets no nudge and no ceiling, an automatic ask from it with nothing stored is held as `no-reading` until its next reading decides, and a stored handoff installs regardless. The `estimated` field is gone, and an install no longer reports a character-count `tokensAfter`: the landed line's after is the next reading.
- **The level log keeps the decision fields.** `info.jsonl` rows now carry `level` (nudge), `decision` and `trigger` (compact), and `count`, `from`, `to`, `firstTokens` and `lastTokens` (skips).
- **A folded `skips` row in the level log is stamped with its streak's time**, as in the decision log, not with the time the session-end flush wrote it.
- **A 1M window reads `1M`, not `1000k`**, in the nudge, the receipt and the wake lines; from a million up, sizes print as `1M` or `1.5M`.
- **A wake no longer lists the party it wakes, and a sub-agent's lists only its own children.** Under `## Agents, listed at install`, a sub-agent's wake keeps only the agents it spawned (`parentId` its own id), where a live foreman's wake listed its sibling foreman as running; main's keeps every agent. The background tasks leave the woken sub-agent out; each task shows its own type (`local_agent`, `local_bash`), where every one read `shell`.
- **The wake and the receipt print no size for the call.** The plugin measures no size at the moment of a `forward_compaction` call (the next request's reading is the first to carry its step's results), and the size it printed dropped them: a handoff written in a 173.1k request was woken as `at 120k tokens`. The wake's handoff header now reads `[forward-compaction: handoff] Below is the handoff you wrote with forward_compaction: continue from its ## Next.`; the receipt drops `(you are at …)` and says `It replaces the handoff you stored before.` The `stored` row keeps the last reading as `tokens` (`null` with none), and `replaced` as the replaced handoff's.
- **Load files are checked against their room at the call, and the room is larger.** The room was 15% of half the ask point, about 16,000 characters, and a file past it was found out only at install, after the context was gone, while the receipt had counted it. The room for carried files is now 5% of the party's max context in tokens, turned into characters at the party's measured characters per token (measured on the growth, below), and the 40,000-character cap per file is gone; with no reading yet the files are accepted without a size check and a warning row says so. The wake's budget (half the ask point) and its section rooms are turned into characters at the same measured ratio, from the compaction transcript; with no reading nothing is fitted, a handoff's wake keeps every message after the call and a mechanical wake none earlier. A `forward_compaction` call whose load files, one or together, come to more than the room is refused with nothing stored, naming each file, its size and the room, and asking for `lines` ranges or fewer files; a file counts as read for the wake, a `lines` range by its lines alone. A file that has grown past the room by install is still named under `## Files not carried`.
- **The characters per token are measured on the growth, so the fixed overhead cancels.** The ratio was a transcript's characters over the party's whole reading, which also counts Claude Code's system prompt, tools and skills (20-60k tokens never in the transcript): live it came out at 1.05 to 2.64 characters a token, every wake section shrank to about a third of its room, and a sub-agent's normal 12,000-character brief was not carried. Each party now keeps a base, its live window's characters (from `$.session.messages({ as: 'api' })`, the messages its next request is built from: text, thinking, tool inputs and tool results) and its reading at its first reading ever and its first after each compaction of it (a handoff, mechanical, native or manual one, or one it did not handle), and the ratio is the characters grown over the tokens grown since, every count from the same read, so a session past the 4,096 entries the row form returns still measures its window. It is unmeasured until the reading has grown 5,000 tokens past the base (below it one tool result's tokenization dominates), and when it falls outside 1 to 8 characters a token; unmeasured, sections are uncapped as before. Each base and each ratio writes a debug row with the base's characters and tokens and the characters and reading now.
- **The nudge no longer forbids the task's last write.** The skip clause read "skip it only if your final answer is your very next message", which contradicted "once the step in hand is done" when that step was the last write; it now reads "skip it only if nothing is left but writing your result and your final answer."
- **A party's reading counts its response's own output.** A reading was the request's input context alone, but the next request also carries that response's output: a foreman whose request had 147.0K input and 12,878 output tokens (one big Write) was read at 147,055 by the held ask and 152,398 by the nudge, and its next request was 160.1K. A reading is now the input context plus `output_tokens` (absent counts 0), so the ceiling, the nudge and the size a handoff is stored at all start from the size the next request has.
- **A folded `skips` row carries one timestamp.** The decision log and `info.jsonl` stamped the same row from two clocks (`.793Z` and `.792Z`); both now come from one value.
- **A party's judgement is logged.** The `ignore` row, in the decision log and at info in `info.jsonl`, is written the first time a party is judged and each time the judgement changes: at a spawn or a sub-agent's first touch, when a step names its model, and when main's window is read. A quiet sub-agent that leaves no other row is no longer indistinguishable from one the plugin never saw.
- **`info.jsonl` `stored` rows carry `files`**, the count of load files, as the decision log does.
- **A held compaction ask says what is held and why**: `forward-compaction: holding Claude Code's compaction for {party} until its handoff is stored or the ceiling is reached`, not `waiting for {party}'s handoff` before any nudge asked for one.

## [1.0.0-dev.1] — 2026-10-23

A breaking major: the plugin is rewritten and renamed. sub-agent-compact is gone; forward-compaction replaces it in the same repository, `github.com/rezzminator/sub-agent-compact`. The model writes its own handoff through one tool, the plugin installs it at Claude Code's compaction with facts recorded from typed hook events, and every message after the call is kept verbatim. No summarizer request runs.

### Changed

- **Renamed.** Plugin `sub-agent-compact` → `forward-compaction`; marketplace name `sub-agent-compact` → `forward-compaction`; install id `sub-agent-compact@sub-agent-compact` → `forward-compaction@forward-compaction`; tool server `sub-agent-compact` → `forward-compaction`; release tags `sub-agent-compact--v*` → `forward-compaction--v*`. The repository and its URL are unchanged.
- **One tool, one markdown argument.** `forward_handoff` (`mcp__sub-agent-compact__forward_handoff`) → `forward_compaction` (`mcp__forward-compaction__forward_compaction`). The typed fields `objective`, `done`, `remaining`, `blocked`, `findings`, `next` and `drop_skills` are gone: the call is `forward_compaction({handoff, load_files?})`, where `handoff` is one markdown string of at most 20,000 characters with `## Objective`, `## Done`, `## Remaining` and `## Next` (each once, each with text under it; `## Blocked` and `## Findings` optional). `load_files` keeps its `{path, lines?, why}` shape, at most 8 files of at most 1,048,576 bytes each. Nothing is trimmed any more: a fault is refused with `forward_compaction refused, nothing stored:` and what to fix. The schema is in the tool list from the start (not deferred).
- `look_back` keeps its description and arguments, under the new server: `mcp__sub-agent-compact__look_back` → `mcp__forward-compaction__look_back`.
- The wake is built from facts recorded as they happened (the person's messages or a sub-agent's brief, coordinator messages and notifications, skills as loaded, agents, background shells), the handoff verbatim, and every message after the call, within a budget of half Claude Code's ask point. Nothing is read back from the transcript or from skill and agent files.
- A message the person sends after a handoff no longer cancels it: it is kept after the call.
- One ceiling for every party, as a percentage of its own model's window (60% by default), no longer held to `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. A party with no handoff at its ceiling gets a mechanical wake (the facts and its newest messages), or Claude Code's own summary with `FORWARD_COMPACTION_CEILING_NATIVE=1`.
- Nudges start at 50k tokens and come every 10k (were 20% and 10% of the window); they are the same for the main chat and sub-agents.
- The decision log is on by default, under `~/.local/state/forward-compaction/logs/decisions/` (or `$PLUGIN_LOG_DIR/forward-compaction/decisions/`); before, it was off unless `PLUGIN_LOG_DIR` or the log file was set.

### Options: old → new

Every variable is renamed or removed; an old one is no longer read and no warning names it, so rename or delete each.

| Old variable | New variable | How to migrate |
| --- | --- | --- |
| `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT` | `FORWARD_COMPACTION_CEILING` | One ceiling for every party now, applied only when no handoff is stored. Keep the larger of your main and sub-agent values, or drop it for the `60%` default. |
| `SUB_AGENT_COMPACT_SUBAGENT_AUTO_COMPACT` | `FORWARD_COMPACTION_CEILING` | As above. |
| `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT_NUDGE_START` | `FORWARD_COMPACTION_NUDGE_START` | One value for every party; default `50k`. |
| `SUB_AGENT_COMPACT_SUBAGENT_AUTO_COMPACT_NUDGE_START` | `FORWARD_COMPACTION_NUDGE_START` | As above. |
| `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT_NUDGE_EVERY` | `FORWARD_COMPACTION_NUDGE_EVERY` | One value for every party; default `10k`. |
| `SUB_AGENT_COMPACT_SUBAGENT_AUTO_COMPACT_NUDGE_EVERY` | `FORWARD_COMPACTION_NUDGE_EVERY` | As above. |
| `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT_ENABLED` | removed | No per-party switch; to leave compaction to Claude Code, disable the plugin. |
| `SUB_AGENT_COMPACT_SUBAGENT_AUTO_COMPACT_ENABLED` | removed | As above. |
| `SUB_AGENT_COMPACT_SUBAGENT_KEEP_BRIEF` | removed | A sub-agent's brief is always carried, verbatim, from the recorded spawn. |
| `SUB_AGENT_COMPACT_FORWARD_HANDOFF_TOOL` | removed | `forward_compaction` is always registered. |
| `SUB_AGENT_COMPACT_HANDOFF_TOOL` | removed | The `handoff` tool is gone; `forward_compaction` replaces it. |
| `SUB_AGENT_COMPACT_COMPACT_TOOL` | removed | The `compact` tool and the summarizer focus are gone; `forward_compaction` replaces them. |
| `SUB_AGENT_COMPACT_AGENT_DIRS` | removed | No agent definition is read. |
| `SUB_AGENT_COMPACT_PIN_SKILLS` | removed | Skills are carried as they were loaded, newest first, while they fit; one left out is named with the call that loads it again. |
| `SUB_AGENT_COMPACT_DROP_SKILLS` | removed | As above. |
| `SUB_AGENT_COMPACT_LOG_FILE` | `FORWARD_COMPACTION_LOG_FILE` | Still an absolute path; each session writes its own file beside it. Unset now logs under `~/.local/state/forward-compaction/logs/decisions/`. |
| `SUB_AGENT_COMPACT_PROBE_DIR` | removed | Not an option: the host probe (`npm run probe:installed`) that read it is gone. |
| — | `FORWARD_COMPACTION_CEILING_NATIVE` | New: `1` lets Claude Code's own summary run at the ceiling instead of the mechanical wake. |

The settings keys `autoCompact.pinSkills` and `autoCompact.dropSkills`, and every `autoCompact` key in agent frontmatter (`forceAt`, `nudgeFrom`, `nudgeEvery`, `enabled`, `pinSkills`, `dropSkills`, and the bare `autoCompact: <size>`), are no longer read: delete them.

### Removed

- The `compact` tool and the `handoff` tool, the `<compact-now>` and `<handoff>` markers, and the summarizer focus they armed.
- Per-agent policy from frontmatter, the central skill pin and drop lists, and agent-definition lookup.
- The Haiku pass-through: a Haiku party is nudged and compacted like any other.
- Brief seating after a native summary: the brief is a recorded fact of every wake.
- The disarm of a stored handoff by a person's message, an interrupt or a skipped compaction; a person's `/compact` still runs Claude Code's own summary and drops the stored handoff.
- The saved handoff files (`forward-handoff/{session}/{n}/` with `args.json`, `wake.txt`, `record.json`) and the restore of a handoff from them after a reload: a stored handoff lives in memory until it installs, and its text stays in the transcript as the call's input, where `look_back` finds it.
- Every transcript scan at handoff time: queued-prompt recovery, the file trail and outlines, the plan, task, git and path blocks, and the `answered` status of the person's last message.
- The host probe and `npm run probe:installed`.
- The benchmark figures: they measured sub-agent-compact's summarizer mechanism and are not claimed for forward-compaction, which has not been benchmarked yet.

### Migrating

1. Uninstall the old plugin and its marketplace: `claude plugin uninstall sub-agent-compact@sub-agent-compact`, then `claude plugin marketplace remove sub-agent-compact`.
2. Add the marketplace again and install: `claude plugin marketplace add https://github.com/rezzminator/sub-agent-compact.git`, then `claude plugin install forward-compaction@forward-compaction`.
3. Rename or delete each `SUB_AGENT_COMPACT_*` variable by the table above, and delete the `autoCompact` keys from settings and agent frontmatter.
4. Replace every prompt, agent or rule naming `mcp__sub-agent-compact__forward_handoff` or `mcp__sub-agent-compact__look_back` with `mcp__forward-compaction__forward_compaction` and `mcp__forward-compaction__look_back`, and rewrite any instruction that fills the old typed fields into one markdown handoff.
5. After uninstalling sub-agent-compact, delete ~/.local/state/sub-agent-compact/ yourself; forward-compaction never reads it. Its saved handoffs and logs are in a format the new plugin does not use, and it is neither moved nor deleted for you.

## [0.8.1-dev.8] — 2026-10-22

### Fixed

- A forward handoff's `Running` block names the sub-agents from Claude Code's agent list at handoff time, as ListAgents shows them: an agent resumed by `SendMessage` and the children a sub-agent spawned are no longer missing, each child is named with its parent, and a sub-agent's block names only its own descendants.
- The newest message a person wrote is tagged `answered`, `partially answered` or `unanswered` in the wake's `User` block, so a woken model knows whether its reply reached them without calling `look_back`; the status chains across handoffs, and task notifications after the message no longer hide it.
- Claude Code cuts a command's output at 4,194,304 characters: the transcript scans (queued prompts, and prompts and files before a native compaction) now read in pages under it, and the queued-prompt scan leaves out tool results and image data. A transcript line that cannot be read is skipped and named, instead of losing every queued prompt.
- `look_back` search stays under the same limit: image data is emptied before the search and the candidates passed on fit 3,000,000 bytes, so a query matching many large entries no longer fails with a missing completion marker.

## [0.8.1-dev.7] — 2026-10-22

### Added

- `autoCompact.pinSkills` and `autoCompact.dropSkills` lists in agent frontmatter and central settings, with optional environment overrides. Both default to empty; pins beat either drop list and are evicted after unpinned skills under the total cap. Policy conflicts, malformed lists and refused model drops name their source.
- Donor replays run the shipped hook in a separate process through storage, wake installation, install verification and a second carry, using the existing adapter harness and trimmed real transcript excerpts.

### Fixed

- Forward handoffs recover queued prompts on every call, including enqueues removed as `absorbed_mid_turn`. A carried transcript cursor preserves repeated instructions without replaying old deliveries.
- Native compaction falls back to the latest readable handoff record and reports recovery or loss. Wake blocks appearing later in the transcript are excluded from user history, and typed prompts outrank reports and notices at the 25-entry cap.
- Skills, Objective, Remaining and Next install as live instructions. Historical sections retain their explicit framing, while both old and new wakes remain recognizable.

## [0.8.1-dev.6] — 2026-10-19

### Fixed

- A background task that finishes while a handoff is being written is no longer lost by the reset. Claude Code attaches its notification to the turn after the handoff call's result, and the rows a compaction hands the plugin hold no attachment, so the installed context never showed it: the woken model waited for a task that had already finished. The install now reads the Messages API form of the transcript and carries every `<task-notification>` delivered after the handoff call, verbatim, in the message before the wake text (inside the framed handoff for `compact`), unless a kept message already holds it. When that transcript cannot be read, the handoff installs without them and says why; the decision log's `handoff` row counts them as `notices`.

## [0.8.1-dev.5] — 2026-10-19

### Fixed

- A `forward_handoff` list cut to fit no longer drops its tail silently: past its characters, every item keeps its head (a short item whole, each longer one cut to an equal share), only items past the item limit are dropped, and the cut field's last line in the wake says how many characters it was and is, how many items were shortened or dropped, and that the uncut field is in `<dir>/args.json`. A `load_files` list past its limit is named in `Unresolved` the same way.
- The reply to a stored forward handoff states only what holds for the caller: a sub-agent's handoff installs before its next request, so its reply no longer asks it to send cut fields again or to call again in the turn, and every fact about a cut is in the wake. The main chat's reply says it installs before its next request, else when the turn ends.
- A message the person, the coordinator or a sub-agent's parent agent sends while the party works (a `queued_command` in the transcript) is carried in the wake's `User` block as an instruction, like the brief; a message from any other agent is left out.
- A `next` that opens by reading a file `load_files` holds, or by checking the git state, is stored, no longer refused: the wake's `Next` ends with a line saying it is already loaded above, not to read it again. The decision log's `forward-reread` row now records `outcome` (`stored-with-note`, or `stored-not-held` when the file did not load) and the `note`.
- A party that woke from a forward handoff and has run a tool since (any but `ToolSearch` and the plugin's own) can hand off again below its first nudge point: the woken-party refusal no longer lasts for the rest of a sub-agent's run, and its text says it applies to a party that has done no work since.
- `load_files` takes several ranges (`1-60,160-185`), the lines between two named by one `[lines a-b not loaded]` line; a range past the file's end, or clipped by it, an empty file and a range of only blank lines are named in `Unresolved` instead of loading nothing; ranges load in file order, an overlap once.
- The install row of a forward handoff (`session.compact`, decision `handoff`) counts its `load_files` in `loads` and `loadsFailed`, which read 0 for every forward handoff; `record.json` keeps the counts as `loads`, and a record saved before counts its `Load` blocks with `loadsFailed` null.
- A trail file gone from disk is told once, in that handoff's wake, and left out of the trail its `record.json` carries, so later handoffs no longer re-outline and re-warn it; a directory a `cp` or `mv` wrote into no longer gets a file tag; a gone or non-file path and a file past the outline cap are logged as `forward-trail` info rows, no longer as `forward-invalid` warnings, which an outline read that failed alone still is.
- `look_back` strips the punctuation prose wraps a bare word in (`(KEY`, `review.md)`), counts a repeated word once, and ranks entries by how many terms they hold instead of requiring every term: a partial hit is marked `(k of n terms)` and the reply says when no entry holds every term; a query no entry holds any term of still answers `No entry before the compaction at line N matches: …`.
- A forward handoff is numbered past the handoff its context holds, so one armed unsaved (its number claim failed) and forgotten by a plugin restart is never numbered again, and the wake no longer names the call being stored as its own missing earlier handoff.
- The decision-log append and cleanup, the level-log append, the claim of a handoff number, `look_back`'s transcript reads and the forward handoff's transcript and `git -C` reads run from `/` when their paths are absolute, so a session standing in a removed worktree no longer fails every spawn with `posix_spawn ENOENT`; a failed decision-log write names the session's own file, never the configured `decisions/.jsonl` template.
- A skipped agent-definition link names its cause: `a link that leads nowhere or does not resolve`, `a link to a directory`, `a link to something not a regular file`, or `changed since it was listed` for a path replaced between listing and stat; a dangling link no longer reads as one to a non-file.

## [0.8.1-dev.4] — 2026-10-18

### Removed

- `look_back` no longer takes `why`: a call is `query` or `entry` alone, and the schema requires nothing. The notice line and the decision log's `look-back` row name the query or the entry that was looked up (a long query cut at 120 characters in the notice) in place of the caller's stated reason. A caller still sending `why` (a chat started before this version holds the old schema) is told `unknown argument why` and calls again without it.

## [0.8.1-dev.3] — 2026-10-18

### Fixed

- A hook's abort now ends its wait for tool registration at once: the dispatch's timer may never fire, and a hook waiting past its abort starved the hooks worker. An aborted wait is not reported as a slow registration. The same holds for the per-call work of `tool.call` (the nudge check, the manual look-back observation) and the readings after each `turn.step`: none holds its hook past the dispatch's abort, so another plugin's `tool.call` no longer fails open with "ignored its signal ... a runaway plugin in the hooks worker".
- A compaction that fails beneath the plugin (Claude Code's reactive compaction ending unsettled) is logged as the warning `compaction-failed`, not as an error `hook-threw`: the failure is the compaction's, and it passes on unchanged.

## [0.8.1-dev.2] — 2026-10-17

### Fixed

- Agent resolver skips and failures are logged once per path per plugin session; listed links to non-regular files (including dangling links) remain warning-log diagnostics, with screen fallback only when logging is unavailable or failing.
- Warning- and info-level diagnostics stay off screen while a decision log or plugin log keeps them, including resolver skips, registration still in progress and cleanup notices. They fall back to the screen when neither log is available, or logging is off or failing; a failing plugin log's own notice stays visible. Startup fallback warnings wait until the log destinations are known.
- Errors always reach the screen and the log. Broken or ignored settings, failed tool registration, unavailable nudging or timers, missing HOME access, failed plugin-skill discovery, broken handoff recovery, installation or verification, failed brief seating or sub-agent stop handling, incompatible native windows and missing token readings are now errors rather than warnings. Diagnostic log rows retain the line's full context. Tool replies and installed handoff text are unchanged.

## [0.8.1-dev.1] — 2026-10-17

### Changed

- The forward handoff's call shape (every field, its type, lists as arrays of strings, and its limit) is stated in the context nudge toward the tool, in the reply to a call missing a required field, which also names each field of the wrong type and what it got, and at the end of the wake's `Unresolved` block: the tool is deferred, so a model after a wake saw only its name.
- The wake's `Git` block ends with a line saying it was read when the handoff was stored, right before the wake, so it need not be read again.
- A party that woke from a forward handoff and is below its first nudge point gets its call through once a message the person wrote since the wake names compacting or a handoff with no negation before it (the word, not the intent); the refusal says so, and that `/compact` compacts at once.

### Fixed

- A chained forward handoff keeps the skills and commands the earlier wake carried: `record.json` lists them (`skills`), the next handoff carries them before those invoked since, minus `drop_skills`; an older record's are read from its `Skill` blocks by name. Before, a skill the wake had installed was lost at the next handoff unless invoked again.
- The stored reply names each field cut to fit, with its characters (and items) before and after, the marks left out, where the uncut arguments are, how to keep what was cut, and that a call again in the turn replaces the stored one; before, a cut was marked only in the wake.
- The stored reply names each skill or `load_files` entry the wake does not hold, and why (not found, too large, a directory, a refused read, the total cap); before, only the wake and the warning log did.
- A list sent as a string is still read, and the reply says it was converted and into how many items; a JSON array text gives its items and a one-line `1) … 2) …` numbering splits into its items, instead of one item each.
- A Haiku party's call, or one from a sub-agent whose `tools:` lacks the tool, is refused with that reason before its arguments are checked, instead of first being sent back to fix them.

## [0.8.0] — 2026-10-16

### Removed

- The plugin's `userConfig` (and with it `pluginConfigs["sub-agent-compact@sub-agent-compact"].options`, `/config` and the option layer): every option is read from its `SUB_AGENT_COMPACT_*` environment variable alone, an unset, empty or blank variable giving the default. A non-empty options object handed to the plugin is not applied; the plugin finds a leftover entry in any settings source and names its keys in one warning, once.

### Changed

- `resolveOptions` resolves variable over default; a bad value is named by its variable and the default applies, and so does a variable that could not be read.
- Migration: move each value from `pluginConfigs["sub-agent-compact@sub-agent-compact"].options` to the variable in the README options table (`mainAutoCompact: "600k"` becomes `SUB_AGENT_COMPACT_MAIN_AUTO_COMPACT=600k`; `forwardHandoffTool: true` becomes `SUB_AGENT_COMPACT_FORWARD_HANDOFF_TOOL=1`), in the `env` block of `settings.json` or the shell that starts Claude Code, then delete the `pluginConfigs` entry.

### Fixed

- A log or lock directory that cannot be created names its path on stderr, so the error is useful where `mkdir` omits the path (uutils coreutils prints only `Permission denied`).
- A decision-log append that fails, such as one an interrupt aborts, keeps its rows for the next write instead of dropping them; rows still unwritten at session end, and any the 2,000-row hold let go, are counted on screen and as a `decision-log-rows-lost` error row.
- Cleaning up old decision logs runs one `find` instead of one per file (past 15 s under load at 200 files), after the session's first rows are written; its failure is also a `decision-retention-failed` decision row.
- A tool registration past 5s says it goes on, and its late finish is a `tools-late` row naming the tools and the wait.
- `drop_skills` naming a skill not invoked since the last compaction says so and to leave it out, instead of "not invoked".
- An install's after-size is labelled as the messages only (`tokens in messages (system prompt and tools not counted)`, row and forward `record.json` `tokensAfterScope`).
- `look_back` reads `\"` in a query as a literal quote, in a phrase or a word, and finds a term holding a quote or a backslash in a message or a tool call's input (the transcript stores them escaped in a string, bare in a tool input's JSON); a bad query, an entry at or after the boundary, or one not found is logged as a warning, not an error.
- A forward handoff claims its call number with one `mkdir` that sees the real directory, so a call the listing missed is never written over; the record of the handoff the session holds is also read through the `saved` path its text names, when that call is this party's own; a record still missing names the handoff's number, every place looked and a saved path that is not this chat's.

## [0.7.1-dev.3] — 2026-10-15

### Changed

- Haiku is left to Claude Code: no nudge, hold, forced point, brief re-seat or stored handoff for a Haiku party; every ask passes.
- Forward handoff records live under `$HOME/.local/state/sub-agent-compact/forward-handoff/`, so a `CLAUDE_CONFIG_DIR` or account switch keeps the chain; records under the config directory are still read.
- The decision log appends under a lock instead of rewriting the file: routine skips fold into `skips` rows, a file over 8 MiB moves to `.1`, rows queued at session end are flushed within the session-end bound, and other sessions' files (a file whose first line is a decision row) older than 14 days or beyond the newest 200, this session's counted, are removed.

### Fixed

- A failing plugin log also reaches the decision log (`plugin-log-failed`).
- A limit past the real window is clamped to Claude Code's ask point (`limit`, `limitSet`); the main window is re-read after `/model` (`window-changed`); a "prompt is too long" recovery ask passes (`unanswered`).
- After a compaction the plugin did not see, a `/clear` or a resume, the main chat's stored handoff is dropped and its nudges re-armed (`handoffDropped`, `cleared`); a failed native compaction no longer delays the forced one by a turn; a precompute no longer masks an unseen compaction.
- A sub-agent whose `tools:` lacks the forward handoff tool is never nudged toward it.
- Each warning is written once to the level log; level-log rotation holds a lock across sessions.
- A relative or non-string `logFile` falls back to the default instead of turning logging off; non-string `agentDirs` items, unknown option keys and a nudge start past the forced point are named.
- `look_back` reads task notifications, attachments, `system` and `summary` entries, reports an unreadable entry as an error, reads `entry: null` as absent, ranks the caller's own forward handoff last, and answers "nothing compacted yet" before checking arguments. Claude Code's bookkeeping entries (queue operations, request copies, titles, modes, file history, cost) are skipped silently rather than reported as unreadable; tool references are named and a document block is noted, not failed.
- A forward handoff stored before a plugin reload is installed from its saved files.
- A symlinked agent definition is guarded on the direct `<type>.md` route too; `plugin:agent` types read their plugin's agent definitions; agent policies and list misses are re-read after 60 s, and a failed listing is not cached.
- Haiku 5.5 (`claude-haiku-5-5`) is read as the 1M window Claude Code gives it, not 200k; Haiku 4.5 and older stay 200k. Haiku stays hands-off, so this corrects the logged `limit` and window only.
- A sub-agent's relative shell writes in the forward handoff's `Files` block resolve under the directory it was spawned in.

### Added

- Every option is also read from an environment variable, `SUB_AGENT_COMPACT_` plus the option in upper snake case (`SUB_AGENT_COMPACT_FORWARD_HANDOFF_TOOL`), ahead of the option and the default; tools register from the variable alone. A flag is `1`, `0`, `true` or `false`; a bad value is named by its variable and the default is used.

## [0.7.1-dev.2] — 2026-10-15

### Fixed

- A forward handoff's missing outline file names the path context to check (absolute or relative to the session cwd) instead of a bare "not found".

## [0.7.1-dev.1] — 2026-10-15

### Fixed

- Decision-log session lookup and write failures also reach the warning and error level files, and diagnostics queue before screen output.
- Plugin log creation uses plain create-and-append, keeping private modes for new objects.

## [0.7.1-dev.0] — 2026-10-15

### Fixed

- Plugin log appends work on macOS, including cap rotations and relative log roots beginning with a hyphen.

## [0.7.0-dev.23] — 2026-10-14

### Added

- Plugin diagnostics append bounded JSONL rows to errors, warnings and info files under `PLUGIN_LOG_DIR`, or the plugin's HOME state folder when unset. Logging failures report once per failing streak without changing work results.
- A blank `logFile` follows `PLUGIN_LOG_DIR` into per-session decision files. Explicit decision-log settings and existing screen notices are kept.

## [0.7.0-dev.22] — 2026-10-14

### Fixed

- A sub-agent whose definition in an agents directory is a symbolic link is found by its frontmatter name, as a regular file is. A link is read only when it leads to a regular file within the 4 MiB read limit; a link to a pipe, a device, a directory or nowhere, or to a larger file, is skipped and named on screen, never read.
- A decision log that cannot be written is named on screen once per distinct failure, not once per flush; a failure whose text differs only in a number (a size or an offset) counts as the same one.
- `npm run release:check` reads the test count from the run itself: a run with a failing test, or a test file that failed to run, is a failure, and a test runner that gives no report is named with its own error.

## [0.7.0-dev.21] — 2026-10-14

### Fixed

- The forward handoff's `Git` block describes the repositories the work touched instead of the directory the session started in. A chat started in a repository's main checkout that builds in a linked worktree, a submodule or another repository got the main checkout's branch and dirty files. The block now has a line per repository: those of the files made or edited, else those of the files read, newest first, each named by its root, at most 3, with the rest counted and named. When the files touched are in no repository, it keeps the session directory's repository (read at handoff time, so a shell `cd` counts), with the bare line as before. A directory git fails to look in is named in `Unresolved`.

## [0.7.0-dev.20] — 2026-10-14

### Added

- A `compact-unseen` row (`party`, `before`, `after`) in the decision log when the main chat's token reading falls to half the previous one or less with no `session.compact` handled in between. Claude Code 2.1.299 on a machine with managed settings compacts the main chat without dispatching `session.compact` to user plugins (its debug log reads `session.compact bypassed by cc-plugin-sec-default (tier user)`), so the plugin can neither hold nor see those compactions; the row makes each one visible. A compaction before the session's first reading, such as the first request after a resume, leaves no reading to compare and is not caught.

## [0.7.0-dev.19] — 2026-10-14

### Changed

- Every line the plugin says is also written to the decision log as a `said` row (`line`, `shown`), so a failure that only reached the screen, such as a forward handoff that could not be saved, can now be read back from the log.
- Routine successes — look back notices, a manual transcript read, a handoff or forward handoff installed with every block, a handoff recovered from the transcript — go to the decision log only; failures, skips, fallbacks and missing blocks still show on screen. With no `logFile`, or when the log is off for the session, routine lines show on screen as before.

## [0.7.0-dev.18] — 2026-10-13

### Fixed

- A transcript line whose JSON holds a raw U+2028 or U+2029 (Claude Code writes them unescaped) no longer fails `look_back` with `invalid numbered transcript output`, and is no longer skipped when a forward handoff carries the prompts and files from before Claude Code's own summary.

## [0.7.0-dev.17] — 2026-10-13

### Added

- Always-on `look_back` for the main chat and every sub-agent: search or fetch readable transcript entries before the latest compaction. Every call is a compaction miss shown to the person and recorded in the decision log; manual transcript reads count too. Forward handoffs carry a checked hint naming the tool.

## [0.7.0-dev.16] — 2026-10-13

### Fixed

- A file a shell command writes after `cd` (`cd pfm/internal && cat > doctor/a_test.go`, `(cd ~/x && … > out.log)`) is listed in the forward handoff's Files block where it landed, not under the session's working directory; after a `cd` it cannot place (`cd "$WT"`), a relative write is left out instead of named at a wrong path, which showed as `outline …: not found`.

## [0.7.0-dev.15] — 2026-10-13

### Removed

- The automatic load of a party's own notes (0.7.0-dev.14). In measured runs it never reached the notes it was for — they sat past the 15-entry file trail — and it loaded command output saved as `.txt` instead. A wake loads what `load_files` names, as before.

## [0.7.0-dev.14] — 2026-10-13

### Added

- A forward handoff loads the party's own notes: the newest two Markdown or text files it made or edited outside the repo (a plan, a run log, a checkpoint), as `Load <path> (own notes)` blocks, whether or not `load_files` named them. A file inside the repo stays a Files line.

## [0.7.0-dev.13] — 2026-10-13

### Changed

- A forward handoff whose `next` opens by re-reading a file its `load_files` already puts in the wake, or by checking git status, which the wake carries in its Git block, is sent back once per party with the reason, so the woken agent starts on the work. The same call sent again is stored.

## [0.7.0-dev.12] — 2026-10-13

### Added

- The Files block of a forward handoff outlines each file the party made or edited, read as it stands at handoff time: `C /…/levels.ts — 84 lines: LEVELS, isEffort, rank, clamp, stepUp`. Names come from top-level declarations (TypeScript and JavaScript, Go with `Type.Method`, Python, Rust, shell), test names, Markdown headings to depth 3, and the top-level keys of JSON, YAML and TOML; any other file gives its line count. One line holds at most 400 characters and all outlines at most 2k tokens; a file over 1 MiB, or one gone or unreadable, is named in Unresolved.

## [0.7.0-dev.11] — 2026-10-13

### Changed
- A forward handoff reads as one line for the person, once its install is checked: `forward handoff 6 of general-purpose: 245k -> 6k tokens, all 9 blocks landed, files in …` (or `blocks missing: …`). The separate stored and installed lines are gone; the decision log still records each step.
- No line the plugin shows names the plugin again: Claude Code already puts `sub-agent-compact:` in front of it.

## [0.7.0-dev.10] — 2026-10-13

### Added
- A forward handoff taken after Claude Code's own compaction carries what that summary knew, as an `Earlier summary` block: its Key Technical Concepts, Files and Code Sections, Errors and fixes and Problem Solving sections, dedented, at most 1.5k tokens. Its request, prompts, pending tasks, current work and next step are left out: the User block and the model's own fields carry them newer. A chained handoff carries the block on from its record (`summary`). A summary without those sections is named under `Unresolved`.

### Fixed
- The refusal of an early second handoff states the context size rounded down, so 39.6k reads `39k, below 40k`, not `40k, below 40k`.

## [0.7.0-dev.9] — 2026-10-13

### Fixed
- The forward handoff's `Files` block survives every compaction, as the prompts do: after Claude Code's own compaction it adds the files touched before it, read from the transcript; a chained handoff adds the files the earlier one listed, from its record (`trail`). Newer touches first, a file created earlier stays `C`. Haiku handoffs taken after Claude Code's own compaction listed none of the files read before it.

## [0.7.0-dev.8] — 2026-10-13

### Fixed
- A party that woke from a forward handoff is refused a second one while its context is below its first nudge point (`Not stored: … continue its work from its Next block`). Woken Haiku probes called `forward_handoff` again in 6 of 8 runs; the in-reply tag alone did not stop them. A first handoff is never refused for size.

## [0.7.0-dev.7] — 2026-10-13

### Fixed
- When the forward handoff is the model's reply to the latest prompt (it did nothing after that prompt but reach for the tool), the prompt's tag reads `[n, latest, handed off in reply]`, and the record keeps it across chained handoffs. A probe woken from a handoff ordered by its last prompt read the order as still open and called `forward_handoff` again.
- The prompts from before Claude Code's own compaction are read again: the summary is found past the reminders Claude Code puts before it (CLAUDE.md, session context, date). In 0.7.0-dev.6 only a summary in the first text block was seen, so a context compacted once carried only its last prompt.

## [0.7.0-dev.6] — 2026-10-13

### Fixed
- The `User` block of a forward handoff carries the prompts from before Claude Code's own compaction: when the context opens with its summary, they are read from the session transcript (its user entries before the last compaction, without expansions or tool results). Haiku probes cut after one real compaction woke with only the last message; the worker's brief was gone.
- A message that wraps a slash command in more text (a workflow relaying the person's request) is carried whole, with the command as `/name args`, and the message after it is no longer taken for the command's expansion: a Haiku worker's task, sent right after such a relay, was dropped.

## [0.7.0-dev.5] — 2026-10-13

### Added
- A Haiku party with `forwardHandoffTool` on gets the steps to hand off before Claude Code's own summary replaces its context: Claude Code's automatic ask is held up to 3 times while no forward handoff is stored, and the model is told once to call `forward_handoff` as its very next step. The ask passes once the handoff is stored (and installs it) or after the third hold. A live probe showed Claude Code compacting a Haiku main chat at 77k between the model loading the tool and calling it.

## [0.7.0-dev.4] — 2026-10-13

### Fixed
- A `forward_handoff` list field is capped by its total budget (items × characters) and its item count, never an item by itself: a model that passes a list as one long line keeps it whole while the field fits. Probes on 10 foremen: 6 passed `done`/`remaining`/`findings` as single strings, which the per-item 200-character cap cut to a third of their text.
- The text of a field the tool does not define (a model passing `context`) is carried into `findings` as `name: text` instead of being dropped.

## [0.7.0-dev.3] — 2026-10-13

### Changed
- With `forwardHandoffTool` on, the `compact` tool is not offered and `<compact-now>` markers do not count: the forward handoff replaces it, so the model sees one way to hand off. Probes on 10 foremen showed a model passing `compact`'s `focus` to `forward_handoff` while both were offered.
- Haiku parties are served by the forward handoff: with `forwardHandoffTool` on they are nudged, may call `forward_handoff`, and its text installs when Claude Code compacts them (a Haiku main chat between turns, as any main chat). Without it Haiku stays on Claude Code's own compaction, as before.

## [0.7.0-dev.2] — 2026-10-13

### Fixed
- A slash command or a skill the Skill tool loaded is in the `User` block only as `/name args`: its expanded body is in the transcript as a second user text, and was carried a second time next to the `Skill <name>` block. No content is in the text twice.
- The `User` block holds only what a person or a parent wrote: `Tool loaded.` (the sibling text of a tool search), the image note lines, a plugin's message to the model, the note after an output cut (`Output token limit hit…`), what a sub-agent of the session sent back (`<agent-message from="a…">`) and a chat's reply footer (` — sid … · to reply: …`) are left out; a message a person wrote that opens like a forward handoff (a pasted `wake.txt`) is carried as theirs; an image is one marker, `[image <absolute path>]`; the `latest` mark sits on the last real message.
- Every path in the text is absolute: the file trail, `load_files`, subdirectory `CLAUDE.md` files, the plan file, the git paths (under the repository top), the transcript and the saved directory.
- Running work: with the engine's own list of background tasks and crons (taken at the end of the last turn) it lists exactly what is in flight, so a one-shot wakeup or cron whose fire time has passed, a deleted cron and an ended shell, monitor or agent are no longer listed; calls made since that list come from the transcript until they end. Before any turn has ended the transcript's endings decide, with `CronDelete` now one of them.
- The transcript is found by its session id (`find -H`, so a `projects` directory that is a link is searched through), not by rebuilding Claude Code's directory name, so a project path over 200 characters (which Claude Code hashes) no longer shows as `transcript: not found`; the line appears only when no file exists for the session.
- A carried line that reads as a block label, an item marker or the header is escaped with a backslash, in every block (in a list item, also a line that opens like `- `, `N. ` or a task mark), so user messages, skill bodies, loaded files and the model's arguments cannot forge the text's structure; a skill or file name with a line break stays one label line.

### Changed
- Chained handoffs carry the last 25 prompts: the next handoff reads the previous one's prompts from its `record.json` (`users`, `usersDropped`, `textHash`), never from the text, and adds those written since. The held handoff is the newest text a record of the party holds, else the one leading the context. The item numbers go on counting, with `[N older dropped]` for what went older.
- `forward_handoff` also serves sub-agents: their prompts (the parent's task and messages) are carried the same way, and their files are saved under `<session>/agent-<id>/<n>/`. A sub-agent no policy governs is refused, as with `handoff`: nothing would install it. A sub-agent's running work is read from its transcript, as the engine's list is the session's.

## [0.7.0-dev.1] — 2026-10-13

### Added
- `forward_handoff`, behind the new option `forwardHandoffTool` (default `false`): the main chat compacts itself at a moment it picks, and the installed text is carried by code. One header line, then only non-empty blocks: the user's messages verbatim (about 8k tokens), the skills and commands invoked reloaded from disk (about 3k tokens each, 12k total), the file trail as `E|R|C path`, `load_files` read at handoff time (a `lines` range exactly), plan and task state, running work, one git line, the transcript path with the line of the cut and the previous handoff's path, and what could not be read. The model writes only the objective, done, remaining, blocked, findings and next, with `next` last. A field over its limit is trimmed and marked, never refused; only a missing required field returns an error.
- Per call, `args.json`, `wake.txt` and `record.json` (the size of every block, the context before and after, and an install check that each block landed) are saved under the Claude config directory.
- The `handoff` tool and `handoffTool` are unchanged.

## [0.5.1] — 2026-10-13

### Fixed
- Registering the tools no longer holds a turn without limit: past 5 seconds the turn goes on, a warning says so once, no hook waits on that registration again until it settles, a registration that finishes late still names the tools, and one that fails late leaves its tries left to a later turn. Once every tool is registered or out of tries, a turn sets no timer for it. (`session.start` or its first call hanging before registration is not bounded.)
- After a plugin reload, a main-chat step with at most three messages is read as the session's first request only when the session has sent exactly one prompt (`$.session.turns()`), so the step after a CLI compaction (a summary and the prompt) no longer yields a false "cutting each later request to about …" claim. The prompt count unreadable leaves the claim out, with a warning.
- A handoff stored in the transcript is no longer dropped because a task notification, a system reminder or a local command's output (text the harness wrote) came after it; a person's message, an interrupt written as its own message included, still cancels it.
- `load_on_wake` reads a file only after `$.fs.stat` shows a regular file of at most 256 KiB; a directory, a pipe, a device, a larger file or a stat that fails is refused at the call and named `NOT LOADED` at install, where the read used to run up to its 4 MiB limit.
- The install text no longer says Claude Code re-attaches an invoked skill. That is read from Claude Code's own compaction in the 2.1.296 bundle and not shown for a compaction a plugin installs; the text now says the skill was invoked earlier and is to be invoked again if its text is not in context.

## [0.5.0] — 2026-10-13

### Added
- The handoff has typed fields instead of one free-text string: `goal` and `next_step` are required; `done_verified`, `in_flight`, `files` (`path:line` anchors, never contents), `decisions`, `dead_ends`, `standing_rules` and `notes` are optional and an empty one is omitted from the installed text. A missing required field or a key that is not a field comes back as a tool error the model reads. The rendering is short markdown sections, not a fixed essay.
- `load_on_wake`: skill and command names the plugin resolves at the call and inlines at install. A skill the transcript shows was invoked is left to Claude Code, which re-attaches invoked skills itself (read from the 2.1.296 bundle, not yet proven live).
- A handoff the plugin's memory lost is read back from the transcript's own `handoff` call before the compaction is judged.
- Notices the model reads after its next tool result (the main chat: at its next prompt): a refused marker, a compaction that was skipped, a manual `/compact` that dropped a stored handoff, or that was skipped and left it stored.
- One visible log line per install, naming the party and the size cut, and a warning, once, for each of: both tools off, the tool failing to register, an unknown compaction trigger, an unrecognised transcript shape.

### Changed
- The nudge, the tool description and the install text name the typed fields; the nudge no longer promises a size the cut did not have.
- A handoff is capped at 12000 characters (about 3k tokens); a `<handoff>` marker is held to the same checks as a tool call.
- The fallback to the summarizer no longer drops the handoff: its text is the summarizer's instructions, and it stays stored if the summarizer is skipped.
- A Haiku-class party passes through `decide` and is compacted at Claude Code's own point, never held (its ask comes near 51k; non-Haiku asks, measured on 255, sit at 67k as the plugin assumed).
- The tool registers again, up to three tries, if it failed at session start, and lazily if `session.start` never fires.

### Fixed
- After a plugin reload mid-session, the plugin's first reading became the "fresh base", and the nudge told a 208k main chat that a handoff would cut it to "about 208k plus your handoff"; the real result was 25k. The cut is now stated only when the base reading came from the session's first request; otherwise the claim is left out.
- A handoff stored while the main chat's compaction was skipped was reported as installed; the model and the user are now told it is still pending.

## [0.4.1] — 2026-10-13

### Changed
- The defaults are back to the compact-only behaviour of 0.3.1 and earlier: `compactTool` is `true` and `handoffTool` is `false`, so models get the `compact` tool and the `<compact-now>` marker, and the nudges say how to compact. 0.4.0 shipped them the other way round. To keep the 0.4.0 behaviour, set `handoffTool` to `true` (and `compactTool` to `false` to drop the `compact` tool beside it).

## [0.4.0] — 2026-10-13

### Added
- The `handoff` tool (`mcp__sub-agent-compact__handoff`), on by default through the new option `handoffTool`. A model passes its own handoff (the task and its fixed values verbatim, what is done with evidence, the facts the rest uses with their `file:line`, decisions, what is left, the next step), and at the next compaction point the plugin answers Claude Code's compaction ask itself: the handoff, framed as the party's whole memory, then every message after the call, kept as they were. No summarizer request runs. A sub-agent without the tool writes `<handoff>…</handoff>` in a response that also calls a tool. A handoff below the first nudge point or shorter than 200 characters is refused; one whose call cannot be found falls back to the summarizer with the handoff as its instructions.
- The nudges name the handoff: the context size, that every request re-sends all of it, what a handoff would cut it to, what goes in it, and that the handoff is the model's next call once a result closes a step, never deferred past a step that may be its last.

### Changed
- The `compact` tool and the `<compact-now>` marker are off by default, behind the new option `compactTool`. With it on they work as before, and the nudges still name the handoff while `handoffTool` is on. To keep the old behaviour, set `compactTool` to `true` and `handoffTool` to `false`.

## [0.3.1] — 2026-10-12

### Fixed
- A sub-agent resumed from its transcript is no longer compacted unmeasured. Its first automatic compaction request comes before it has made a response of its own, so there is no usage reading; the plugin let that compaction through whatever the transcript held, and a resumed agent was compacted at about 100k tokens under a 600k limit. With no usage reading the plugin now measures the transcript it is asked to compact: below the limit the compaction is held, at or above it the compaction goes through. The measure leaves out the system prompt and tool definitions, so it runs below the true context, and it is trusted for the first request only: asked again before the agent has answered, the request after the hold got no response, as a prompt too long gets none, and the compaction goes through. A request with neither a reading nor an estimate (an empty transcript) still passes as `no-reading`.
- A teammate was labelled by its name instead of its agent type, and so missed its type's compaction policy: a teammate's `SubagentStart` and `SubagentStop` carry its name as `agent_type`, and that announcement was preferred over `$.agent.list()`. The list's type now comes first; the announcement stays the source only for an agent the list does not name, such as a Workflow run's.

## [0.3.0] — 2026-10-10

### Added
- A sub-agent keeps its brief across compactions. Claude Code replaces its first message, the prompt its parent passed, with the summary; the plugin now seats that prompt again, verbatim, right after the summary at every compaction, exactly one copy however often it compacts, up to 64k tokens (characters / 4) with one line marking a cut. The option `subagentKeepBrief` (default `true`) turns it off.

### Fixed
- A sub-agent on a model that is not Claude, such as a GPT model behind a gateway, is measured against Claude Code's 200k default window, the one Claude Code enforces on it, instead of the main chat's window. Under a 1M main chat, a GPT sub-agent's forced point sat at 600k, every compaction Claude Code asked for from 55k on was skipped, and the agent died at 165k with "Prompt is too long".
- A self-compaction the model asks for below its first nudge point (`mainAutoCompactNudgeStart`, `subagentAutoCompactNudgeStart`) is refused, and the model is told to keep working. A main chat on a 1M window compacted itself at 123k (12%), before any nudge, because the `compact` tool invited a call "after finishing a unit of work while your context is large".

## [0.2.6] — 2026-10-08

### Fixed
- A Workflow run's agents get the sub-agent policy: nudged, armed and held like any sub-agent. `$.agent.list()` never names them, so they were taken for engine loops and left ungoverned (0.2.5), or logged a lookup failure on every tool call and compaction (0.2.4 and earlier). Their type now comes from Claude Code's `SubagentStart` and `SubagentStop` hooks.

## [0.2.5] — 2026-09-28

### Fixed
- A self-compaction the model armed can be called off. The person's message cancels a compaction the main chat armed, and its model is told not to ask again until the ask is done; before this, the message itself set off the compaction it tried to stop.
- An interrupt (Esc or Ctrl+C) during an armed compaction, or a compaction that is skipped or fails, drops the armed request instead of leaving it to fire on the next request.
- An engine loop missing from `$.agent.list()` (a fork Claude Code runs itself) is left to Claude Code's own compaction point, instead of logging a lookup failure on every compaction.

### Changed
- The main chat's nudges say that a person waiting on an answer comes first: finish their ask, and never compact while they wait.

## [0.2.4] — 2026-09-27

### Changed
- A sub-agent is first nudged at 20% of its window, up from 10% (`subagentAutoCompactNudgeStart`).
- Every nudge tells a party on its last job (one task or its final answer left) to finish it first and not compact.
- The plugin names Professor as its maker: the manifest's author and keywords, and the READMEs.
- The marketplace installs the plugin from `main` (a `git-subdir` source), so an install only ever gets a released version while work lands on `develop`.

## [0.2.3] — 2026-09-26

### Changed
- The plugin ships from `plugins/sub-agent-compact/`, the layout Anthropic's marketplace uses.
- The installed plugin holds only what runs: the manifest, an icon, the hooks module and its sources, a README and the LICENSE.

## [0.2.2] — 2026-09-26

### Changed
- A held compaction shows one short notice, such as `main 311k/600k`, since Claude Code draws a notice for every held compaction.

## [0.2.1] — 2026-09-26

### Changed
- Per-agent keys nest under `autoCompact` in frontmatter: `forceAt`, `nudgeFrom`, `nudgeEvery`, `enabled`. A bare `autoCompact: 200k` is shorthand for `forceAt`.
- Sub-agents are forced at 60% of their window by default.

## [0.2.0] — 2026-09-26

### Added
- Self-compaction: the model is nudged as its context grows (main from 20%, sub-agents from 10%, every 10%) and compacts itself at a milestone it chooses, naming what the summary must keep.
- A `compact` tool, and a `<compact-now>` marker for sub-agents that cannot see it.
- Per-party policy: a forced point, the nudge start and step, and an on/off switch, in `settings.json` or agent frontmatter.
- Haiku agents are never touched.

## [0.1.1] — 2026-09-25

### Fixed
- One decision log per session.
- The options key is the full plugin id.

## [0.1.0] — 2026-09-25

### Added
- Separate auto-compact points for the main chat and each sub-agent type, through Claude Code function hooks.

[0.8.0]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.4.1...sub-agent-compact--v0.8.0
[0.4.0]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.3.1...sub-agent-compact--v0.4.0
[0.3.1]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.3.0...sub-agent-compact--v0.3.1
[0.3.0]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.2.6...sub-agent-compact--v0.3.0
[0.2.6]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.2.5...sub-agent-compact--v0.2.6
[0.2.5]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.2.4...sub-agent-compact--v0.2.5
[0.2.4]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.2.3...sub-agent-compact--v0.2.4
[0.2.3]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.2.2...sub-agent-compact--v0.2.3
[0.2.2]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.2.1...sub-agent-compact--v0.2.2
[0.2.1]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.2.0...sub-agent-compact--v0.2.1
[0.2.0]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.1.1...sub-agent-compact--v0.2.0
[0.1.1]: https://github.com/rezzminator/sub-agent-compact/compare/sub-agent-compact--v0.1.0...sub-agent-compact--v0.1.1
[0.1.0]: https://github.com/rezzminator/sub-agent-compact/releases/tag/sub-agent-compact--v0.1.0
