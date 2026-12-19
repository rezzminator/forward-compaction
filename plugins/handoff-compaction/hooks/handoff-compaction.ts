import type { EngineInterface, On, PluginOptions, Register, SessionCompactInput, SessionCompactResult, ToolCallResult, TurnStartInput, TurnStepInput, TurnStepResult, TurnCompleteInput, PromptSubmitInput, SessionAppendInput, SkillPromptInput, AgentSpawnInput, AgentSpawnResult } from 'claude-code';
import { autoUpdateStart } from '../src/auto-update'; import { precomputeNotice, precomputeOff } from '../src/precompute';
import { installPingSend, type InstallPingIo } from '../src/install-ping';
import { bounded, chainsSettled, fsAborted, hookAborted, unlessAborted, untilAborted } from '../src/bounded';
import { applyCall, experimental, isAbsolutePath, parseCall, loadFileNote, readLoadFiles, receipt, LOAD_FILE_MAX_CHARS, toolInput, type FileCheck, type LoadFile } from '../src/frontier';
import { descriptionOf, keepLines, keepOutcome, pinnedBy, skillSplit, skillsNamed } from '../src/carry';
import { doneLines, doneSizes, emptyHeld, frontierSize, num, sizeLines, TEXTS, type Held } from '../src/lists';
import { absent, DONE_EARLIER_FILE, DONE_EARLIER_FILES, loadParty, partyRoot, STATE_DIR, notSaved, NO_FOLDER, unreadMeans, type FileProblem, type Fs } from '../src/disk'; import { stateRetentionArgv, STATE_RETENTION_DAYS } from '../src/state-retention'; import { renameFolders } from '../src/rename';
import { storageApply, storageHeld } from '../src/storage';
import { keptOrders } from '../src/orders';
import { answersOf, workOf, type CallAnswer } from '../src/work';
import { newLedger, markStart, addEntry, deliveryOf, enteredOf, holdSubmitted, runStartOf, dropRunStart, resolveSpawn, attributeSkill, shellsOf, factsFor, isUserOrigin, keyOf, originKind, rowText, type Ledger, type PartyKey, type Submitted } from '../src/ledger'; import { restartFacts, restartKeep, restartParty, restartSession, restartShells, restartReplyOf, restartTranscript } from '../src/restart';
import { KeptCopies, splitAtCall } from '../src/kept';
import { PLUGIN_VERSION, buildWake, forkWake, mechanicalWake, landedLine, recentFiles, type AgentRow, type Landing } from '../src/wake';
import { briefFiles, readBriefFiles } from '../src/brief-files';
import { copyRow, RAISE_TEXT, rowKey, WAKE_OPENING, wakeHead, wakeHeld, wakeRow, type WakeCard } from '../src/wake-row';
import { callKey, callResultRow, callRow, type CallMeasure } from '../src/call-row';
import { planFrom, planRead, PLAN_ROWS, type WakePlan } from '../src/plan';
import { askAborted, forwardAborted, IGNORED_CALL, ignoredCall, callWaits, decide, replyStep, installWarnings, turnEndDoor, readingTokens, knownTrigger } from '../src/decide';
import { callCompacts, DEFAULT_TOOL, k, noticeFor, nudgeLevel, nudgeStart } from '../src/nudge'; import { frontierTokens, oversized, replacedSave, rewriteApply, rewriteReceipt, rewriteWake, mentionsReplaced } from '../src/frontier-rewrite'; import { doneEarlierEmptiedLine, oversizedLine, replacedSavedLine, replacedUnsavedLine } from '../src/frontier-rewrite-text';
import { forkEndLine, forkIdle, forkPrompt, forkReply, forkRow, forkStartLine, forkTrailing, type ForkFailure, type ForkRowInput } from '../src/fork';
import { heldShown, Parties, type Judging } from '../src/parties';
import { afterEstimate, askPointOf, charsPerToken, ignoredMarks, partyMarks, startWarnings, apiChars, type AskPoint, type Marks, type UsageBreakdown } from '../src/window';
import { unseenCompaction } from '../src/unseen';
import { parseLookBack, boundaryArgv, boundaryLine, searchArgv, entryArgv, namesArgv, processOutput, parseEntries, toolNames, resultIds, searchResults, entryResult, manualTranscriptCall, lookBackNotice, findTranscriptArgv, firstFound, type LookBackResult } from '../src/look-back';
import { DecisionWriteError, hookRow, sessionLogPath, runCwd, retentionArgv, DECISION_HOLD_ROWS, decisionFailure, endReport, SkipFold, sessionLogId, pluginLogEvent, decisionLine, pluginLogDiagnostic, decisionAppend, levelShown, outsideCause, type LogHost } from '../src/log';
import { levelFlushDue, levelRow, LevelStall, onScreen, pluginLogDir, PluginLogQueue, requeueRows, type PluginLogIo, type PluginLogLevel, type PluginLogFields } from '../src/plugin-log';
import { resolveOptions, subagentWindow, type OptionEnvironment, type ResolvedOptions, type SubagentWindow, readOptionVarInto } from '../src/options';
import { ModelWindows } from '../src/model-window';
import { switchAnswered, switchAsk, switchCompacted, switchCompacts, switchFollow, switchFollowed, switchForkModel, switchMissed, switchPassed, switchPicked, switchOn, switchStep, switchUnrestored, switchIdentity, SWITCH_RESTORE_WAIT_MS, SWITCH_TRIAL, type ModelSwitch, type SwitchFollow, type SwitchOutcome, type SwitchTrial } from '../src/model-switch'; import { cacheAsk, cacheCompacts, cacheForced, cachePassed, cacheSetLine, type CacheTtl } from '../src/cache-ttl';
import { TOOLS, toolsToRegister, ENSURE_TOOLS_TIMEOUT_MS, END_CORE_RESERVE_MS, PENDING_BEFORE_CONFIG, nextTry, holdPending, type ToolKind } from '../src/register';

// Thin adapter: every decision lives in src/. Each hook catches its own failures, logs them with context and lets the compaction through.

type Row = Record<string, unknown>;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

type State = {
  /** True while a session start's install ping is in flight: a start meanwhile begins none. */
  pinging: boolean;
  config: ResolvedOptions;
  ignoredOptions: string[]; // The names of the options handed to `register`: none is read, the environment is the only home of an option.
  pluginLog?: PluginLogQueue; pluginLogDir?: string; pluginInitialized: boolean;
  pluginRows: Omit<PluginLogFields, 'plugin' | 'version' | 'session'>[]; pluginWriting: Promise<void>; pluginFailing: boolean;
  started?: Promise<void>;
  configured?: boolean; // True once `start` has applied the environment layer to `config`: before it, `config` holds the defaults alone.
  home?: string; // The home directory, for the log directories.
  toolNames: Partial<Record<ToolKind, string>>; // Each tool's full name once registered.
  configDir?: string; // The Claude config directory, where transcripts are found.
  sessionId?: Promise<string>; // Cached session id for the transcript lookup; no process runs.
  restored: Map<PartyKey, Promise<void>>; // Parties whose kept prompts, skills and held frontier are put back this process, or being put back (restoreKept).
  toolTries: Record<ToolKind, number>; toolDue: Record<ToolKind, number>; // How many times registering each tool was tried, and when ($.clock ms) each unregistered one is next tried (register.ts `nextTry`; 0 before any try).
  registering?: Promise<void>; // The registration in progress: hooks that need a tool wait on it, so none registers twice.
  toolsAbandoned?: boolean; // Registering the tools has not finished within ENSURE_TOOLS_TIMEOUT_MS: no hook waits on it until it settles, and a late finish still names the tools.
  toolsSettled?: boolean; // Every tool is registered: no hook registers or sets a timer again.
  warned: Set<string>; pending: string[]; pendingLost: number; // pendingLost: rows that found no room while the environment layer was read (register.ts `holdPending`), counted in one row once it is.
  logFailures: Set<string>; // The log-write failures already shown: a log that cannot be written fails every flush the same way, and the user hears each failure once.
  rowsWriting: number; // Rows the decision append in flight carries; 0 when none is.
  levelRowsWriting: number; // Level-log rows queued or being written: what a cut end flush may lose from the level log.
  levelLinks: number; levelBatched: number; levelStall: LevelStall; // Level-log rows whose write is chained, rows queued for the burst's one append, and the chain's stall clock.
  skips: SkipFold; // Routine skips fold into one `skips` row per streak.
  levelSkips: SkipFold; // The same fold for the level log, which writes whether or not the decision log is on.
  retained?: boolean; // Old sessions' logs were cleaned up once this session (or tried).
  writeError?: string; // Why the last decision append failed, while its rows wait in `pending`; cleared by the next append that succeeds.
  rowsDropped?: { rows: number; error: string }; // Rows the hold let go this session, and the failure that dropped the last of them: counted at session end.
  logPath?: Promise<string | undefined>;
  writing: Promise<void>;
  parties: Parties; ledger: Ledger; sent: Set<number>; // sent: the ledger seqs a facts journal holds, written or read back (restart.ts)
  inFlight: Map<string, { party: PartyKey; tool: string }>; // Skill and Agent calls running now, by tool_use_id: the party that made each, for skill attribution and a spawn's parent.
  pendingCommand?: string; submitted: Submitted[]; // The command main typed, until its first step: a skill it expands is main's; what the user submitted that has not entered main's conversation yet, oldest first (ledger.ts `enteredOf`), in memory alone.
  pendingSpawns: Set<string>; // agent.spawn calls running now: a skill loaded meanwhile is a preload of the one spawn.
  knownAgents: Map<string, string>; unswitched: Set<PartyKey>; // Sub-agents spawned here, id to type: an ask for any other agent id is the engine's own (C6); parties whose request went out unswitched past main's restore's bound, until it lands (switchUnswitched).
  mainModel?: string; mainWindow?: number; cachePending?: CacheTtl; cacheSet?: CacheTtl; // Main's prompt-cache length a call's cache_1h asked, set at main's next compaction (cache-ttl.ts), and the length last set so, kept in main's state.json (restart.ts `SessionKept`, the length set only while this process's variable says it); Main's model as its last step named it (a sub-agent on that model id is measured against main's window), and its window as `$.session.usage()` last reported it: main's max context unless HANDOFF_COMPACTION_MAIN_MAX_CONTEXT is set.
  windows: ModelWindows; // Every other sub-agent model's window, as the Models API stated it this session.
  apiAsk?: AskPoint; breakdown?: UsageBreakdown; // Claude Code's ask point and the breakdown it was read from, at session start and each main-window read.
  calls: Map<string, CallMeasure>; cards: Map<string, WakeCard>; copies: KeptCopies; tablesRead?: Promise<boolean>; // What Claude Code measured of each handoff_compaction call's request, by `callKey`, and each install's card, by its row's key (wake-row.ts `rowKey`): what their rows draw; the messages an install kept, so a kept prompt is recorded once and a kept prompt or reply draws once (kept.ts `KeptCopies`). Each is the session's table in `$.state` (tablesOf, keepTables), held here once read.
  installedSince: Set<string>; // Parties this plugin compacted since their last reading: a fall in that reading is no unseen compaction.
};

/** What every message a wake builds opens with (wake-row.ts `WAKE_OPENING`): only such a row's text is hashed for its card. */
const WAKE_PREFIX = WAKE_OPENING.facts.slice(0, WAKE_OPENING.facts.indexOf(':') + 1);

/** A line on the user's screen: Claude Code already names the plugin in front of it, so the line never names it again. */
function show($: EngineInterface, line: string): void { $.ui.log(screenLine(line)); }

const screenLine = (line: string): string => line.replace(/^handoff-compaction: /, '');

/** Every line said lands in the decision log as a `said` row; only an error reaches the screen, or a line said `shown` (a model switch's begin and end). A line said with its diagnostic row is one level-log entry: the row's, at the level said. */
function say(st: State, $: EngineInterface, line: string, level: PluginLogLevel = 'error', row?: Row, shown = onScreen(level)): void { // warning, info and debug rows go to their files, or nowhere when no log can hold them
  const diagnostic = row === undefined ? undefined : pluginLogEvent({ line: screenLine(line), ...row });
  plog(st, $, diagnostic !== undefined ? { ...diagnostic, level } : { level, event: 'said', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#say' });
  if (shown) show($, line);
  record(st, $, { event: 'said', line: screenLine(line), shown });
  if (row !== undefined) record(st, $, row, diagnostic === undefined);
}

/** Level logging is off the work path; failures report through show, never recursively through say. */
function plog(st: State, $: EngineInterface, fields: Omit<PluginLogFields, 'plugin' | 'version' | 'session'>): void {
  const queue = st.pluginLog;
  if (queue === undefined) { if (!st.pluginInitialized) st.pluginRows.push(fields); return; }
  let rows = 1;
  let held = false; // this row waits in the queue for a later row's append
  const stall = st.levelStall.arrive(Date.now(), st.pluginLogDir, st.levelRowsWriting); // plugin-log.ts `LevelStall`
  if (stall) (show($, stall.line), record(st, $, stall.row, false));
  st.levelRowsWriting += rows;
  st.levelLinks++;
  st.pluginWriting = st.pluginWriting.then(async () => {
    let session: string | undefined;
    let sessionError: string | undefined;
    try { session = await $.session.id(); }
    catch (error) { sessionError = `handoff-compaction: reading the plugin log session id failed: ${message(error)}; row has no session`; }
    const now = await $.clock.now();
    if (sessionError !== undefined) {
      rows++;
      st.levelRowsWriting++;
      queue.add(levelRow({ plugin: 'handoff-compaction', version: PLUGIN_VERSION, level: 'error', event: 'plugin-log-session-error', msg: screenLine(sessionError), where: 'hooks/handoff-compaction.ts#plog' }, now));
      show($, sessionError);
    }
    queue.add(levelRow({ plugin: 'handoff-compaction', version: PLUGIN_VERSION, ...fields, msg: pluginLogDiagnostic(fields.msg), ...(session ? { session } : {}) }, now));
    st.levelBatched += rows;
    if (!levelFlushDue(st.levelLinks, st.levelBatched)) return void (held = true); // a burst of rows is one append process: its last row, or its row that fills a batch, writes them all
    [rows, st.levelBatched] = [st.levelBatched, 0];
    const out = await queue.flush(pluginLogIo($));
    // The library says its own line once per failing streak, and writes the rows its hold let go as an error row.
    if (out.screen !== undefined) pluginLogFailed(st, $, out.screen, out.error ?? '', out.held);
    st.pluginFailing = out.held !== 0;
  }).catch((error) => {
    const cause = message(error);
    if (!st.pluginFailing) pluginLogFailed(st, $, `handoff-compaction: plugin log ${st.pluginLogDir} failed: ${cause}; ${rows} ${rows === 1 ? 'row is' : 'rows are'} lost`, cause, 0);
    st.pluginFailing = true;
  }).finally(() => { st.levelLinks--; if (!held) (st.levelRowsWriting -= rows, st.levelStall.wrote(st.levelLinks, Date.now())); });
}

/** The plugin-log writer's host doors: runs with the cwd `pluginLogCwd` gives (`/` for an absolute log folder) under a 15 s bound, a timeout harmless to v2. */
function pluginLogIo($: EngineInterface): PluginLogIo {
  return { run: (argv, cwd) => $.process.run(argv, { ...(cwd === undefined ? {} : { cwd }), timeoutMs: 15_000 }).catch((error) => { throw new Error(`$.process.run failed: ${message(error)}`); }), read: (path) => $.fs.read(path), stat: (path) => $.fs.stat(path) };
}
/** The decision-log append's host doors, built here so no `$` crosses an import. */ function decisionLogHost($: EngineInterface): LogHost { return { process: { run: (argv, init) => $.process.run([...argv], init) }, fs: { read: (path) => $.fs.read(path), stat: (path) => $.fs.stat(path) } }; }
/** Once per failing streak: the line on the screen, and a decision row that maps to no level, so it never recurses into the failing log. */
function pluginLogFailed(st: State, $: EngineInterface, line: string, error: string, held: number): void {
  show($, line);
  record(st, $, { event: 'plugin-log-failed', dir: st.pluginLogDir ?? null, error, held });
}

// Rows queue in memory; each flush appends them to the session's file through the append script, under its lock, so a resumed session keeps its earlier rows, no row is rewritten and no other chat shares the file.
function record(st: State, $: EngineInterface, row: Row, levelRow = true): void {
  dbg(st, $, `row:${String(row.event)}`, row); // every decision row, whole, before any fold
  const ts = new Date().toISOString(); // one stamp for both logs. Folded first: a held-ask streak reaches the level log as its first row and one `skips` row.
  if (levelRow) for (const event of st.levelSkips.add({ ts, ...row }).map(pluginLogEvent)) { const diagnostic = levelShown(event, st.warned, st.pluginInitialized && !st.config.debug); if (diagnostic !== undefined) plog(st, $, diagnostic); }
  // The decision log's file may come from the environment, which `start` reads: a row before that waits, so the session's one file is chosen from the full config. `settleConfig` writes what waited.
  if (!st.configured) {
    st.pendingLost += holdPending(st.pending, st.skips.add({ ts, ...row }).map((out) => decisionLine(out, PLUGIN_VERSION)));
    return;
  }
  if (!st.config.logFile) return;
  for (const out of st.skips.add({ ts, ...row })) st.pending.push(decisionLine(out, PLUGIN_VERSION));
  flushDecisions(st, $);
}

/** What every party is judged by now: main's max context known, and the ignore list. */
const judging = (st: State): Judging => ({ mainKnown: st.config.main.maxContext !== undefined || st.mainWindow !== undefined, ignore: st.config.ignoreModels });

/** A party's ignore judgement, written as an `ignore` row when it is new or has changed, and kept with its model in `$.state`, so a plugin reload writes no row for a judgement that holds. A judgement that turns `ignored` or stops being it has the party's loop ask for its tool list again (the `tool.offer` hook): the changed list goes out at its next compaction, the prompt cache kept, and the declined call answers meanwhile. */
async function judge(st: State, $: EngineInterface, key: PartyKey, signal?: AbortSignal): Promise<void> {
  await restoreKept(st, $, key, signal);
  const before = st.parties.get(key).judged, row = st.parties.judged(key, judging(st)); if (row && (before === 'ignored') !== (row.judged === 'ignored')) $.ui.invalidate('tool.offer', key === 'main' ? undefined : { agentId: key.slice('agent:'.length) });
  if (row) record(st, $, row); // the judgement and its model are kept in the party's state.json (restart.ts `restartKeep`)
}

/** A debug row (`debug.jsonl`) while HANDOFF_COMPACTION_DEBUG is on: numbers as the API gave them. */
function dbg(st: State, $: EngineInterface, event: string, detail: Row): void {
  if (st.config.debug) plog(st, $, { level: 'debug', event, msg: event, where: 'hooks/handoff-compaction.ts', detail });
}

/** Marks the config as final and writes the rows that waited for it, or drops them when no decision log is on. */
function settleConfig(st: State, $: EngineInterface): void {
  if (st.configured) return;
  st.configured = true;
  if (!st.config.logFile) {
    st.pending.length = 0;
    st.skips.drain();
  } else {
    st.pendingLost += holdPending(st.pending, st.skips.drain().map((out) => decisionLine(out, PLUGIN_VERSION)));
    if (st.pendingLost > 0) st.pending.push(decisionLine({ ts: new Date().toISOString(), event: 'rows-lost', rows: st.pendingLost, why: `more than ${PENDING_BEFORE_CONFIG} rows came before the environment layer was read` }, PLUGIN_VERSION));
    if (st.pending.length > 0) flushDecisions(st, $);
  }
}

/** `last`: the session-end flush, after which no write comes, so a failure promises none. */
function flushDecisions(st: State, $: EngineInterface, last = false): void {
  const file = st.config.logFile;
  if (!file) return;
  st.logPath ??= $.session.id().then(
    (id) => sessionLogPath(file, id),
    (error) => {
      // The level log is independent of the decision log that is off.
      const line = `handoff-compaction: reading the session id failed: ${message(error)}; the decision log is off for this session`;
      plog(st, $, { level: 'error', event: 'decision-log-session-error', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#flushDecisions', detail: { error: message(error) } });
      show($, line);
      return undefined;
    },
  );
  // Taken now: rows queued before a /clear go to the ending session's file even when they are written after startOver.
  const logPath = st.logPath, pending = st.pending;
  // The failure line names the session's own file: the configured logFile is only its template (`decisions/.jsonl`).
  let named: string = file;
  st.writing = st.writing
    .then(async () => {
      const path = await logPath;
      if (path) named = path;
      const rows = pending.splice(0);
      if (!path || rows.length === 0) return;
      st.rowsWriting = rows.length;
      try { await decisionAppend(decisionLogHost($), path, rows, st.writeError !== undefined || !st.retained); st.writeError = undefined; } catch (error) {
        // The `$` of an abandoned dispatch (an interrupt, a rejected tool) aborts its run: the batch goes back to the front of the queue and the next flush, under a live dispatch, writes it. A run rejected after its child appended them writes them twice: a duplicate row, never a lost one; a child killed mid-row leaves a torn line, and the append script starts the retried rows on a line of their own.
        st.writeError = message(error);
        const dropped = requeueRows(pending, rows, DECISION_HOLD_ROWS);
        if (dropped > 0) st.rowsDropped = { rows: (st.rowsDropped?.rows ?? 0) + dropped, error: message(error) };
        throw new DecisionWriteError(message(error), rows.length, dropped);
      }
      st.rowsWriting = 0; // written: no longer in flight while the cleanup runs
      // Once per session, after its first rows are written: they never wait behind the cleanup.
      if (!st.retained) {
        st.retained = true;
        await retainLogs(st, $, file, path);
      }
    })
    .finally(() => { st.rowsWriting = 0; })
    // Screen and level log only, once per distinct failure (decisionFailure's key): never queue another decision write.
    .catch((error) => {
      const { line, key, quiet } = decisionFailure(named, error, last);
      if (quiet || st.logFailures.has(key)) return void (quiet && dbg(st, $, 'decision-write-aborted', { error: message(error) }));
      st.logFailures.add(key);
      plog(st, $, { level: 'error', event: 'decision-log-write-error', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#flushDecisions', detail: { error: message(error) } });
      show($, line);
    });
}

/** Once per session, after its first append: old sessions' logs beside this one go, then old sessions' state folders; each failure is told once, in both logs, and the log goes on. */
async function retainLogs(st: State, $: EngineInterface, file: string, path: string): Promise<void> {
  const runs = [{ argv: retentionArgv(file, path), cwd: runCwd(file, path), what: `old decision logs beside ${path}`, event: 'decision-retention-failed' }, ...(st.home === undefined ? [] : [{ argv: stateRetentionArgv(st.home, sessionLogId(file, path)), cwd: { cwd: '/' }, what: `session folders unchanged for ${STATE_RETENTION_DAYS} days under ~/${STATE_DIR}`, event: 'state-retention-failed' }])];
  for (const { argv, cwd, what, event } of runs) try {
    const out = await $.process.run(argv, { ...cwd, timeoutMs: 15_000 });
    if (out.exitCode !== 0) throw new Error(out.stderr.split('\n')[0]?.trim() || `the retention script exited ${out.exitCode}`);
  } catch (error) {
    const line = `handoff-compaction: cleaning up ${what} failed: ${message(error)}; they stay`;
    say(st, $, line, 'warning', { event, where: 'retainLogs', file, error: message(error), line: screenLine(line) });
  }
}

/** After a /clear or a resume: main's conversation is a new one, under a new session id and its own decision log file. */
function startOver(st: State): void { Object.assign(st, { sessionId: undefined, logPath: undefined, pending: [], retained: false, writeError: undefined, rowsDropped: undefined }); }

/** Says `line` once per `key`; its row's event is the key's stem and its `where` the function that raised it. */
function warnOnce(st: State, $: EngineInterface, where: string, key: string, line: string, level: PluginLogLevel = 'warning'): void {
  if (st.warned.has(key)) return;
  st.warned.add(key);
  say(st, $, line, level, { event: key.split(':')[0]!, where, key, line });
}

/** The environment variable of each option, by name, then its forward-compaction name (`renamedFromVar`) read when it is unset. Claude Code reads only a name spelled as a string literal, so each is written out here (the key and the calls); a test holds them to `OPTION_ENV`. The install count's off switch is read for the rename's notice alone: the install count reads it itself. */
async function readOptionEnv($: EngineInterface): Promise<Pick<OptionEnvironment, 'vars' | 'readErrors'> & { renamed: string[] }> {
  const env = { vars: {} as Record<string, string>, readErrors: [] as string[], renamed: [] as string[] }, readOptionVar = (name: string, get: () => Promise<string | undefined>, getRenamedFrom: () => Promise<string | undefined>): Promise<void> => readOptionVarInto(env, name, get, getRenamedFrom);
  await Promise.all([readOptionVar('HANDOFF_COMPACTION_INSTALL_PING_OFFLINE', () => $.env.get('HANDOFF_COMPACTION_INSTALL_PING_OFFLINE'), () => $.env.get('FORWARD_COMPACTION_INSTALL_PING_OFFLINE')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_MAX_CONTEXT', () => $.env.get('HANDOFF_COMPACTION_MAIN_MAX_CONTEXT'), () => $.env.get('FORWARD_COMPACTION_MAIN_MAX_CONTEXT')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_CEILING', () => $.env.get('HANDOFF_COMPACTION_MAIN_CEILING'), () => $.env.get('FORWARD_COMPACTION_MAIN_CEILING')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_NUDGE_ROOM', () => $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_ROOM'), () => $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_ROOM')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_NUDGE_START', () => $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_START'), () => $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_START')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_NUDGE_EVERY', () => $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_EVERY'), () => $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_EVERY')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_FINISH_START', () => $.env.get('HANDOFF_COMPACTION_MAIN_FINISH_START'), () => $.env.get('FORWARD_COMPACTION_MAIN_FINISH_START')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_CEILING', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_CEILING'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_CEILING')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_NUDGE_START', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_START'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_START')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY')),
    readOptionVar('HANDOFF_COMPACTION_CEILING_NATIVE', () => $.env.get('HANDOFF_COMPACTION_CEILING_NATIVE'), () => $.env.get('FORWARD_COMPACTION_CEILING_NATIVE')),
    readOptionVar('HANDOFF_COMPACTION_IGNORE_MODELS', () => $.env.get('HANDOFF_COMPACTION_IGNORE_MODELS'), () => $.env.get('FORWARD_COMPACTION_IGNORE_MODELS')),
    readOptionVar('HANDOFF_COMPACTION_IGNORE_CEILING', () => $.env.get('HANDOFF_COMPACTION_IGNORE_CEILING'), () => $.env.get('FORWARD_COMPACTION_IGNORE_CEILING')),
    readOptionVar('HANDOFF_COMPACTION_KEEP_SKILLS', () => $.env.get('HANDOFF_COMPACTION_KEEP_SKILLS'), () => $.env.get('FORWARD_COMPACTION_KEEP_SKILLS')),
    readOptionVar('HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS', () => $.env.get('HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS'), () => $.env.get('FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS')),
    readOptionVar('HANDOFF_COMPACTION_FRONTIER_WARN_CHARS', () => $.env.get('HANDOFF_COMPACTION_FRONTIER_WARN_CHARS'), () => $.env.get('FORWARD_COMPACTION_FRONTIER_WARN_CHARS')), readOptionVar('HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS', () => $.env.get('HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS'), () => $.env.get('FORWARD_COMPACTION_FRONTIER_MAX_TOKENS')),
    readOptionVar('HANDOFF_COMPACTION_DONE_MAX_CHARS', () => $.env.get('HANDOFF_COMPACTION_DONE_MAX_CHARS'), () => $.env.get('FORWARD_COMPACTION_DONE_MAX_CHARS')),
    readOptionVar('HANDOFF_COMPACTION_DEBUG', () => $.env.get('HANDOFF_COMPACTION_DEBUG'), () => $.env.get('FORWARD_COMPACTION_DEBUG')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_FORK', () => $.env.get('HANDOFF_COMPACTION_MAIN_FORK'), () => $.env.get('FORWARD_COMPACTION_MAIN_FORK')),
    readOptionVar('HANDOFF_COMPACTION_MAIN_FORK_EFFORT', () => $.env.get('HANDOFF_COMPACTION_MAIN_FORK_EFFORT'), () => $.env.get('FORWARD_COMPACTION_MAIN_FORK_EFFORT')),
  ]);
  return env;
}

// First hook call: report option errors, find the log directories, and resolve the options.
function start(st: State, $: EngineInterface, signal?: AbortSignal): Promise<void> {
  return untilAborted(st.started ??= (async () => {
    const early: { line: string; level: PluginLogLevel; event: string }[] = [];
    let home: string | undefined;
    try {
      home = st.home = await $.env.get('HOME');
    } catch (error) {
      early.push({ line: `handoff-compaction: reading HOME failed: ${message(error)}; the logs have no home directory`, level: 'error', event: 'home-read-failed' });
    }
    let override: string | undefined;
    try {
      override = await $.env.get('PLUGIN_LOG_DIR');
    } catch (error) {
      early.push({ line: `handoff-compaction: reading PLUGIN_LOG_DIR failed: ${message(error)}; using HOME fallback`, level: 'warning', event: 'plugin-log-dir-read-failed' });
    }
    if (home !== undefined) early.push(...await renameFolders((argv) => $.process.run(argv, { cwd: '/', timeoutMs: 15_000 }), home, override, 'handoff-compaction')); st.pluginInitialized = true; // before anything is written there
    st.pluginLogDir = pluginLogDir(override, home, 'handoff-compaction');
    st.pluginLog = new PluginLogQueue(st.pluginLogDir, 'handoff-compaction', PLUGIN_VERSION); // with no directory its first flush says the log is off
    const { renamed, ...env } = await readOptionEnv($);
    st.config = resolveOptions({ pluginLogDir: override, home, ...env });
    const earlyRows = st.pluginRows.splice(0); // rows held before the level log had a home: debug ones only while the debug log is on
    for (const fields of earlyRows) if (fields.level !== 'debug' || st.config.debug) plog(st, $, fields);
    dbg(st, $, 'env', { HOME: home ?? null, PLUGIN_LOG_DIR: override ?? null, ...env.vars, readErrors: env.readErrors });
    const { errors: _, ...options } = st.config;
    dbg(st, $, 'options', options);
    settleConfig(st, $);
    for (const { line, level, event } of early) say(st, $, line, level, { event, where: 'start', line });
    for (const line of st.config.errors) say(st, $, line, 'error', { event: 'option-error', where: 'start', line }); for (const line of renamed) say(st, $, line, 'error', { event: 'option-renamed', where: 'start', line });
    if (st.ignoredOptions.length > 0) warnOnce(st, $, 'start', 'options-ignored', `handoff-compaction: options ${st.ignoredOptions.join(', ')} are not read; set HANDOFF_COMPACTION_* environment variables instead (README, Options); their values are not applied`, 'error');
    try {
      st.configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) || (home ? `${home}/.claude` : undefined);
    } catch (error) {
      say(st, $, `handoff-compaction: reading CLAUDE_CONFIG_DIR failed: ${message(error)}; look_back reads ~/.claude only`, 'warning', { event: 'config-dir-read-failed', where: 'start', error: message(error) });
      st.configDir = home ? `${home}/.claude` : undefined;
    }
    const note = precomputeNotice(await precomputeOff(() => $.config.list(), (args) => $.config.set(args))); if (note.level === 'debug') dbg(st, $, note.key, { reason: note.line }); else if (note.level === 'info') say(st, $, note.line, 'info', { event: note.key, where: 'start' }, true); else warnOnce(st, $, 'start', note.key, note.line); record(st, $, { event: 'start', main: st.config.main, subagent: st.config.subagent, ceilingNative: st.config.ceilingNative, ignoreModels: st.config.ignoreModels, ignoreCeiling: st.config.ignoreCeiling, subagentCallCompacts: st.config.subagentCallCompacts });
  })().finally(() => settleConfig(st, $)), signal, 'starting the plugin'); // the first caller's work: a later hook's abort ends its wait
}

async function registerTool(st: State, $: EngineInterface, kind: ToolKind): Promise<void> {
  const { lost, ...spec } = TOOLS[kind];
  try {
    const { tool } = await $.tool.register(spec);
    st.toolNames[kind] = tool;
    record(st, $, { event: 'tool-registered', tool });
  } catch (error) {
    const row = { event: 'tool-register-failed', where: 'registerTool', tool: spec.name, error: message(error), tries: st.toolTries[kind], next: (st.toolDue[kind] = nextTry(st.toolTries[kind], await $.clock.now())) };
    // A mode with no session bound, or a session started with no built-in tools (--tools ""), takes no plugin tool: its decision row, one debug row a process, never an error. shortcut: Claude Code says so only in the message; match a typed error once it has one.
    if (/no session is bound|has no built-in tools/.test(message(error))) return void (record(st, $, row, false), !st.warned.has('register-unavailable') && (st.warned.add('register-unavailable'), dbg(st, $, 'tool-register-unavailable', row)));
    if (st.warned.has(`register-failed:${kind}`)) return record(st, $, row); // a retry's failure: its row, the user told once
    st.warned.add(`register-failed:${kind}`);
    say(st, $, `handoff-compaction: registering the ${spec.name} tool failed: ${message(error)}; ${lost} until a later hook registers it`, 'error', row);
  }
}

async function answerLookBackTool(st: State, $: EngineInterface, e: Record<string, unknown>, signal: AbortSignal): Promise<string> {
  const agentId = typeof e.agentId === 'string' ? e.agentId : undefined;
  const party = keyOf(agentId);
  const args = parseLookBack(toolInput(e));
  const label = agentId ?? 'main';
  let boundary: number | null = null;
  let result: LookBackResult;
  try {
    await start(st, $, signal);
    if (st.configDir === undefined) throw new Error('no Claude config directory');
    const session = await untilAborted(st.sessionId ??= $.session.id(), signal, 'reading the session id');
    const found = processOutput(await $.process.run(findTranscriptArgv({ configDir: st.configDir, session, ...(agentId !== undefined ? { agentId } : {}) }), { ...runCwd(st.configDir), timeoutMs: 15_000 }), 'transcript lookup');
    const file = firstFound(found);
    if (file === undefined) throw new Error(`no transcript file for ${agentId === undefined ? `session ${session}` : `agent ${agentId}`}`);
    const bounds = processOutput(await $.process.run(boundaryArgv(file), { ...runCwd(file), timeoutMs: 15_000 }), 'compaction boundary', true);
    boundary = boundaryLine(bounds) ?? null;
    // Before any argument check: with nothing compacted there is no earlier transcript, whatever was asked.
    if (boundary === null) result = { text: 'Nothing has been compacted yet, so everything is still in context.', hits: 0 };
    else if (args.error) result = { text: `Look back failed: ${args.error}`, error: args.error, input: true };
    else if (args.entry !== undefined && args.entry >= boundary) result = entryResult([], args.entry, boundary);
    else {
      const argv = args.entry !== undefined ? entryArgv(file, args.entry) : searchArgv(file, boundary, args.terms);
      const raw = boundary === 1 ? '' : processOutput(await $.process.run(argv, { ...runCwd(file), timeoutMs: 30_000 }), args.entry !== undefined ? 'entry fetch' : 'transcript search', true);
      const entries = parseEntries(raw).filter((entry) => entry.line < boundary!);
      let names = toolNames(entries);
      const ids = resultIds(entries).filter((id) => !Object.hasOwn(names, id));
      if (ids.length > 0) {
        const uses = processOutput(await $.process.run(namesArgv(file, boundary, ids), { ...runCwd(file), timeoutMs: 30_000 }), 'tool name lookup', true);
        names = { ...names, ...toolNames(parseEntries(uses).filter((entry) => entry.line < boundary!)) };
      }
      result = args.entry !== undefined ? entryResult(entries, args.entry, boundary, names) : searchResults(entries, args.terms, boundary, names, st.toolNames.handoff_compaction);
    }
  } catch (error) {
    const reason = message(error);
    if (hookAborted(error)) return (record(st, $, { event: 'hook-aborted', where: 'answerLookBackTool', error: reason }), `Look back failed: ${reason}`); // Claude Code went on without the hook: one row, off the screen
    result = { text: `Look back failed: ${reason}`, error: reason };
  }
  const row = { event: 'look-back', where: 'answerLookBackTool', party, ...(args.query !== undefined ? { query: args.query } : {}), ...(args.entry !== undefined ? { entry: args.entry } : {}), ...(result.hits !== undefined ? { hits: result.hits } : {}), boundary, ...(result.error !== undefined ? { error: result.error } : {}) };
  // A failure the caller's input caused (an entry that is bookkeeping, a number past the end) is the model's: info; only the plugin's own fault is an error.
  say(st, $, lookBackNotice(label, args, result), result.error === undefined || result.input ? 'info' : 'error', row);
  return result.text;
}

/** Observation never rejects, rewrites or starts a process for an ordinary tool call. */
async function observeManualLookBack(st: State, $: EngineInterface, e: Record<string, unknown>): Promise<void> {
  const tool = typeof e.tool === 'string' ? e.tool : '';
  if (!['Read', 'Grep', 'Bash'].includes(tool)) return;
  const agentId = typeof e.agentId === 'string' ? e.agentId : undefined;
  const party = keyOf(agentId);
  try {
    const session = agentId === undefined ? await (st.sessionId ??= $.session.id()) : '';
    if (!manualTranscriptCall(tool, toolInput(e), session, agentId)) return;
    record(st, $, { event: 'look-back-manual', party, tool });
    say(st, $, `look back by hand (${party}): ${tool} on the transcript`, 'info');
  } catch (error) {
    say(st, $, `handoff-compaction: observing manual transcript lookup of ${party} via ${tool} failed: ${message(error)}`, 'error', { event: 'look-back-manual-error', where: 'observeManualLookBack', party, tool, error: message(error) });
  }
}

/** `$.clock.after`, or, where the engine has none, a timer that never fires and a warning once: the wait is then unbounded, as it was. A call a hook refuses without throwing never fires either and is not reported: that wait is unbounded too. */
function afterOrNever(st: State, $: EngineInterface, ms: number, fn: () => void, what: string): { cancel: () => void } {
  try {
    return $.clock.after(ms, fn);
  } catch (error) {
    warnOnce(st, $, 'afterOrNever', `no-clock:${what}`, `handoff-compaction: $.clock.after is unavailable (${message(error)}); ${what} is not time-bounded`, 'error');
    return { cancel: () => {} };
  }
}

/** Registers each tool that is not registered yet and is due (register.ts `nextTry`), at `session.start` and each `turn.start`: `session.start` may not fire (a plugin loaded mid-session) or may run before the session can take a tool. Hooks that need a tool wait on it. */
async function ensureTools(st: State, $: EngineInterface, signal?: AbortSignal): Promise<void> {
  if (st.toolsAbandoned || st.toolsSettled) return;
  const now = Object.values(st.toolDue).some((due) => due > 0) ? await $.clock.now() : 0, have = () => ({ handoff_compaction: st.toolNames.handoff_compaction !== undefined, look_back: st.toolNames.look_back !== undefined, frontier_rewrite: st.toolNames.frontier_rewrite !== undefined || st.config.frontierMaxTokens === 0 }); // frontier_rewrite is never registered with its limit 0, the flow off
  const left = () => toolsToRegister({ handoff_compaction: true, look_back: true, frontier_rewrite: st.config.frontierMaxTokens > 0 }, have(), st.toolDue, now); // the clock is read only once a try has failed
  if (left().length === 0 && st.registering !== undefined) return; // a try that is not due yet waits for a later hook
  const began = Date.now();
  const names = () => Object.values(st.toolNames);
  const had = new Set(names());
  const registered = (async () => {
    await start(st, $);
    st.registering = (st.registering ?? Promise.resolve())
      .then(async () => {
        for (const kind of left()) {
          st.toolTries[kind]++;
          await registerTool(st, $, kind);
        }
      })
      .catch((error) => say(st, $, `handoff-compaction: registering the tools failed: ${message(error)}`, 'error', { event: 'tools-register-failed', where: 'ensureTools', error: message(error) }));
    await st.registering;
    if (Object.values(have()).every(Boolean)) st.toolsSettled = true;
  })();
  // A hang here would hold every turn of every chat: past the limit the turn goes on, and the user is told. The dispatch's abort ends the wait too: its timer may never fire, and a hook that waits on past its abort starves the hooks worker.
  const outcome = await bounded(registered, ENSURE_TOOLS_TIMEOUT_MS, (ms, fn) => afterOrNever(st, $, ms, fn, 'registering the tools'), signal);
  if (!outcome.timedOut) return;
  st.toolsAbandoned = true;
  // Once the slow registration settles, a later hook spends the tries left, and the late finish is told with the tools it named.
  const resume = () => void (st.toolsAbandoned = false);
  void registered.then(() => {
    resume();
    const ms = Date.now() - began;
    // The tools this attempt registered, never an earlier one's; none is said as such, with the tries left still to come.
    const tools = names().filter((name) => !had.has(name));
    say(st, $, `handoff-compaction: registering the tools finished after ${Math.round(ms / 1000)}s: ${tools.length > 0 ? tools.join(', ') : 'it registered none'}`, 'info', { event: 'tools-late', ms, tools });
  }, resume);
  // An interrupted wait is no slow registration: nothing to tell.
  if (outcome.aborted) return;
  warnOnce(st, $, 'ensureTools', 'tools-timeout', `handoff-compaction: registering the tools did not finish within ${ENSURE_TOOLS_TIMEOUT_MS / 1000}s; it goes on, turns do not wait for it, and the tools come into use once it finishes`, 'info');
}

/** D9: a hook's own work never throws out of the plugin; a failure is said with the hook it came from, and the event goes on; an abort ending its wait is one decision row, off the screen, as Claude Code went on without the hook. Two classes of work: a recorder of an event that already happened (a step's reading, a tool's files, a delivery, a skill, a spawn, a run, the session's start) starts even once its dispatch aborted, as skipping it would lose that fact, and runs on detached, a later failure one `hook-error` row marked `late`; the plugin's own new work (judge, nudge, model switch, restore, start, apply) never starts once its dispatch aborted, its caller checking the signal before it calls here. */
async function guard(st: State, $: EngineInterface, where: string, work: () => unknown, e?: unknown, signal?: AbortSignal): Promise<void> {
  dbg(st, $, 'hook', hookRow(where, e));
  try {
    await untilAborted(Promise.resolve().then(work), signal, where, (late) => record(st, $, { event: 'hook-error', where, late: true, error: message(late) })); await keepRestart(st, $); // what a restart brings back, written as the hook changed it
  } catch (error) {
    if (hookAborted(error)) record(st, $, { event: 'hook-aborted', where, error: message(error) });
    else say(st, $, `handoff-compaction: ${where} failed: ${message(error)}`, 'error', { event: 'hook-error', where, error: message(error) });
  }
}

/** The max context of a sub-agent on `model`, with its source (options.ts `subagentWindow`); no model named is the fallback. */
const windowOf = (st: State, model: string | undefined): SubagentWindow => subagentWindow(st.config.subagent.maxContext, model, { model: st.mainModel, window: st.mainWindow }, st.windows.get(model));

/** A party's token marks against its max context (main's option or reported window, a sub-agent's `windowOf`; `agent:` alone names no model), an ignored party's ceiling held to the ignore ceiling (window.ts `ignoredMarks`); undefined while main's is not known. */
function marks(st: State, key: string): Marks | undefined {
  return ignoredMarks(key === 'main' ? partyMarks(st.config.main, st.config.main.maxContext ?? st.mainWindow, st.apiAsk?.tokens) : partyMarks(st.config.subagent, windowOf(st, key === 'agent:' ? undefined : st.parties.get(key).model).maxContext, st.apiAsk?.tokens), key !== 'agent:' && st.parties.ignored(key, st.config.ignoreModels) !== undefined ? st.config.ignoreCeiling : undefined);
}

/** A sub-agent's step names a model whose window nothing here knows: the Models API is asked beside the step, never ahead of it, once per model id and again after a failure's wait (model-window.ts); `readStep` reads the answer. */
function lookUpWindow(st: State, $: EngineInterface, e: TurnStepInput): void {
  if (e.agentId === undefined || e.model === undefined || windowOf(st, e.model).source !== 'fallback') return;
  void st.windows.look(e.model, { authorize: () => $.session.authorize(), fetch: (url, init) => $.http.fetch(url, init) }, (ms, fn) => afterOrNever(st, $, ms, fn, 'a model window lookup'))?.then((answer) => dbg(st, $, 'model-window', { model: e.model, ...answer }));
}

/** After a /clear or a resume: no party, fact or call of the old conversation carries into the new one. */
async function conversationStartsOver(st: State, $: EngineInterface, reason: string): Promise<void> {
  st.parties = new Parties();
  st.ledger = markStart(newLedger(), await $.clock.now(), reason);
  for (const held of [st.inFlight, st.pendingSpawns, st.installedSince, st.restored, st.unswitched, st.sent]) held.clear();
  st.pendingCommand = undefined;
  Object.assign(st, { calls: new Map(), cards: new Map(), copies: new KeptCopies(), tablesRead: undefined }); // the new session's tables are its own
}

/** session.start: the ledger starts, main's window and Claude Code's ask point are read, and a compaction window that holds a frontier back is named once (R33). */
async function sessionBegins(st: State, $: EngineInterface): Promise<void> {
  const startedAt = await $.clock.now(); st.ledger = markStart(st.ledger, startedAt, 'startup'); // the value awaited before the ledger is read: a write that read it first drops what another hook added meanwhile
  await readMainWindow(st, $);
  await judge(st, $, 'main');
  for (const w of startWarnings(st.breakdown, st.apiAsk, marks(st, 'main'), marks(st, 'agent:')!)) if (!st.warned.has(w.key)) (st.warned.add(w.key), say(st, $, w.line, 'warning', { ...w.row, where: 'sessionBegins' }));
}

/** ENOENT is a missing file; any other failure to stat is said as the error it is. */
async function statFile(st: State, $: EngineInterface, path: string): Promise<FileCheck> {
  const check: FileCheck = await Promise.resolve().then(() => $.fs.stat(path)).then((stat) => ({ kind: stat.kind, size: stat.size }), (error: unknown) => (absent(error) ? { absent: true } : { error: message(error) }));
  dbg(st, $, 'fs.stat', { path, ...check });
  return check;
}

/** The handoff_compaction tool (R31), one call of a party at a time: two sent in one response would both read the held frontier before either wrote it back, the second dropping the first's changes and reusing its numbers. */
function answerForward(st: State, $: EngineInterface, e: Record<string, unknown>, writer: 'model' | 'fork' = 'model', signal?: AbortSignal, kind: 'forward' | 'rewrite' = 'forward'): Promise<string> {
  const key = keyOf(e.agentId), party = st.parties.get(key), what = `${key}'s handoff_compaction call`, progress = { applying: false }, answer = (party.calling ?? Promise.resolve()).then(() => applyForward(st, $, e, key, writer, signal, progress, kind));
  party.calling = answer.catch(() => undefined); return untilAborted(answer, signal, what).catch((error: unknown) => (hookAborted(error) ? (record(st, $, { event: 'hook-aborted', where: 'answerForward', applying: progress.applying, error: message(error) }), forwardAborted(what, progress.applying)) : Promise.reject(error))); // the queue holds the call itself, not its hook's abort: a call the abort caught waiting (an earlier call, the start, a restore) stops before its apply, one caught applying goes on, and its answer says which (decide.ts `forwardAborted`)
}
/** A party's files written with everything they still owe, done-earlier.md brought to the done items its wake names; each failure is said and returned, never thrown. */
async function writeDue(st: State, $: EngineInterface, key: PartyKey, where: string): Promise<FileProblem[]> {
  const party = st.parties.get(key), files = party.files;
  if (files === undefined || party.held === undefined) return [];
  const problems = await files.flush(fsOf($), party.held, st.config.doneMaxChars);
  for (const p of problems) if (fsAborted(p.error)) record(st, $, { event: 'hook-aborted', where, file: p.file, error: p.error }); else say(st, $, `handoff-compaction: writing ${files.root}/${p.file} failed: ${p.error}; the change is held in memory and written again at the next call`, 'error', { event: 'frontier-write-failed', where, party: key, file: p.file, error: p.error });
  return problems;
}

/** A model-switch.ts outcome: each row as a `model-switch` debug row, its one line on screen, and the party's own switch (main's unless `key` names a sub-agent) held and written when it moved. */
async function switchApply(st: State, $: EngineInterface, out: SwitchOutcome, where: string, key: PartyKey = 'main'): Promise<void> {
  for (const row of [...out.rows, ...(out.line !== undefined ? [out.line.row] : [])]) dbg(st, $, 'model-switch', { ...row, where });
  if (out.line !== undefined) say(st, $, `handoff-compaction: ${out.line.text}`, out.line.level, { ...out.line.row, where }, true);
  if (out.changed) (st.parties.switched(key, out.modelSwitch), key === 'main' && $.ui.invalidate('prompt.section'), await writeDue(st, $, key, where)); // main's identity section asked again, its changed answer landing at main's next compaction, where its switch begins: no breakPromptCache, so no cache is lost
}
/** The party's own switch as the compaction its wake installs leaves it, for the wake's model fact (wake.ts): main's, or a sub-agent's own (a follow of main's has none). */
const wakeSwitch = (st: State, key: PartyKey): { modelSwitch?: ModelSwitch } => { const modelSwitch = switchCompacted(st.parties.get(key).held?.modelSwitch, 'before').modelSwitch; return modelSwitch !== undefined ? { modelSwitch } : {}; };
/** Main's held switch moved at a door by a model-switch.ts decision: a compaction (`switchCompacted`, `switchPassed`) arms a waiting switch only when known before main's next request, a request gone out unswitched keeps its party on that model (`switchMissed`), a spawned fork follows (`switchFollowed`); held at once, its file write not waited on by the caller. */
function switchDecide(st: State, $: EngineInterface, where: string, decide: (held: ModelSwitch | undefined) => SwitchOutcome, key: PartyKey = 'main'): Promise<void> {
  const out = decide(st.parties.get(key).held?.modelSwitch); return out.changed || out.rows.length > 0 ? guard(st, $, 'model switch', () => switchApply(st, $, out, where, key)) : Promise.resolve();
}
/** A compaction handed back at `session.compact`, Claude Code's own summary or the plugin's wake: main's waiting switch is armed once the result holds the compacted messages and the hook was not aborted, as an aborted dispatch went on without it (model-switch.ts `switchPassed`), its file write not waited on; a prompt-cache length a call's cache_1h asked is set then (cache-ttl.ts `cachePassed`), awaited so main's next request carries it, a refused or thrown set said in one error line, never failing the compaction. */
async function passCompaction(st: State, $: EngineInterface, key: PartyKey, where: string, pass: () => Promise<SessionCompactResult>, signal?: AbortSignal): Promise<SessionCompactResult> {
  const out = await pass(), aborted = signal?.aborted === true; if (key !== 'main') return (void switchDecide(st, $, where, (held) => switchPassed(held, out, aborted, key), key), out); const cache = cachePassed(st.cachePending, out, aborted), ttl = cache.set; st.cachePending = cache.pending; void switchDecide(st, $, where, (held) => switchPassed(held, out, aborted)); for (const row of cache.rows) dbg(st, $, 'cache-ttl', { ...row, where }); if (ttl !== undefined) { const failure = await Promise.resolve().then(() => $.env.set('CLAUDE_CODE_PROMPT_CACHE_TTL', ttl)).then((r) => r?.deny, (error: unknown) => message(error)), line = cacheSetLine(ttl, failure); if (failure === undefined) st.cacheSet = ttl; say(st, $, `handoff-compaction: ${line.text}`, line.level, { ...line.row, where }); } return out;
}
/** A request as it goes out: main's given the model its switch names, a following fork's the model its follow in main's switch names (model-switch.ts `switchStep`), else as Claude Code named it. */
async function switchStepOf(st: State, $: EngineInterface, e: TurnStepInput, signal: AbortSignal): Promise<TurnStepInput> {
  const key = keyOf(e.agentId); if (typeof e.model !== 'string') return e;
  try { // a switch or follow kept across a restart applies from the party's first request, which waits for main's restore, bounded, until one request ran past the bound; a switch file write is never waited on
    const kept = key === 'main' ? ['main' as const] : ['main' as const, key], settled = kept.every((k) => st.restored.get(k) === RESTORED); if (st.unswitched.size > 0 && !settled) return (switchUnswitched(st, $, key), e); // a sub-agent's own switch is restored from its own files, beside main's its follow reads; past the bound once: no later request waits, each noted, nothing said
    const unrestored = settled ? undefined : switchUnrestored(key, e.model, await bounded(Promise.all(kept.map((k) => restoreKept(st, $, k).catch((error: unknown) => say(st, $, `handoff-compaction: restoring what ${k} kept failed: ${message(error)}; its request goes on with what its files restored`, 'error', { event: 'restore-error', where: 'turn.step', party: k, error: message(error) })))), SWITCH_RESTORE_WAIT_MS, (ms, fn) => afterOrNever(st, $, ms, fn, "main's restore"), signal));
    if (unrestored !== undefined) return (unrestored.line !== undefined && (say(st, $, `handoff-compaction: ${unrestored.line.text}`, 'warning', { ...unrestored.line.row, where: 'turn.step' }), switchUnswitched(st, $, key)), e);
    const own = key === 'main' ? undefined : st.parties.get(key).held?.modelSwitch, out = switchStep(st.parties.get('main').held?.modelSwitch, e.model, key === 'main' ? undefined : e.agentId, own); void guard(st, $, 'model switch', () => switchApply(st, $, out, 'turn.step', key)); // a sub-agent's outcome is its own switch's: a follow alone moves nothing
    return out.model === e.model ? e : { ...e, model: out.model };
  } catch (error) {
    say(st, $, `handoff-compaction: ${key}'s model switch failed: ${message(error)}; its request goes out on ${e.model}`, 'error', { event: 'model-switch-error', where: 'turn.step', party: key, error: message(error) });
    return e;
  }
}
/** A party's request went out unswitched past the restore's bound: noted; the first note waits for main's restore to land (failed too, its error said by the wait's own catch), then model-switch.ts `switchMissed` keeps every noted party on the model it went out on, in main's switch and, once its own restore lands, in each sub-agent's own. A restore a new conversation cleared marks nothing: main's is not RESTORED then, or the set is empty. */
const switchUnswitched = (st: State, $: EngineInterface, key: PartyKey): void => void (st.unswitched.size === 0 && restoreKept(st, $, 'main').catch(() => undefined).then(() => { if (st.restored.get('main') !== RESTORED || st.unswitched.size === 0) return; const parties = [...st.unswitched]; st.unswitched.clear(); for (const p of parties) if (p !== 'main') void restoreKept(st, $, p).catch(() => undefined).then(() => st.restored.get(p) === RESTORED ? switchDecide(st, $, 'turn.step', (held) => switchMissed(held, [p], p), p) : undefined); return switchDecide(st, $, 'turn.step', (held) => switchMissed(held, parties)); }), st.unswitched.add(key));

async function switchTry($: EngineInterface, model: string): Promise<SwitchTrial> {
  const t0 = await $.clock.now(), r = await Promise.resolve().then(() => $.model.complete({ model, ...SWITCH_TRIAL })).then((result) => ({ result }), (error: unknown) => ({ rejected: message(error) }));
  return { ...r, ms: (await $.clock.now()) - t0 };
}
/** One handoff_compaction call: its changes are applied to the party's held frontier and written to its files, the call is stored for the next door, and the result echoes each change. A fork's reply (`writer` `fork`) is no tool call: it compacts at the ask that awaited it, and never waits. */
/** A frontier_rewrite's replaced frontier written whole to its own file in the party's folder (frontier-rewrite.ts `replacedSave`) before the rewrite replaces it, its path held for the next wake; the result's line, none with no folder; a failed write is said and the rewrite goes on, each replaced item being in the party's history files too. */ async function saveReplaced(st: State, $: EngineInterface, key: PartyKey, held: Held): Promise<{ line: string; path?: string } | undefined> { const party = st.parties.get(key), files = party.files; if (files === undefined) return undefined; try { const path = await replacedSave(fsOf($), files.root, held); party.replaced = path; dbg(st, $, 'frontier-replaced', { party: key, path }); return { line: replacedSavedLine(path), path }; } catch (error) { say(st, $, `handoff-compaction: saving ${key}'s replaced frontier failed: ${message(error)}; its items stay in ${files.root}/history`, 'error', { event: 'replaced-write-failed', where: 'applyForward', party: key, error: message(error) }); return { line: replacedUnsavedLine(message(error), `${files.root}/history`) }; } } function sizeCheck(st: State, $: EngineInterface, key: PartyKey, where: string): boolean { const party = st.parties.get(key), limit = st.config.frontierMaxTokens, over = oversized(party.held, limit); if (over !== (party.oversized === true)) dbg(st, $, 'frontier-size', { party: key, where, tokens: party.held === undefined ? 0 : frontierTokens(party.held), limit, oversized: over, was: party.oversized === true }); return (party.oversized = over); } // the party's over-sized state set from its stored frontier (frontier-rewrite.ts `oversized`), after each stored call and at each install; kept with what a restart keeps (`keepRestart`)
async function applyForward(st: State, $: EngineInterface, e: Record<string, unknown>, key: PartyKey, writer: 'model' | 'fork', signal?: AbortSignal, progress = { applying: false }, kind: 'forward' | 'rewrite' = 'forward'): Promise<string> {
  try {
    await start(st, $, signal);
    await restoreKept(st, $, key, signal).catch((error: unknown) => hookAborted(error) ? Promise.reject(error) : say(st, $, `handoff-compaction: restoring what ${key} kept failed: ${message(error)}; its call is applied without it`, 'error', { event: 'restore-error', where: 'applyForward', party: key, error: message(error) })); // the held frontier, skills and prompts kept across a restart are back before this call changes them; a failed restore never refuses the call
    const party = st.parties.get(key), input = toolInput(e), fs = fsOf($); if (writer === 'model') { await judge(st, $, key, signal); const matched = st.parties.ignored(key, st.config.ignoreModels), sent = (input as Record<string, unknown>).reply, hadReply = typeof sent === 'string' && sent.trim() !== ''; if (matched !== undefined) return (record(st, $, { event: 'declined', party: key, model: party.model ?? null, matched, ...(party.reading !== undefined ? { tokens: party.reading } : {}), argChars: JSON.stringify(input).length, reply: hadReply }), ignoredCall(hadReply)); } // an ignored model never manages its own context (Claude Code's own summary compacts it at the ignore ceiling): its call stores and changes nothing; a party whose model is not known yet is not ignored
    let call = parseCall(input);
    if ((call.loadFiles ?? []).some((file) => !isAbsolutePath(file.path))) call = parseCall(input, await Promise.resolve().then(() => $.session.cwd()).catch((error: unknown) => (dbg(st, $, 'session.cwd-failed', { error: message(error) }), undefined))); // the session's directory, read only for a relative load file; unknown when the read fails
    const checked: string[] = [], carried: LoadFile[] = [];
    const toolUseId = typeof e.tool_use_id === 'string' ? e.tool_use_id : ''; if (toolUseId === '' && writer === 'model') checked.push('the call has no tool_use_id, so the wake cannot place it: at the install your frontier is carried with the newest messages that fit, not every message after this call.');
    const now = await untilAborted(() => $.clock.now(), signal, `${key}'s handoff_compaction call`), before = party.held ?? emptyHeld(), applied = kind === 'rewrite' ? rewriteApply(before, call, now) : applyCall(before, call, now), files = party.files; // a rewrite replaces every list, objective and next (frontier-rewrite.ts `rewriteApply`); the rest of its call is read as any call's // the clock awaited before the held frontier is read: a floor a reading sets meanwhile is not written over
    progress.applying = true; const saved = kind === 'rewrite' ? await saveReplaced(st, $, key, before) : undefined, swapped = saved?.path !== undefined && files !== undefined ? mentionsReplaced(applied.held, `${files.root}/${DONE_EARLIER_FILE}`, saved.path) : undefined; if (swapped !== undefined) applied.held = swapped.held; // past here the call changes the party's files and frontier: an abort no longer stops it (answerForward); a rewrite saves the frontier it replaces first
    const storage = files !== undefined ? await storageApply(fs, files, applied.held.storage, call.storage) : { entries: applied.held.storage, lines: [], notes: call.storage === undefined ? [] : ['storage: this run has no folder for your frontier, so there is no storage folder: nothing stored.'], count: { added: 0, removed: 0 } };
    party.held = { ...applied.held, storage: storage.entries }; for (const c of applied.changed) files?.changed(c.key, c.left);
    const problems = await writeDue(st, $, key, 'answerForward');
    for (const [i, file] of (call.loadFiles ?? []).entries()) { const note = loadFileNote(call.loadAt[i]!, file.path, await statFile(st, $, file.path)); if (note === undefined) carried.push(file); else checked.push(note); } // after the write, so a storage file this call adds is found
    if (files === undefined) checked.push(NO_FOLDER);
    const loadFiles = call.loadFiles === undefined ? party.stored?.loadFiles ?? [] : carried; // a call that sends no load_files keeps the earlier call's
    const given = key === 'main' ? st.mainModel : party.held?.modelSwitch?.active?.from ?? party.model, ask = { party: key, asked: call.model, ...(given !== undefined ? { given, ...(key !== 'main' ? { on: switchForkModel(st.parties.get('main').held?.modelSwitch?.forks?.[key.slice('agent:'.length)], given) } : {}) } : {}) }, first = call.model === undefined ? undefined : switchAsk(party.held?.modelSwitch, ask); // the call's model: the party's own switch, from the first request after the compaction this call feeds; a sub-agent's model is described as its switch has it go out (readStep), so its given is the switch's from
    const asked = first !== undefined && 'trial' in first ? switchAsk(party.held?.modelSwitch, { ...ask, tried: await switchTry($, first.trial) }) : first; // after the held frontier is written, before the call is stored for the door, as a name taken makes the call compact: a name is set only once Claude Code answered a trial request naming it
    if (asked !== undefined) await switchApply(st, $, asked, 'applyForward', key); const cache = call.cache1h === undefined ? undefined : cacheAsk(st.cachePending, { party: key === 'main' ? 'main' : 'subagent', asked: call.cache1h, ...(st.cacheSet !== undefined ? { set: st.cacheSet } : {}), ...(key === 'main' && call.cache1h ? await cacheForced(() => $.env.get('FORCE_PROMPT_CACHING_5M')) : {}) }); if (cache !== undefined) (st.cachePending = cache.pending, dbg(st, $, 'cache-ttl', { ...cache.row, where: 'applyForward' })); // main's prompt-cache length, set once the compaction this call feeds is handed back
    const tokens = party.reading, m = marks(st, key); // the reading that stands now, after every wait above: the call's own request is often measured during them, and a reading taken before them judged a woken party's first call as one with no reading, which compacts
    const waiting = writer !== 'model' ? {} : key === 'main' ? { model: switchCompacts(party.held?.modelSwitch), cache: cacheCompacts(st.cachePending) } : { model: switchCompacts(party.held?.modelSwitch) ?? (asked?.rows.some((r) => r.phase === 'begin') === true ? asked.result : undefined) }; // a sub-agent's switch begins at once, its call still stores as one that compacts, and one still waiting (no request of the agent read yet, or suspended unrestored) compacts as main's does; a switch or a length still waiting for its compaction, this call's or one a call held for its missing objective or next asked for
    const changes = waiting.model !== undefined || waiting.cache !== undefined, compacts = changes || callCompacts(st.parties, key, tokens, m, st.config.subagentCallCompacts); // below where its notice goes a call changes the held frontier and compacts nothing; one that changed main's model or prompt-cache length compacts at any size, as either begins only at a compaction of main
    const waits = writer === 'model' && compacts && callWaits(applied.missing, call.endedBroken === true), reply = writer === 'model' ? call.reply : undefined; // a call that ended at a broken field, or one without its objective or next, installs one request later, so the rest can still arrive; a fork's reply is no model's message, so it never ends a turn
    const facts = factsFor(st.ledger, key, { keptTexts: [] }), keep = call.keepSkills === undefined ? undefined : keepOutcome(facts.skills, call.keepSkills, st.config.keepSkills), keepSkills = writer === 'fork' || compacts ? keep?.kept ?? [] : []; if (writer === 'model') { const at = callKey(input); st.calls.set(at, { ...st.calls.get(at), skills: skillsNamed(skillSplit(facts.skills, facts.unattributedSkills, st.config.keepSkills, keepSkills)) }); void guard(st, $, 'tables', () => keepTables(st, $)); } // its row names the skills the coming wake drops and carries, as of the call (call-row.ts `callRow`); the call's keep_skills against what the party loaded: the whole keep list of the wake that installs this frontier, a later call's replacing it
    const replaced = st.parties.store(key, { loadFiles, toolUseId, storedAtTokens: tokens, since: st.ledger.nextSeq, at: now, compacts, ...(waits ? { waits } : {}), ...(keepSkills.length > 0 ? { keepSkills } : {}) }); if (reply !== undefined) st.parties.holdReply(key, reply); // the party's next request is answered with it (replyFor)
    const over = sizeCheck(st, $, key, 'applyForward'), limit = st.config.frontierMaxTokens, size = frontierSize(party.held), sizes = sizeLines(size, st.config.frontierWarnChars), missing = applied.missing, done = files?.doneWake(party.held, st.config.doneMaxChars); // done split only once done-earlier.md holds its earlier items: else the wake shows the whole list
    record(st, $, { event: 'stored', party: key, ...(writer === 'fork' ? { writer } : {}), ...(kind === 'rewrite' ? { rewrite: true } : {}), oversized: over, compacts, ...(changes ? { forced: true } : {}), ...(waits ? { waits } : {}), ...(reply !== undefined ? { replyChars: reply.length } : {}), argChars: JSON.stringify(input).length, lists: applied.counts, frontier: { chars: size.chars, items: size.items }, done: doneSizes(party.held.lists.done, done), storage: storage.count, warned: sizes.length > 1, files: loadFiles.length, notes: applied.notes.length + storage.notes.length + checked.length, tokens: tokens ?? null, ...(problems.length > 0 ? { writeFailed: problems.map((p) => p.file) } : {}), ...(replaced !== undefined ? { replaced: replaced.storedAtTokens ?? null } : {}), ...(missing.length > 0 ? { incomplete: missing } : {}), ...(keep !== undefined ? { keep: { kept: keep.kept, pinned: keep.pinned, unknown: keep.unknown.map((k) => k.name) } } : {}) });
    const door = key === 'main' ? receipt({ party: 'main', files: loadFiles.length, tokens, askPoint: m?.askPoint, replaced: replaced !== undefined, missing, endedBroken: call.endedBroken === true, compacts, reply: reply !== undefined }) : receipt({ party: 'subagent', files: loadFiles.length, tokens, askPoint: m!.askPoint, replaced: replaced !== undefined, missing, endedBroken: call.endedBroken === true, compacts, reply: reply !== undefined });
    return [...(kind === 'rewrite' ? [...rewriteReceipt(before, party.held, limit), ...(saved !== undefined ? [saved.line] : []), ...(swapped !== undefined && swapped.count > 0 ? [doneEarlierEmptiedLine(swapped.count, saved!.path!)] : [])] : applied.lines), ...storage.lines, ...applied.notes, ...(keep === undefined ? [] : keepLines(keep, writer === 'fork' || compacts)), ...storage.notes, ...checked, ...problems.filter((p) => !DONE_EARLIER_FILES.includes(p.file)).map((p) => notSaved(p, files!.root)), ...sizes, ...(kind === 'forward' && over ? [oversizedLine(num(frontierTokens(party.held)), num(limit))] : []), ...doneLines(done), storageHeld(storage.entries), door, ...new Set([...(asked !== undefined ? [asked.result] : []), ...(waiting.model !== undefined ? [waiting.model] : []), ...(cache !== undefined ? [cache.result] : []), ...(waiting.cache !== undefined ? [waiting.cache] : [])])].join('\n'); // a switch or length an earlier call asked is named in that call's words, once // done-earlier.md or its record not written loses nothing: the wake shows the whole done list
  } catch (error) {
    if (hookAborted(error)) throw error; // an abort is answered once, by answerForward
    say(st, $, `handoff-compaction: storing ${key}'s frontier failed: ${message(error)}`, 'error', { event: 'store-error', where: 'answerForward', party: key, error: message(error) });
    return `handoff_compaction failed, nothing stored: ${message(error)}`;
  }
}

/** The tool result carries what nudge.ts `noticeFor` sends the party now (R37): a nudge, main's finish notice, or nothing. */
async function nudged(st: State, $: EngineInterface, key: PartyKey, result: ToolCallResult): Promise<ToolCallResult> {
  if (result.deny !== undefined) return result;
  try {
    await start(st, $);
    await judge(st, $, key);
    const tokens = st.parties.get(key).reading, m = marks(st, key); // measured only: a step late at worst, never an estimate
    const { level, withheld, sent } = noticeFor(st.parties, key, tokens, m, st.config.ignoreModels, st.toolNames.handoff_compaction, st.toolNames.frontier_rewrite);
    if (withheld !== undefined && !st.warned.has(`withheld:${key}:${withheld}`) && st.warned.add(`withheld:${key}:${withheld}`)) dbg(st, $, 'nudge-withheld', { party: key, why: withheld, tokens: tokens ?? null, level, start: m?.start ?? null, room: m?.room ?? null, floor: st.parties.get(key).held?.floor ?? null, every: m?.every ?? null, finish: sent !== undefined });
    if (sent === undefined) return result;
    record(st, $, sent.row);
    return { ...result, context: [...(result.context ?? []), sent.text] };
  } catch (error) {
    say(st, $, `handoff-compaction: nudging ${key} failed: ${message(error)}`, 'error', { event: 'nudge-error', where: 'nudged', party: key, error: message(error) });
    return result;
  }
}

/** Main's frontier written by a fork at a /compact the user typed in an idle main chat (fork.ts): the stored lists and the text typed after /compact asked of `$.model.fork`, its reply stored through the handoff_compaction door (`answerForward`), one `fork` row; a failure is said on screen and in errors.jsonl. */
async function forkFrontier(st: State, $: EngineInterface, e: SessionCompactInput, tokens: number | undefined, signal?: AbortSignal): Promise<{ outcome: 'applied'; trailing: number } | { outcome: ForkFailure }> {
  const party = st.parties.get('main'); await untilAborted(party.calling ?? Promise.resolve(), signal, "main's handoff_compaction call"); // a call another hook is applying: this ask's abort ends the wait
  const held = party.held ?? emptyHeld(), done = party.files?.doneWake(held, st.config.doneMaxChars), trailing = forkTrailing(e.messages), effort = st.config.mainForkEffort;
  const prompt = forkPrompt({ held, ...(done !== undefined ? { done } : {}), storage: held.storage, tool: st.toolNames.handoff_compaction ?? DEFAULT_TOOL, ...(e.instructions !== undefined ? { instructions: e.instructions } : {}) });
  dbg(st, $, 'fork-prompt', { party: 'main', sizes: prompt.sizes, trailing });
  say(st, $, forkStartLine(tokens), 'info', { event: 'fork-start', where: 'forkFrontier', party: 'main', tokens: tokens ?? null });
  const at = await $.clock.now(), base = { promptChars: prompt.text.length, trailing, ...(effort !== undefined ? { effort } : {}) };
  const ended = async (row: Omit<ForkRowInput, 'ms' | keyof typeof base>): Promise<{ outcome: ForkFailure }> => {
    const ms = (await $.clock.now()) - at;
    say(st, $, forkEndLine(row.outcome, ms, party.stored?.compacts === true), 'error', { ...forkRow({ ...base, ...row, ms }), where: 'forkFrontier' });
    return { outcome: row.outcome as ForkFailure };
  };
  let reply: Awaited<ReturnType<EngineInterface['model']['fork']>>;
  try {
    reply = await $.model.fork({ prompt: prompt.text, ...(effort !== undefined ? { effort } : {}) });
  } catch (error) { // a Claude Code without `$.model.fork` (or `$.model`) throws a TypeError: `typeof $.model.fork` reads $.model as a value, which the plugin loader refuses
    return ended({ outcome: error instanceof TypeError && /is not a function|reading 'fork'|evaluating '[^']*\.fork'/.test(error.message) ? 'no-fork' : 'threw', error: message(error) });
  }
  if (!reply.isAnswered) return ended({ outcome: reply.reason, ...('usage' in reply ? { usage: reply.usage } : {}), ...('status' in reply ? { status: reply.status ?? null } : {}), ...('error' in reply && reply.error !== undefined ? { error: String(reply.error) } : {}) });
  const read = forkReply(reply.text), answer = { usage: reply.usage, replyChars: reply.text.length };
  if (!read.ok) return ended({ outcome: 'no-json', ...answer, error: read.error });
  const before = party.stored, receipt = await answerForward(st, $, { input: read.args }, 'fork');
  if (party.stored === undefined || party.stored === before) return ended({ outcome: 'store-failed', ...answer, error: receipt.split('\n', 1)[0]! });
  const ms = (await $.clock.now()) - at;
  say(st, $, forkEndLine('applied', ms), 'info', { ...forkRow({ ...base, ...answer, outcome: 'applied', ms, notes: read.notes }), where: 'forkFrontier' });
  return { outcome: 'applied', trailing };
}

/** A sub-agent spawned here is ours; any other agent id the engine's own run, unless `$.agent.list` knows it. */
async function partyKind(st: State, $: EngineInterface, agentId: string): Promise<'subagent' | 'foreign'> {
  if (st.knownAgents.has(agentId)) return 'subagent';
  try {
    const agents = await $.agent.list();
    const agent = agents.find((a) => a.id === agentId);
    dbg(st, $, 'agent.list', { count: agents.length, agentId, found: agent !== undefined });
    if (agent === undefined) return 'foreign';
    st.knownAgents.set(agentId, agent.type);
    st.parties.describe(`agent:${agentId}`, { label: `${agent.type} ${agentId.slice(0, 6)}`, type: agent.type });
    return 'subagent';
  } catch (error) {
    warnOnce(st, $, 'partyKind', 'agent-list-failed', `handoff-compaction: listing agents failed: ${message(error)}; agent ${agentId} is handled as a sub-agent`);
    return 'subagent';
  }
}

/** A rejected list is the wake's own agents error; a list that is no list throws, and the ask falls to C11. */
async function agentRows($: EngineInterface): Promise<AgentRow[] | { error: string }> {
  const list = await $.agent.list().then((agents) => agents, (error: unknown) => ({ error: message(error) }));
  return 'error' in list ? list : list.map((a) => ({ id: a.id, type: a.type, status: a.status, description: a.description, ...(a.parentId !== undefined ? { parentId: a.parentId } : {}) }));
}

/** The party's plan state, its plan file read now (plan.ts `planRead`). */
async function readPlan(st: State, $: EngineInterface, key: PartyKey): Promise<WakePlan | undefined> {
  const seen = st.parties.get(key).plan, plan: WakePlan | undefined = seen?.path === undefined ? seen : planRead(seen, await Promise.resolve().then(() => $.fs.read(seen.path!)).then((text) => ({ text }), (error: unknown) => ({ error })));
  return (dbg(st, $, 'plan-read', { party: key, mode: plan?.mode ?? null, path: plan?.path ?? null, chars: plan?.content?.length ?? null, problem: plan?.problem ?? null }), plan);
}

/** A wake the engine took: no reading stands until the next request's, its next fall is no unseen compaction, and a landing still waiting from an earlier install is said now. */
function installed(st: State, $: EngineInterface, key: string, landing: Landing | undefined, signal?: AbortSignal): void {
  if (signal?.aborted) return;
  land(st, $, key, st.parties.installed(key, landing));
  st.installedSince.add(key);
}

/** M2: an installed wake's landed line and `landed` row, at the party's first reading after it (`after`), or at its end with `after` unknown; `usage`, that first request's, puts in the row what it read from the prompt cache and what it wrote (a kept start is read, kept.ts `keptStart`). The wake's folded row draws the sizes once measured (wake-row.ts `wakeRow`). A chosen frontier's line is a routine info row in the logs; a mechanical wake lost the model's frontier, so the user sees it. */
function land(st: State, $: EngineInterface, key: string, landing: Landing | undefined, after?: number, usage?: { cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null): void {
  const at = landing === undefined ? [...st.cards].reverse().find(([, c]) => c.party === key)?.[0] : landing.row === undefined ? landing.key : rowKey(landing.row), card = at === undefined ? undefined : st.cards.get(at); // no landing: a reloaded plugin finds the party's unmeasured card in the session's tables
  if (at !== undefined && card !== undefined && (landing !== undefined || after !== undefined)) { const { party: _measured, ...rest } = card; st.cards.set(at, after === undefined ? rest : { ...rest, after }); $.ui.invalidate('ui.render'); void guard(st, $, 'cards', () => keepTables(st, $)); }
  if (landing !== undefined) { const line = landedLine(landing, after), row = { event: 'landed', party: key, kind: landing.kind, before: landing.before ?? null, after: after ?? null, ...(usage == null ? {} : { read: usage.cache_read_input_tokens ?? null, written: usage.cache_creation_input_tokens ?? null }), line: screenLine(line) }; say(st, $, line, 'info', row); }
}

/** One session.compact ask, rows C1-C10: decide, then pass, hold, or install the frontier or a mechanical wake. */
async function compactAsk(st: State, $: EngineInterface, e: SessionCompactInput, key: PartyKey, pass: () => Promise<SessionCompactResult>, signal?: AbortSignal): Promise<SessionCompactResult> {
  await start(st, $, signal);
  for (const who of [key, 'unknown' as const]) if (!signal?.aborted) await guard(st, $, 'kept restore', () => restoreKept(st, $, who, signal), undefined, signal);
  if (signal?.aborted) return askAborted(st.parties.get(key).label); // a guard wrote the abort's row: nothing more starts
  let trigger = knownTrigger(e.trigger);
  if (trigger === undefined) {
    warnOnce(st, $, 'compactAsk', `unknown-trigger:${String(e.trigger)}`, `handoff-compaction: session.compact trigger ${String(e.trigger)} is unknown; it is handled as an automatic ask`);
    trigger = 'auto';
  }
  const kind = key === 'main' ? 'main' : await partyKind(st, $, e.agentId!);
  await judge(st, $, key, signal); const party = st.parties.get(key); party.files?.doneReached((frontier) => wakeHeld(e.messages, frontier)); // a transcript holding the last wake rendered: its party has read the done items it showed
  const { label, stored: held } = party;
  const tokens = party.reading; // measured only; none since an install, or yet, is unknown
  const m = marks(st, key);
  const matched = st.parties.ignored(key, st.config.ignoreModels);
  let action = decide({ trigger, party: kind, mainFork: kind === 'main' && st.config.mainFork, idle: trigger === 'manual' && forkIdle(e.messages), stored: held?.compacts === true, waits: held?.waits === true, tokens, ceiling: m?.ceiling, reactive: st.parties.reactive(key), ceilingNative: st.config.ceilingNative, label, ignored: matched !== undefined, windowUnknown: st.parties.windowUnknown(key, judging(st).mainKnown) });
  const row: Row = { event: 'compact', party: key, trigger, decision: action.decision, why: action.why, tokens: tokens ?? null, ceiling: m?.ceiling ?? null, askPoint: m?.askPoint ?? null, ...(matched !== undefined ? { matched } : {}) };
  const fork = action.action === 'fork' ? await forkFrontier(st, $, e, tokens, signal) : undefined, forked = fork?.outcome === 'applied' ? fork : undefined;
  if (fork !== undefined && forked === undefined) (action = decide({ trigger, party: kind, label }), row.decision = action.decision, row.why = action.why, row.fork = fork.outcome); // a failed fork never holds the user's /compact: Claude Code's own summary runs, the stored frontier dropped as with the option off
  if ('dropStored' in action && action.dropStored && held !== undefined) (st.parties.takeStored(key), held.compacts && say(st, $, `handoff-compaction: /compact ran Claude Code's own summary; ${label}'s stored frontier was dropped.`, fork === undefined ? 'error' : 'warning', { event: 'dropped', where: 'compactAsk', party: key, why: action.why })); // a call that compacts nothing had no install to lose; after a failed fork its end line says the drop, the one screen line
  if (action.action === 'next') {
    if (kind === 'foreign') st.parties.forget(key);
    else (st.parties.asked(key, action.decision), st.installedSince.add(key)); // Claude Code's own summary: its fall is seen
    record(st, $, row);
    if (action.decision === 'native' && action.why !== 'manual') say(st, $, `handoff-compaction: ${label} ${action.why === 'ceiling' ? `reached its ceiling ${k(m!.ceiling)}` : 'was too long for its request'} with no frontier; Claude Code's own summary ran (${matched !== undefined ? `its model ${party.model} is on the ignore list as ${matched}` : 'HANDOFF_COMPACTION_CEILING_NATIVE=1'}).`, 'info', { event: 'native', where: 'compactAsk', party: key, why: action.why, ...(matched !== undefined ? { model: party.model ?? null, matched } : {}) });
    return passCompaction(st, $, key, 'compactAsk', pass, signal); // Claude Code's own summary compacts main too, once it stands
  }
  if (action.action === 'skip') {
    // A precompute is no ask for a frontier: only a held one makes the next ask reactive (D8).
    if (action.why !== 'precompute') st.parties.asked(key, 'skip'); if (action.why === 'unfinished') st.parties.waited(key); // the one ask a call that waits is given has passed: the next installs it
    record(st, $, { ...row, reason: action.reason });
    return { skip: action.reason };
  }
  await untilAborted(party.calling ?? Promise.resolve(), signal, `${key}'s handoff_compaction call`); await writeDue(st, $, key, 'compactAsk'); // a write that failed at its call is tried again, and done-earlier.md brought to the done items, before the wake lists what it holds
  const missing = TEXTS.filter((t) => party.held?.[t] === undefined), size = frontierSize(party.held ?? emptyHeld()), stored = forked !== undefined ? party.stored : held, install = forked !== undefined || action.action === 'install';
  const replyOf = kind === 'main' ? await replyEntries(st, $, party.reply?.text) : undefined; sizeCheck(st, $, key, 'compactAsk');
  const shared = { messages: e.messages, party: kind === 'main' ? ('main' as const) : ('subagent' as const), tokens, askPoint: m?.askPoint ?? 0, charsPerToken: ratioOf(st, $, key, 'compact', await partyChars(st, $, key, e.agentId), m), now: await $.clock.now(), facts: (kept: readonly string[]) => factsFor(st.ledger, key, { keptTexts: kept, ...(install ? { since: stored!.since } : {}), ...(replyOf !== undefined ? { replyOf } : {}) }), agents: await agentRows($), logDir: st.pluginLogDir, ...heldShown(party, st.config.doneMaxChars), ...rewriteWake(st.parties.get(key), st.config.frontierMaxTokens, st.toolNames), ...wakeSwitch(st, key), plan: await readPlan(st, $, key), pins: st.config.keepSkills, ...(install && stored!.keepSkills !== undefined ? { keep: stored!.keepSkills } : {}), ...(e.agentId !== undefined ? { self: e.agentId } : {}) };
  const own = factsFor(st.ledger, key, { keptTexts: [] }), named = kind === 'main' ? [] : briefFiles({ brief: own.brief?.text ?? '', ...(st.home !== undefined ? { home: st.home } : {}), files: own.work.files, commands: own.work.commands, asked: install ? stored!.loadFiles.map((file) => file.path) : [] }), briefDocs = await readBriefFiles(fsOf($).read, named); // the documents a sub-agent's brief names and its calls opened, read in at every wake (brief-files.ts)
  const wake = forked !== undefined
    ? forkWake({ ...shared, briefFiles: briefDocs, frontier: shared.frontier, files: await readLoadFiles(fsOf($).read, stored!.loadFiles), missing, trailing: forked.trailing })
    : action.action === 'install'
    ? buildWake({ ...shared, briefFiles: briefDocs, toolUseId: held!.toolUseId, frontier: shared.frontier, files: await readLoadFiles(fsOf($).read, held!.loadFiles), missing })
    : mechanicalWake({ ...shared, briefFiles: briefDocs, recent: await readLoadFiles(fsOf($).read, recentFiles(own.work.files).filter((path) => !named.includes(path)).map((path) => ({ path })), LOAD_FILE_MAX_CHARS), reason: action.why === 'ceiling' ? { kind: 'ceiling', ceiling: m!.ceiling } : { kind: 'reactive' } });
  dbg(st, $, 'wake', { party: key, kind: forked !== undefined ? 'fork' : action.action, ratio: shared.charsPerToken ?? null, askPoint: shared.askPoint, sizes: wake.sizes, headChars: wake.headChars, briefFiles: named, carried: wake.carried, notCarried: wake.notCarried, start: wake.start, kept: wake.kept, dropped: wake.dropped, skills: wake.skills, storage: wake.storage });
  installed(st, $, key, install ? { kind: 'frontier', label, before: tokens, row: wakeHead(wake.messages), chars: shared.frontier.length, facts: wake.facts, kept: wake.kept, dropped: wake.dropped } : { kind: 'mechanical', label, before: tokens, row: wakeHead(wake.messages), tokens, ceiling: m?.ceiling ?? 0, held: shared.frontier !== '' }, signal); await writeDue(st, $, key, 'compactAsk'); // the round count the install moved
  { const head = wakeHead(wake.messages), estimate = afterEstimate({ party: shared.party, turnStart: trigger !== 'auto' || party.reply !== undefined, breakdown: st.breakdown, first: party.first, messages: wake.messages, ratio: party.firstRatio }); if (head !== undefined) st.cards.set(rowKey(head), { party: key, ...(tokens !== undefined ? { before: tokens } : {}), ...(estimate !== undefined ? { estimate } : {}), ...(m !== undefined ? { window: m.maxContext } : {}), ...(install || shared.frontier !== '' ? { items: size.items, chars: size.chars } : {}), facts: wake.facts, storage: wake.storage, skills: wake.skillNames }); } // the install's card (wake-row.ts `WakeCard`), its after estimated now and set at the first reading after it
  await tablesOf(st, $); { const kept = st.copies.keep(wake.messages, { prompts: key === 'main', replies: install && trigger === 'plugin' }); dbg(st, $, 'kept-copies', { party: key, kept, prompts: key === 'main' ? st.copies.prompts.length : null }); } if (install) for (const w of installWarnings(label, stored!.toolUseId, missing, forked !== undefined || splitAtCall(e.messages, stored!.toolUseId) !== undefined)) say(st, $, w.line, w.row.event === 'install-incomplete' ? 'info' : 'warning', { ...w.row, where: 'compactAsk', party: key }); // a frontier without its objective or next: the model's, its wake asks for them (info)
  await guard(st, $, 'tables', () => keepTables(st, $), undefined, signal);
  record(st, $, { ...row, ...(forked !== undefined ? { decision: 'install', why: 'fork' } : {}), facts: wake.facts, kept: wake.kept, dropped: wake.dropped, skills: wake.skills, frontier: { chars: size.chars, items: size.items }, storage: wake.storage, ...(install && missing.length > 0 ? { incomplete: missing } : {}) });
  return passCompaction(st, $, key, 'compactAsk', async () => ({ messages: wake.messages, ...(tokens !== undefined ? { tokensBefore: tokens } : {}) }), signal); // tokensAfter: the next reading measures it (M2); a switch waiting for this compaction is armed as it is handed back
}

const replyEntries = async (st: State, $: EngineInterface, passed: string | undefined) => restartReplyOf((argv, cwd) => $.process.run(argv, { cwd, timeoutMs: 30_000 }), st.configDir, await (st.sessionId ??= $.session.id()), passed, (error) => say(st, $, `handoff-compaction: reading main's reply entries failed: ${message(error)}; its wake names none`, 'warning', { event: 'reply-entries-failed', where: 'replyEntries', party: 'main', error: message(error) })); // main's reply to each prompt its wake carries (restart.ts `restartReplyOf`); a read that fails is logged and the install goes on
/** A party's live-window characters through `$.session.messages({ as: 'api' })` (main: no agentId), what its reading counts; a denied or failed read is said in its row and is no count. */
async function partyChars(st: State, $: EngineInterface, key: string, agentId: unknown): Promise<number | undefined> {
  return Promise.resolve().then(() => (typeof agentId !== 'string' ? $.session.messages({ as: 'api' }) : $.session.messages({ as: 'api', agentId }))).then((found) => ('deny' in found ? (dbg(st, $, 'session.messages-denied', { party: key, deny: found.deny }), undefined) : apiChars(found)), (error: unknown) => (dbg(st, $, 'session.messages-failed', { party: key, error: message(error) }), undefined));
}

/** A party's measured characters per token on its growth since its base, every count the live window `$.session.messages({ as: 'api' })` answers; unmeasured, or with no marks, nothing is converted, and its row says why. */
function ratioOf(st: State, $: EngineInterface, key: string, at: 'compact' | 'tool-call', chars: number | undefined, m: Marks | undefined): number | undefined {
  const party = st.parties.get(key), { reading, base } = party;
  const r: { ratio?: number; why?: string; delta?: number } = m === undefined ? { why: 'no-marks' } : charsPerToken(base, chars, reading);
  dbg(st, $, r.ratio === undefined ? 'ratio-unmeasured' : 'ratio', { party: key, at, baseChars: base?.chars ?? null, baseTokens: base?.tokens ?? null, chars: chars ?? null, reading: reading ?? null, ...r });
  if (r.ratio !== undefined && base !== undefined && base.tokens === party.first) party.firstRatio ??= r.ratio; return r.ratio; // the ratio its first window measured, on a base at its first reading, is the after-size estimate's (window.ts `afterEstimate`)
}

/** C11 (R35): an ask whose handling threw gets a mechanical wake, never the engine's summarizer by accident (A2); only when that throws too does Claude Code's own summary run. */
async function compactFailed(st: State, $: EngineInterface, e: SessionCompactInput, key: PartyKey, error: unknown, pass: () => Promise<SessionCompactResult>, signal?: AbortSignal): Promise<SessionCompactResult> {
  const party = st.parties.get(key);
  const said = `handoff-compaction: error in session.compact for ${party.label}: ${message(error)}`;
  try {
    const tokens = party.reading;
    const m = marks(st, key), replyOf = key === 'main' ? await replyEntries(st, $, undefined) : undefined;
    const wake = mechanicalWake({ messages: e.messages, party: key === 'main' ? 'main' : 'subagent', tokens, askPoint: m?.askPoint ?? 0, charsPerToken: ratioOf(st, $, key, 'compact', await partyChars(st, $, key, e.agentId), m), now: Date.now(), facts: (kept) => factsFor(st.ledger, key, { keptTexts: kept, ...(replyOf !== undefined ? { replyOf } : {}) }), ...heldShown(party, st.config.doneMaxChars), pins: st.config.keepSkills, ...(sizeCheck(st, $, key, 'compactFailed'), rewriteWake(party, st.config.frontierMaxTokens, st.toolNames)), logDir: st.pluginLogDir, ...wakeSwitch(st, key), reason: m === undefined ? { kind: 'reactive' } : { kind: 'ceiling', ceiling: m.ceiling } });
    installed(st, $, key, undefined, signal); // the error line below is said now; no landing waits
    say(st, $, `${said}; a mechanical wake was installed.`, outsideCause(message(error)) ? 'info' : 'error', { event: 'compact', where: 'compactFailed', party: key, decision: 'error', error: message(error), kept: wake.kept, dropped: wake.dropped, skills: wake.skills, storage: wake.storage });
    return passCompaction(st, $, key, 'compactFailed', async () => ({ messages: wake.messages, ...(tokens !== undefined ? { tokensBefore: tokens } : {}) }), signal);
  } catch (again) {
    say(st, $, `${said}; Claude Code's own summary ran.`, 'error', { event: 'compact', where: 'compactFailed', party: key, decision: 'error', error: message(error), fallback: message(again) });
    return passCompaction(st, $, key, 'compactFailed', pass, signal);
  }
}

/** Main's window and Claude Code's ask point, at session start, at main's first step when not read yet, and after its model changed (/model, `model`); a failed read keeps what is known. */
async function readMainWindow(st: State, $: EngineInterface, model?: string): Promise<void> {
  try {
    const { context } = await $.session.usage({ breakdown: 'summary' });
    const b = context.breakdown;
    dbg(st, $, 'session.usage', { model: model ?? null, window: context.window ?? null, tokens: context.tokens ?? null, autoCompactThreshold: b?.autoCompactThreshold ?? null, rawMaxTokens: b?.rawMaxTokens ?? null, autocompactSource: b?.autocompactSource ?? null, isAutoCompactEnabled: b?.isAutoCompactEnabled ?? null, breakdownModel: b?.model ?? null });
    const window = typeof context.window === 'number' && context.window > 0 ? context.window : st.mainWindow;
    if (model !== undefined && st.mainWindow !== undefined && window !== st.mainWindow) record(st, $, { event: 'window-changed', party: 'main', model, from: st.mainWindow, to: window });
    Object.assign(st, { mainWindow: window, breakdown: b, apiAsk: askPointOf(b, window) });
    const missing = st.apiAsk?.missing;
    if (missing !== undefined) warnOnce(st, $, 'readMainWindow', `ask-point-missing:${missing}`, `handoff-compaction: $.session.usage reported no ${missing === 'breakdown' ? 'context breakdown' : 'autoCompactThreshold (auto-compaction is off)'}; Claude Code's ask point is taken as its ${st.apiAsk!.source} ${k(st.apiAsk!.tokens)}`, 'info');
  } catch (error) {
    warnOnce(st, $, 'readMainWindow', 'usage-read-failed', `handoff-compaction: reading main's context window${model === undefined ? '' : ` after its model changed to ${model}`} failed: ${message(error)}; ${st.mainWindow === undefined ? "main's window stays unknown" : `keeping ${k(st.mainWindow)}`}`);
  }
}

/** A step's usage is the party's reading; a sharp fall nobody here caused is an unseen compaction (R39). */
async function readStep(st: State, $: EngineInterface, e: TurnStepInput, r: TurnStepResult, signal: AbortSignal): Promise<void> {
  const key = keyOf(e.agentId);
  const u = r?.usage;
  dbg(st, $, 'turn.step', { party: key, model: e.model ?? null, input_tokens: u?.input_tokens ?? null, cache_read_input_tokens: u?.cache_read_input_tokens ?? null, cache_creation_input_tokens: u?.cache_creation_input_tokens ?? null, output_tokens: u?.output_tokens ?? null, usageModel: u?.model ?? null });
  for (const use of r?.toolUses ?? []) if (use.name === st.toolNames.handoff_compaction || use.name === st.toolNames.frontier_rewrite) (st.calls.set(callKey(use.input), { ...st.calls.get(callKey(use.input)), output: u?.output_tokens ?? undefined, context: readingTokens(u) }), $.ui.invalidate('ui.render'), void guard(st, $, 'tables', () => keepTables(st, $))); // the row of a call this request made draws what Claude Code measured of it (call-row.ts `callRow`)
  if (key === 'main' && e.model !== undefined && (st.mainWindow === undefined || (st.mainModel ?? e.model) !== e.model)) await readMainWindow(st, $, e.model); // not read yet, or after /model
  if (key === 'main') st.mainModel = e.model ?? st.mainModel; else await unlessAborted<unknown>(st.windows.settled(e.model) ?? Promise.resolve(), signal); // the lookup begun beside this step, never past the dispatch's abort
  st.parties.describe(key, { model: key === 'main' || e.model === undefined ? e.model : switchOn(st.parties.get(key).held?.modelSwitch, e.model) }); await judge(st, $, key); // a sub-agent is judged on the model its own switch sends
  const windowed = key === 'main' ? undefined : st.parties.windowed(key, windowOf(st, st.parties.get(key).model), marks(st, key)!.ceiling); if (windowed) record(st, $, windowed);
  if (key === 'main') st.pendingCommand = undefined;
  const tokens = readingTokens(u);
  if (tokens === undefined) return st.parties.answered(key);
  const party = st.parties.get(key);
  if (unseenCompaction(party.reading, tokens, st.installedSince.has(key))) {
    say(st, $, `handoff-compaction: ${party.label}'s context fell from ${k(party.reading!)} to ${k(tokens)} with no compaction this plugin handled (another plugin or Claude Code compacted it).`, 'warning', { event: 'unseen-compaction', where: 'readStep', party: key, before: party.reading, after: tokens });
    st.parties.rebase(key, undefined);
    await switchDecide(st, $, 'readStep', (held) => switchCompacted(held, 'late', key), key); // seen one request late: a switch waiting for it starts nothing
  }
  const m = marks(st, key), from = party.reading ?? null, absorb = party.absorbNext, floorBefore = party.held?.floor, settlingBefore = party.held?.settling;
  await tablesOf(st, $); land(st, $, key, st.parties.read(key, tokens, m?.start === undefined ? 0 : nudgeLevel(tokens, m.start, m.every)), tokens, u); // with no absolute start a wake's first reading is the new floor: it has no level to absorb
  const floor = party.held?.floor;
  dbg(st, $, 'reading', { party: key, tokens, level: m === undefined || floor === undefined ? 0 : nudgeLevel(tokens, nudgeStart(floor, m), m.every), from, absorb, floor: floor ?? null });
  if ((floor !== floorBefore || party.held?.settling !== settlingBefore) && party.files?.due && st.parties.judgement(key, judging(st)) === 'managed') await writeDue(st, $, key, 'readStep'); // a new or settled floor is written at once, so a restarted party still knows how far it has grown
  st.installedSince.delete(key);
  if (party.base !== undefined || party.requests < (party.baseRetryAt ?? 0)) return; // the first reading in its live window takes the ratio's base (window.ts `charsPerToken`); a failed read backs off (`baseMissed`)
  const chars = await partyChars(st, $, key, e.agentId);
  dbg(st, $, 'ratio-base', { party: key, chars: chars ?? null, tokens });
  if (chars !== undefined) st.parties.rebase(key, { chars, tokens }); else st.parties.baseMissed(key);
}

/** P1 (R32): main's answered turn with a frontier stored that compacts installs it, whatever installed earlier in the turn, then a message that joined while its delivered reply was being written is raised again (decide.ts `replyStep`). A sub-agent's turn end is one run, never its finish (a child's notification resumes it): its party and its stored frontier stay, and only a waiting landing is said. A reply no request took by the turn's end (an interrupted turn) is dropped, never delivered into a later turn. */
async function turnEnds(st: State, $: EngineInterface, e: TurnCompleteInput): Promise<void> {
  const key = keyOf(e.agentId);
  if (st.parties.takeReply(key) !== undefined) record(st, $, { event: 'reply-dropped', party: key, reason: e.reason });
  if (key !== 'main') return land(st, $, key, st.parties.takeLanding(key));
  const party = st.parties.get('main');
  const door = turnEndDoor({ main: true, reason: e.reason, stored: party.stored?.compacts === true });
  dbg(st, $, 'turn-end', { party: 'main', reason: e.reason, ...door });
  if (door.compact) {
    try {
      const out = await $.session.compact();
      if (out.skip !== undefined) say(st, $, `handoff-compaction: main's frontier did not install at turn end: ${out.skip}. It stays stored for the next turn end or ask.`, 'warning', { event: 'turn-end-skipped', where: 'turnEnds', party: 'main', skip: out.skip });
    } catch (error) {
      say(st, $, `handoff-compaction: main's frontier did not install at turn end: ${message(error)}. It stays stored for the next turn end or ask.`, outsideCause(message(error)) ? 'info' : 'error', { event: 'turn-end-rejected', where: 'turnEnds', party: 'main', error: message(error) });
    }
  }
  if (party.raise === undefined) return;
  party.raise = undefined;
  await $.prompt.submit({ text: RAISE_TEXT }); // a new turn, whose model reads the joined message as unanswered
  record(st, $, { event: 'raised', party: 'main' });
}

/** The reply a party's call passed, when its request is answered with it alone (decide.ts `replyStep`); undefined when the request goes to its model, a reply dropped then. */
function replyFor(st: State, $: EngineInterface, e: TurnStepInput): string | undefined {
  const key = keyOf(e.agentId), held = st.parties.takeReply(key);
  if (held === undefined) return undefined;
  const step = replyStep(key === 'main', held.joined);
  if (!step.deliver) return void record(st, $, { event: 'reply-passed', party: key, joined: held.joined });
  if (step.raise) st.parties.get(key).raise = true;
  record(st, $, { event: 'reply-delivered', party: key, chars: held.text.length, joined: held.joined, raise: step.raise });
  return held.text;
}

/** What the user submits is held until it enters main's conversation (noteAppend), as Enter only queues a prompt typed over a running turn; anyone else's is a notice; the command typed is named at Enter. */
async function noteSubmit(st: State, $: EngineInterface, e: PromptSubmitInput): Promise<void> {
  if (e.isMeta) return;
  const at = await $.clock.now();
  const origin = originKind(e.origin);
  st.pendingCommand = e.command?.name;
  if (isUserOrigin(origin)) st.submitted = holdSubmitted(st.submitted, { text: e.text, ...(e.command ? { command: e.command.name } : {}) });
  else st.ledger = addEntry(st.ledger, { kind: 'notice', party: 'main', at, origin, text: e.text });
}

/** The files a finished call touched and the task list it set, as the party's work (src/work.ts); main's answered AskUserQuestion, as the user's words. */
async function noteWork(st: State, $: EngineInterface, party: PartyKey, e: Record<string, unknown>, answer: ToolCallResult): Promise<void> {
  for (const fact of workOf(String(e.tool), toolInput(e), answer as CallAnswer)) { const at = await $.clock.now(); st.ledger = addEntry(st.ledger, { kind: 'work', party, at, fact }); }
  const answered = party === 'main' ? answersOf(String(e.tool), toolInput(e), answer as CallAnswer) : undefined;
  if (answered === undefined) return;
  const at = await $.clock.now(); st.ledger = addEntry(st.ledger, { kind: 'user', party: 'main', at, text: answered.text, answer: answered.said });
  await restoreKept(st, $, 'main');
}

/** What a restart brings back beyond the frontier, written to the party's folder as it changes (restart.ts `restartKeep`): each party's facts and the plugin's values for it, the session's in main's. */
async function keepRestart(st: State, $: EngineInterface): Promise<void> {
  const session = { mainModel: st.mainModel, mainWindow: st.mainWindow, cachePending: st.cachePending, cacheSet: st.cacheSet, apiAsk: st.apiAsk, breakdown: st.breakdown };
  for (const p of await restartKeep(fsOf($), { parties: st.parties, ledger: st.ledger, sent: st.sent, session, installedSince: st.installedSince, rowKey, ready: (key) => st.restored.get(key as PartyKey) === RESTORED })) say(st, $, `handoff-compaction: writing ${p.file} failed: ${p.error}; it is held in memory and written again at the next hook`, 'error', { event: 'frontier-write-failed', where: 'keepRestart', file: p.file, error: p.error });
}

/** The session's row tables in `$.state` (contract.d.ts `calls`, `cards`, `copies`), read once per process before their first use, so a plugin reload draws every row as before; what this process already holds wins. Resolves false when the read failed, logged and not tried again: the rows then draw as a process that saw nothing draws them, and `keepTables` never writes over what the session kept. */
function tablesOf(st: State, $: EngineInterface): Promise<boolean> {
  return (st.tablesRead ??= (async () => {
    const calls = (await $.state.get({ plugin: 'handoff-compaction', key: 'calls' })).value, cards = (await $.state.get({ plugin: 'handoff-compaction', key: 'cards' })).value, copies = (await $.state.get({ plugin: 'handoff-compaction', key: 'copies' })).value;
    for (const [at, measure] of Object.entries(calls ?? {})) if (!st.calls.has(at)) st.calls.set(at, measure);
    for (const [at, card] of Object.entries(cards ?? {})) if (!st.cards.has(at)) st.cards.set(at, card);
    st.copies.restore(copies);
    dbg(st, $, 'tables-read', { calls: st.calls.size, cards: st.cards.size }); return true;
  })().catch((error: unknown) => (dbg(st, $, 'tables-read-failed', { error: message(error) }), false)));
}
/** How many calls and cards the session's tables keep, the newest: a call row older than that draws as after a resume, a wake row its one line. */
const TABLE_MAX = 200;
/** Writes the session's row tables to `$.state`, from a hook that is not drawing (a write while `ui.render` draws is refused); none after a failed read. The cards are kept with the conversation (`lasts`), so a resumed chat draws its wake's card: a resume draws from the last compaction boundary on, where no kept copy has its original above it, so the copies are not, and the call rows say their skills are not known. */
async function keepTables(st: State, $: EngineInterface): Promise<void> {
  if (!(await tablesOf(st, $))) return;
  await $.state.set({ plugin: 'handoff-compaction', key: 'calls' }, Object.fromEntries([...st.calls].slice(-TABLE_MAX)));
  await $.state.set({ plugin: 'handoff-compaction', key: 'copies' }, st.copies.snapshot());
  await $.state.set({ plugin: 'handoff-compaction', key: 'cards' }, Object.fromEntries([...st.cards].slice(-TABLE_MAX)), { lasts: 'transcript' });
}

/** What a party kept before a restart, put back once per process (the first caller's promise, which every other awaits), all from its folder: its held frontier, its facts and the plugin's values (restart.ts); before its first write, so a write never drops it, before its next call is applied, and before its wake. */
const RESTORED = Promise.resolve(); // a party's settled restore in `st.restored`: main's request waits for main's until it is (switchStepOf)
function restoreKept(st: State, $: EngineInterface, party: PartyKey, signal?: AbortSignal): Promise<void> {
  let restoring = st.restored.get(party); const settled = (): void => void (st.restored.get(party) === restoring && st.restored.set(party, RESTORED)); // a restore cleared by a new conversation marks nothing
  if (restoring === undefined) st.restored.set(party, (restoring = restoreParty(st, $, party).then(settled, (error: unknown) => { settled(); throw error; }))); // a failure is said once, by its caller; later calls go on without it
  return untilAborted(restoring, signal, `restoring what ${party} kept`); // the first caller's work: a waiting hook's abort ends its wait (bounded.ts `untilAborted`)
}
async function restoreParty(st: State, $: EngineInterface, party: PartyKey): Promise<void> {
  const session = await (st.sessionId ??= $.session.id()), id = `${session}/${party}`; await restoreHeld(st, $, party, id); const parties = st.parties, files = parties.get(party).files; if (files === undefined) return; // no folder: nothing kept; `parties` tells a conversation started over meanwhile
  const out = await restartFacts(fsOf($), files, party, { ledger: { get: () => st.ledger, set: (ledger) => st.parties === parties && ((st.ledger = ledger), true) }, sent: st.sent, now: await $.clock.now(), earlier: async () => ({ prompts: (await $.state.get({ plugin: 'handoff-compaction', key: 'prompts', id })).value as import('../contract').HandoffCompactionPrompt[] | undefined, skills: (await $.state.get({ plugin: 'handoff-compaction', key: 'skills', id })).value }), transcript: (before) => restartTranscript((argv, cwd) => $.process.run(argv, { cwd, timeoutMs: 30_000 }), st.configDir, session, party, before) }).catch((error: unknown) => (say(st, $, `handoff-compaction: reading the facts recorded for ${party} failed: ${message(error)}; its wake carries what this process records`, 'error', { event: 'facts-read-failed', where: 'restoreParty', party, error: message(error) }), st.parties === parties && (st.ledger = { ...st.ledger, unread: [...(st.ledger.unread ?? []), party] }), { problems: [], backfilled: 0, healed: [] }));
  for (const p of out.problems) say(st, $, `handoff-compaction: ${files.root}/${p.file} could not be read: ${p.error}; the facts it holds are left out`, 'warning', { event: 'facts-read-failed', where: 'restoreParty', party, file: p.file, error: p.error }); if (out.backfilled > 0) record(st, $, { event: 'facts-backfilled', party, facts: out.backfilled });
  for (const h of out.healed) record(st, $, { event: 'facts-healed', where: 'restoreParty', party, files: h.file, count: h.dropped, ...(h.error !== undefined ? { error: h.error } : {}) }); // a doubled chunk (a merged state folder) read once per line, its write-back's failure named
  restartParty(st.parties, party, files, st.ledger); if (party === 'main') { const kept = await restartSession(files, st, () => $.env.get('CLAUDE_CODE_PROMPT_CACHE_TTL')); Object.assign(st, kept.values); for (const k of kept.installedSince) st.installedSince.add(k); if (st.parties === parties) st.ledger = restartShells(st.ledger, (await $.state.get({ plugin: 'handoff-compaction', key: 'shells' })).value); }
}
/** A party's held frontier, loaded from its files (disk.ts `loadParty`). */
async function restoreHeld(st: State, $: EngineInterface, party: PartyKey, id: string): Promise<void> {
  if (party !== 'main' && !party.startsWith('agent:')) return;
  const state = st.parties.get(party); state.held ??= emptyHeld(), await start(st, $);
  if (st.home === undefined) return warnOnce(st, $, 'restoreHeld', 'frontier-no-home', 'handoff-compaction: HOME is unknown, so no frontier is kept on disk: it is held in memory only, and a restart begins it again');
  const dir = await Promise.resolve().then(() => $.session.root()).catch((error: unknown) => (dbg(st, $, 'session.root-failed', { error: message(error) }), ''));
  const { files, held, problems, migrated, unsaved } = await loadParty(fsOf($), partyRoot(st.home, dir, await st.sessionId!, party), async () => keptOrders((await $.state.get({ plugin: 'handoff-compaction', key: 'orders', id }).catch((error: unknown) => (say(st, $, `handoff-compaction: reading the orders an earlier build kept for ${party} failed: ${message(error)}; none is numbered from them in this run`, 'error', { event: 'kept-orders-read-failed', where: 'restoreHeld', party, error: message(error) }), { value: undefined }))).value) ?? []);
  for (const p of problems) say(st, $, `handoff-compaction: ${files.root}/${p.file} could not be read: ${p.error}; ${unreadMeans(p.file)}`, 'warning', { event: 'frontier-read-failed', where: 'restoreHeld', party, file: p.file, error: p.error }); if (migrated.length > 0) say(st, $, `handoff-compaction: ${files.root} held files of the earlier layout newer than the new one (${migrated.join(', ')}): their values were taken and moved to the new layout`, 'warning', { event: 'layout-newer-old', where: 'restoreHeld', party, files: migrated.join(',') });
  for (const p of unsaved) say(st, $, `handoff-compaction: moving ${files.root} to the new layout could not write or remove ${p.file}: ${p.error}; the earlier files stay readable and the move is tried again`, 'error', { event: 'layout-move-failed', where: 'restoreHeld', party, file: p.file, error: p.error });
  Object.assign(state, { files, held });
}

/** The plugin's file seam (disk.ts `Fs`): the API's read, write, exists, rename, remove and stat's mtime, nothing else. */
function fsOf($: EngineInterface): Fs { return { read: (path) => $.fs.read(path), write: (path, text) => $.fs.write(path, text), exists: (path) => $.fs.exists(path), rename: (from, to) => $.fs.rename(from, to), remove: (path) => $.fs.remove(path), mtime: async (path) => (await $.fs.stat(path)).mtimeMs }; }

/** A turn starts. A sub-agent's later run begins with what woke it (a background child's notification, a coordinator's message): recorded as received. */
async function noteRun(st: State, $: EngineInterface, e: TurnStartInput): Promise<void> {
  const key = keyOf(e.agentId);
  const first = key !== 'main' && st.parties.get(key).requests === 0; // the first run begins with the brief, recorded at agent.spawn
  st.parties.newTurn(key);
  const at = key === 'main' || first ? undefined : await $.clock.now(), fact = at === undefined ? undefined : runStartOf(st.ledger, key, e.text, at); // the ledger is read after the wait: the resume's agent.spawn can land during it
  if (fact !== undefined) (st.ledger = addEntry(st.ledger, fact), await restoreKept(st, $, key));
}

/** A row entering a conversation: a wake's facts in main's, hidden where drawn as something else (kept.ts `built`); main's, the user's prompt it is (ledger.ts `enteredOf`), unless it is the copy of one an install kept; one delivered into a running sub-agent mid-turn (a child's return, a coordinator's note), what it received; each recorded once, as it entered. */
async function noteAppend(st: State, $: EngineInterface, e: SessionAppendInput): Promise<void> {
  const now = await $.clock.now(), main = keyOf(e.agentId) === 'main'; await tablesOf(st, $); if (e.door === 'note') return void (main && rowText(e.message).startsWith(WAKE_OPENING.facts) && (st.copies.built(e.uuid), $.ui.invalidate('ui.render'), void guard(st, $, 'tables', () => keepTables(st, $)))); // a wake's facts, drawn as nothing even when Claude Code draws them as a notification they quote (kept.ts `built`)
  const { entry, held, copy } = main ? enteredOf(st.submitted, e, now, st.copies.prompts) : { entry: e.door === 'delivery' ? deliveryOf(e, now) : undefined, held: st.submitted, copy: undefined };
  st.submitted = held; if (copy !== undefined) (st.copies.entered(copy, e.uuid), $.ui.invalidate('ui.render'), void guard(st, $, 'tables', () => keepTables(st, $))); else st.parties.joined(keyOf(e.agentId)); // the row an install kept, appended again, drawn as nothing (kept.ts `KeptCopies`); any other joined the conversation
  dbg(st, $, main ? 'entry' : 'delivery', { door: e.door, agentId: e.agentId ?? null, origin: originKind(e.origin), uuid: e.uuid, recorded: entry !== undefined, ...(copy !== undefined ? { copy: true } : {}) }); if (main && e.door === 'command' && rowText(e.message).includes('<local-command-stdout>Set model to')) void switchDecide(st, $, 'session.append', (held) => switchPicked(held)); // the user's own /model pick wins; a cancelled one prints "Kept model as" and changes nothing
  if (entry !== undefined) (st.ledger = addEntry(st.ledger, entry), await restoreKept(st, $, keyOf(e.agentId)));
}

/** D5: the party a skill belongs to, from the calls in flight around it (the event names none). */
async function noteSkill(st: State, $: EngineInterface, e: SkillPromptInput): Promise<void> {
  const inFlightSkills = [...st.inFlight].filter(([, call]) => call.tool === 'Skill').map(([tool_use_id, call]) => ({ party: call.party, tool_use_id }));
  const { party, how } = attributeSkill({ inFlightSkills, pendingCommand: st.pendingCommand, pendingSpawns: st.pendingSpawns, skill: e.skill });
  const at = await $.clock.now(); st.ledger = addEntry(st.ledger, { kind: 'skill', party, at, skill: e.skill, text: e.text, how, ...(pinnedBy(e.frontmatter) ? { keep: true as const } : {}), ...(descriptionOf(e.frontmatter) !== undefined ? { description: descriptionOf(e.frontmatter)! } : {}), ...(e.source !== undefined ? { source: e.source } : {}), ...(e.path !== undefined ? { path: e.path } : {}) });
  record(st, $, { event: 'skill', party, skill: e.skill, how });
  await restoreKept(st, $, party);
}

/** A spawned agent's brief is its first fact, and the skills it preloaded become its own; a resume's prompt is a message delivered to it, never its brief. */
async function noteSpawn(st: State, $: EngineInterface, e: AgentSpawnInput, r: AgentSpawnResult, follow: SwitchFollow | undefined | Promise<SwitchFollow | undefined>): Promise<void> {
  const id = r?.agentId;
  if (typeof id !== 'string' || id === '') return;
  const followed = (f: SwitchFollow | undefined): void => void (f !== undefined && switchDecide(st, $, 'agent.spawn', (held) => switchFollowed(held, id, f, e.parentAgentId))); if (follow instanceof Promise) void follow.then(followed); else followed(follow); // before its first request: the spawn resolves its model, so its loop starts after this hook; a follow taken as main's restore lands is held before a request that waited for that restore goes on
  const key: PartyKey = `agent:${id}`;
  const fact = e.resume !== undefined ? (e.prompt === '' ? undefined : { kind: 'received' as const, party: key, at: await $.clock.now(), origin: 'resume', text: e.prompt }) : { kind: 'brief' as const, party: key, at: await $.clock.now(), text: e.prompt, description: e.description, subagentType: e.subagentType, spawnedBy: st.inFlight.get(e.tool_use_id)?.party ?? 'unknown' };
  st.ledger = resolveSpawn(fact === undefined ? st.ledger : addEntry(e.resume !== undefined ? dropRunStart(st.ledger, key, e.prompt) : st.ledger, fact), e.tool_use_id, id);
  st.knownAgents.set(id, e.subagentType);
  st.parties.describe(key, { label: `${e.subagentType} ${id.slice(0, 6)}`, type: e.subagentType, model: r.model }); await judge(st, $, key); await restoreKept(st, $, key); // the spawn resolves its model before its loop asks for its tool list, so an ignored one is never offered handoff_compaction (the `tool.offer` hook); then its brief, and its preloaded skills filed under the spawn until now
}

/** The shells and crons running at a stop, the stopping sub-agent left out: the latest snapshot is a fact of every wake. */
async function noteShells(st: State, $: EngineInterface, e: Record<string, unknown>, stopping?: string): Promise<void> {
  const at = await $.clock.now(), shells = { at, ...shellsOf(e, stopping) }; st.ledger = addEntry(st.ledger, { kind: 'shells', ...shells });
  await $.state.set({ plugin: 'handoff-compaction', key: 'shells' }, shells); // no `lasts`: a plugin reload reads it back (restart.ts `restartShells`), a new process, whose shells are gone, does not
}

// The install ping's engine, built here so no `$` crosses an import (Claude Code before 2.1.309 refuses that); $.env.get takes only a literal name, so the offline switch's name is spelled here.
function installPingIo($: EngineInterface): InstallPingIo {
  return {
    root: () => $.plugin.root,
    env: {
      offline: async () => (await $.env.get('HANDOFF_COMPACTION_INSTALL_PING_OFFLINE')) ?? $.env.get('FORWARD_COMPACTION_INSTALL_PING_OFFLINE'), // the old name honoured; start() tells the user to rename it
      doNotTrack: () => $.env.get('DO_NOT_TRACK'),
      ci: () => $.env.get('CI'),
      githubActions: () => $.env.get('GITHUB_ACTIONS'),
      xdgStateHome: () => $.env.get('XDG_STATE_HOME'),
      home: () => $.env.get('HOME'),
    },
    exists: (path) => $.fs.exists(path),
    read: (path) => $.fs.read(path),
    run: (argv, timeoutMs) => $.process.run(argv, { timeoutMs }),
    now: () => $.clock.now(),
    sleep: (ms) => $.clock.sleep(ms),
    fetch: (url, init) => $.http.fetch(url, init),
  };
}

// The anonymous install count, at each session start with none in flight (its day file sends one a day): started and never awaited, so it delays and fails no hook; a failure is one warning row, and the next session start tries again.
function installPingStart(st: State, $: EngineInterface): void {
  if (st.pinging) return;
  st.pinging = true;
  const retry = 'nothing is sent until the next session start';
  const where = 'hooks/handoff-compaction.ts#installPingStart';
  installPingSend(installPingIo($)).then((result) => {
    const failure = result.failure;
    if (failure !== undefined) plog(st, $, { level: 'warning', event: 'install-ping-failed', msg: `handoff-compaction: install ping failed at ${failure.step}: ${failure.error}; ${retry}`, where, detail: { ...failure } });
  }, (error) => {
    plog(st, $, { level: 'warning', event: 'install-ping-failed', msg: `handoff-compaction: install ping failed: ${message(error)}; ${retry}`, where, detail: { error: message(error) } });
  }).finally(() => { st.pinging = false; });
}

export const register: Register = (on: On, options: PluginOptions) => {
  const st: State = {
    pinging: false,
    config: resolveOptions(),
    ignoredOptions: options !== null && typeof options === 'object' ? Object.keys(options) : [],
    pluginRows: [], pluginInitialized: false, pluginWriting: Promise.resolve(), pluginFailing: false,
    toolNames: {}, toolTries: { handoff_compaction: 0, look_back: 0, frontier_rewrite: 0 }, toolDue: { handoff_compaction: 0, look_back: 0, frontier_rewrite: 0 }, pendingLost: 0,
    warned: new Set(), logFailures: new Set(),
    pending: [], rowsWriting: 0, levelRowsWriting: 0, levelLinks: 0, levelBatched: 0, levelStall: new LevelStall(), skips: new SkipFold(), levelSkips: new SkipFold(), writing: Promise.resolve(),
    parties: new Parties(), ledger: newLedger(), sent: new Set(), restored: new Map(),
    inFlight: new Map(), submitted: [], pendingSpawns: new Set(), knownAgents: new Map(), unswitched: new Set(), installedSince: new Set(), calls: new Map(), cards: new Map(), copies: new KeptCopies(), windows: new ModelWindows(),
  };

  on('session.start', async ($, e, next) => {
    installPingStart(st, $); autoUpdateStart(installPingIo($), { configDir: () => $.env.get('CLAUDE_CONFIG_DIR'), disableAutoupdater: () => $.env.get('DISABLE_AUTOUPDATER') }, (row) => plog(st, $, row));
    const result = await next(e);
    await ensureTools(st, $, next.signal);
    await guard(st, $, 'session.start', () => sessionBegins(st, $), e, next.signal);
    return result;
  });

  on('tool.call', async ($, e, next) => {
    dbg(st, $, 'hook', hookRow('tool.call', e));
    if (st.toolNames.look_back !== undefined && e.tool === st.toolNames.look_back) return { result: await answerLookBackTool(st, $, e as Record<string, unknown>, next.signal) };
    if (e.tool !== undefined && (e.tool === st.toolNames.handoff_compaction || e.tool === st.toolNames.frontier_rewrite)) { const text = await answerForward(st, $, e as Record<string, unknown>, 'model', next.signal, e.tool === st.toolNames.frontier_rewrite ? 'rewrite' : 'forward'); return { result: text.startsWith(IGNORED_CALL) ? text : experimental(text, st.pluginLogDir) }; } // a declined call's text is the whole answer: no issues footer
    await unlessAborted(observeManualLookBack(st, $, e as Record<string, unknown>), next.signal);
    const key = keyOf(e.agentId);
    const id = e.tool_use_id;
    const tracked = typeof id === 'string' && (e.tool === 'Skill' || e.tool === 'Agent');
    if (tracked) st.inFlight.set(id, { party: key, tool: e.tool });
    let result: ToolCallResult;
    try {
      result = await next(e);
    } finally {
      if (tracked) st.inFlight.delete(id);
    }
    await guard(st, $, 'tool.call work', () => noteWork(st, $, key, e, result), undefined, next.signal);
    return next.signal.aborted ? result : (await unlessAborted(nudged(st, $, key, result), next.signal))?.value ?? result; // judging may read $.state and the session id: never past the abort, nor begun after it
  });

  on('session.compact', async ($, e, next) => {
    const key = keyOf(e.agentId);
    dbg(st, $, 'hook', hookRow('session.compact', e));
    try {
      return await compactAsk(st, $, e, key, () => next(e), next.signal);
    } catch (error) {
      return hookAborted(error) ? (record(st, $, { event: 'hook-aborted', where: 'session.compact', error: message(error) }), askAborted(st.parties.get(key).label)) : compactFailed(st, $, e, key, error, () => next(e), next.signal);
    }
  });

  on('turn.step', async function* ($, e, next) {
    const reply = replyFor(st, $, e);
    if (reply !== undefined) { // the party's call passed its final message: the step is answered with it, no model request made, and the turn ends
      yield { kind: 'text', index: 0, text: reply };
      yield { kind: 'stop', stopReason: 'end_turn', usage: null };
      const answered: TurnStepResult = { turnId: e.turnId, index: e.index, answer: reply, toolUses: [], stopReason: 'end_turn', usage: null };
      await guard(st, $, 'turn.step', () => readStep(st, $, e, answered, next.signal), e, next.signal);
      return answered;
    }
    lookUpWindow(st, $, e);
    const sent = await switchStepOf(st, $, e, next.signal); // main's request given the model its switch names, a following fork's the same; any other sub-agent's never
    const r = yield* next(sent);
    await guard(st, $, 'turn.step', () => readStep(st, $, e, r, next.signal), e, next.signal);
    const key = keyOf(e.agentId); if (sent !== e && !next.signal.aborted) await guard(st, $, 'model switch', () => switchApply(st, $, switchAnswered(st.parties.get(key).held?.modelSwitch, e.model, r?.usage?.model ?? undefined, key), 'turn.step', key), undefined, next.signal); // the party's own switch: a follow alone has none
    return r;
  });
  // Outside the expanded view a message the wake built folds to one dim line (wake-row.ts `wakeRow`), a handoff_compaction call draws what it did (call-row.ts `callRow`) and the copy of a prompt or reply an install kept draws nothing (wake-row.ts `copyRow`); every other row is the engine's.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => (await tablesOf(st, $), wakeRow(e.props, e.props.text.startsWith(WAKE_PREFIX) ? st.cards.get(rowKey(e.props.text)) : undefined) ?? copyRow(st.copies, 'user', e.requestId, e.props) ?? next(e)));
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => (await tablesOf(st, $), callRow(e.props, st.calls.get(callKey(e.props.input))) ?? next(e)));
  on('ui.render', { component: 'ToolResult' }, ($, e, next) => callResultRow(e.props) ?? next(e));
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => (await tablesOf(st, $), copyRow(st.copies, 'assistant', e.requestId, e.props) ?? next(e)));

  on('turn.start', async ($, e, next) => {
    await ensureTools(st, $, next.signal), await guard(st, $, 'turn.start', () => noteRun(st, $, e), e, next.signal); // a tool that failed to register is tried again once due
    return next(e);
  });

  on('turn.complete', async ($, e, next) => {
    const r = await next(e);
    await guard(st, $, 'turn.complete', () => turnEnds(st, $, e), e);
    return r;
  });

  on('prompt.submit', async ($, e, next) => (await guard(st, $, 'prompt.submit', () => noteSubmit(st, $, e), e), next(e)));

  on('session.append', { door: ['delivery', 'prompt', 'command', 'note'] }, async ($, e, next) => (await guard(st, $, 'session.append', () => noteAppend(st, $, e), e, next.signal), next(e)));

  // A plan-mode row names plan mode and the plan file for its party (plan.ts `planFrom`); a `model` row, Claude Code's identity note after a compaction, names the model the party's requests go out on (model-switch.ts `switchIdentity`); every other attachment passes on untouched.
  on('prompt.attachment', async ($, e, next) => { if (PLAN_ROWS.has(e.type)) await guard(st, $, 'prompt.attachment', () => { const p = st.parties.get(keyOf(e.agentId)); p.plan = planFrom(p.plan, e.type, 'detail' in e ? e.detail : undefined); dbg(st, $, 'plan', { party: p.key, type: e.type, mode: p.plan?.mode ?? null, path: p.plan?.path ?? null }); }, e); let text: string | undefined; if (e.type === 'model') await guard(st, $, 'prompt.attachment', () => { const key = keyOf(e.agentId); text = switchIdentity(st.parties.get('main').held?.modelSwitch, e.text, key === 'main' ? undefined : e.agentId, key === 'main' ? undefined : st.parties.get(key).held?.modelSwitch); dbg(st, $, 'model-identity', { where: 'prompt.attachment', party: key, rewritten: text !== undefined }); }, e); return next(text === undefined ? e : { ...e, text }); });
  on('prompt.section', async ($, e, next) => { const r = await next(e); let text: string | undefined; if (typeof r.text === 'string') { const was = r.text; await guard(st, $, 'prompt.section', () => { text = switchIdentity(st.parties.get('main').held?.modelSwitch, was); if (text !== undefined) dbg(st, $, 'model-identity', { where: 'prompt.section', party: 'main', section: e.name, rewritten: true }); }, e); } return text === undefined ? r : { ...r, text }; }); // Main's system-prompt section naming its model (the environment section; matched by its text, not its id) names the model main's requests go out on (model-switch.ts `switchIdentity`). Cached: asked again after switchApply's invalidate, its answer lands at main's next compaction, where the switch begins. The event carries no agentId, so it is main's alone.

  on('tool.offer', async ($, e, next) => { const key = keyOf(e.agentId); let matched: string | undefined; if (e.for === 'list' && (e.tool === st.toolNames.handoff_compaction || (e.tool !== undefined && e.tool === st.toolNames.frontier_rewrite))) await guard(st, $, 'tool.offer', async () => { await judge(st, $, key, next.signal); matched = st.parties.ignored(key, st.config.ignoreModels); if (matched !== undefined) record(st, $, { event: 'withheld', party: key, tool: e.tool, model: st.parties.get(key).model ?? null, matched }); }, e, next.signal); return matched === undefined ? next(e) : { ...(await next(e)), isOffered: false }; }); // an ignored model never manages its own context, so its loop's model is never shown handoff_compaction; a party whose model is not known yet is offered it, and a call (`for: 'call'`) passes to the declined answer (applyForward)
  on('skill.prompt', async ($, e, next) => (await guard(st, $, 'skill.prompt', () => noteSkill(st, $, e), e, next.signal), next(e)));

  on('agent.spawn', async ($, e, next) => {
    st.pendingSpawns.add(e.tool_use_id); const followNow = (): SwitchFollow | undefined => (st.unswitched.has(keyOf(e.parentAgentId)) ? undefined : switchFollow(st.parties.get('main').held?.modelSwitch, e)), follow = st.restored.get('main') === RESTORED ? followNow() : restoreKept(st, $, 'main').then(followNow, (error: unknown) => (say(st, $, `handoff-compaction: restoring what main kept failed: ${message(error)}; an agent spawned meanwhile follows what its files restored`, 'error', { event: 'restore-error', where: 'agent.spawn', party: 'main', error: message(error) }), followNow())); // taken as the spawn starts: a fork follows the switch its parent's context is cached on now. After a plugin reload a spawn can be the first hook, main's kept switch not restored yet: the follow is then taken as that restore lands (failed too), without the spawn waiting, and a parent whose request went out unswitched meanwhile is on Claude Code's model, so its fork follows nothing
    let r: AgentSpawnResult;
    try {
      r = await next(e);
    } finally {
      st.pendingSpawns.delete(e.tool_use_id);
    }
    await guard(st, $, 'agent.spawn', () => noteSpawn(st, $, e, r, follow), e, next.signal);
    return r;
  });

  on('classic.Stop', async ($, e, next) => {
    await guard(st, $, 'classic.Stop', () => noteShells(st, $, e as Record<string, unknown>), e);
    return next(e);
  });

  on('classic.SubagentStop', async ($, e, next) => {
    await guard(st, $, 'classic.SubagentStop', () => (land(st, $, keyOf(e.agent_id), st.parties.takeLanding(keyOf(e.agent_id))), noteShells(st, $, e as Record<string, unknown>, typeof e.agent_id === 'string' ? e.agent_id : undefined)), e);
    return next(e);
  });

  on('session.end', async ($, e, next) => {
    // A /clear or a resume ends the conversation, and the process goes on under a new session id with no session.start.
    const goesOn = e.reason === 'clear' || e.reason === 'resume';
    dbg(st, $, 'hook', { ...hookRow('session.end', e), reason: e.reason });
    if (goesOn) record(st, $, { event: 'cleared', party: 'main', reason: e.reason });
    for (const [key, landing] of st.parties.takeLandings()) land(st, $, key, landing); // ended with no reading after its install
    // The open skip streaks close now, and the session ends only once every queued row is written.
    for (const diagnostic of st.levelSkips.drain().map(pluginLogEvent)) if (diagnostic !== undefined) plog(st, $, diagnostic);
    if (st.config.logFile) {
      for (const out of st.skips.drain()) st.pending.push(decisionLine(out, PLUGIN_VERSION));
      flushDecisions(st, $, true);
    }
    // The whole end chain shares one short bound: the writes get what it leaves less core's share, and the conversation starts over either way. A write queued while the end waits (a cleanup failure said) is waited for too.
    const left = next.budget?.remainingMs ?? Infinity; // none: no time bound, only the abort ends the wait (bounded.ts)
    const outcome = await bounded(chainsSettled(() => [st.writing, st.pluginWriting]), Math.max(0, left - END_CORE_RESERVE_MS), (ms, fn) => afterOrNever(st, $, ms, fn, 'the session-end log flush'), next.signal);
    const report = endReport({
      timedOut: outcome.timedOut, boundMs: next.budget?.ms ?? left, decisionRows: st.pending.length + st.rowsWriting, levelRows: st.levelRowsWriting,
      held: st.config.logFile && st.writeError !== undefined ? st.pending.length : 0, dropped: st.config.logFile ? st.rowsDropped?.rows ?? 0 : 0,
      error: st.writeError ?? st.rowsDropped?.error ?? 'unknown', // a cut chain may hold the path's own lookup: it is awaited only once settled, or once an append ran
      path: !st.config.logFile ? '' : !outcome.timedOut || st.rowsDropped !== undefined ? (await st.logPath) ?? st.config.logFile : st.config.logFile,
    });
    if (report.cut !== undefined) show($, report.cut);
    if (report.lost !== undefined) {
      // The rows a failing append kept have no later flush, and the hold's drops were told only once: they are lost, and said so, never silently.
      const { line, rows, dropped, error } = report.lost;
      plog(st, $, { level: 'error', event: 'decision-log-rows-lost', msg: screenLine(line), where: 'hooks/handoff-compaction.ts#session.end', detail: { rows, dropped, error } });
      show($, line);
      // The level row is the record of the loss: the end waits for it, within what the bound leaves.
      await bounded(st.pluginWriting, Math.max(0, (next.budget?.remainingMs ?? Infinity) - END_CORE_RESERVE_MS), (ms, fn) => afterOrNever(st, $, ms, fn, 'the session-end log flush'), next.signal);
    }
    if (goesOn) {
      startOver(st);
      await guard(st, $, 'session.end', () => conversationStartsOver(st, $, e.reason));
    }
    return next(e);
  });
};
