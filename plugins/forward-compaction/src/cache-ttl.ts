// Main's prompt-cache length: the one a `forward_compaction` call asks in `cache_1h`, held until main's next compaction
// and set once that compaction is handed back, before main's next request, through Claude Code's own
// `CLAUDE_CODE_PROMPT_CACHE_TTL`. A compaction rewrites main's cache anyway, so a length changed there costs no extra
// write, and one changed mid-cache would. Pure: the adapter holds the length waiting (in memory only, lost on a plugin
// reload), sets the variable, writes each row as a debug row and says the line.

import { compactionStood } from './model-switch';

/** The variable's two values: 1 hour, 5 minutes. */
export type CacheTtl = '1h' | '5m';

/** A `forward_compaction` call's `cache_1h` as `cacheAsk` reads it: `compacts`, the call leads to a compaction; `forced5m`, Claude Code keeps a 5-minute cache whatever the variable says (`cacheForced`). */
export type CacheCall = { party: 'main' | 'subagent'; asked: boolean; compacts: boolean; forced5m?: boolean; forceReadError?: string };

type Row = Record<string, unknown>;

const SAID: Record<CacheTtl, string> = { '1h': '1 hour', '5m': '5 minutes' };
const row = (party: string, phase: string, detail: Row): Row => ({ event: 'cache-ttl', party, phase, ...detail });

/** A call's `cache_1h`: main's waits for its next compaction (this call's own when it compacts), replacing one still waiting; a sub-agent's, or main's true while a 5-minute cache is forced, changes nothing. The result's one line says when it takes effect. */
export function cacheAsk(pending: CacheTtl | undefined, call: CacheCall): { pending: CacheTtl | undefined; result: string; row: Row } {
  if (call.party === 'subagent') return { pending, result: 'cache_1h applies to the main chat only: ignored.', row: row('subagent', 'ignored', { why: 'subagent' }) };
  if (call.asked && call.forced5m === true) return { pending, result: "cache_1h true: FORCE_PROMPT_CACHING_5M=1 keeps main's prompt cache at 5 minutes, so this call changes nothing.", row: row('main', 'ignored', { why: 'force-5m' }) };
  const ttl: CacheTtl = call.asked ? '1h' : '5m', when = call.compacts ? 'this compaction on.' : "main's next compaction on; until then it stays as it is.";
  return { pending: ttl, result: `cache_1h ${String(call.asked)}: main's prompt cache lasts ${SAID[ttl]} from ${when}`, row: row('main', 'pending', { ttl, compacts: call.compacts, replaced: pending ?? null, ...(call.forceReadError !== undefined ? { forceReadError: call.forceReadError } : {}) }) };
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
