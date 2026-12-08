# forward-compaction

A Claude Code function-hooks plugin: the working model, main chat or sub-agent, writes its own frontier at a milestone it picks, sending only changes to numbered lists held on disk, and the plugin installs it with the user's words and standing orders verbatim and the facts it recorded as they happened. `docs/spec.md` is the behavioural spec.

## NO CACHE LOST

Binds every change to the plugin.

- A model switch (`model`) and a prompt-cache length change (`cache_1h`) take effect only at a compaction of main, on main's very first request after it: never earlier, never later, never mid-cache, never with an extra request between.
- That is the no-loss point: a compaction rewrites everything after the cached system-and-tools prefix anyway, so the change adds only that prefix written once more, the one cost no design avoids, as a prompt cache belongs to one model and one length.
- A change that moves a switch or length change off that compaction boundary, or sends main's first request after it on the old model or length, is a bug.

## Spine

- The model chooses when to compact, from a notice on: the plugin only nudges, first at a party's nudge-start (absolute), then one per nudge-every; after a wake, a nudge-start above its floor (`roomAbove`, held two nudge-every below the ceiling). A set nudge-room moves the first nudge, after a wake too, that far above the floor (`nudgeStart`). Floor (`floor.json`): a party's first reading ever; after an install, the larger of its first two readings, as only the second request carries what Claude Code sends back (`Held.settling` between them); any reading below a settled floor, which restarts the nudges and the finish notice.
- A `forward_compaction` call always stores, and compacts (`callCompacts`, `Parties.compacts`) only once the party's context reached a notice point since its last install: main's finish notice point (`finishReached`) or a nudge point. Below it a call only updates the held frontier, and nudges and the finish notice still go out when due. Not judged, so its call compacts: a party with no marks (its window unknown), an ignored model, a party with no reading yet, a sub-agent of a type in `FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS`; a woken party with no reading since its wake does not compact. While main's model switch waits unarmed or its prompt-cache length waits, every main call the model writes compacts at any size, a woken main included, whichever call asked (`switchCompacts`, `cacheCompacts`), as a call held for its missing objective or next passes the compaction on.
- Each nudge (`nudgeBody`) names the context's size, firmer by its count since the party's last install, the first three timing the call between two steps, the last before the ceiling saying the plugin compacts next; it names no max context or ceiling and prints no list, asking a party holding a frontier for its changes by item number, one holding none for a first frontier.
- Main also compacts when its whole work is finished, with its final report passed as `reply`, which the plugin delivers as the final message, so the user's reply meets a small context: its first three nudges carry that rule (`FINISH_RULE`), and at or past `FORWARD_COMPACTION_MAIN_FINISH_START` and one nudge-every above its floor (`finishReached`), with no nudge sent, it reads the finish notice once per install (`finishDue`); a sub-agent, never asked, its first three nudges saying when it may skip (`SKIP_RULES`), passes `reply` only when its brief asks.
- The plugin holds Claude Code's compaction. `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` exists only so Claude Code asks early; it is never the compaction point.
- Each ask is skipped until a stored call compacts, which that ask installs, or until its ceiling's mechanical wake: recorded facts and the held frontier as it stands. A call whose last argument, not an earlier one, was repaired from broken JSON (`ParsedCall.endedBroken`) or a frontier lacking `objective` or `next` waits (`callWaits`), as a leaked tool-call tag can end a response: one more automatic ask is skipped, renewed by each later waiting call. Main's turn end (`$.session.compact()`) installs at once. A call with `reply` holds no ask and ends the turn: the plugin answers the party's next request with the text (`Parties.holdReply`); a call that compacts installs at the ask before it, else main's turn end installs after it, the reply's re-appended row drawing nothing (`KeptCopies`); a message joined since the call (`replyStep`) is raised after main's delivered reply, or drops a sub-agent's reply for its model to read; a sub-agent's frontier stays stored, and a resumed run's first automatic ask installs.
- Under `FORWARD_COMPACTION_MAIN_FORK` (`docs/spec.md` § A typed /compact written by a fork) a `/compact` typed in an idle main chat (`forkIdle`) awaits a fork of main (`$.model.fork`), stores the reply (`forkReply`) as a `forward_compaction` call with writer `fork`, and installs `forkWake`: facts, frontier, main's messages from its last assistant one on.
- The exceptions to "the model chooses" are only these:
  - the ceiling: the mechanical wake, or Claude Code's own summary under `FORWARD_COMPACTION_CEILING_NATIVE`;
  - a request too long (an ask following a held ask in the same turn that no request completed): what its ceiling gets, at once, below it;
  - an ignored model (`FORWARD_COMPACTION_IGNORE_MODELS`, default Haiku): no nudges, held to `FORWARD_COMPACTION_IGNORE_CEILING` (250k; its own if lower), then Claude Code's own summary;
  - an error, which never holds a compaction: the party gets the mechanical wake; failing that, Claude Code's own summary runs; every failure is logged with context;
  - the user's own `/compact`: Claude Code's own summary, and the stored frontier is dropped, said only for a call that compacts;
  - Claude Code's own fork, a party not ours: its ask passes.
- A party with no reading yet is held until its next reading; one whose window is unknown never reaches its ceiling. A precompute ask is always skipped.
- Parties: the main chat and each sub-agent by its agentId, each with its own state, max context, ceiling and nudge levels, set by `FORWARD_COMPACTION_MAIN_{MAX_CONTEXT|CEILING|NUDGE_ROOM|NUDGE_START|NUDGE_EVERY}` and `FORWARD_COMPACTION_SUBAGENT_{…}`.
- Model switch (`switchStepOf`): main's call `model`, sent only on the user's ask, is set only once `$.model.complete` answered one trial request naming it (`switchTry`). A taken name begins at main's first request after a compaction the plugin knew of before that request left: its own install, or Claude Code's own summary once its `session.compact` result holds the compacted messages (`switchCompacted`, `switchPassed`). Begun, it renames each main request's model in `turn.step` while Claude Code names main its `from`: another model given (`/model`, a relaunch, Claude Code's fallback), `from` asked back or a first answer by `from` (an alias) ends it. A fork of main spawned while the switch is active follows it, past its end (`switchFollow`); every other sub-agent is untouched. Past `SWITCH_RESTORE_WAIT_MS`, main's request sent unswitched returns its switch to waiting, a fork's ends its follow (`switchMissed`). Begin, each end and a refused name say a screen line (`switchApply`); a sub-agent's `model` changes nothing. Once a switch took, `active.answered` in `model-switch.json` holds the id that answered main's newest request.
- Each party's files live in `$HOME/.local/state/forward-compaction/{project}/{session id}/` (a sub-agent's under `agents/{agent id}/`), written by the plugin alone, each named in `docs/spec.md` § State on disk; a session folder unchanged for `STATE_RETENTION_DAYS` is swept, once per session after its first decision-log append, never the running session's own, `logs/` or a symlinked folder. An item's `added` is a file's only date or time, shown nowhere the model reads or the transcript draws.
- The install: what `docs/wake-contract.md` holds: the frontier, the recorded facts (deliveries to the party, agents, shells, files touched, shell commands run, the task list, plan mode and file), a sub-agent's brief documents, the `load_files` (a mechanical wake: the party's newest files, re-read from disk), storage entries listed unread, the newest messages after the call that fit, verbatim, and every later delivery those lack.
- A sub-agent's party lives across its runs: one waiting on its background children ends a turn and is resumed by each child's notification, so a turn end is never its finish.

## On demand

- Before changing what the wake carries or `plugins/forward-compaction/src/wake.ts`: read `docs/wake-contract.md`
- Before a live check of a real session or an audit of a run: read `docs/live-run.md`

## Layout

- `plugins/forward-compaction/`: everything that installs, nothing else — the directory scans only this folder.
- `plugins/forward-compaction/hooks/forward-compaction.ts`: the adapter, the only file that touches `$`.
- `plugins/forward-compaction/contract.d.ts`: the plugin's `$.state` per party, each key commented; `plugin.json` names it in `types`.
- `plugins/forward-compaction/src/`: every decision, pure and unit-tested, the per-session files reached only through the `Fs` the adapter hands in (`disk.ts`, `storage.ts`); `tests/` holds one vitest file per concern.
- `types/claude-code.d.ts`: the plugin API (from `/plugin-types`), the truth for every hook's shape; grep it before using an event.
- `plugins/forward-compaction/.claude-plugin/`: the manifest; the plugin installs as `forward-compaction@professor`.
- `scripts/bench/`: the benchmark of native compaction against the plugin on main chats, commands in `bench.sh`'s header; paid and live, never in CI.

## Commands

`npm test`, `npm run typecheck` and `npm run validate:plugin` all pass before a commit. `make release-check` runs every check `ci.yml` runs. A live check loads the checkout with `--plugin-dir plugins/forward-compaction`, disabling the installed copy in the same `--settings`, whose `env` carries the plugin's options: the user's settings `env` wins over a launch-line variable.

Refresh the installed copy with `claude plugin marketplace update` as written, never under a `CLAUDE_CONFIG_DIR` override pointing at `~/.claude`: `claude` then writes `.claude.json` and `backups/` into the shared store.

## Rules

- forward-compaction NEVER blocks, refuses, delays or holds back any operation of any agent or of the main chat. Under `FORWARD_COMPACTION_MAIN_FORK` main's frontier is written by a fork awaited inside a compaction ask already under way, so no tool call waits on it. Two waits: main's own call naming a `model` awaits that name's trial request (`SWITCH_TRIAL`), its held frontier already written to disk; after a start or plugin reload, requests await the restore of what main kept until one runs past `SWITCH_RESTORE_WAIT_MS`, so a kept switch applies to them. No request waits on a switch file write.
- Every number the plugin decides on or reports comes from Claude Code's plugin API: `$.session.usage()` (window, auto-compact threshold), `turn.step` usage (each party's reading), `session.compact`'s `tokensBefore`/`tokensAfter`, `$.agent.list()`, `$.session.messages()`; a sub-agent's window, which that API reports for the main chat's model alone, comes from the Anthropic Models API (`max_input_tokens`), asked through `$.session.authorize()` and `$.http.fetch`.
- A number with no source is unknown and said so, never guessed: no decision uses a character-count token estimate, the installed-frontier card's `≈` after-size being display only until measured, no hard-coded model-window tables; the `[1m]` context marker in a step's model id is the API's own literal, not a model-name table.
- Where the API gives nothing, a value a user tunes (a max context, ceiling or nudge level) is a named option with its default; a sub-agent's max context, unset, is its model's window from the first source that knows it (that marker, main's reported window when its model id is the one main last named, the Models API), else the named fallback `DEFAULT_SUBAGENT_MAX_CONTEXT`, its `window` decision row saying why; a design budget (the wake's section shares, the skills' character limits, a format cap such as `WHY_MAX_CHARS`) is a named constant with a one-line why comment, never reported as a measured size.
- A model switch is only the `turn.step` rewrite, never `$.config.set` or `$.command.run` of `model`: both write the user's saved default model. A request is rewritten only to a name whose trial was answered: Claude Code drops a request naming a model it does not serve, no error to the hook, and gives main another model for the rest of the turn.
- Every step writes a debug row (`debug.jsonl`), so any decision traces back to its inputs; a transcript draw is no step and writes none.
- A new behaviour lands in `plugins/forward-compaction/src/` as a pure function with a test watched failing first; the adapter only wires it.
- Every option is read from a variable `FORWARD_COMPACTION_{OPTION}`, upper snake, and nowhere else: the plugin declares no `userConfig`, and a non-empty options object handed to `register` is named in one warning and not applied. Flags `1|0|true|false`, any case; sizes, dirs and log file the option's grammar; unset, empty or blank is absent; a bad value is logged by its variable and the default applies.
- A new option adds its variable to `OPTION_ENV` (`plugins/forward-compaction/src/options.ts`), a literal `readOptionVar` line to the adapter and its README options-table entry; `tests/register.test.ts` holds the literals to `OPTION_ENV`. A new option variable or `$` path also joins `ENV_NAMES` or `PATHS` in `scripts/replay/recorder.ts` (`$` paths wrapped there too), and an option `OPTIONS_SINCE_RECORDING` in `tests/fakes/replay-engine.ts`.
- A version bump moves `plugins/forward-compaction/.claude-plugin/plugin.json`, `package.json` (and its lockfile), `PLUGIN_VERSION` in `plugins/forward-compaction/src/wake.ts` and the README badge together; installed copies update only on a new version.
- The README tests badge states the count `npm test` passes, held by `npm run release:check`.
- Defaults live in two places only, and agree: `plugins/forward-compaction/src/options.ts` (`DEFAULT_*`, `MARKED_SUBAGENT_MAX_CONTEXT`) and the README options table; this file names an option, never its default number.
- The README benchmark reports measured runs only; a figure the code has changed since is labelled not re-measured.
- Public repo: no machine-absolute paths, personal data or private project names in a tracked file.
- `$` is passed only to functions declared at the top level of the hooks file and always spelled `$.noun.event(...)`: Claude Code checks this statically and otherwise loads the module with zero hooks; `npm run validate:plugin` catches it.

## Branches and releases

- `develop` is the default branch: every change lands there, by a commit or a pull request. `.github/workflows/ci.yml` runs on the `develop → main` pull request only, and `.github/workflows/publish.yml` on its merge. `develop` is protected by the ruleset `develop keeps its history`: never force-push or delete it.
- `main` is release-only (ruleset `main is release-only`). It moves only by merging the `develop → main` pull request, with a merge commit, never a squash, so both branches share one history, and only after its `ci` check passes: never a direct push, never an admin override. Professor's marketplace installs the plugin from `main`, so users get only released versions.
- Before cutting a release: read `docs/release.md`
- Semantic versioning: a fix is a patch; a new option or behaviour is a minor; a renamed or removed option is a major, and its CHANGELOG entry says how to migrate.
- Publishing: code is pushed and a release cut only when the owner asks.
- Git writes go through this repo's gitter, `.claude/agents/gitter.md`.
