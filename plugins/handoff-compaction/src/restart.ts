// What a restart brings back beyond the frontier, all of it from the party's folder (disk.ts), the plugin's one source of
// truth: its recorded facts (ledger-journal.ts), the plugin's own values for the party (parties.ts `Parties.kept`) and,
// in main's `state.json`, the session's (`SessionKept`). `restartKeep` writes what changed; `restartRestore` reads it back
// once per party and process. A folder from before the journal is filled once from what the earlier build kept: its
// `$.state` prompts and skills, then the transcript through look_back's reader (ledger-rebuild.ts).

import type { CacheTtl } from './cache-ttl';
import { STATE_FILE, type FileProblem, type Fs, type PartyFiles } from './disk';
import { FactsJournal, journalPending, type Healed } from './ledger-journal';
import { addEntry, putBack, restorePrompts, restoreSkills, type EntryInput, type Ledger, type PartyKey } from './ledger';
import { isWithdrawn, ledgerRestore, promptReplies, replyFinder, withdrawnPrompts, seqAfter, transcriptEntries, transcriptFacts, transcriptOf, type PromptReply, type TranscriptRun } from './ledger-rebuild';
import type { LookBackEntry } from './look-back';
import type { Parties } from './parties';
import type { AskPoint, UsageBreakdown } from './window';

/** The session's own values main's `state.json` keeps (`PartyFiles.keep('session')`). */
export type SessionKept = { mainModel?: string; mainWindow?: number; cachePending?: CacheTtl; cacheSet?: CacheTtl; apiAsk?: AskPoint; breakdown?: UsageBreakdown };
const SESSION_CHECKS: Record<keyof SessionKept, (v: unknown) => boolean> = {
  mainModel: (v) => typeof v === 'string',
  mainWindow: (v) => typeof v === 'number' && v > 0,
  cachePending: (v) => v === '1h' || v === '5m',
  cacheSet: (v) => v === '1h' || v === '5m',
  apiAsk: (v) => typeof v === 'object' && v !== null && typeof (v as AskPoint).tokens === 'number' && typeof (v as AskPoint).source === 'string',
  breakdown: (v) => typeof v === 'object' && v !== null && !Array.isArray(v),
};

/** Each party's journal, beside its files. */
const journals = new WeakMap<PartyFiles, FactsJournal>();
export const journalOf = (files: PartyFiles | undefined): FactsJournal | undefined => (files === undefined ? undefined : journals.get(files));

/** What `restartKeep` writes from: which parties' restore has settled (`ready`: one still restoring is not written over), the parties, the ledger and the seqs already in a journal, the session's values and the parties this process compacted since their last reading. */
export type KeepInput = { ready: (key: string) => boolean; parties: Parties; ledger: Ledger; sent: Set<number>; session: SessionKept; installedSince: ReadonlySet<string>; rowKey: (row: string) => string };

/**
 * Writes what changed since the last call: each loaded party's values (`Parties.kept`) and, in main's, the session's, into
 * `state.json`; each fact not yet in a journal into its party's (ledger-journal.ts `journalPending`). Failures are returned,
 * never thrown, and what failed is written again at the next call.
 */
export async function restartKeep(fs: Fs, input: KeepInput): Promise<FileProblem[]> {
  const problems: FileProblem[] = [];
  const filesOf = (key: string): PartyFiles | undefined => input.parties.get(key).files;
  for (const journal of journalPending(input.ledger, input.sent, (party) => journalOf(filesOf(party)))) problems.push(...(await journal.flush(fs)));
  for (const key of input.parties.keys()) {
    const files = filesOf(key), held = input.parties.get(key).held;
    if (files === undefined || held === undefined || !input.ready(key)) continue;
    files.keep('party', input.parties.kept(key, input.rowKey));
    if (key === 'main') files.keep('session', { ...input.session, installedSince: [...input.installedSince] });
    if (files.dirty.has('kept')) problems.push(...(await files.flush(fs, held, undefined, STATE_FILE))); // the frontier's own writes are the call's and the install's, said there
  }
  return problems;
}

/** What `restartFacts` reads besides the party's folder, each asked only for a folder with no journal yet: the earlier build's `$.state` copies and the transcript's facts. `ledger` is read and set at once after the last read, so no fact recorded meanwhile is lost; `set` answers false, taking nothing, once the conversation started over. */
export type RestoreInput = { ledger: { get: () => Ledger; set: (ledger: Ledger) => boolean }; sent: Set<number>; earlier: () => Promise<{ prompts: unknown; skills: unknown }>; transcript: (before: number) => Promise<readonly EntryInput[]>; now: number };

/**
 * A party's facts put back from its journal, read once, with this process's own facts kept as they are (ledger.ts
 * `putBack`); the seqs read back join `sent`. A party with no journal yet is filled once from what the earlier build kept in
 * `$.state` and, in a folder an earlier build wrote, from its transcript (facts the ledger already holds win), all of it then
 * due in the new journal; a fill that fails leaves the journal unset, so the next process fills it again. The journal takes
 * facts (`journalOf`) only once read, so none is written over a file not yet read. Returns the problems met, how many
 * facts the fill put back, and the doubled chunks the read healed (ledger-journal.ts `load`).
 */
export async function restartFacts(fs: Fs, files: PartyFiles, party: PartyKey, input: RestoreInput): Promise<{ problems: FileProblem[]; backfilled: number; healed: Healed[] }> {
  if (journals.has(files)) return { problems: [], backfilled: 0, healed: [] };
  const journal = new FactsJournal(files.root), { facts, found, problems, healed } = await journal.load(fs);
  if (found) {
    const ledger = input.ledger.get(), before = new Set(ledger.entries.map((e) => e.seq)), back = putBack(ledger, facts);
    if (!input.ledger.set(back)) return { problems, backfilled: 0, healed };
    for (const e of back.entries) if (!before.has(e.seq)) input.sent.add(e.seq);
    journals.set(files, journal);
    return { problems, backfilled: 0, healed };
  }
  const { prompts, skills } = await input.earlier(), kept = input.ledger.get(); // a failure here or below leaves the journal unset: the next process fills it again
  input.ledger.set(restoreSkills(restorePrompts(kept, party, prompts), party, skills));
  if (!files.fresh) { // a party new to its folder: no earlier build recorded a transcript fact for it
    const transcript = await input.transcript(input.now);
    input.ledger.set(ledgerRestore(input.ledger.get(), transcript));
  }
  journals.set(files, journal);
  return { problems, healed, backfilled: (input.ledger.get().restored ?? 0) - (kept.restored ?? 0) };
}

/** The facts a party's transcript records before `before` (ms), read through look_back's doors (ledger-rebuild.ts); none when it has no transcript yet. */
export async function restartTranscript(run: TranscriptRun, configDir: string | undefined, session: string, party: PartyKey, before: number): Promise<EntryInput[]> {
  if (configDir === undefined || !(party === 'main' || party.startsWith('agent:'))) return [];
  const file = await transcriptOf(run, configDir, session, party === 'main' ? undefined : party.slice('agent:'.length));
  return file === undefined ? [] : transcriptFacts(await transcriptEntries(run, file), party, before);
}

/** Main's transcript rows; none when it has no transcript yet. A read that fails is thrown. */
async function restartEntries(run: TranscriptRun, configDir: string | undefined, session: string): Promise<LookBackEntry[]> {
  if (configDir === undefined) return [];
  const file = await transcriptOf(run, configDir, session);
  return file === undefined ? [] : transcriptEntries(run, file);
}

/** Main's prompts with the transcript entry of the reply to each (ledger-rebuild.ts `promptReplies`); none when it has no transcript yet. A read that fails is thrown. */
export async function restartReplies(run: TranscriptRun, configDir: string | undefined, session: string): Promise<PromptReply[]> {
  return promptReplies(await restartEntries(run, configDir, session));
}

/** What `restartReplyOf` answers: a prompt's reply; `withdrawn` whether the user pulled the prompt back before it was delivered (ledger-rebuild.ts `withdrawnPrompts`). */
export type ReplyOf = ((e: { at: number; text: string }) => { line: number; text: string } | undefined) & { withdrawn: (e: { at: number; text: string }) => boolean };

/**
 * Main's reply to a prompt of the ledger, as the transcript entry look_back fetches it by and its words; none for a prompt without a
 * reply, and none for `passed`, the reply a call hands over, which is delivered after the install. A transcript that cannot be read is
 * `failed` with its error and leaves every line out: the install goes on.
 */
export async function restartReplyOf(run: TranscriptRun, configDir: string | undefined, session: string, passed: string | undefined, failed: (error: unknown) => void): Promise<ReplyOf | undefined> {
  try {
    const entries = await restartEntries(run, configDir, session), find = replyFinder(promptReplies(entries)), pulled = withdrawnPrompts(entries);
    const replyOf = (e: { at: number; text: string }) => { const r = find(e); return r === undefined || r.reply.trim() === passed?.trim() ? undefined : { line: r.line, text: r.reply }; };
    return Object.assign(replyOf, { withdrawn: (e: { at: number; text: string }) => isWithdrawn(pulled, e) });
  } catch (error) { failed(error); return undefined; }
}

/** The plugin's own values `state.json` kept for the party put back (`Parties.restoreKept`): a stored frontier's `since` from its store time, against the facts restored. */
export function restartParty(parties: Parties, key: string, files: PartyFiles, ledger: Ledger): void {
  const kept = files.keptValues.party;
  if (typeof kept === 'object' && kept !== null) parties.restoreKept(key, kept as Record<string, unknown>, (at) => seqAfter(ledger, at));
}

/**
 * The session's values main's `state.json` kept, for each the process does not hold yet; `cacheSet` only while the
 * process's `CLAUDE_CODE_PROMPT_CACHE_TTL` (`ttl`, read only when one was kept) still says it, as a length set lasts one process. `installedSince`: the
 * parties compacted since their last reading.
 */
export async function restartSession(files: PartyFiles, held: SessionKept, ttlOf: () => Promise<string | undefined>): Promise<{ values: SessionKept; installedSince: string[] }> {
  const kept = files.keptValues.session as Record<string, unknown> | undefined;
  if (typeof kept !== 'object' || kept === null) return { values: {}, installedSince: [] };
  const ttl = kept.cacheSet === undefined || held.cacheSet !== undefined ? undefined : await ttlOf();
  const values = Object.fromEntries(Object.entries(SESSION_CHECKS).flatMap(([name, check]) => (held[name as keyof SessionKept] === undefined && check(kept[name]) && (name !== 'cacheSet' || kept[name] === ttl) ? [[name, kept[name]]] : []))) as SessionKept;
  const since = Array.isArray(kept.installedSince) ? kept.installedSince.filter((k): k is string => typeof k === 'string') : [];
  return { values, installedSince: since };
}

/**
 * The background shells snapshot a plugin reload kept in `$.state` (contract.d.ts `shells`, set with no `lasts`, so a new
 * process never reads it: its shells are gone), put back when the ledger holds none yet; a later Stop's replaces it.
 */
export function restartShells(ledger: Ledger, kept: unknown): Ledger {
  if (ledger.entries.some((e) => e.kind === 'shells') || typeof kept !== 'object' || kept === null) return ledger;
  const { at, tasks, crons } = kept as Record<string, unknown>;
  return typeof at === 'number' && Array.isArray(tasks) && Array.isArray(crons) ? addEntry(ledger, { kind: 'shells', at, tasks, crons }) : ledger;
}
