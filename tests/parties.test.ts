import { describe, expect, it } from 'vitest';
import { Parties, type StoredFrontier } from '../plugins/handoff-compaction/src/parties.ts';
import { nudgeLevel } from '../plugins/handoff-compaction/src/nudge.ts';
import { PartyFiles } from '../plugins/handoff-compaction/src/disk.ts';
import { emptyHeld } from '../plugins/handoff-compaction/src/lists.ts';

const LANDING = { kind: 'frontier' as const, label: 'main', before: 70_000, chars: 10, facts: 1, kept: 0, dropped: 0 };
const frontier = (toolUseId: string, storedAtTokens = 41_200, compacts = true): Omit<StoredFrontier, 'seq'> => ({
  loadFiles: [],
  toolUseId,
  storedAtTokens,
  since: 0,
  compacts,
});

describe('Parties state', () => {
  it('creates a party on first touch with the defaults', () => {
    const parties = new Parties();
    expect(parties.get('main')).toMatchObject({ key: 'main', label: 'main', nudgeLevel: 0, absorbNext: false, nudges: 0, finishTold: false, installs: 0 });
    expect(parties.get('main').stored).toBeUndefined();
    expect(parties.get('main').reading).toBeUndefined();
    expect(parties.get('agent:a1').label).toBe('agent:a1');
  });

  it('describe sets the label and model, leaving the rest', () => {
    const parties = new Parties();
    parties.read('agent:a1', 12_000);
    parties.describe('agent:a1', { label: 'general-purpose a1b2c3', model: 'sonnet' });
    expect(parties.get('agent:a1')).toMatchObject({ label: 'general-purpose a1b2c3', model: 'sonnet', reading: 12_000 });
  });

  it('keeps each party separate', () => {
    const parties = new Parties();
    parties.read('main', 60_000);
    parties.read('agent:a1', 10_000);
    expect(parties.get('main').reading).toBe(60_000);
    expect(parties.get('agent:a1').reading).toBe(10_000);
  });

  it("keeps a managed party's first reading of the session through its installs, and takes none once its floor came from its file (a reloaded plugin) or for a party not managed, whose floor no file keeps", () => {
    const parties = new Parties();
    for (const [key, judged] of [['main', 'managed'], ['agent:a1', 'managed'], ['agent:a2', 'ignored'], ['agent:a3', 'unknown']] as const) parties.get(key).judged = judged;
    parties.read('main', 32_000);
    parties.installed('main');
    parties.read('main', 30_000);
    parties.get('agent:a1').held = { ...emptyHeld(), floor: 31_000 };
    for (const key of ['agent:a1', 'agent:a2', 'agent:a3']) parties.read(key, 90_000);
    expect(['main', 'agent:a1', 'agent:a2', 'agent:a3'].map((key) => parties.get(key).first)).toEqual([32_000, undefined, undefined, undefined]);
  });
});

describe('ignored and windowUnknown (Ignored models)', () => {
  const ignore = ['haiku'];

  it("names the list entry a party's model matches, once a step named the model", () => {
    const parties = new Parties();
    expect(parties.ignored('agent:a1', ignore)).toBeUndefined(); // model not known yet
    parties.describe('agent:a1', { model: 'claude-haiku-4-5-20251001' });
    expect(parties.ignored('agent:a1', ignore)).toBe('haiku');
    expect(parties.ignored('agent:a1', [])).toBeUndefined();
    parties.describe('main', { model: 'claude-haiku-5-5' });
    expect(parties.ignored('main', ignore)).toBe('haiku');
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.ignored('agent:a1', ignore)).toBeUndefined();
  });

  it("knows main's max context only once it is set or main's window was read, and a sub-agent's always", () => {
    const parties = new Parties();
    expect(parties.windowUnknown('main', false)).toBe(true);
    expect(parties.windowUnknown('main', true)).toBe(false);
    expect(parties.windowUnknown('agent:a1', false)).toBe(false); // the sub-agent max context, never main's window
    parties.describe('agent:a1', { model: 'claude-haiku-4-5' });
    expect(parties.windowUnknown('agent:a1', false)).toBe(false);
  });
});

describe('store and takeStored', () => {
  it('stores a frontier with a rising seq and returns the one it replaced', () => {
    const parties = new Parties();
    expect(parties.store('main', frontier('t1', 30_500))).toBeUndefined();
    expect(parties.get('main').stored).toMatchObject({ toolUseId: 't1', storedAtTokens: 30_500, seq: 1 });
    const replaced = parties.store('main', frontier('t2'));
    expect(replaced).toMatchObject({ toolUseId: 't1', storedAtTokens: 30_500 });
    expect(parties.get('main').stored).toMatchObject({ toolUseId: 't2', seq: 2 });
  });

  it('takeStored hands it back once and clears it', () => {
    const parties = new Parties();
    parties.store('agent:a1', frontier('t1'));
    expect(parties.takeStored('agent:a1')?.toolUseId).toBe('t1');
    expect(parties.takeStored('agent:a1')).toBeUndefined();
    expect(parties.get('agent:a1').stored).toBeUndefined();
  });

  it('takeStored on a party never seen is undefined and creates none', () => {
    const parties = new Parties();
    expect(parties.takeStored('agent:nope')).toBeUndefined();
  });
});

describe('nudgeDue (R30)', () => {
  it('is true once per level, false on the second call at the same level', () => {
    const parties = new Parties();
    expect(parties.nudgeDue('main', 2)).toBe(true);
    expect(parties.nudgeDue('main', 2)).toBe(false);
  });

  it('is true again at a higher level, false at a lower one', () => {
    const parties = new Parties();
    expect(parties.nudgeDue('main', 1)).toBe(true);
    expect(parties.nudgeDue('main', 2)).toBe(true);
    expect(parties.nudgeDue('main', 1)).toBe(false);
    expect(parties.get('main').nudges).toBe(2); // the delivered ones only
  });

  it('ends the one ask a stored call waits for, and touches no party that stored nothing', () => {
    const parties = new Parties();
    parties.waited('main');
    expect(parties.get('main').stored).toBeUndefined();
    parties.store('main', { ...frontier('t1'), waits: true });
    expect(parties.get('main').stored).toMatchObject({ toolUseId: 't1', compacts: true, waits: true });
    parties.waited('main');
    expect(parties.get('main').stored).toMatchObject({ toolUseId: 't1', compacts: true, waits: false });
  });

  it('owes nothing at level 0 and nothing while a frontier is stored', () => {
    const parties = new Parties();
    expect(parties.nudgeDue('main', 0)).toBe(false);
    parties.store('main', frontier('t1'));
    expect(parties.nudgeDue('main', 5)).toBe(false);
    parties.store('main', frontier('t2', 41_200, false)); // a call that compacts nothing waits for no install
    expect(parties.nudgeDue('main', 5)).toBe(true);
  });

  it('keeps each party\'s levels apart', () => {
    const parties = new Parties();
    expect(parties.nudgeDue('main', 1)).toBe(true);
    expect(parties.nudgeDue('agent:a1', 1)).toBe(true);
  });

  it('is the same after a held ask: a held ask owes no extra nudge', () => {
    const parties = new Parties();
    expect(parties.nudgeDue('main', 2)).toBe(true);
    parties.asked('main', 'skip');
    expect(parties.nudgeDue('main', 2)).toBe(false);
    expect(parties.nudgeDue('main', 3)).toBe(true);
    parties.asked('agent:a1', 'skip');
    expect(parties.nudgeDue('agent:a1', 0)).toBe(false);
  });
});

describe('the first reading after an install (no re-nudge)', () => {
  it('absorbs that reading\'s level silently; the next nudge goes only past it', () => {
    // A 200k-window party, start 30k, every 10k: installed, its first reading 61k is level 4.
    const parties = new Parties();
    parties.nudgeDue('agent:a1', 6);
    parties.installed('agent:a1');
    expect(parties.get('agent:a1').absorbNext).toBe(true);
    expect(parties.nudgeDue('agent:a1', 1)).toBe(false); // only the wake's estimate is known yet
    parties.read('agent:a1', 61_000, 4);
    expect(parties.get('agent:a1')).toMatchObject({ absorbNext: false, nudgeLevel: 4 });
    expect(parties.nudgeDue('agent:a1', 4)).toBe(false);
    expect(parties.nudgeDue('agent:a1', 5)).toBe(true); // 70k
  });

  it('absorbs a first reading below the start as level 0: the start still nudges', () => {
    const parties = new Parties();
    parties.installed('main');
    parties.read('main', 20_000, 0);
    expect(parties.nudgeDue('main', 1)).toBe(true);
  });

  it('absorbs only the first reading: later readings nudge as usual', () => {
    const parties = new Parties();
    parties.installed('main');
    parties.read('main', 61_000, 4);
    parties.read('main', 72_000, 5);
    expect(parties.get('main').nudgeLevel).toBe(4);
    expect(parties.nudgeDue('main', 5)).toBe(true);
  });

  it('sends no nudge loop after a wake (S2, decisions 0f3e8b92 rows 20-25): the next one only once the context grew by its working room past the first reading', () => {
    // start 80k, every 20k: the floor each wake settles at (its second reading, the first being 20k lower), the ceiling, and the first reading that is nudged again.
    const cases: [woke: number, ceiling: number, due: number][] = [
      [78_000, 800_000, 158_000], // far from the ceiling: the start's 80k of room
      [66_560, 160_000, 120_000], // held to two every below the ceiling
      [110_000, 160_000, 130_000], // already past that hold: one every
    ];
    for (const [woke, ceiling, first] of cases) {
      const marks = { room: 80_000, every: 20_000, ceiling };
      const at = (tokens: number) => nudgeLevel(tokens, 80_000, marks.every);
      const parties = new Parties();
      parties.nudgeDue('agent:a1', at(85_000), 85_000, marks);
      parties.installed('agent:a1');
      parties.read('agent:a1', woke - 20_000, at(woke - 20_000));
      const due = (tokens: number) => (parties.read('agent:a1', tokens, at(tokens)), parties.nudgeDue('agent:a1', at(tokens), tokens, marks));
      expect([woke, woke + 1_000, first - 1, first].map(due), `woke at ${woke}, ceiling ${ceiling}`).toEqual([false, false, false, true]);
    }
  });

  it('sends no nudge within every of the last one: a nudge held back to just under a level boundary is not followed by the next level\'s', () => {
    const marks = { room: 80_000, every: 20_000, ceiling: 800_000 };
    const at = (tokens: number) => nudgeLevel(tokens, 80_000, marks.every);
    const parties = new Parties();
    const due = (tokens: number) => (parties.read('agent:a1', tokens, at(tokens)), parties.nudgeDue('agent:a1', at(tokens), tokens, marks));
    expect([158_000, 161_000, 177_999, 178_000].map(due)).toEqual([true, false, false, true]); // 161k is the next level, 3k later
  });

  it('absorbs nothing for a party never installed', () => {
    const parties = new Parties();
    parties.read('main', 61_000, 4);
    expect(parties.nudgeDue('main', 4)).toBe(true);
  });
});

describe('asked, answered and reactive (D8)', () => {
  it('is reactive after a skip until a step completes', () => {
    const parties = new Parties();
    expect(parties.reactive('main')).toBe(false);
    parties.asked('main', 'skip');
    expect(parties.get('main').lastDecision).toBe('skip');
    expect(parties.reactive('main')).toBe(true);
    parties.answered('main');
    expect(parties.reactive('main')).toBe(false);
  });

  it('is cleared by a reading, which only a completed step brings', () => {
    const parties = new Parties();
    parties.asked('agent:a1', 'skip');
    parties.read('agent:a1', 68_000);
    expect(parties.reactive('agent:a1')).toBe(false);
  });

  it('is not reactive when the previous ask was not a skip', () => {
    const parties = new Parties();
    parties.asked('main', 'install');
    expect(parties.reactive('main')).toBe(false);
    parties.asked('main', 'skip');
    parties.asked('main', 'mechanical');
    expect(parties.reactive('main')).toBe(false);
  });

  it('is reactive for the second skip in a row only if no step completed between them', () => {
    const parties = new Parties();
    parties.asked('main', 'skip');
    parties.answered('main');
    parties.asked('main', 'skip');
    expect(parties.reactive('main')).toBe(true);
  });

  it('is cleared by a new turn, so an ask after an idle gap is not a request too long', () => {
    const parties = new Parties();
    parties.asked('main', 'skip');
    parties.newTurn('main');
    expect(parties.reactive('main')).toBe(false);
    parties.asked('main', 'skip');
    expect(parties.reactive('main')).toBe(true); // a second skip inside the new turn, no step between
  });
});

describe('finishDue', () => {
  const due = (parties: Parties, tokens: number) => parties.finishDue('main', tokens, 100_000, 50_000);

  it('is true from the finish start on, once', () => {
    expect([99_999, 100_000, 100_001].map((tokens) => due(new Parties(), tokens))).toEqual([false, true, true]);
    const parties = new Parties();
    expect([due(parties, 99_999), due(parties, 100_000), due(parties, 180_000)]).toEqual([false, true, false]);
    expect(parties.get('main').finishTold).toBe(true);
  });

  it('is false while a call waits to install, and after a nudge, whose first wordings carry the finish rule', () => {
    const stored = new Parties();
    stored.store('main', frontier('t1'));
    expect(due(stored, 120_000)).toBe(false);
    stored.store('main', frontier('t2', 41_200, false)); // a call that compacts nothing waits for no install
    expect(due(stored, 120_000)).toBe(true);
    const nudged = new Parties();
    expect(nudged.nudgeDue('main', 1)).toBe(true);
    expect(due(nudged, 120_000)).toBe(false);
  });

  it('waits for one nudge step of growth past the floor: a new party\'s first reading, one a restart kept, and after an install the larger of the first two readings', () => {
    const from = (floor: number) => { const parties = new Parties(); parties.read('main', floor); return parties; };
    expect([107_999, 108_000].map((tokens) => due(from(58_000), tokens))).toEqual([false, true]);
    expect([99_999, 100_000].map((tokens) => due(from(30_000), tokens))).toEqual([false, true]); // never under the finish start
    const kept = () => { const parties = new Parties(); parties.get('main').held = { ...emptyHeld(), floor: 85_000 }; return parties; };
    expect([134_999, 135_000].map((tokens) => due(kept(), tokens))).toEqual([false, true]);
    const parties = new Parties();
    expect(due(parties, 120_000)).toBe(true);
    parties.installed('main');
    expect(due(parties, 120_000)).toBe(false); // no reading since the install
    parties.read('main', 58_000);
    parties.read('main', 85_000); // the second request carries what Claude Code sends back after a compaction
    expect([due(parties, 134_999), due(parties, 135_000), due(parties, 135_001)]).toEqual([false, true, false]);
  });

  it('is owed again after a reading below the floor, a compaction this plugin did not make', () => {
    const parties = new Parties();
    parties.read('main', 58_000);
    expect([due(parties, 150_000), due(parties, 151_000)]).toEqual([true, false]);
    parties.read('main', 40_000);
    expect([due(parties, 99_999), due(parties, 100_000)]).toEqual([false, true]);
  });
});

describe('compacts: a call compacts only from where the party\'s notice goes', () => {
  const SUB = { room: 200_000, every: 50_000, ceiling: 600_000 }, MAIN = { ...SUB, finish: 100_000 };
  const woken = (key: string, first: number, second: number) => { const parties = new Parties(); parties.installed(key); parties.read(key, first); parties.read(key, second); return parties; };
  const read = (key: string, floor: number) => { const parties = new Parties(); parties.read(key, floor); return parties; };
  const justWoken = (key = 'main') => { const parties = new Parties(); parties.installed(key); return parties; };
  it.each([
    ['a party with no marks, its window unknown or its model ignored, is not judged', justWoken(), 'main', undefined, 0, undefined, true],
    ['a party with no reading yet, a process just started, is not judged', new Parties(), 'main', undefined, 0, MAIN, true],
    ['a woken party with no reading since has grown nothing', justWoken(), 'main', undefined, 0, MAIN, false],
    ['main one token under a nudge step past its floor', read('main', 58_000), 'main', 107_999, 0, MAIN, false],
    ['main a nudge step past its floor', read('main', 58_000), 'main', 108_000, 0, MAIN, true],
    ['main under its finish start, however far past its floor', read('main', 30_000), 'main', 99_999, 0, MAIN, false],
    ['main at its finish start', read('main', 30_000), 'main', 100_000, 0, MAIN, true],
    ['main after a wake, under a nudge step past the floor the wake settled at', woken('main', 58_000, 85_000), 'main', 134_999, 0, MAIN, false],
    ['main after a wake, a nudge step past that floor', woken('main', 58_000, 85_000), 'main', 135_000, 0, MAIN, true],
    ['a sub-agent under its nudge start', read('agent:a1', 45_000), 'agent:a1', 199_999, 0, SUB, false],
    ['a sub-agent at its nudge start', read('agent:a1', 45_000), 'agent:a1', 200_000, 1, SUB, true],
    ['a sub-agent after a wake, past its nudge start but under its room past the settled floor', woken('agent:a1', 45_000, 50_000), 'agent:a1', 249_999, 1, SUB, false],
    ['a sub-agent after a wake, its room past the settled floor', woken('agent:a1', 45_000, 50_000), 'agent:a1', 250_000, 2, SUB, true],
    ['a sub-agent of a type the host names, under its nudge start', read('agent:a1', 45_000), 'agent:a1', 60_000, 0, { ...SUB, always: true }, true],
    ['a sub-agent of such a type, woken with no reading since, has grown nothing', justWoken('agent:a1'), 'agent:a1', undefined, 0, { ...SUB, always: true }, false],
  ] as const)('%s', (_name, parties, key, tokens, level, marks, want) => {
    expect(parties.compacts(key, tokens, level, marks)).toBe(want);
  });
});

describe('installed', () => {
  it('counts one more round for a party holding an item, its count due in its file, and none for a party holding no item', () => {
    const parties = new Parties(), files = new PartyFiles('/r'), held = emptyHeld();
    held.lists.done.items.push({ id: 1, text: 'a' });
    Object.assign(parties.get('main'), { held, files });
    parties.get('agent:a1').held = emptyHeld();
    parties.installed('main'), parties.installed('main'), parties.installed('agent:a1');
    expect([parties.get('main').held?.rounds, [...files.dirty], parties.get('agent:a1').held?.rounds]).toEqual([2, ['rounds'], undefined]);
  });

  it('clears the frontier, the nudges and the reading, counts the install and holds the landing', () => {
    const parties = new Parties();
    parties.read('main', 70_000);
    parties.nudgeDue('main', 3);
    parties.asked('main', 'skip');
    parties.store('main', frontier('t1'));
    expect(parties.installed('main', LANDING)).toBeUndefined();
    expect(parties.get('main')).toMatchObject({ nudgeLevel: 0, nudges: 0, absorbNext: true, installs: 1, lastDecision: 'install', landing: LANDING });
    expect(parties.get('main').reading).toBeUndefined(); // no estimate stands in for a reading
    expect(parties.get('main').stored).toBeUndefined();
    expect(parties.reactive('main')).toBe(false);
    parties.read('main', 25_000, 0);
    expect(parties.nudgeDue('main', 1)).toBe(true);
    expect(parties.get('main').nudges).toBe(1); // counted from the install
  });

  it('hands the landing to the first reading after the install, once, and an unread one to its end or to the next install', () => {
    const parties = new Parties();
    parties.installed('main', LANDING);
    expect(parties.read('main', 30_000)).toEqual(LANDING);
    expect(parties.read('main', 31_000)).toBeUndefined();
    parties.installed('main', LANDING);
    const second = { ...LANDING, before: 31_000 };
    expect(parties.installed('main', second)).toEqual(LANDING);
    parties.installed('agent:a1', LANDING);
    expect(parties.takeLanding('agent:a1')).toEqual(LANDING);
    expect(parties.takeLanding('agent:a1')).toBeUndefined();
    expect(parties.takeLanding('agent:never')).toBeUndefined();
    parties.installed('agent:a2', LANDING);
    expect(parties.takeLandings()).toEqual([['main', second], ['agent:a2', LANDING]]);
    expect(parties.takeLandings()).toEqual([]);
  });
});

describe('forget', () => {
  it('starts the party over as if never seen', () => {
    const parties = new Parties();
    parties.describe('agent:a1', { label: 'x', model: 'claude-opus-5-5' });
    parties.read('agent:a1', 5_000);
    parties.store('agent:a1', frontier('t1'));
    parties.forget('agent:a1');
    expect(parties.get('agent:a1')).toMatchObject({ label: 'agent:a1', installs: 0 });
    expect(parties.get('agent:a1').model).toBeUndefined();
    expect(parties.get('agent:a1').stored).toBeUndefined();
    expect(parties.get('agent:a1').reading).toBeUndefined();
  });
});

describe('Parties ignore judgement', () => {
  const read = { mainKnown: true, ignore: ['haiku'] };

  it("judges main unknown until its window is read, then managed, or ignored once its model is on the list", () => {
    const parties = new Parties();
    expect(parties.judgement('main', { ...read, mainKnown: false })).toBe('unknown');
    expect(parties.judgement('main', read)).toBe('unknown'); // no step has named its model yet, as for a sub-agent
    parties.describe('main', { model: 'claude-sonnet-5-5' });
    expect(parties.judgement('main', read)).toBe('managed');
    expect(parties.judgement('main', { ...read, mainKnown: false })).toBe('unknown');
    parties.describe('main', { model: 'claude-haiku-4-5' });
    expect(parties.judgement('main', read)).toBe('ignored');
    expect(parties.judgement('main', { ...read, mainKnown: false })).toBe('ignored'); // the list needs no window
  });

  it('judges a sub-agent unknown until a step names its model, then managed or ignored, whether or not main is known', () => {
    const parties = new Parties();
    expect(parties.judgement('agent:a1', { ...read, mainKnown: false })).toBe('unknown');
    expect(parties.judgement('agent:a1', read)).toBe('unknown');
    parties.describe('agent:a1', { model: 'claude-haiku-4-5' });
    expect(parties.judgement('agent:a1', read)).toBe('ignored');
    expect(parties.judgement('agent:a1', { ...read, ignore: [] })).toBe('managed');
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.judgement('agent:a1', read)).toBe('managed');
  });

  it('returns the ignore row once per judgement, with the entry matched, and again only when it changes', () => {
    const parties = new Parties();
    parties.describe('agent:a1', { label: 'collector a1b2c3' });
    expect(parties.judged('agent:a1', read)).toEqual({ event: 'ignore', party: 'agent:a1', label: 'collector a1b2c3', model: null, judged: 'unknown', matched: null });
    expect(parties.judged('agent:a1', read)).toBeUndefined();
    parties.describe('agent:a1', { model: 'claude-haiku-5-5' });
    expect(parties.judged('agent:a1', read)).toEqual({ event: 'ignore', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-haiku-5-5', judged: 'ignored', matched: 'haiku' });
    expect(parties.judged('agent:a1', read)).toBeUndefined();
    parties.describe('agent:a1', { model: 'claude-haiku-4-5' });
    expect(parties.judged('agent:a1', read)).toBeUndefined(); // the model changed, the judgement did not
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.judged('agent:a1', read)).toMatchObject({ judged: 'managed', matched: null });
    expect(parties.judged('agent:a1', read)).toBeUndefined();
  });

  it("returns a sub-agent's window row once a step has named its model, and again only when its max context, its source or the reason it is unknown changes", () => {
    const parties = new Parties();
    parties.describe('agent:a1', { label: 'collector a1b2c3' });
    const fallback = { maxContext: 200_000, source: 'fallback' as const, unknown: 'the Models API answered 529' };
    expect(parties.windowed('agent:a1', fallback, 160_000)).toBeUndefined(); // no step has named its model
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.windowed('agent:a1', fallback, 160_000)).toEqual({ event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 200_000, source: 'fallback', ceiling: 160_000, unknown: 'the Models API answered 529' });
    expect(parties.windowed('agent:a1', fallback, 160_000)).toBeUndefined();
    expect(parties.windowed('agent:a1', { ...fallback, unknown: 'the Models API answered 500' }, 160_000)).toEqual({ event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 200_000, source: 'fallback', ceiling: 160_000, unknown: 'the Models API answered 500' });
    const listed = { maxContext: 1_000_000, source: 'models-api' as const };
    expect(parties.windowed('agent:a1', listed, 800_000)).toEqual({ event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 1_000_000, source: 'models-api', ceiling: 800_000 });
    expect(parties.windowed('agent:a1', listed, 800_000)).toBeUndefined();
    expect(parties.windowed('agent:a1', { maxContext: 1_000_000, source: 'main' }, 800_000)).toEqual({ event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 1_000_000, source: 'main', ceiling: 800_000 });
  });

  it('a party that starts over is judged afresh', () => {
    const parties = new Parties();
    parties.describe('main', { model: 'claude-sonnet-5-5' });
    expect(parties.judged('main', read)?.judged).toBe('managed');
    parties.forget('main');
    expect(parties.judged('main', read)?.judged).toBe('unknown');
  });

  it('keeps a known model when a step names none: no judgement falls back to unknown', () => {
    const parties = new Parties();
    parties.describe('agent:a1', { model: 'claude-sonnet-5-5' });
    expect(parties.judged('agent:a1', read)?.judged).toBe('managed');
    parties.describe('agent:a1', { model: undefined });
    expect(parties.get('agent:a1').model).toBe('claude-sonnet-5-5');
    expect(parties.judged('agent:a1', read)).toBeUndefined();
  });

  it('takes back the judgement and model a restart kept, so an unchanged judgement writes no row', () => {
    const before = new Parties();
    before.describe('main', { model: 'claude-sonnet-5-5' });
    before.judged('main', read);
    const kept = before.kept('main', (row) => row)!, parties = new Parties();
    parties.restoreKept('main', { lasting: { judged: 'junk' } }, () => 0);
    expect(parties.get('main').judged).toBeUndefined();
    parties.restoreKept('main', kept, () => 0);
    expect(parties.get('main')).toMatchObject({ judged: 'managed', model: 'claude-sonnet-5-5' });
    expect(parties.judged('main', read)).toBeUndefined();
    parties.describe('agent:a1', { model: 'claude-haiku-4-5' });
    parties.restoreKept('agent:a1', kept, () => 0);
    expect(parties.get('agent:a1').model).toBe('claude-haiku-4-5'); // a model named in this process wins
  });
});

describe('the ratio base (window.ts charsPerToken)', () => {
  it('ends at every compaction of the party, installed or left to Claude Code, and at an unseen one; a skip keeps it', () => {
    const parties = new Parties();
    const base = { chars: 12_000, tokens: 44_800 };
    parties.read('agent:a1', 44_800);
    parties.rebase('agent:a1', base);
    parties.asked('agent:a1', 'skip');
    expect(parties.get('agent:a1').base).toEqual(base);
    parties.installed('agent:a1');
    expect(parties.get('agent:a1').base).toBeUndefined();
    for (const decision of ['native', 'pass'] as const) {
      parties.rebase('agent:a1', base);
      parties.asked('agent:a1', decision);
      expect(parties.get('agent:a1').base, decision).toBeUndefined();
    }
    parties.rebase('agent:a1', base);
    parties.rebase('agent:a1', undefined);
    expect(parties.get('agent:a1').base).toBeUndefined();
  });

  it('gives a party forgotten meanwhile no state', () => {
    const parties = new Parties();
    parties.rebase('agent:gone', { chars: 1, tokens: 1 });
    expect(parties.takeLandings()).toEqual([]);
    expect(parties.get('agent:gone').base).toBeUndefined();
  });
});

describe('the floor a party\'s nudges are timed from', () => {
  it('is its first reading ever, kept as it grows, replaced by any reading below it, and after an install the larger of its first two readings, each change due in its file', () => {
    const parties = new Parties(), files = new PartyFiles('/h/.local/state/handoff-compaction/proj/s1');
    parties.get('main').files = files;
    const floorAt = (tokens: number) => (files.dirty.clear(), parties.read('main', tokens), [parties.get('main').held?.floor, [...files.dirty]]);
    expect(floorAt(42_000)).toEqual([42_000, ['floor']]);
    expect(floorAt(90_000)).toEqual([42_000, []]);
    expect(floorAt(41_999)).toEqual([41_999, ['floor']]);
    const main = parties.get('main');
    parties.installed('main');
    expect([floorAt(58_000), main.held?.settling, main.wokeAt]).toEqual([[58_000, ['floor']], true, 58_000]);
    expect([floorAt(85_000), main.held?.settling, main.wokeAt]).toEqual([[85_000, ['floor']], undefined, 85_000]); // the second request carries what Claude Code sends back after a compaction
    expect([floorAt(86_000), main.wokeAt]).toEqual([[85_000, []], 85_000]); // the third reading settles nothing
    parties.installed('main');
    floorAt(58_000);
    expect([floorAt(57_000), main.held?.settling, main.wokeAt]).toEqual([[58_000, ['floor']], undefined, 58_000]); // a lower second reading keeps the first, and the settled floor is due in its file
  });
});
