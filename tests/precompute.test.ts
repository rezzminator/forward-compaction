import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, type Script } from './fakes/engine.ts';

// Claude Code's own precomputed compaction summary could replace the frontier this plugin installs: at its start the
// plugin turns the "Precompute compaction" setting off, and says so only when it did or could not.

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => { for (const f of fakes.splice(0)) f.cleanup(); });

const row = (over: Record<string, unknown> = {}) => ({ key: 'precomputeCompactionEnabled', label: 'Precompute compaction', kind: 'boolean', value: true, provider: { kind: 'engine' }, isLocked: false, ...over });
const OFF = "handoff-compaction: turned Claude Code's Precompute compaction off — its background summary would replace the frontier this plugin installs";
const decisionLines = (f: Fake): string[] => {
  const dir = join(f.home, '.local/state/handoff-compaction/logs/decisions');
  return readdirSync(dir).filter((n) => n.endsWith('.jsonl')).flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((r) => r.event === 'said').map((r) => r.line);
};

const rows: [string, Script, { sets: unknown[]; screen: string[]; said: string[] }][] = [
  ['on: set off, one notice', { configRows: [row()] }, { sets: [{ key: 'precomputeCompactionEnabled', value: false }], screen: [OFF.replace('handoff-compaction: ', '')], said: [OFF.replace('handoff-compaction: ', '')] }],
  ['the label alone finds the row', { configRows: [row({ key: 'x.other', label: 'PRECOMPUTE compaction' })] }, { sets: [{ key: 'x.other', value: false }], screen: [OFF.replace('handoff-compaction: ', '')], said: [OFF.replace('handoff-compaction: ', '')] }],
  ['already off: nothing', { configRows: [row({ value: false })] }, { sets: [], screen: [], said: [] }],
  ['locked: no set, one warning', { configRows: [row({ isLocked: true })] }, { sets: [], screen: [], said: ["Claude Code's Precompute compaction is on and locked by managed settings; its background summary may replace the frontier this plugin installs"] }],
  ['row absent: nothing', { configRows: [row({ key: 'theme', label: 'Theme' })] }, { sets: [], screen: [], said: [] }],
  ['no $.config: nothing', { configRows: null }, { sets: [], screen: [], said: [] }],
  ['deny: one warning', { configRows: [row()], configSet: () => ({ deny: 'a hook refused' }) }, { sets: [{ key: 'precomputeCompactionEnabled', value: false }], screen: [], said: ["Claude Code's Precompute compaction could not be turned off: a hook refused; its background summary may replace the frontier this plugin installs"] }],
  ['throw: one warning', { configRows: [row()], configSet: () => { throw new Error('boom'); } }, { sets: [{ key: 'precomputeCompactionEnabled', value: false }], screen: [], said: ["Claude Code's Precompute compaction could not be turned off: boom; its background summary may replace the frontier this plugin installs"] }],
];

describe('the plugin turns Claude Code precompute compaction off at its start', () => {
  it.each(rows)('%s', async (_name, script, want) => {
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, ...script });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({})); // a second start asks nothing more
    expect(f.configSets).toEqual(want.sets);
    expect(f.texts().filter((t) => t.includes('Precompute'))).toEqual(want.screen);
    expect(decisionLines(f).filter((l) => l.includes('Precompute'))).toEqual(want.said);
  });
});
