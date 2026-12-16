import { describe, expect, it } from 'vitest';
import { PartyFiles, STATE_FILE } from '../plugins/handoff-compaction/src/disk.ts';
import { journalOf, restartFacts, restartKeep, restartSession, type RestoreInput } from '../plugins/handoff-compaction/src/restart.ts';
import { newLedger, type EntryInput } from '../plugins/handoff-compaction/src/ledger.ts';
import { Parties } from '../plugins/handoff-compaction/src/parties.ts';
import { memFs } from './fakes/fs.ts';

// What a restart keeps and reads back: the session's own values main's state.json keeps, the party's values written only
// once its restore settled, and the facts a folder with no journal is filled with once.

const R = '/h/.local/state/handoff-compaction/proj/s1';
const kept = { mainModel: 'claude-opus-5-5', mainWindow: 1_000_000, cachePending: '5m', cacheSet: '1h', apiAsk: { tokens: 63_000, source: 'api' }, installedSince: ['main', 7] };

describe("the session's kept values", () => {
  it.each([
    ['the process still sets the cache length kept', '1h', { mainModel: 'claude-opus-5-5', mainWindow: 1_000_000, cachePending: '5m', cacheSet: '1h', apiAsk: { tokens: 63_000, source: 'api' } }],
    ['the process sets another cache length', '5m', { mainModel: 'claude-opus-5-5', mainWindow: 1_000_000, cachePending: '5m', apiAsk: { tokens: 63_000, source: 'api' } }],
    ['the process sets no cache length, as a restart begins', undefined, { mainModel: 'claude-opus-5-5', mainWindow: 1_000_000, cachePending: '5m', apiAsk: { tokens: 63_000, source: 'api' } }],
  ])('gives back every value kept when %s, the cache length set only while it still holds', async (_name, ttl, values) => {
    const files = new PartyFiles(R);
    await files.load(memFs({ [`${R}/${STATE_FILE}`]: JSON.stringify({ kept: { session: kept } }) }));
    expect(await restartSession(files, {}, async () => ttl)).toEqual({ values, installedSince: ['main'] });
  });

  it('keeps a value the process already holds, and gives back nothing from a file that kept none', async () => {
    const files = new PartyFiles(R), none = new PartyFiles(R);
    await files.load(memFs({ [`${R}/${STATE_FILE}`]: JSON.stringify({ kept: { session: { mainModel: 'claude-opus-5-5', mainWindow: 'wide' } } }) }));
    await none.load(memFs());
    const unread = async (): Promise<string> => { throw new Error('the cache length read with none kept'); };
    expect([await restartSession(files, { mainModel: 'claude-sonnet-5-5' }, unread), await restartSession(none, {}, unread)]).toEqual([{ values: {}, installedSince: [] }, { values: {}, installedSince: [] }]);
  });
});

describe("the party's values written at a hook's end", () => {
  it("leaves state.json as it is while the party's restore has not settled, and writes the party's values once it has", async () => {
    const before = JSON.stringify({ kept: { party: { lasting: { label: 'one', nudges: 2 } } } }), fs = memFs({ [`${R}/${STATE_FILE}`]: before });
    const files = new PartyFiles(R), { held } = await files.load(fs), parties = new Parties();
    Object.assign(parties.get('agent:a1'), { files, held });
    const keep = (ready: boolean) => restartKeep(fs, { ready: () => ready, parties, ledger: newLedger(), sent: new Set(), session: {}, installedSince: new Set(), rowKey: (row) => row });
    expect([await keep(false), fs.files[`${R}/${STATE_FILE}`]]).toEqual([[], before]);
    expect(await keep(true)).toEqual([]);
    expect(JSON.parse(fs.files[`${R}/${STATE_FILE}`]!).kept).toEqual({ party: { lasting: { label: 'agent:a1', nudgeLevel: 0, nudges: 0, finishTold: false, absorbNext: false, installs: 0 }, live: { answeredSinceSkip: true, requests: 0 } } });
  });
});

describe('the facts a folder with no journal is filled with, once', () => {
  const input = (ledger: { value: ReturnType<typeof newLedger> }, transcript: () => Promise<readonly EntryInput[]>): RestoreInput => ({
    ledger: { get: () => ledger.value, set: (value) => ((ledger.value = value), true) }, sent: new Set(), now: 10,
    earlier: async () => ({ prompts: [{ kind: 'user', at: 1, text: 'kept by the earlier build' }], skills: undefined }), transcript,
  });
  const texts = (ledger: { value: ReturnType<typeof newLedger> }) => ledger.value.entries.map((e) => (e as { text?: string }).text);

  it('fills a folder an earlier build wrote again in the next process when the transcript read fails, and journals only once it is filled', async () => {
    const fs = memFs({ [`${R}/${STATE_FILE}`]: '{"floor": 42000, "settled": true}' }), ledger = { value: newLedger() };
    const failed = new PartyFiles(R);
    await failed.load(fs);
    await expect(restartFacts(fs, failed, 'main', input(ledger, async () => { throw new Error('look_back timed out'); }))).rejects.toThrow('look_back timed out');
    expect(journalOf(failed)).toBeUndefined();
    const next = new PartyFiles(R), fresh = { value: newLedger() };
    await next.load(fs);
    expect(await restartFacts(fs, next, 'main', input(fresh, async () => [{ kind: 'user', party: 'main', at: 2, text: 'from the transcript' }]))).toEqual({ problems: [], healed: [], backfilled: 2 });
    expect([texts(fresh), journalOf(next) !== undefined]).toEqual([['kept by the earlier build', 'from the transcript'], true]);
  });

  it("puts back what an earlier build kept in $.state for a party new to its folder, never asking the transcript", async () => {
    const fs = memFs(), files = new PartyFiles(R), ledger = { value: newLedger() };
    await files.load(fs);
    expect(await restartFacts(fs, files, 'main', input(ledger, async () => { throw new Error('the transcript asked for a new party'); }))).toEqual({ problems: [], healed: [], backfilled: 1 });
    expect(texts(ledger)).toEqual(['kept by the earlier build']);
  });
});
