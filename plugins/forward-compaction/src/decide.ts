import { andList } from './nudge';

export type Trigger = 'manual' | 'auto' | 'plugin' | 'precompute';

const TRIGGERS: readonly Trigger[] = ['auto', 'manual', 'plugin', 'precompute'];

/** The trigger when the plugin knows it; undefined for any other value a newer Claude Code may send. */
export function knownTrigger(trigger: unknown): Trigger | undefined {
  return TRIGGERS.find((known) => known === trigger);
}

/** The context a response was answered over: uncached input plus cache reads and writes. */
export function contextTokens(usage: {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
} | null | undefined): number | undefined {
  if (!usage || typeof usage.input_tokens !== 'number') return undefined;
  return usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
}

/** A party's reading: the context its response was answered over plus that response's own output, which the next request carries too. */
export function readingTokens(usage: ({ output_tokens?: number } & NonNullable<Parameters<typeof contextTokens>[0]>) | null | undefined): number | undefined {
  const context = contextTokens(usage);
  return context === undefined ? undefined : context + (typeof usage?.output_tokens === 'number' ? usage.output_tokens : 0);
}

export type PartyKind = 'main' | 'subagent' | 'foreign';

export type DecideInput = {
  trigger: Trigger;
  party: PartyKind;
  /** A frontier is stored for the party, whether or not its `forward_compaction` call is still in `e.messages`. */
  stored?: boolean;
  /** The stored call waits (`callWaits`) and no ask has been held for it yet (`Parties.waited`): this automatic ask is held, so the party's next request can send the rest. */
  waits?: boolean;
  /** The party's stored call set reply_next (frontier.ts `ParsedCall.replyNext`) and no ask has been held for it yet (`Parties.waited`), nor has a sub-agent's run ended since (`Parties.replied`): this automatic ask is held, so the message that ends its turn is written on its whole context. */
  replyNext?: boolean;
  /** The party's last reading; undefined when it has none (none yet, or none since an install): no ceiling is reached then. */
  tokens?: number;
  /** The context at which a party with no frontier gets a mechanical wake. Left out, it is never reached. */
  ceiling?: number;
  /** `parties.reactive`: the ask follows a skip with no completed request, so Claude Code found the request too long (D8). */
  reactive?: boolean;
  /** `FORWARD_COMPACTION_CEILING_NATIVE`: at the ceiling, Claude Code's own summary runs. */
  ceilingNative?: boolean;
  /** Screen name of the party: "main", or "{subagentType} {agentId first 6}". */
  label?: string;
  /** `Parties.ignored`: the party's model is on the ignore list: with no frontier stored its asks are held until its ceiling. */
  ignored?: boolean;
  /** `Parties.windowUnknown`: the party's ceiling is not known, so it is never reached; a reactive ask stays mechanical. */
  windowUnknown?: boolean;
  /** FORWARD_COMPACTION_MAIN_FORK: a /compact the user types in an idle main chat is written by a fork (fork.ts). */
  mainFork?: boolean;
  /** Main's turn has ended (fork.ts `forkIdle`). */
  idle?: boolean;
};

/** The decision row's `decision` for the action. */
export type Action =
  | { action: 'next'; decision: 'native' | 'pass' | 'foreign'; why: 'manual' | 'plugin' | 'foreign' | 'ceiling' | 'reactive'; dropStored?: true }
  | { action: 'fork'; decision: 'fork'; why: 'manual' }
  | { action: 'skip'; decision: 'skip'; why: 'precompute' | 'waiting' | 'no-reading' | 'ignored-model' | 'unfinished' | 'reply-next'; reason: string }
  | { action: 'install'; decision: 'install'; why: 'stored' }
  | { action: 'mechanical'; decision: 'mechanical'; why: 'ceiling' | 'reactive' };

/**
 * One `session.compact` ask (rows C1-C10 of the decision table). A manual ask runs Claude Code's own summary and
 * drops the stored frontier, except under FORWARD_COMPACTION_MAIN_FORK in an idle main chat on a model not ignored, where
 * a fork brings the stored frontier up to date and it installs; a precompute is skipped; a frontier stored for main installs at a plugin request
 * (the turn-end door) and for any party at an automatic ask. With nothing stored an automatic ask is held until
 * the ceiling, or at once when it follows a held ask unanswered (the request was too long), and then the party
 * gets a mechanical wake, or Claude Code's own summary when the ceiling is native. A foreign party (the engine's own
 * fork) is never ours: its automatic ask passes. A party whose model is on the ignore list with nothing stored has its ask
 * held as `ignored-model` until the ceiling; its stored frontier installs like any other's. An automatic ask from any other party with no reading and nothing stored is
 * held as `no-reading`: the next reading decides. A stored call that waits (`callWaits`) has one automatic
 * ask held as `unfinished`, so the party's next request can send the rest; a stored call that set reply_next has one held
 * as `reply-next`, so the message that ends the party's turn is written on its whole context: main's turn-end door installs it,
 * a sub-agent's next ask (the first of a run a later message resumes), or the next ask when that request made a tool call
 * instead; an ask that reports the request too long installs either at once.
 */
export function decide({ trigger, party, stored = false, waits = false, replyNext = false, tokens, ceiling = Number.POSITIVE_INFINITY, reactive = false, ceilingNative = false, label = 'main', ignored = false, windowUnknown = false, mainFork = false, idle = false }: DecideInput): Action {
  if (trigger === 'manual' && mainFork && idle && party === 'main' && !ignored) return { action: 'fork', decision: 'fork', why: 'manual' };
  if (trigger === 'manual') return { action: 'next', decision: 'native', why: 'manual', dropStored: true };
  if (trigger === 'precompute') return { action: 'skip', decision: 'skip', why: 'precompute', reason: 'forward-compaction: precompute is never used' };
  if (trigger === 'plugin') {
    if (party === 'main' && stored) return { action: 'install', decision: 'install', why: 'stored' };
    return { action: 'next', decision: 'pass', why: 'plugin' };
  }
  if (party === 'foreign') return { action: 'next', decision: 'foreign', why: 'foreign' };
  if (stored && waits && !reactive) return { action: 'skip', decision: 'skip', why: 'unfinished', reason: `forward-compaction: holding Claude Code's compaction for ${label} for one request: its forward_compaction call arrived broken or without its objective or next, and its next request can send the rest` };
  if (stored && replyNext && !reactive) return { action: 'skip', decision: 'skip', why: 'reply-next', reason: `forward-compaction: holding Claude Code's compaction for ${label} for one request: its forward_compaction call set reply_next, so its ${party === 'main' ? 'reply to the user' : 'report to its parent'} is written on its whole context and its frontier installs ${party === 'main' ? 'when the turn ends' : 'before its next run, if a later message resumes it'}` };
  if (stored) return { action: 'install', decision: 'install', why: 'stored' };
  const atCeiling = !windowUnknown && tokens !== undefined && tokens >= ceiling;
  if (atCeiling || reactive) {
    const why = atCeiling ? 'ceiling' : 'reactive';
    if (ceilingNative) return { action: 'next', decision: 'native', why };
    return { action: 'mechanical', decision: 'mechanical', why };
  }
  if (ignored) return { action: 'skip', decision: 'skip', why: 'ignored-model', reason: `forward-compaction: holding Claude Code's compaction for ${label}: its model is on the ignore list, so it is compacted mechanically at its ceiling` };
  if (tokens === undefined) return { action: 'skip', decision: 'skip', why: 'no-reading', reason: `forward-compaction: holding Claude Code's compaction for ${label}: it has no reading yet, and its next reading decides` };
  return { action: 'skip', decision: 'skip', why: 'waiting', reason: `forward-compaction: holding Claude Code's compaction for ${label} until its frontier is stored or the ceiling is reached` };
}

/**
 * Whether a stored call's install waits one request (decide.ts `decide`): a call a broken field may have ended early
 * (frontier.ts `ParsedCall.endedBroken`: the model's markup closed the call at that field, its last argument, and what it meant to
 * send after it never arrived; for a whole input that arrived unparsed, its text reads as cut) or one that left the
 * frontier without its objective or next (frontier.ts `Applied.missing`).
 * Installed at once, the party wakes on a part of its frontier with everything it read gone; its next request can still
 * send the rest. A broken field with an argument after it ended nothing, and its call never waits: the request a wait
 * holds the install for can be main's reply to the user, which the turn-end install then keeps behind the frontier.
 */
export const callWaits = (missing: readonly string[], endedBroken: boolean): boolean => missing.length > 0 || endedBroken;

/** A compaction ask whose hook's dispatch aborted while it waited on work another hook drives: Claude Code went on without its answer, so it installs nothing and holds nothing. */
export const askAborted = (label: string): { skip: string } => ({ skip: `forward-compaction: the compaction ask for ${label} was abandoned while it waited; nothing was installed` });

/** A forward_compaction call whose hook's dispatch aborted while it waited (`what` names the call): before its apply began, the call stops and nothing is stored; once begun, its apply goes on, as stopping it would leave the frontier half-written. */
export const forwardAborted = (what: string, applying: boolean): string =>
  applying
    ? `forward_compaction: ${what} was being applied when the hook's dispatch was aborted; it goes on and is stored once applied, and a failure is said then`
    : `forward_compaction failed, nothing stored: ${what}: the hook's dispatch was aborted while it waited`;

/** Whether a call that set reply_next holds an ask (`decide`): main's always, its turn end installing; a sub-agent's only at or past its ask point, as below it no ask comes before its report and a later one is no longer the report's. */
export const replyNextHolds = (main: boolean, tokens: number | undefined, askPoint: number | undefined): boolean => main || (tokens !== undefined && askPoint !== undefined && tokens >= askPoint);

export type TurnEndInput = {
  main: boolean;
  /** `turn.complete`'s reason. */
  reason: string;
  /** A frontier is stored for the party. */
  stored: boolean;
};

export type TurnEnd = { compact: true } | { compact: false; why: 'not-main' | 'not-answered' | 'nothing-stored' };

/** Row P1: whether main's turn end calls `$.session.compact()`: a frontier stored. Everything else keeps the frontier stored for the next door. */
export function turnEndDoor({ main, reason, stored }: TurnEndInput): TurnEnd {
  if (!main) return { compact: false, why: 'not-main' };
  if (reason !== 'answer') return { compact: false, why: 'not-answered' };
  if (!stored) return { compact: false, why: 'nothing-stored' };
  return { compact: true };
}

/** The warning rows of an install the user should know of: a frontier without its objective or next, and one whose call is not in the messages compacted (`placed` false), carried with the newest messages that fit. */
export function installWarnings(label: string, toolUseId: string, missing: readonly string[], placed: boolean): { line: string; row: Record<string, unknown> }[] {
  return [
    ...(missing.length === 0 ? [] : [{ line: `forward-compaction: ${label}'s frontier installed without ${andList(missing)}: its wake asks the model to re-establish ${missing.length === 1 ? 'it' : 'them'}.`, row: { event: 'install-incomplete', missing } }]),
    ...(placed ? [] : [{ line: `forward-compaction: ${label}'s forward_compaction call ${toolUseId || '(no tool_use_id)'} is not in its transcript: its frontier installed with the newest messages that fit instead of every message after the call.`, row: { event: 'install-unplaced', toolUseId } }]),
  ];
}
