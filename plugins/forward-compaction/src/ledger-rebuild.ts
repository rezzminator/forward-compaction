// A party's ledger facts read back from its transcript, the record of what happened, for a process that did not see them
// happen: one started after a plugin reload, a resume or a restart. The transcript is read through look_back's own doors
// (look-back.ts `findTranscriptArgv`, `pageArgv`, `parseEntries`); facts the ledger already holds win.

import { findTranscriptArgv, firstFound, pageArgv, parseEntries, processOutput, type LookBackEntry } from './look-back';
import { isUserOrigin, originKind, putBack, type EntryInput, type Ledger, type PartyKey } from './ledger';
import { answersOf, workOf, type CallAnswer } from './work';

/** The host's process door: runs `argv` in `cwd`. */
export type TranscriptRun = (argv: string[], cwd: string) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

const object = (v: unknown): Record<string, unknown> | undefined => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const blocks = (content: unknown): Record<string, unknown>[] => (Array.isArray(content) ? content.flatMap((b) => (object(b) === undefined ? [] : [b as Record<string, unknown>])) : []);
/** A message's text as the model reads it: a string, or its text blocks joined by newlines (ledger.ts `rowText`). */
const textOf = (content: unknown): string => (typeof content === 'string' ? content : blocks(content).flatMap((b) => (b.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n'));

/** The transcript's origin of the person typing; the hooks' own (ledger.ts `PERSON_ORIGINS`) count too. */
const isPerson = (kind: string): boolean => kind === 'human' || isUserOrigin(kind);

/**
 * The party's transcript file: main's `{session}.jsonl`, a sub-agent's under `{session}/subagents/`; undefined when there is
 * none yet, or no projects folder at all (a session that has written nothing). A find that fails otherwise is thrown.
 */
export async function transcriptOf(run: TranscriptRun, configDir: string, session: string, agentId?: string): Promise<string | undefined> {
  const out = await run(findTranscriptArgv({ configDir, session, ...(agentId !== undefined ? { agentId } : {}) }), configDir.replace(/\/[^/]*$/, '') || '/');
  if (out.exitCode !== 0 && out.stdout === '' && out.stderr.includes(`${configDir}/projects`) && /No such file or directory/.test(out.stderr)) return undefined;
  return firstFound(processOutput(out, 'transcript lookup'));
}

/** Every conversation row of the transcript, page by page (look-back.ts `pageArgv`), parsed by look_back's parser. */
export async function transcriptEntries(run: TranscriptRun, file: string): Promise<LookBackEntry[]> {
  const entries: LookBackEntry[] = [];
  for (let from = 1; ;) {
    const page = processOutput(await run(pageArgv(file, from), file.replace(/\/[^/]*$/, '') || '/'), 'transcript read', true), more = /(?:^|\n)@next:(\d+)\n?$/.exec(page);
    entries.push(...parseEntries(more === null ? page : page.slice(0, more.index)));
    if (more === null) return entries;
    from = Number(more[1]);
  }
}

/** A typed command's row (`<command-name>/{name}</command-name>`), as the user typed it: `/{name}` and its arguments. */
function typedCommand(text: string): { text: string; command: string } | undefined {
  const name = /<command-name>\/?([^<]+)<\/command-name>/.exec(text)?.[1]?.trim();
  if (name === undefined) return undefined;
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim() ?? '';
  return { text: `/${name}${args === '' ? '' : ` ${args}`}`, command: name };
}

/**
 * The facts a party's transcript entries record before `before` (ms), oldest first, as the ledger records them live:
 * main's typed messages (a command as typed) and answered questions as the user's, anyone else's rows as notices; a
 * sub-agent's first message as its brief and every later one as received; each finished tool call's work (work.ts
 * `workOf`), read from its call and its result. Left out: meta rows, the plugin's own rows (`rowSource` `hook`: a wake),
 * a local command's row, and a message repeated after a compaction boundary, the copy a compaction kept of it.
 */
export function transcriptFacts(entries: readonly LookBackEntry[], party: PartyKey, before: number): EntryInput[] {
  const facts: EntryInput[] = [], uses = new Map<string, { name: string; input: Record<string, unknown> }>(), said = new Map<string, number>();
  let boundaries = 0, briefed = party === 'main';
  const prompt = (origin: string, raw: string, at: number): void => {
    if (raw.trim() === '') return;
    const typed = isPerson(origin) ? typedCommand(raw) : undefined;
    if (party === 'main' && !isPerson(origin) && (origin === 'unknown' || raw.includes('<command-name>'))) return; // no origin, or a command run directly in Claude Code: no notice the hooks record
    const fact: EntryInput = party !== 'main' ? (briefed ? { kind: 'received', party, origin, text: raw, at } : { kind: 'brief', party, text: raw, spawnedBy: 'unknown', at })
      : isPerson(origin) ? { kind: 'user', party: 'main', at, text: typed?.text ?? raw, ...(typed !== undefined ? { command: typed.command } : {}) }
      : { kind: 'notice', party: 'main', at, origin, text: raw };
    const key = `${fact.kind}\u0000${raw}`, first = said.get(key);
    if (first !== undefined && first < boundaries) return; // the copy a compaction kept
    if (first === undefined) said.set(key, boundaries);
    briefed = true;
    facts.push(fact);
  };
  for (const e of entries) {
    const r = e.record, at = e.at;
    if (r === undefined || at === undefined || at >= before) continue;
    if (r.subtype === 'compact_boundary') { boundaries += 1; continue; }
    const message = object(r.message), attachment = object(r.attachment);
    if (r.type === 'assistant') {
      for (const b of blocks(message?.content)) if (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') uses.set(b.id, { name: b.name, input: object(b.input) ?? {} });
      continue;
    }
    if (r.type === 'attachment') {
      if (attachment?.type !== 'queued_command' || typeof attachment.prompt !== 'string') continue;
      const origin = originKind(attachment.origin), rendered = blocks(r.rendered).flatMap((b) => (typeof b.content === 'string' ? [b.content] : [])).join('\n');
      prompt(origin, isPerson(origin) || rendered === '' ? attachment.prompt : rendered, at); // what the model read: a person's own words, anyone else's as delivered
      continue;
    }
    if (r.type !== 'user' || message === undefined) continue;
    const results = blocks(message.content).filter((b) => b.type === 'tool_result');
    if (results.length === 0) {
      if (r.isMeta !== true && r.rowSource !== 'hook') prompt(originKind(r.origin), textOf(message.content), at);
      continue;
    }
    const decision = object(r.permissionDecision);
    for (const b of results) {
      const use = typeof b.tool_use_id === 'string' ? uses.get(b.tool_use_id) : undefined;
      if (use === undefined) continue;
      const answer: CallAnswer = { ...(decision?.decision === 'reject' ? { deny: typeof decision.reason === 'string' ? decision.reason : 'rejected' } : {}), isError: b.is_error === true, text: textOf(b.content), result: r.toolUseResult };
      for (const fact of workOf(use.name, use.input, answer)) facts.push({ kind: 'work', party, at, fact });
      const answered = party === 'main' ? answersOf(use.name, use.input, answer) : undefined;
      if (answered !== undefined) facts.push({ kind: 'user', party: 'main', at, text: answered.text, answer: answered.said });
    }
  }
  return facts;
}

/** What makes two facts one: its kind, party and words (a work fact's whole fact); never its time or origin, which a live hook and the transcript state apart. */
const factKey = (e: EntryInput): string => `${e.kind}\u0000${'party' in e ? e.party : ''}\u0000${e.kind === 'work' ? JSON.stringify(e.fact) : e.kind === 'shells' ? '' : e.text}`;

/**
 * The ledger with the transcript's facts it lacks put back (ledger.ts `putBack`). Facts the ledger already holds win: each
 * fact it holds of the same kind, party and words stands for one put back, the newest first, so a reload never records one twice.
 */
export function ledgerRestore(ledger: Ledger, facts: readonly EntryInput[]): Ledger {
  const held = new Map<string, number>();
  for (const e of ledger.entries) held.set(factKey(e), (held.get(factKey(e)) ?? 0) + 1);
  const back = [...facts].reverse().filter((f) => {
    const n = held.get(factKey(f)) ?? 0;
    return n > 0 ? (held.set(factKey(f), n - 1), false) : true;
  }).reverse();
  return putBack(ledger, back);
}

/** The ledger seq a frontier stored at `at` (ms) took: the first fact recorded after it, else the next seq, as `since` was when it was stored. */
export function seqAfter(ledger: Ledger, at: number): number {
  return Math.min(ledger.nextSeq, ...ledger.entries.filter((e) => e.at > at).map((e) => e.seq));
}
