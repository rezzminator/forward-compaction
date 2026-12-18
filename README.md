<div align="center">

# handoff-compaction

**Claude Code compaction without the wait. The model writes its own handoff while it still remembers everything, so your exact words carry through.**

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](https://docs.claude.com/en/docs/claude-code/plugins)
[![Version](https://img.shields.io/badge/version-3.0.1-blue)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](./LICENSE)
[![Tests](https://img.shields.io/badge/tests-1599%20passing-brightgreen)](#development)
[![Built with Professor](https://img.shields.io/badge/built%20with-Professor-8A2BE2)](https://github.com/rezzminator/professor)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-dark.svg">
    <img src="docs/assets/flow-light.svg" width="100%" alt="When a chat fills up. Claude Code's own compaction forks the chat: a second run reads all 214k tokens and paraphrases them into a summary, leaving 18.6k tokens, in 55 s. handoff-compaction does not fork: Claude writes its own handoff at a clean point, the plugin swaps it in in 0.085 s, and 8.0k tokens are left, your words and the handoff verbatim, in 24 s.">
  </picture>
</p>

<p align="center"><sub>Main chats, medians of 2,939 real compactions over 30 days to 2026-10-29; the full numbers are in <a href="docs/field-medians.md">docs/field-medians.md</a>. For sub-agents native is faster (21.5 s vs 28.7 s).</sub></p>

## Why

When a Claude Code chat fills its context, Claude Code compacts it. The chat stops, a second request re-reads the whole conversation and writes a summary, and the chat carries on from that summary. This has two costs:

- **You wait.** A main chat waits 55 seconds at the median and 95 at the 90th percentile, every time it compacts.
- **Your words become a paraphrase.** Your instructions, a sub-agent's brief, and what is done and what comes next are all retold by a request that never did the work.

handoff-compaction turns this around. As the context grows, the model is told how full it is. At a clean point between steps it calls one tool and writes its own handoff: the goal, your rulings, what is done, what is left, and the next action. At the next compaction the plugin swaps the old conversation for that handoff in under a tenth of a second, and no summarizer runs.

## What you get

- **Faster main-chat compactions.** The median is 24.2 s instead of 54.9 s: the time the model spends writing its handoff, plus 0.085 s to install it.
- **Less context left behind.** About 8k tokens remain instead of 18.6k, so every later request carries less.
- **Your words, verbatim.** Your newest messages that fit 4,000 words, each whole, every answer you gave to the model's questions, and the standing orders it recorded from you ("never push without asking") come through word for word.
- **Work in flight survives.** The messages after the handoff call stay exactly as they were. The files touched, the shell commands run and the task list come along too, and the skills in use as a list to load again, so a skill's text costs nothing until it is needed.
- **Every sub-agent too.** Each sub-agent compacts the same way and keeps its own brief.
- **A safety net.** A chat that never writes a handoff is compacted automatically at a ceiling, keeping your messages and its newest work.
- **A way back.** `look_back` searches the chat's own transcript from before the compaction for an exact detail the handoff left out.

## Benchmark

The same ten-turn chat, run five times on Claude Code's own compaction and five times on handoff-compaction, on Sonnet 5.5. The chat reads 180 crate records, compacts three times on both, and is asked at the end for every crate with no file open.

| Median of 5 chats | Claude Code's own compaction | handoff-compaction |
| --- | --- | --- |
| Chats that got the final answers right | 1 of 5 | **5 of 5** |
| Crate items recalled at the end | 133 of 180 | **180 of 180** |
| Cost of each compaction | $0.153 | **$0.035** (77% less) |
| Wait at each compaction | 17.4 s | **5.6 s** (68% less) |
| Tokens written per compaction | 3.0k | **768** (74% less) |
| Context of the first request after a compaction | 36.1k tokens | **28.8k** (20% less) |

- **A fair start.** Both compact at about the same context size, 114k to 120k tokens, three times a chat. Cost is at Anthropic's list prices.
- **Where native wins.** Each record also names a shelf, which the chat is asked for only in the last turn. Native recalled 24 of 180 shelves and handoff-compaction none: a frontier carries what the work has needed so far.
- **Limits.** One scenario, one model, five chats a column.

The full table with its p90 figures, the method, the notes and the commands to run it on your own account are in [docs/benchmark.md](docs/benchmark.md).

The figures in the picture at the top of this page, in [Why](#why) and in [What you get](#what-you-get) are another measurement: medians of 2,939 real compactions in long chats over 30 days, in [docs/field-medians.md](docs/field-medians.md).

### Reliability horizon

How long can a chat grow before what it read early is gone? The same ten-turn chat was stretched to about two and three times the text read per turn, three chats a cell, on Sonnet 5.5 at medium effort. It reads 36 crate records, three of them are reweighed mid-chat, and the last turn asks for every crate and the total weight with no file open.

| Chat length | Compaction | Compactions a chat | Crate items recalled | Weights recalled | Reweighed crates right | Total weight right | Cost of 3 chats |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1x | Claude Code's own | 3 | 54 of 108 | 64 of 108 | 8 of 9 | 0 of 3 | $5.80 |
| 1x | handoff-compaction | 3 to 4 | **88 of 108** | **94 of 108** | **9 of 9** | **2 of 3** | **$4.92** |
| 2x | Claude Code's own | 8 | 25 of 108 | 30 of 108 | 5 of 9 | 0 of 3 | $9.54 |
| 2x | handoff-compaction | 5 | **108 of 108** | **108 of 108** | **9 of 9** | **3 of 3** | **$8.03** |
| 3x | Claude Code's own | 9 to 10 | 24 of 108 | 27 of 108 | 3 of 9 | 0 of 3 | $17.17 |
| 3x | handoff-compaction | 5 | **104 of 108** | **105 of 108** | **9 of 9** | **2 of 3** | **$11.15** |

- **The horizon.** A native summary never carried more than 24 crates, and in the longest chats it settled at the newest 8: recall fell from 50% of items to 22% as the chat grew. handoff-compaction held 81%, 100% and 96%.
- **Blank, never wrong.** Neither side stated a wrong item or weight in any of the 18 chats, and no reweighed crate came back at its old weight. What native lost it left blank, the total weight in all 9 of its chats, though the chat's own summary files on disk held every value and no chat re-read them.
- **Where both lose.** Shelves, asked for only in the last turn, are gone on both sides: 20 of 324 on native, 28 of 324 on handoff-compaction. One handoff-compaction chat at 1x kept only 16 of 36 items.
- **Not the same compaction point.** Native compacted at 111k to 131k tokens at every length. handoff-compaction compacts when the chat stores its frontier, which came later as the turns grew: after an early first one, at about 120k tokens at 1x, 147k at 2x and 200k at 3x, so at 2x and 3x it compacted 5 times where native compacted 8 to 10.
- **Limits.** One scenario, one model, three chats a cell. Run a cell with `BENCH_CORRECTIONS=3 BENCH_FILLER_BATCHES={0|2|4} scripts/bench/bench.sh run --arm {horizon-native|horizon-fc} --runs 3 --claude {binary} --out {dir}`, score a chat with `node scripts/bench/score.mjs {run-dir}` and read what each compaction carried with `node scripts/bench/audit-compactions.mjs {run-dir}`.

## Install

You need Claude Code with function hooks, an early-access feature. The plugin is tested on Claude Code 2.1.340.

**1. Turn on function hooks and lower the compaction window**, in the shell that starts Claude Code:

```sh
export CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1
export CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000
```

Or, in the `env` block of `~/.claude/settings.json`:

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1",
    "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "100000"
  }
}
```

**2. Add the marketplace and install the plugin:**

```sh
claude plugin marketplace add rezzminator/handoff-compaction
claude plugin install handoff-compaction@professor
```

Inside a chat, the same two steps are `/plugin marketplace add rezzminator/handoff-compaction` and `/plugin install handoff-compaction@professor`.

**3. Start a new Claude Code session**, so the variables and the plugin are both loaded.

On its first session it turns on Claude Code's auto-update for the marketplace it was installed from (and sets `FORCE_AUTOUPDATE_PLUGINS=1` when Claude Code's own updater is off); turn it off in `/plugin` → Marketplaces.

Optional: to send no anonymous install count, set `HANDOFF_COMPACTION_INSTALL_PING_OFFLINE=1` (or `DO_NOT_TRACK=1`) in the environment Claude Code starts with: your shell profile, or the `env` block of `~/.claude/settings.json`. See [Install count](#install-count).

To update later:

```sh
claude plugin marketplace update professor
claude plugin update handoff-compaction@professor
```

**Why the lower window?** A plugin can hold back a compaction Claude Code asks for, but it cannot make Claude Code ask sooner. At `100000` Claude Code asks from about 63k tokens, so a sub-agent's handoff installs soon after it is written; the main chat's installs at the end of its turn either way. The plugin holds every ask until a handoff is ready or the ceiling is reached, so the lower window never compacts you early.

Coming from this repository's earlier plugin? The [CHANGELOG](./CHANGELOG.md) entry for 1.0.0, "Migrating from 0.8.0", maps every old setting.

### Renamed from forward-compaction

This plugin was called forward-compaction. What moves over by itself:

- **Installed from the professor marketplace:** the `forward-compaction` entry is now a shim. At the next session start it installs `handoff-compaction@professor` at the scope it was installed at, uninstalls itself and tells you to run `/reload-plugins`. A step that fails is shown at every session start with the commands to run by hand.
- **Folders:** at load the plugin moves `~/.local/state/forward-compaction`, and `$PLUGIN_LOG_DIR/forward-compaction` when that variable is set, into its own. Where both exist, files it lacks move in, logs are joined old lines first and its own newer files stay.
- **Variables:** a `FORWARD_COMPACTION_*` variable is still read while its `HANDOFF_COMPACTION_*` name is unset, and every session start shows an error naming it until you rename it.
- **pfm users:** `pfm install` does all of the above, renames the plugin and variables in `pfm.config.json` (keeping a backup), and `pfm doctor` warns of anything left.

## How it works

```mermaid
flowchart LR
    A[Model works] --> B{Context past<br/>a nudge point?}
    B -- no --> A
    B -- yes --> C[Nudge: write your handoff<br/>between two steps]
    C --> D[Model calls handoff_compaction:<br/>handoff stored]
    D --> E[Next compaction:<br/>facts + handoff + later messages]
    E --> A
    B -- ceiling reached,<br/>no handoff --> F[Automatic compaction:<br/>facts + newest messages]
    F --> A
```

1. **Nudge.** After a tool result, once the context has reached the nudge start (15% of the window for the main chat, 165k tokens for a sub-agent), the model reads one line saying how large its context is and asking it to call `handoff_compaction` once the step in hand has its result saved and checked, and before it reads for the next step, since a compaction drops what it has read. Another line follows every 5% (main chat) or 65k (sub-agent), and no two read alike: each is worded more firmly than the one before, from timing the call between two steps through "compact now" to a last notice, before the ceiling, that the plugin is about to compact by itself. On a 200k max context a sub-agent's 165k start lies past its 160k ceiling, so it is not nudged and is compacted mechanically at 160k. A line prints no list: a model that holds a handoff is asked for only what changed since, by item number, and one that holds none for its first. After a compaction the next nudge waits until the context has grown as much as the nudge start past the party's first reading, so a handoff never loops. Every party also has a floor: its first context reading ever; after a compaction the larger of its first two readings, because only the second request carries what Claude Code sends back (its skill, tool and agent listings); or any lower reading, which starts the notices over. Setting `HANDOFF_COMPACTION_MAIN_NUDGE_ROOM` or `HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM` makes the first nudge come that working room above the floor instead of at the nudge start.
2. **Handoff.** The model calls `handoff_compaction` with what changed since its last call, by item number. The plugin writes the change to its files on disk and installs nothing yet; a second call before the install applies on top of the first. A call with no `objective` or `next`, or one whose last field arrived as broken JSON that the plugin repaired, waits one request before it installs: the first compaction ask Claude Code makes after it is skipped, so the next request can send the rest of the frontier, and the ask after that installs it as it stands, its wake naming what it lacks. A model's response can end right after a leaked tool-call tag, so a call can arrive carrying only its first fields; a repaired field with another field after it ended nothing, and its call installs at once. A call whose whole input arrives as JSON that does not parse is repaired and read the same way, and waits only when its text reads as cut short. A call made before the context has reached the point where a notice asks only updates the handoff and compacts nothing: the reply says so, and a notice asks for the call once the context has grown enough. A main chat call that changes its model or its prompt-cache length compacts at any size, as both begin only at a compaction.
3. **Install.** A handoff stored from the notice point on installs: the main chat's at the end of its turn, and a sub-agent's at Claude Code's next compaction ask. Everything before the call is replaced by the facts the plugin recorded and the handoff, and the messages after the call are kept, as many as fit.
4. **Ceiling.** A chat that reaches 60% of its window with no handoff (80% for a sub-agent) is compacted automatically, keeping the recorded facts, its newest messages and a note that no handoff was written.

The main chat also writes its handoff when its whole work is finished, passing its final report in the same call (`reply`): the plugin delivers that text as the chat's final message, word for word, and the turn ends there. A finished chat otherwise sits on a large context until you reply, the prompt cache expires meanwhile, and your reply, whatever it says, re-sends all of it at full price. Once its context is past 100k (`HANDOFF_COMPACTION_MAIN_FINISH_START`) and has grown one nudge step above its floor, the main chat reads that rule once, and its first three nudges repeat it. A sub-agent is never asked on its own: one whose brief asks for it passes its final report in its last call, which is still written on everything it read and reaches its parent as its result, so a later message that resumes it meets a small context.

### What the model wakes up with

After a compaction the model's context holds, oldest first:

1. **A sub-agent's start, kept in place:** the messages its transcript opens with, its brief and what Claude Code attached to it, handed back untouched, then one fixed line saying its context was compacted. A compaction that follows another within the prompt cache's lifetime reads this start from the cache instead of writing it again. The main chat has none.
2. **The facts the plugin recorded as they happened:** your standing orders; anything that arrived after the handoff call; the plan file when in plan mode; for a sub-agent, the documents its brief names (below); your newest messages that fit 4,000 words, each whole and each once it reached the model (one you pull back from the queue never does), and every answer you gave (a sub-agent's brief is the first message above, not repeated here); the skills in use, each listed by name and description, its text carried only when it is pinned; the agents and background shells; the shell commands it ran; the files it touched; the task list; any files the handoff asked to carry; and the model's storage, each file by name and description under the folder it reads them from.
3. **The handoff as the plugin holds it**, each list item under its number, with an instruction to continue from its next action and to send only changes in the next call.
4. **The messages after the call, word for word**, as many as fit. Any dropped are named as not carried.

A sub-agent's brief is kept word for word, but a brief that hands its rules to a file ("build per /flight/spec.md") would lose that file's text with the context a compaction drops. So every wake of a sub-agent, handoff or mechanical, reads in the documents its brief names: each path in it, absolute or under `~`, ending in `md`, `markdown`, `txt`, `rst` or `adoc`, that the sub-agent itself opened and did not write or edit, and that its handoff does not already carry. They are read from disk at install within 40,000 characters together, the one that crosses the limit cut at its last line that fits with a line saying where to Read on, and one with no room left or that cannot be read is named as not carried. Source, data and log files a brief names are never carried this way. On a mechanical wake such a document is left out of the newest files, so it appears once.

On your screen the facts and the handoff fold to a card of at most four rows, where Claude Code's fullscreen view would otherwise draw them whole; the transcript view (ctrl+o) shows both in full. The card says what happened, draws the context before → after as a bar scaled to the window (`312k → 41k of 1M context`, the size after measured at the first request after the install), and names the frontier's items and characters, the facts, the storage files and the skills carried whole; it survives a plugin reload and a resume. Only the drawing folds: the model reads every word.

Claude Code can also precompute its own compaction summary in the background (the `/config` row "Precompute compaction"). That summary could be swapped in at the ask point and replace the handoff this plugin installs, so the plugin turns the setting off when it loads, once, and says so; a setting locked by managed settings is left on with a warning.

Every figure, limit and edge case is in the [behaviour reference](./docs/spec.md).

## The tools

### `handoff_compaction`

The model keeps its handoff as two texts and six numbered lists, and each call sends only what changed; whatever it leaves out stays:

```text
handoff_compaction({
  "objective": "…", "next": "…",
  "done": { "add": ["the parser, tested"] },
  "remaining": { "remove": [2], "edit": [{ "id": 3, "text": "…" }], "add": ["…"] },
  "storage": { "add": [{ "name": "survey", "description": "the API survey", "value": "…" }] },
  "load_files": [{ "path": "/abs/plan.md", "why": "the plan I am executing" }]
})
```

| Argument | What goes in it |
| --- | --- |
| `reply` | The final message of this turn, whole: the main chat's reply to you, or a sub-agent's message to its parent. The call ends the turn and the plugin delivers this text as that message, word for word; the call's row shows its length, never its text. A message that reaches the main chat while the reply is being written is raised again right after the turn, so it is answered next. |
| `objective`, `next` | What the work is for and what done means; the first concrete action after the compaction. A text sent replaces the one stored. |
| `orders` | Your orders that bind the rest of the work, in your exact words. They open every compaction until the model removes one by its number: one you lifted, or by itself one given only for an objective now reached, reviewed in the call that sends the next objective. |
| `decisions`, `done`, `remaining`, `blocked`, `findings` | Your rulings on how something gets done; the finished pieces, each with how it was verified; every step left, in order; what waits on whom; the model's own notes, errors and commands it will need again. |
| `storage` | Markdown files the model keeps for a later step, each with a description; every compaction lists them, and the model reads or edits them with Read and Edit. |
| `load_files` | Files to read back in after the compaction, up to 250 lines each; a binary file is named, never carried. |
| `keep_skills` | Required on every call: the loaded skills and commands the work ahead still follows, by name, `[]` when none. Each named one is carried whole; one left out is gone from the context, only its name stays, and its rules stop applying unless the model loads it again: a mode the user switched on is kept until they lift it, a manual for a step still ahead is kept, one whose step is finished is dropped. |
| `model` | The model the main chat continues on, set only when you ask for it in your own words. A name taken makes the call compact at any context size, as does each later call of main's while the switch still waits for that compaction, and it applies from main's first request after that compaction, never earlier: that request writes the cache the compaction rewrites anyway, so the switch adds only the system-and-tools prefix written once on the new model, as a prompt cache belongs to one model. A sub-agent's call, sent only when its brief asks, switches that agent alone by main's rules but for when it begins: one trial request, then every later request of that agent goes out on the new model, with no wait for a compaction, so its first one pays one prompt-cache miss, the agent's whole context written once more on the new model, and the switch ends when Claude Code names it another model, on an ask-back of its own model, or when the first answer comes from its `from`; its switch is kept in its own folder, so a resumed sub-agent keeps it. |
| `cache_1h` | `true`: the main chat's prompt cache lasts 1 hour from the compaction this call feeds; `false`: 5 minutes; left out, it stays as it is. A call that changes the length compacts at any context size: the compaction rewrites the cache anyway, so the change adds only the system-and-tools prefix written once, as a prompt cache belongs to one length. One asking the length already set changes nothing. The prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent; a sub-agent's changes nothing. `true` is also ignored while `FORCE_PROMPT_CACHING_5M=1` holds the cache at 5 minutes. |

`model` changes the model of each of main's requests as it goes out, and nothing else: Claude Code's own header and `/model` keep showing the earlier model, and your saved default model is never touched. The name is tried first with one small request, a one-word reply that counts toward the session's cost; a name Claude Code does not answer changes nothing, and the call's reply and one warning line say why. One screen line names the model that answers, and every later wake of the main chat tells it which model its requests go out on, and from the compaction the switch begins at, Claude Code's own identity text (its system prompt's environment section and the model note after each compaction) names that model, by the id that answered once one did, its knowledge-cutoff sentence dropped, so the switched chat asked its model answers with the one answering; the state file's `answered` key holds the id that answered. A fork of the main chat started while the switch is on runs on the switched model too, as it reads main's cached context. The switch survives `/reload-plugins` and a resumed chat, and ends when Claude Code gives main another model (`/model`, a relaunch, or Claude Code's own fallback); a name the trial passes that Claude Code still does not take for main (an alias of the model main is on) is answered by the earlier model and ends the switch with a warning line.

The switch reaches the requests of a turn and nothing else. Claude Code's own requests on the main chat's context take no model from a plugin and still name the earlier model: the prompt suggestion it writes after each turn, its own summary at a `/compact` you type, and the fork that writes the frontier under `HANDOFF_COMPACTION_MAIN_FORK`. In a switched chat each of them sends the conversation to the earlier model, and the prompt suggestion keeps a second prompt cache of it there, turn after turn; `"promptSuggestionEnabled": false` in Claude Code's settings stops it.

Outside the expanded view (ctrl+o, `--verbose`, an export) the call's row in the transcript draws what the call did in place of its raw arguments, and the result block under it draws nothing. Every part of the frontier is drawn on every call, changed or not: the six lists with the number of items each holds and their `+` added, `~` edited and `-` removed item numbers, whether `objective` and `next` were set, replaced or left unchanged, the storage files, the files to load, the model and the prompt-cache length when the call changes them, the characters written and the output tokens of the request that made the call, the handoff's size and the context at the call. Both token figures are Claude Code's own readings, absent until the request reports them. A failed or interrupted call keeps Claude Code's drawing, and the stored result the model reads is unchanged.

<img src="docs/assets/handoff-compaction-call.png" width="640" alt="A handoff_compaction call's row in the transcript: frontier stored, compacts before the next request. orders 6; decisions 7; done 33, two added; remaining 1, one added and one removed; blocked 0; findings 10; objective unchanged; next replaced; storage none; load_files none; wrote 2,975 chars of arguments; frontier 44,233 chars in 57 items; done split, 14 newest in the wake and 19 earlier in done-earlier.md.">

Each list takes `{add, remove, edit}`: texts to add, item numbers to remove, `{id, text}` to replace an item's text. An item's number never changes and is never reused. At a compaction each list item shows how many compactions it has passed unchanged (`[3 rounds unchanged]`), counted by the plugin, so the model sees what has gone stale and removes it. The done list shows its newest items while their texts fit `HANDOFF_COMPACTION_DONE_MAX_CHARS`; the earlier ones stand whole in `done-earlier.md` beside the handoff's files, which the compaction names by its path, and are still edited or removed by their numbers. An item leaves that file only when it is removed, or once the model has read a compaction that shows it. The call is never refused: the reply gives the new numbers and one line per change, names anything it skipped, gives the handoff's size, and says when the handoff will install; past `HANDOFF_COMPACTION_FRONTIER_WARN_CHARS` a handoff with no list item is also asked for a shorter objective and next. An item that left (removed, or the text an edit replaced) is shown by its first 80 characters, its whole text staying in the list's history file. A list, `storage` or `load_files` value sent as the text of its own JSON is read as that JSON, and one whose JSON does not parse is repaired, each with a note in the reply, and a repaired field makes the call wait one request before it installs; the reply says so and names when the frontier installs. Old call shapes are never refused: `standing_orders` entries are taken as `orders.add`, and `lifted`, `drop_files`, `drop_skills` and a `load_files` entry's `later` are answered by a note. Everything is written to disk as it arrives, and what leaves a list, a text or the storage goes to a history folder beside it, so a restarted chat keeps every number; [State on disk](./docs/spec.md#state-on-disk) has the layout.

### `look_back`

Searches the chat's own transcript from before its latest compaction for an exact detail: an error message, a value, something you said. It takes words to search for, or an entry number to read one entry whole.

## Configuration

### Options

Every option is an environment variable, set in the shell that starts Claude Code or in the `env` block of `settings.json`. The plugin has no `/config` screen. An unset or blank variable uses the default, and a bad value is named on screen and the default applies.

A **size** is a token count (`100000`), a number with a k or m suffix (`100k`, `0.6m`), or a percentage of the max context (`60%`). A **max context** is a token count, never a percentage. A **character count** is a number, a k suffix allowed (`12000`, `12k`). A **flag** is `1`, `0`, `true` or `false`. A **model list** is comma-separated parts of model ids, matched in any case; set to empty, it ignores no model.

| Variable | Type | Default | Meaning |
| --- | --- | --- | --- |
| `HANDOFF_COMPACTION_MAIN_MAX_CONTEXT` | max context | `window` | The main chat's max context, which its sizes are a percentage of: by default the window Claude Code reports, read again after `/model`. |
| `HANDOFF_COMPACTION_MAIN_CEILING` | size | `60%` | With no handoff stored, the main chat's context at which it is compacted automatically (1M window → 600k). |
| `HANDOFF_COMPACTION_MAIN_NUDGE_ROOM` | size | `unset` | Set, the main chat's first nudge goes out once its context has grown this much above its floor (its first size in the session, or after a compaction the larger of its first two sizes, or any lower size), instead of at its nudge start, and after each compaction again this much above the new floor. Held to two `NUDGE_EVERY` below the ceiling, never under one `NUDGE_EVERY`. A set room wins over the nudge start. An invalid value is named in the options errors and no room applies. |
| `HANDOFF_COMPACTION_MAIN_NUDGE_START` | size | `15%` | The main chat's context at which it is first told its size and asked to write a handoff; after a compaction the next nudge waits for this much growth past its first reading. Decides nothing while the room is set. |
| `HANDOFF_COMPACTION_MAIN_NUDGE_EVERY` | size | `5%` | How much the main chat's context grows between nudges. |
| `HANDOFF_COMPACTION_MAIN_FINISH_START` | size | `100k` | The main chat's context from which, once it has also grown one `NUDGE_EVERY` above its floor, it is told, once after each compaction, to write a handoff when its whole work is finished, before the final report, so your reply meets a small context. |
| `HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT` | max context | `model` | Every sub-agent's max context when set; unset, each sub-agent's own model's: 1M for a model id carrying `[1m]`, the main chat's window for a sub-agent on the main chat's model, and for any other the context window Anthropic's Models API states for that model, asked once per model in a session; 200k while that is not known, and the decision log says so ([Max contexts](./docs/spec.md#max-contexts)). |
| `HANDOFF_COMPACTION_SUBAGENT_CEILING` | size | `80%` | With no handoff stored, a sub-agent's context at which it is compacted automatically (160k on 200k, 800k on 1M). |
| `HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM` | size | `unset` | Set, a sub-agent's first nudge goes out once its context has grown this much above its floor (its first size, or after a compaction the larger of its first two sizes, or any lower size), instead of at its nudge start, and after each compaction again this much above the new floor. Held to two `NUDGE_EVERY` below the ceiling, so a sub-agent on a 200k max context is still nudged before its 160k ceiling, and never under one `NUDGE_EVERY`. A set room wins over the nudge start. An invalid value is named in the options errors and no room applies. |
| `HANDOFF_COMPACTION_SUBAGENT_NUDGE_START` | size | `165k` | A sub-agent's context, a token count the same on every max context, at which it is first nudged; after a compaction the next nudge waits for this much growth past its first reading. On a 200k max context it lies past the 160k ceiling, so that sub-agent is never nudged and is compacted mechanically at 160k; on 1M it is nudged at 165k, then 230k. Decides nothing while the room is set. |
| `HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY` | size | `65k` | How much a sub-agent's context grows between nudges. |
| `HANDOFF_COMPACTION_CEILING_NATIVE` | flag | `0` | `1`: at the ceiling with no handoff, Claude Code's own summary runs instead of the automatic compaction. |
| `HANDOFF_COMPACTION_IGNORE_MODELS` | model list | `haiku` | Models that get no nudge and are compacted by Claude Code's own summary at `HANDOFF_COMPACTION_IGNORE_CEILING`; they are not offered `handoff_compaction`, and a call of it stores nothing ([Ignored models](./docs/spec.md#ignored-models)). |
| `HANDOFF_COMPACTION_IGNORE_CEILING` | size | `250000` | The ceiling of every party, main chat and sub-agent, on an ignored model: Claude Code's own summary runs there, whatever `HANDOFF_COMPACTION_CEILING_NATIVE` says, never the automatic compaction; the party's own ceiling applies when it is lower (160k on a 200k sub-agent). Below it, its compaction asks are held. Claude Code must ask past it: with `CLAUDE_CODE_AUTO_COMPACT_WINDOW` at `100000` it asks before every request from about 63k. |
| `HANDOFF_COMPACTION_KEEP_SKILLS` | name list | `none` | Skills and commands whose text every compaction carries whole, comma-separated, `*` for all of them; a skill file's `handoff-compaction-keep: true` frontmatter does the same. Every other one is listed by name and description. |
| `HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS` | name list | `none` | Agent types, comma-separated (`flights:lander`), whose handoff_compaction call compacts at any context size: for an agent whose definition tells it when to shed its context. A sub-agent of any other type compacts only from its nudge start on; below it, a call only updates its frontier. |
| `HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS` | token count | `25000` | The size of the frontier the plugin holds (every live item, the objective and next), in tokens at 2 characters a token, past which it is over-sized: each compaction shows an ATTENTION block before the frontier and every notice names `frontier_rewrite`, the tool that rewrites the whole frontier from scratch in place of that compaction's `handoff_compaction` call, saving the frontier it replaced whole to `frontier-replaced.md` beside the handoff's files. Only said, never enforced: a `handoff_compaction` call still stores and compacts. `0` turns the flow off and `frontier_rewrite` is not registered. |
| `HANDOFF_COMPACTION_FRONTIER_WARN_CHARS` | character count | `12000` | The size of the frontier the plugin holds (every live item, the objective and next) past which a handoff_compaction result asks for a shorter objective and next, when the frontier holds no list item; a frontier whose lists hold items is asked nothing. Nothing is cut and no call is refused. |
| `HANDOFF_COMPACTION_DONE_MAX_CHARS` | character count | `12000` | The characters of done item texts a compaction shows, newest item first and the newest always; the earlier done items are listed whole in `done-earlier.md` in the session's folder, which the compaction names, and a call's reply says how many stay and how many are in the file. |
| `HANDOFF_COMPACTION_DEBUG` | flag | `1` | `0`: no `debug.jsonl`, the row the plugin writes at every step. |
| `HANDOFF_COMPACTION_MAIN_FORK` | flag | `0` | `1`: a `/compact` you type in an idle main chat gets a frontier a fork writes, in place of Claude Code's own summary: the plugin forks the conversation through `$.model.fork` with a fixed prompt and the stored lists, numbered, stores the fork's reply as one `handoff_compaction` call and installs it in that same ask. Text typed after `/compact` goes into the fork's prompt. A `/compact` typed while a turn runs, or a fork that fails, gets Claude Code's own summary, as with the option off. Everywhere else the model writes its own frontier: nudges, the finish notice and every automatic compaction are unchanged, and sub-agents never fork. |
| `HANDOFF_COMPACTION_MAIN_FORK_EFFORT` | `low`, `medium`, `high`, `xhigh` or `max` | `unset` | The effort the fork names; unset, it names none and thinks at the session's level. A level other than the session's can cost a cache write of the whole conversation on a model that takes effort per request only. |

An example `settings.json`:

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1",
    "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "100000",
    "HANDOFF_COMPACTION_MAIN_CEILING": "60%",
    "HANDOFF_COMPACTION_IGNORE_MODELS": "haiku"
  }
}
```

### Logs

The plugin writes its logs to `~/.local/state/handoff-compaction/logs/`, or to `$PLUGIN_LOG_DIR/handoff-compaction/` when `PLUGIN_LOG_DIR` is set:

- `decisions/{session}.jsonl`: every handoff stored, nudge sent and compaction decided, one file per session.
- `errors.jsonl`, `warnings.jsonl`, `info.jsonl`, and `debug.jsonl` while `HANDOFF_COMPACTION_DEBUG` is on.
- `issues.md`: notes a model appends when the plugin gave it trouble.

Only errors reach the screen, besides the one line a model switch says when it begins, ends or refuses a name. Logs never hold handoff or transcript text, and the log files rotate on their own; [State on disk](./docs/spec.md#state-on-disk) has the sizes and retention.

## Install count

At each session start, handoff-compaction sends at most one anonymous ping per UTC day, in the
background, to `https://install-ping.rezzminator.workers.dev/v1/ping`, so the project can count real installs; the
session start never waits for it. The ping carries exactly: a random id (a UUIDv4 generated once and kept in
`${XDG_STATE_HOME:-$HOME/.local/state}/handoff-compaction/install-id`, never derived from the machine or you), the product
`handoff-compaction`, the version from the plugin's manifest, the OS and CPU architecture (read with `uname -s -m`), an
empty plugin list, and the event: `install` until a ping is stored, `daily` after that. The day of the last stored
ping is kept beside the id in `install-ping-day`; both files are private (0600, in a 0700 directory). The counter
stores one row per day and id, with the country Cloudflare places the request in (a two-letter code); it never stores your IP address, user name or request headers, and the ping carries
no prompt, path, setting or session data.

Set `HANDOFF_COMPACTION_INSTALL_PING_OFFLINE=1` or `DO_NOT_TRACK=1` (any value but `0` or `false`) to turn it off: nothing
is sent and no file is created. Nothing is sent under CI (`CI` set to anything but `0` or `false`, or
`GITHUB_ACTIONS=true`) or from handoff-compaction's own tests. A failed ping is logged as an `install-ping-failed` warning
and not retried until the next session start.

## Limits

- **Sub-agents are slower to compact.** Writing a handoff takes a sub-agent 28.7 s at the median, against 21.5 s for Claude Code's summary. The gain there is what the handoff keeps, not speed.
- **Your own `/compact` runs Claude Code's summary.** A pending handoff does not install, and the screen says so; its lists stay for the next one.
- **A quit before the install keeps the handoff and the install.** The lists, the recorded facts and the pending install stay on disk: a restarted chat keeps every number, and its next compaction installs the handoff.
- **A sub-agent's window is asked online.** For a sub-agent on another model than the main chat, the plugin asks Anthropic's Models API for that model's context window, once per model in a session, with the session's own login. Where it gets no answer (no Anthropic login, as with a third-party provider; `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`; no network), the sub-agent is measured against 200k and `warnings.jsonl` says why; `HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT` sets the figure instead, and then nothing is asked. Set it to `200k` with `CLAUDE_CODE_DISABLE_1M_CONTEXT`, since the API states a model's own window.
- **Function hooks are early access** and may change between Claude Code releases.

## FAQ

<details>
<summary><b>What if the model never writes a handoff?</b></summary>

It is reminded at each nudge point, more firmly each time. At its ceiling (60% of the main chat's window, 80% of a sub-agent's, by default) the plugin compacts it automatically: the recorded facts and its newest messages, with a note that no handoff was written. Set `HANDOFF_COMPACTION_CEILING_NATIVE=1` to let Claude Code's own summary run there instead.
</details>

<details>
<summary><b>Does a sub-agent with a <code>tools:</code> allowlist get the tool?</b></summary>

The plugin cannot see a sub-agent's tool list, so it nudges it anyway, and the nudge tells it to carry on if the tool is not in its list. Such a sub-agent is compacted automatically at its ceiling, keeping its brief, the list of its skills and its newest messages.
</details>

<details>
<summary><b>Why not use the <code>PreCompact</code> hook?</b></summary>

The classic `PreCompact` hook fires for a sub-agent's compaction without the agent's id, so it cannot tell which chat is compacting ([#91910](https://github.com/anthropics/claude-code/issues/91910)). Function hooks carry `agentId` on `session.compact`, which is what this plugin decides on.
</details>

<details>
<summary><b>Does a handoff survive a restart or <code>claude --resume</code>?</b></summary>

Yes: the lists, the recorded facts (your messages, notices, skills, files touched, commands run) and the plugin's own state, the pending install included, live on disk in the session's folder under `~/.local/state/handoff-compaction/`, so a plugin reload and a resumed chat carry on as if nothing had stopped. A chat begun on an earlier build has its facts read once from its transcript. A sub-agent's process that ended does not come back. The first load moves an earlier build's files to `history/legacy-layout/` in that folder; to go back to that build, move them back to the folder's root; they hold the values of that first load, not later changes.
</details>

<details>
<summary><b>Could compaction be started from a plugin instead?</b></summary>

Not yet for sub-agents: a plugin can only answer Claude Code's compaction ask, which is why the install step lowers the window. Letting a plugin start one directly is requested upstream in [anthropics/claude-code#91870](https://github.com/anthropics/claude-code/issues/91870#issuecomment-5848066352).
</details>

## Development

```sh
npm install
npm test              # unit, adapter, replay and layout tests
npm run typecheck
npm run validate:plugin
npm run replay:record # records a live replay fixture (a paid Claude Code session)
```

The [behaviour reference](./docs/spec.md) is the plugin's full specification. Pull requests go to `develop`; `main` holds only releases, and `make release-check` runs the release checks locally.

## Built with Professor

handoff-compaction is built and maintained with [Professor](https://github.com/rezzminator/professor), a discipline layer for Claude Code, Codex and OpenCode that runs long orchestrations of sub-agents. Keeping their work intact across compactions is why this plugin exists.

## License

MIT

<sub>Keywords: Claude Code compaction · model-written handoff · handoff compaction · sub-agent compaction · self-compaction · context window management · CLAUDE_CODE_AUTO_COMPACT_WINDOW · Claude Code plugin · function hooks · Claude Mods · multi-agent orchestration</sub>
