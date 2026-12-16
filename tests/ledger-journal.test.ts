import { describe, expect, it } from 'vitest';
import { FACTS_PER_CHUNK, FactsJournal, factsFile, journalPending } from '../plugins/handoff-compaction/src/ledger-journal.ts';
import { addEntry, newLedger, type EntryInput } from '../plugins/handoff-compaction/src/ledger.ts';
import { memFs } from './fakes/fs.ts';

// A party's facts on disk: chunk files of a bounded count, each written whole, read back once at a restart.

const R = '/h/.local/state/handoff-compaction/proj/s1';
const said = (n: number): EntryInput => ({ kind: 'user', party: 'main', at: n, text: `prompt ${n}` });

describe('the facts journal', () => {
  it.each([
    [FACTS_PER_CHUNK - 1, [FACTS_PER_CHUNK - 1]],
    [FACTS_PER_CHUNK, [FACTS_PER_CHUNK]],
    [FACTS_PER_CHUNK + 1, [FACTS_PER_CHUNK, 1]],
  ])('writes %i facts into files of %j lines, reads every one back in order, and a later fact joins the newest file with room', async (count, lines) => {
    const fs = memFs(), journal = new FactsJournal(R), facts = Array.from({ length: count }, (_, i) => said(i + 1));
    for (const fact of facts) journal.add({ ...fact, seq: fact.at } as never);
    expect(await journal.flush(fs)).toEqual([]);
    const files = Object.keys(fs.files).sort();
    expect([files, files.map((f) => fs.files[f]!.split('\n').filter(Boolean).length)]).toEqual([lines.map((_, i) => `${R}/${factsFile(i + 1)}`), lines]);
    const again = new FactsJournal(R);
    expect(await again.load(fs)).toEqual({ facts, found: true, problems: [], healed: [] });
    again.add(said(count + 1));
    expect(await again.flush(fs)).toEqual([]);
    const newest = count % FACTS_PER_CHUNK === 0 ? lines.length + 1 : lines.length;
    expect(fs.files[`${R}/${factsFile(newest)}`]!.trimEnd().split('\n').at(-1)).toBe(JSON.stringify(said(count + 1)));
  });

  it("keeps a skill's text in skills/{name}.md, its name percent-encoded, and reads it back into its fact", async () => {
    const fs = memFs(), journal = new FactsJournal(R), skill: EntryInput = { kind: 'skill', party: 'main', at: 3, skill: 'god-speed', text: 'GOD SPEED BODY' } as EntryInput;
    journal.add(skill);
    expect(await journal.flush(fs)).toEqual([]);
    expect([fs.files[`${R}/skills/god-speed.md`], fs.files[`${R}/${factsFile(1)}`]]).toEqual(['GOD SPEED BODY', '{"kind":"skill","party":"main","at":3,"skill":"god-speed","file":"skills/god-speed.md"}\n']);
    expect(await new FactsJournal(R).load(fs)).toEqual({ facts: [skill], found: true, problems: [], healed: [] });
    const [colon, dash] = (['plug:x', 'plug-x'] as const).map((name): EntryInput => ({ kind: 'skill', party: 'main', at: 4, skill: name, text: `${name} BODY` }) as EntryInput);
    journal.add(colon!), journal.add(dash!);
    expect(await journal.flush(fs)).toEqual([]);
    expect([fs.files[`${R}/skills/plug%3Ax.md`], fs.files[`${R}/skills/plug-x.md`]]).toEqual(['plug:x BODY', 'plug-x BODY']); // two names one character apart, two files
    expect((await new FactsJournal(R).load(fs)).facts).toEqual([skill, colon, dash]);
  });

  it('names a file it cannot read and a line that is no fact, reads the rest, and writes new facts past the unread file', async () => {
    const fs = memFs({ [`${R}/${factsFile(1)}`]: 'kept', [`${R}/${factsFile(2)}`]: `${JSON.stringify(said(1))}\n{"kind":"nope"}\n` }, { read: { [`${R}/${factsFile(1)}`]: 'EIO: i/o error' } });
    const journal = new FactsJournal(R);
    expect(await journal.load(fs)).toEqual({ facts: [said(1)], found: true, problems: [{ file: factsFile(1), error: 'EIO: i/o error' }, { file: factsFile(2), error: 'not a fact: {"kind":"nope"}' }], healed: [] });
    journal.add(said(2));
    expect(await journal.flush(fs)).toEqual([]);
    expect([fs.files[`${R}/${factsFile(1)}`], fs.files[`${R}/${factsFile(2)}`]]).toEqual(['kept', `${JSON.stringify(said(1))}\n{"kind":"nope"}\n${JSON.stringify(said(2))}\n`]);
  });

  it('drops a byte-identical repeated line from every chunk it reads, keeping first-occurrence order, writes each clean chunk back, and names what it dropped', async () => {
    const [a, b, c] = [1, 2, 3].map((n) => JSON.stringify(said(n))), d = JSON.stringify({ drop: a });
    const fs = memFs({ [`${R}/${factsFile(1)}`]: `${[a, b, a, b, c, c].join('\n')}\n`, [`${R}/${factsFile(2)}`]: `${[c, d, d].join('\n')}\n`, [`${R}/${factsFile(3)}`]: `${a}\n` });
    const journal = new FactsJournal(R);
    expect(await journal.load(fs)).toEqual({ facts: [said(2), said(3), said(3), said(1)], found: true, problems: [], healed: [{ file: factsFile(1), dropped: 3 }, { file: factsFile(2), dropped: 1 }] });
    expect([1, 2, 3].map((n) => fs.files[`${R}/${factsFile(n)}`])).toEqual([`${[a, b, c].join('\n')}\n`, `${[c, d].join('\n')}\n`, `${a}\n`]);
    journal.add(said(4));
    expect(await journal.flush(fs)).toEqual([]);
    expect(fs.files[`${R}/${factsFile(3)}`]).toBe(`${a}\n${JSON.stringify(said(4))}\n`);
    expect(await new FactsJournal(R).load(fs)).toEqual({ facts: [said(2), said(3), said(3), said(1), said(4)], found: true, problems: [], healed: [] });
  });

  it("hands each fact not yet sent to its party's journal, never a shells snapshot, and keeps one whose party has no journal yet for a later call", () => {
    let ledger = newLedger();
    for (const e of [said(1), { kind: 'shells', at: 2, tasks: [], crons: [] }, { kind: 'brief', party: 'agent:a1', at: 3, text: 'b', spawnedBy: 'main' }] as EntryInput[]) ledger = addEntry(ledger, e);
    const main = new FactsJournal(`${R}/main`), sent = new Set<number>();
    expect([...journalPending(ledger, sent, (party) => (party === 'main' ? main : undefined))]).toEqual([main]);
    expect([[...sent].sort(), main.due]).toEqual([[1, 2], true]);
    const agent = new FactsJournal(`${R}/agents/a1`);
    expect([...journalPending(ledger, sent, (party) => (party === 'main' ? main : agent))]).toEqual([agent]);
    expect([...sent].sort()).toEqual([1, 2, 3]);
  });
});
