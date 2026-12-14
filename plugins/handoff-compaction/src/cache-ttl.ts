// Main's prompt-cache length: the one a `handoff_compaction` call asks in `cache_1h`, held until the compaction that
// call feeds, which it makes at any size, and set once that compaction is handed back, before main's next request, through Claude Code's own
// `CLAUDE_CODE_PROMPT_CACHE_TTL`. A compaction rewrites main's cache anyway, so a length changed there adds only the
// system-and-tools prefix written once (a cache belongs to one length), where one changed mid-cache rewrites it all. Pure: the adapter holds the length waiting (kept in main's `state.json`, restart.ts),
// sets the variable, writes each row as a debug row and says the line.

import { compactionStood } from './model-switch';

/** The variable's two values: 1 hour, 5 minutes. */
export type CacheTtl = '1h' | '5m';

/** A `handoff_compaction` call's `cache_1h` as `cacheAsk` reads it: `set`, the length the plugin last set in this process, unknown before its first; `forced5m`, Claude Code keeps a 5-minute cache whatever the variable says (`cacheForced`). */
export type CacheCall = { party: 'main' | 'subagent'; asked: boolean; set?: CacheTtl; forced5m?: boolean; forceReadError?: string };

type Row = Record<string, unknown>;

const SAID: Record<CacheTtl, string> = { '1h': '1 hour', '5m': '5 minutes' };
const row = (party: string, phase: string, detail: Row): Row => ({ event: 'cache-ttl', party, phase, ...detail });

/** The receipt line of a call whose compaction sets the length `ttl`. */
const lasts = (ttl: CacheTtl): string => `cache_1h ${String(ttl === '1h')}: main's prompt cache lasts ${SAID[ttl]} from this compaction on.`;

/** Whether main's call written by the model compacts at any size for a length waiting (`pending`, after the call's own `cache_1h`): it does while one waits, whichever call asked for it, as a call held for its missing objective or next (`callWaits`) passes its compaction to the next call. Its receipt line, the one the asking call's `cacheAsk` result gave; undefined when nothing waits. */
export const cacheCompacts = (pending: CacheTtl | undefined): string | undefined => (pending === undefined ? undefined : lasts(pending));

/** A sub-agent's `cache_1h` answered: Claude Code takes one prompt-cache length per process (`CLAUDE_CODE_PROMPT_CACHE_TTL`), no per-agent or per-request one, so a sub-agent runs on main's. */
export const SUBAGENT_CACHE = 'cache_1h: the prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent; a sub-agent cannot set its own, so nothing changes.';

/** A call's `cache_1h`: main's waits for the compaction the call feeds, which the call then makes at any size (`cacheCompacts`), replacing one still waiting; one asking the length last set changes nothing and drops one still waiting; a sub-agent's, or main's true while a 5-minute cache is forced, changes nothing. The result's one line says when it takes effect. */
export function cacheAsk(pending: CacheTtl | undefined, call: CacheCall): { pending: CacheTtl | undefined; result: string; row: Row } {
  if (call.party === 'subagent') return { pending, result: SUBAGENT_CACHE, row: row('subagent', 'ignored', { why: 'subagent' }) };
  if (call.asked && call.forced5m === true) return { pending, result: "cache_1h true: FORCE_PROMPT_CACHING_5M=1 keeps main's prompt cache at 5 minutes, so this call changes nothing.", row: row('main', 'ignored', { why: 'force-5m' }) };
  const ttl: CacheTtl = call.asked ? '1h' : '5m';
  if (ttl === call.set) return { pending: undefined, result: `cache_1h ${String(call.asked)}: main's prompt cache already lasts ${SAID[ttl]}; nothing changes.`, row: row('main', 'already', { ttl, dropped: pending ?? null }) };
  return { pending: ttl, result: lasts(ttl), row: row('main', 'pending', { ttl, replaced: pending ?? null, ...(call.forceReadError !== undefined ? { forceReadError: call.forceReadError } : {}) }) };
}

/** `FORCE_PROMPT_CACHING_5M` read through the adapter's getter (Claude Code reads only a name spelled as a literal): `1` keeps main's cache at 5 minutes whatever `CLAUDE_CODE_PROMPT_CACHE_TTL` says; a read that failed is taken as unforced, its error kept for the row. */
export async function cacheForced(get: () => Promise<string | undefined>): Promise<{ forced5m: boolean; forceReadError?: string }> {
  try {
    return { forced5m: (await get()) === '1' };
  } catch (error) {
    return { forced5m: false, forceReadError: error instanceof Error ? error.message : String(error) };
  }
}

/** Main's compaction as `session.compact` hands it back: a length waiting is due (`set`) once it stood (model-switch.ts `compactionStood`); a skip or an abort compacted nothing, and it waits on. */
export function cachePassed(pending: CacheTtl | undefined, result: { messages?: unknown }, aborted: boolean): { pending?: CacheTtl; set?: CacheTtl; rows: Row[] } {
  if (pending === undefined) return { rows: [] };
  if (compactionStood(result, aborted)) return { set: pending, rows: [row('main', 'due', { ttl: pending })] };
  return { pending, rows: [row('main', 'passed', { ttl: pending, why: aborted ? 'aborted' : 'skipped' })] };
}

/** The line once Claude Code answered the set: the length now set (an info row), or, given why it failed, an error line that claims no length. */
export function cacheSetLine(ttl: CacheTtl, failure?: string): { text: string; level: 'info' | 'error'; row: Row } {
  if (failure === undefined) return { text: `main's prompt cache now lasts ${SAID[ttl]} (CLAUDE_CODE_PROMPT_CACHE_TTL=${ttl}), from this compaction on.`, level: 'info', row: row('main', 'set', { ttl }) };
  return { text: `setting main's prompt cache to ${SAID[ttl]} failed (${failure}); its cache length may be unchanged.`, level: 'error', row: row('main', 'set-failed', { ttl, error: failure }) };
}
