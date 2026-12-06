import { START_END, tokensOf, type WakeMessage } from './kept';
import { k } from './nudge';
import { sizeTokens, type PartySizes, type Size } from './options';

/** `$.session.usage({ breakdown: 'summary' })`'s breakdown, the fields the ask point is read from. */
export type UsageBreakdown = { autoCompactThreshold?: number; rawMaxTokens?: number; autocompactSource?: string; /** /context's rows; the after-size estimate reads them (`afterEstimate`). */ categories?: readonly { id?: string; kind?: string; tokens?: number }[] };

/** Where the ask point came from, and what Claude Code left out when it is not its auto-compact threshold. */
export type AskPoint = { tokens: number; source: 'autoCompactThreshold' | 'rawMaxTokens' | 'window'; missing?: 'breakdown' | 'autoCompactThreshold' };

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * The context at which Claude Code asks to compact a loop: the breakdown's `autoCompactThreshold`. Absent (auto-compaction
 * off) or with no breakdown at all, the compaction window `rawMaxTokens`, else main's `context.window`; `missing` names what was absent.
 * Undefined while not even a window was reported.
 */
export function askPointOf(breakdown: UsageBreakdown | undefined, window: number | undefined): AskPoint | undefined {
  if (breakdown !== undefined && positive(breakdown.autoCompactThreshold)) return { tokens: breakdown.autoCompactThreshold, source: 'autoCompactThreshold' };
  const missing = breakdown === undefined ? 'breakdown' : 'autoCompactThreshold';
  if (breakdown !== undefined && positive(breakdown.rawMaxTokens)) return { tokens: breakdown.rawMaxTokens, source: 'rawMaxTokens', missing };
  return positive(window) ? { tokens: window, source: 'window', missing } : undefined;
}

/** The ignore-list entry a model id matches, case-insensitive substring; undefined when none does or the model is not known. */
export function ignoredBy(model: string | undefined, list: readonly string[]): string | undefined {
  if (model === undefined) return undefined;
  const id = model.toLowerCase();
  return list.find((entry) => entry !== '' && id.includes(entry.toLowerCase()));
}

/**
 * The context at which a party with no frontier stored is compacted mechanically: the size against the party's max context.
 * A party past it is still asked to compact before every request, so the ceiling is where the plugin gives up waiting for a frontier.
 */
export function ceilingTokens(size: Size, maxContext: number): number {
  return sizeTokens(size, maxContext);
}

/** A party's token marks: its max context, Claude Code's ask point (held at or below the max context), the ceiling, the nudge start and step, a working room when the user set one, and for main its finish start. */
export type Marks = { maxContext: number; askPoint: number; ceiling: number; start: number; every: number; room?: number; finish?: number };

/** The marks of a party with these sizes against its max context; undefined while that is not known (main's, before Claude Code reports its window). */
export function partyMarks(sizes: PartySizes & { finishStart?: Size }, maxContext: number | undefined, apiAsk: number | undefined): Marks | undefined {
  if (maxContext === undefined) return undefined;
  return { maxContext, askPoint: Math.min(apiAsk ?? maxContext, maxContext), ceiling: ceilingTokens(sizes.ceiling, maxContext), start: sizeTokens(sizes.nudgeStart, maxContext), every: sizeTokens(sizes.nudgeEvery, maxContext), ...(sizes.nudgeRoom === undefined ? {} : { room: sizeTokens(sizes.nudgeRoom, maxContext) }), ...(sizes.finishStart === undefined ? {} : { finish: sizeTokens(sizes.finishStart, maxContext) }) };
}

/** An ignored party's marks: its ceiling the ignore ceiling against its max context, or its own when that is lower; a party not ignored (no ignore ceiling) keeps its marks; undefined while its max context is not known. */
export function ignoredMarks(m: Marks | undefined, ignoreCeiling: Size | undefined): Marks | undefined {
  return m === undefined || ignoreCeiling === undefined ? m : { ...m, ceiling: Math.min(m.ceiling, ceilingTokens(ignoreCeiling, m.maxContext)) };
}

/** A live window as `$.session.messages({ as: 'api' })` answers it: each message's content blocks. */
export type ApiWindow = readonly { role?: string; content: readonly { type: string; [field: string]: unknown }[] }[];

/** One block's characters: its text and thinking, a tool_use's input as JSON, a tool_result's content text; media counts none (its tokens are no characters). */
function blockChars(block: { type: string; [field: string]: unknown }): number {
  const str = (value: unknown): number => (typeof value === 'string' ? value.length : 0);
  if (block.type === 'tool_use') return JSON.stringify(block.input ?? {}).length;
  if (block.type === 'tool_result') return typeof block.content === 'string' ? block.content.length : Array.isArray(block.content) ? block.content.reduce((n: number, inner) => n + (inner !== null && typeof inner === 'object' ? blockChars(inner) : 0), 0) : 0;
  return str(block.text) + str(block.thinking);
}

/** A live window's characters: every block's text, thinking, tool inputs and tool results, the text whose tokens the reading counts. */
export function apiChars(window: ApiWindow): number {
  return window.reduce((n, message) => n + message.content.reduce((m, block) => m + blockChars(block), 0), 0);
}

/** A party's ratio base: its live window's characters (`apiChars`) and its reading at its first reading in its live window (first ever, or first after a compaction). */
export type RatioBase = { chars: number; tokens: number };

/** The token growth past the base a ratio is measured over, a design budget: below it one tool result's tokenization dominates the ratio. */
export const RATIO_MIN_GROWTH = 5_000;
/** The characters per token a measured ratio must fall in, a design budget: text tokenizes inside it, so a ratio outside is a stale base or a cut transcript, never text. */
export const RATIO_RANGE = { min: 1, max: 8 } as const;

/** Why a party's ratio is unmeasured; `delta` is the growth ratio that fell outside RATIO_RANGE. */
export type Unmeasured = { ratio?: undefined; why: 'no-base' | 'no-reading' | 'no-chars' | 'below-min-growth' | 'out-of-range'; delta?: number };

/**
 * A party's measured characters per token, on its growth since its base: `(chars - base.chars) / (reading - base.tokens)`,
 * so the system prompt, tools and skills in every reading, never in the transcript, cancel. Unmeasured with no base, no
 * reading, no characters, growth under RATIO_MIN_GROWTH or a ratio outside RATIO_RANGE: then nothing is converted.
 */
export function charsPerToken(base: RatioBase | undefined, chars: number | undefined, reading: number | undefined): { ratio: number } | Unmeasured {
  if (base === undefined) return { why: 'no-base' };
  if (reading === undefined) return { why: 'no-reading' };
  if (chars === undefined) return { why: 'no-chars' };
  if (reading - base.tokens < RATIO_MIN_GROWTH) return { why: 'below-min-growth' };
  const delta = (chars - base.chars) / (reading - base.tokens);
  return delta >= RATIO_RANGE.min && delta <= RATIO_RANGE.max ? { ratio: delta } : { why: 'out-of-range', delta };
}

/**
 * The breakdown rows (`ContextCategoryId`) Claude Code sends again in the first request after a compaction that goes on
 * within a turn: the system prompt, the tool schemas and the memory files, never its listings (skills, agent types,
 * MCP instructions). As recorded on Claude Code 2.1.336: that request held the memory files' reminder and none of the
 * listings; a turn's first request carries them all again, as the session's first request did.
 */
const RESENT_ROWS: ReadonlySet<string> = new Set(['system_prompt', 'system_tools', 'mcp_tools', 'memory_files']);
/** Characters per token for an estimate while the party's ratio is unmeasured, a design budget: prose and code tokenize near it. shortcut: one figure for every text; a party with a measured ratio (`charsPerToken`) uses its own. */
export const ESTIMATE_RATIO = 3.5;

/** A wake's characters, counted as `apiChars` counts a live window: text, tool inputs as JSON, tool results' text. */
const wakeChars = (messages: readonly WakeMessage[]): number =>
  messages.reduce((n, m) => n + m.text.length + m.toolUses.reduce((u, use) => u + (use.input === undefined ? 0 : JSON.stringify(use.input).length) + (use.text?.length ?? 0), 0) + (m.toolResults ?? []).reduce((r, result) => r + (result.text?.length ?? 0), 0), 0);

/**
 * A wake's first reading, estimated at its install with no request: what the compaction leaves in place plus the
 * wake's characters at the ratio its first window measured (parties.ts `firstRatio`), ESTIMATE_RATIO without one. For
 * main what stays is its breakdown's rows: every used row but its messages when a turn's first request measures the
 * wake (`turnStart`: a turn-end install, one before a call's reply is delivered, /compact), which sends again all the
 * session's first request did, the wake in its conversation's place; within its turn, RESENT_ROWS. The breakdown, never
 * main's first reading, as after a resume that reading holds the whole resumed conversation. For a sub-agent it is
 * its first reading of the session (`first`), as its wake keeps its start (kept.ts `keptStart`), whose messages up to
 * START_END are then not counted again. Undefined when that part is not known: main with no breakdown rows, a
 * sub-agent with no first reading (a plugin reloaded since it, a party not judged managed).
 */
export function afterEstimate(given: { party: 'main' | 'subagent'; turnStart: boolean; breakdown?: UsageBreakdown; first?: number; messages: readonly WakeMessage[]; ratio?: number }): number | undefined {
  const rows = given.breakdown?.categories?.filter((row) => row.kind === 'used' && (given.turnStart ? row.id !== 'messages' : RESENT_ROWS.has(row.id ?? '')));
  const left = given.party === 'subagent' ? given.first : rows === undefined || rows.length === 0 ? undefined : rows.reduce((n, row) => n + (row.tokens ?? 0), 0);
  if (left === undefined) return undefined;
  const start = given.party === 'main' ? -1 : given.messages.findIndex((m) => m.role === 'assistant' && m.text === START_END);
  return left + tokensOf(wakeChars(given.messages.slice(start + 1)), given.ratio ?? ESTIMATE_RATIO);
}

/**
 * The `CLAUDE_CODE_AUTO_COMPACT_WINDOW` the README asks for: Claude Code then asks about every request from about 63k, early
 * enough for a stored frontier to install (CLAUDE.md, Spine). A recommendation named to the owner, never a measured size.
 */
export const RECOMMENDED_COMPACT_WINDOW = 100_000;

export type StartWarning = { key: string; line: string; row: Record<string, unknown> };

/**
 * What session.start names once, from Claude Code's own numbers: a compaction window (`rawMaxTokens`) past
 * RECOMMENDED_COMPACT_WINDOW, which holds every frontier back to Claude Code's late ask, and a party whose ceiling is below
 * its ask point. Nothing it cannot read is named.
 */
export function startWarnings(breakdown: UsageBreakdown | undefined, apiAsk: AskPoint | undefined, main: Marks | undefined, subagent: Marks): StartWarning[] {
  const out: StartWarning[] = [];
  const raw = breakdown?.rawMaxTokens;
  if (raw !== undefined && raw > RECOMMENDED_COMPACT_WINDOW && apiAsk !== undefined) {
    const source = breakdown?.autocompactSource ?? 'unknown';
    out.push({
      key: 'compact-window',
      line: `forward-compaction: Claude Code compacts against a ${k(raw)} window (${source}) and asks to compact from about ${k(apiAsk.tokens)}, so a frontier installs no earlier. Set CLAUDE_CODE_AUTO_COMPACT_WINDOW to ${RECOMMENDED_COMPACT_WINDOW} in your settings env.`,
      row: { event: 'compact-window', key: 'compact-window', rawMaxTokens: raw, autocompactSource: source, askPoint: apiAsk.tokens },
    });
  }
  for (const [kind, key, m] of [['main', 'ceiling-below-ask', main], ['sub-agent', 'ceiling-below-ask:subagent', subagent]] as const) {
    if (m === undefined || m.ceiling >= m.askPoint) continue;
    out.push({
      key,
      line: `forward-compaction: the ${kind} ceiling ${k(m.ceiling)} is below Claude Code's ask point ${k(m.askPoint)}; a ${kind} with no frontier is compacted at its first ask, past its ceiling.`,
      row: { event: 'ceiling-below-ask', key, ceiling: m.ceiling, askPoint: m.askPoint },
    });
  }
  return out;
}
