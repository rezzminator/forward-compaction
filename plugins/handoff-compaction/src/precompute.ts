import type { ConfigRow, ConfigSetArgs, ConfigSetResult } from 'claude-code';

/** What the one-time switch-off of Claude Code's "Precompute compaction" setting found. A precomputed native summary can replace the frontier this plugin installs, and it spends plan quota. */
export type PrecomputeOutcome =
  | { kind: 'off' } // the setting was on and is now off
  | { kind: 'already-off' }
  | { kind: 'locked' } // managed settings own it
  | { kind: 'denied'; reason: string } // the set was refused or threw
  | { kind: 'missing'; reason: string }; // no `$.config.list`, a list that failed, or no such row

const KEYS = new Set(['precomputeCompactionEnabled', 'precomputeCompaction']);
const LABEL = 'precompute compaction';

export const precomputeRow = (rows: readonly ConfigRow[]): ConfigRow | undefined => rows.find((r) => KEYS.has(r.key) || r.label.toLowerCase() === LABEL);

/** Turns the setting off when it is a settable boolean that is on; never throws. */
export async function precomputeOff(list: () => Promise<ConfigRow[]>, set: (args: ConfigSetArgs) => Promise<ConfigSetResult>): Promise<PrecomputeOutcome> {
  let rows: ConfigRow[];
  try {
    rows = await list(); // a Claude Code without `$.config` throws a TypeError here
  } catch (error) {
    return { kind: 'missing', reason: `reading the settings rows failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  const row = precomputeRow(rows);
  if (row === undefined) return { kind: 'missing', reason: 'no Precompute compaction row' };
  if (row.kind !== 'boolean' || row.value !== true) return { kind: 'already-off' };
  if (row.isLocked) return { kind: 'locked' };
  try {
    const out = await set({ key: row.key, value: false });
    return out.deny === undefined ? { kind: 'off' } : { kind: 'denied', reason: out.deny };
  } catch (error) {
    return { kind: 'denied', reason: error instanceof Error ? error.message : String(error) };
  }
}

/** What the start says of an outcome: an info line shown on screen when the setting was turned off, a warning when it could not be (denied) or is on and locked, a debug row otherwise; `key` names its row. */
export function precomputeNotice(out: PrecomputeOutcome): { level: 'info' | 'warning' | 'debug'; key: string; line: string } {
  const tail = 'its background summary would replace the frontier this plugin installs';
  switch (out.kind) {
    case 'off': return { level: 'info', key: 'precompute-off', line: `handoff-compaction: turned Claude Code's Precompute compaction off — ${tail}` };
    case 'denied': return { level: 'warning', key: 'precompute-denied', line: `handoff-compaction: Claude Code's Precompute compaction could not be turned off: ${out.reason}; ${tail.replace('would', 'may')}` };
    case 'locked': return { level: 'warning', key: 'precompute-locked', line: `handoff-compaction: Claude Code's Precompute compaction is on and locked by managed settings; ${tail.replace('would', 'may')}` };
    case 'missing': return { level: 'debug', key: 'precompute-setting', line: out.reason };
    case 'already-off': return { level: 'debug', key: 'precompute-setting', line: 'already off' };
  }
}
