// A party's recorded facts on disk, in its folder (disk.ts `partyRoot`): `facts/0001.jsonl` on, one fact per line, oldest
// first, each file holding at most `FACTS_PER_CHUNK` facts. `$.fs` has no append, so the newest file is written whole
// (disk.ts `writeWhole`) each time facts join it, then the next file is begun: no write grows with the session. A skill's
// text lives in `skills/{name}.md`, written before the line naming it; its line holds the rest. Shells are not journaled: they
// are the process's own (a new process's are gone); a plugin reload reads them back from `$.state` (restart.ts `restartShells`). A fact the ledger takes back out
// (ledger.ts `dropRunStart`) is retracted by a line `{"drop": line}`, which removes the newest earlier line equal to it.

import { absent, writeWhole, type FileProblem, type Fs } from './disk';
import type { EntryInput, Ledger, LedgerEntry, PartyKey } from './ledger';

/**
 * Facts per journal file: one write rewrites at most this many lines (tens of KB at the usual fact size), while a session of
 * thousands of facts needs only a few files, each read once at a restart.
 */
export const FACTS_PER_CHUNK = 200;
export const FACTS_DIR = 'facts';
export const SKILLS_DIR = 'skills';
/** The journal's `n`th file, relative to the party's folder. */
export const factsFile = (n: number): string => `${FACTS_DIR}/${String(n).padStart(4, '0')}.jsonl`;
/** A skill's text file, relative to the party's folder. */
export const skillFile = (skill: string): string => `${SKILLS_DIR}/${encodeURIComponent(skill).replace(/^\./, '%2E') || '%'}.md`; // percent-encoded, so no two names share a file and none leaves the folder

/** A chunk `load` found doubled: the lines it dropped, and why the clean file could not be written back (the clean lines are used regardless). */
export type Healed = { file: string; dropped: number; error?: string };

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A fact's journal line, a skill's text apart in its file. */
function lineOf(entry: LedgerEntry | EntryInput): { line: string; skill?: { file: string; text: string } } {
  const { seq: _seq, ...fact } = entry as LedgerEntry;
  if (fact.kind !== 'skill') return { line: JSON.stringify(fact) };
  const { text, ...rest } = fact, file = skillFile(fact.skill);
  return { line: JSON.stringify({ ...rest, file }), skill: { file, text } };
}
/** The line a drop line retracts, or undefined for any other line. */
function dropOf(line: string): string | undefined {
  try {
    const value = JSON.parse(line) as unknown;
    return typeof value === 'object' && value !== null && typeof (value as { drop?: unknown }).drop === 'string' ? (value as { drop: string }).drop : undefined;
  } catch {
    return undefined; // not JSON: `factOf` names it
  }
}
/** The dropped facts already handled: retracted from their journal, or never in one. */
const retracted = new WeakSet<LedgerEntry>();
const KINDS: ReadonlySet<string> = new Set(['user', 'notice', 'received', 'brief', 'skill', 'work']);

/** One party's journal: what its files hold, and the facts waiting to join them. */
export class FactsJournal {
  /** The file facts join now, and the lines it holds. */
  private chunk = 1;
  private lines: string[] = [];
  /** Lines and skill texts not yet written, in order. */
  private pending: { line: string; skill?: { file: string; text: string } }[] = [];
  private writing: Promise<FileProblem[]> = Promise.resolve([]);

  constructor(readonly root: string) {}

  /**
   * The facts the journal holds, oldest first; `found` false when it has no file yet. A line that is no fact, or a skill
   * whose text file cannot be read, is left out and named in `problems`. A file that cannot be read is named and skipped,
   * and new facts begin a file past it, so none is written over.
   */
  async load(fs: Fs): Promise<{ facts: EntryInput[]; found: boolean; problems: FileProblem[]; healed: Healed[] }> {
    const facts: EntryInput[] = [], kept: string[] = [], problems: FileProblem[] = [], healed: Healed[] = []; // `kept`: each fact's line, for a drop line to find
    let found = false;
    for (let n = 1; ; n++) {
      let text: string;
      try {
        text = await fs.read(`${this.root}/${factsFile(n)}`);
      } catch (error) {
        if (absent(error)) break;
        problems.push({ file: factsFile(n), error: message(error) });
        (found = true), (this.chunk = n + 1), (this.lines = []);
        continue;
      }
      found = true;
      const all = text.split('\n').filter((l) => l !== ''), lines = [...new Set(all)]; // every fact carries its millisecond `at`: a byte-identical later line is a copy (a merged state folder doubled chunks), first occurrences keep their order
      if (lines.length < all.length) { // the clean chunk is written back now: only the newest chunk is ever rewritten by `write`, so an older doubled one would never heal otherwise
        const row: Healed = { file: factsFile(n), dropped: all.length - lines.length };
        await writeWhole(fs, `${this.root}/${factsFile(n)}`, `${lines.join('\n')}\n`).catch((error: unknown) => { row.error = message(error); });
        healed.push(row);
      }
      for (const line of lines) {
        const drop = dropOf(line), at = drop === undefined ? -1 : kept.lastIndexOf(drop);
        if (drop !== undefined) {
          if (at >= 0) kept.splice(at, 1), facts.splice(at, 1);
          continue;
        }
        const fact = await this.factOf(fs, line).catch((error: unknown) => (problems.push({ file: factsFile(n), error: message(error) }), undefined));
        if (fact !== undefined) facts.push(fact), kept.push(line);
      }
      [this.chunk, this.lines] = lines.length >= FACTS_PER_CHUNK ? [n + 1, []] : [n, lines];
    }
    return { facts, found, problems, healed };
  }

  private async factOf(fs: Fs, line: string): Promise<EntryInput> {
    const fact = JSON.parse(line) as Record<string, unknown> | null;
    if (fact === null || typeof fact !== 'object' || !KINDS.has(fact.kind as string) || typeof fact.at !== 'number') throw new Error(`not a fact: ${line.slice(0, 80)}`);
    if (fact.kind !== 'skill') return fact as EntryInput;
    const { file, ...rest } = fact;
    return { ...rest, text: await fs.read(`${this.root}/${String(file)}`) } as EntryInput;
  }

  /** A fact to write at the next flush; a skill's text to its own file. */
  add(entry: LedgerEntry | EntryInput): void {
    const { line, skill } = lineOf(entry);
    this.pending.push({ line, skill });
  }

  /** A fact `add` gave the journal, retracted at the next flush. */
  drop(entry: LedgerEntry): void {
    this.pending.push({ line: JSON.stringify({ drop: lineOf(entry).line }) });
  }

  /** Whether facts wait to be written. */
  get due(): boolean {
    return this.pending.length > 0;
  }

  /** Writes the facts waiting, one flush after another; what fails stays waiting, returned and never thrown. */
  flush(fs: Fs): Promise<FileProblem[]> {
    const write = (): Promise<FileProblem[]> => this.write(fs);
    return (this.writing = this.writing.then(write, write));
  }

  private async write(fs: Fs): Promise<FileProblem[]> {
    while (this.pending.length > 0) {
      const room = FACTS_PER_CHUNK - this.lines.length, taken = this.pending.slice(0, room), file = factsFile(this.chunk);
      try {
        for (const { skill } of taken) if (skill !== undefined) await writeWhole(fs, `${this.root}/${skill.file}`, skill.text);
        const lines = [...this.lines, ...taken.map((t) => t.line)];
        await writeWhole(fs, `${this.root}/${file}`, `${lines.join('\n')}\n`);
        this.pending.splice(0, taken.length);
        [this.chunk, this.lines] = lines.length >= FACTS_PER_CHUNK ? [this.chunk + 1, []] : [this.chunk, lines];
      } catch (error) {
        return [{ file, error: message(error) }];
      }
    }
    return [];
  }
}

/** The party whose journal keeps a fact: a sub-agent's own, main's for everything else; none while a preload waits for its spawn's agent. */
export const journalParty = (entry: LedgerEntry): PartyKey | undefined =>
  entry.kind === 'shells' ? undefined : entry.party.startsWith('agent:') ? entry.party : entry.party.startsWith('spawn:') ? undefined : 'main';

/**
 * Hands each fact of the ledger not yet written (`sent` holds the seqs handed or read back) to its party's journal; one
 * whose party has no journal yet (its folder not loaded, a preload's spawn not returned) waits for a later call. A fact the
 * ledger dropped (`Ledger.dropped`) after its journal took it is retracted there. Returns the journals given facts.
 */
export function journalPending(ledger: Ledger, sent: Set<number>, journalOf: (party: PartyKey) => FactsJournal | undefined): Set<FactsJournal> {
  const given = new Set<FactsJournal>();
  for (const entry of ledger.entries) {
    if (sent.has(entry.seq)) continue;
    if (entry.kind === 'shells') {
      sent.add(entry.seq);
      continue;
    }
    const party = journalParty(entry), journal = party === undefined ? undefined : journalOf(party);
    if (journal === undefined) continue;
    journal.add(entry);
    sent.add(entry.seq);
    given.add(journal);
  }
  for (const entry of ledger.dropped ?? []) {
    if (retracted.has(entry)) continue;
    if (!sent.has(entry.seq)) { // never in a journal: nothing to retract
      retracted.add(entry);
      continue;
    }
    const party = journalParty(entry), journal = party === undefined ? undefined : journalOf(party);
    if (journal === undefined) continue; // its journal not loaded yet: retracted at a later call
    journal.drop(entry), given.add(journal), retracted.add(entry);
  }
  return given;
}
