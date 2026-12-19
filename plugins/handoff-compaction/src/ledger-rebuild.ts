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
export function transcriptFacts(entries: readonly LookBackEntry[], party: PartyKey, before: number, lines?: Map<EntryInput, number>): EntryInput[] {
  const facts: EntryInput[] = [], uses = new Map<string, { name: string; input: Record<string, unknown> }>(), said = new Map<string, number>();
  let boundaries = 0, briefed = party === 'main';
  const prompt = (origin: string, raw: string, at: number, line: number): void => {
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
    lines?.set(fact, line);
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
      prompt(origin, isPerson(origin) || rendered === '' ? attachment.prompt : rendered, at, e.line); // what the model read: a person's own words, anyone else's as delivered
      continue;
    }
    if (r.type !== 'user' || message === undefined) continue;
    const results = blocks(message.content).filter((b) => b.type === 'tool_result');
    if (results.length === 0) {
      if (r.isMeta !== true && r.rowSource !== 'hook') prompt(originKind(r.origin), textOf(message.content), at, e.line);
      continue;
    }
    const decision = object(r.permissionDecision);
    for (const b of results) {
      const use = typeof b.tool_use_id === 'string' ? uses.get(b.tool_use_id) : undefined;
      if (use === undefined) continue;
      const answer: CallAnswer = { ...(decision?.decision === 'reject' ? { deny: typeof decision.reason === 'string' ? decision.reason : 'rejected' } : {}), isError: b.is_error === true, text: textOf(b.content), result: r.toolUseResult };
      for (const fact of workOf(use.name, use.input, answer)) facts.push({ kind: 'work', party, at, fact });
      const answered = party === 'main' ? answersOf(use.name, use.input, answer) : undefined;
      if (answered !== undefined) { const fact: EntryInput = { kind: 'user', party: 'main', at, text: answered.text, answer: answered.said }; facts.push(fact); lines?.set(fact, e.line); }
    }
  }
  return facts;
}

/** A user prompt of the transcript and the last assistant text of its turn: `line` is its look_back entry number, `text` its words. */
export type PromptReply = { at: number; text: string; line: number; reply: string };

/**
 * Each typed prompt or answered question of main's transcript (as `transcriptFacts` records them) with the reply to it: the last
 * assistant text entry between it and the next recorded prompt, a notification-started continuation and a compaction inside the
 * turn included (a reply call that compacts lands its reply after the boundary). The newest prompt's turn may still be running,
 * so its last text is no reply yet: it is left out, as is a prompt whose turn has no assistant text. `line` is the entry look_back fetches.
 */
export function promptReplies(entries: readonly LookBackEntry[]): PromptReply[] {
  const lines = new Map<EntryInput, number>(), users = transcriptFacts(entries, 'main', Infinity, lines).flatMap((f) => (f.kind === 'user' ? [{ fact: f, line: lines.get(f)! }] : []));
  const last = new Map<number, { line: number; text: string }>(); // a closed turn's index in `users` → its newest assistant text
  let turn = -1;
  for (const e of entries) {
    while (turn + 1 < users.length && users[turn + 1]!.line <= e.line) turn += 1;
    if (turn < 0 || turn === users.length - 1 || e.record?.type !== 'assistant') continue;
    const text = blocks(object(e.record.message)?.content).flatMap((b) => (b.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n');
    if (text.trim() !== '') last.set(turn, { line: e.line, text });
  }
  return users.flatMap(({ fact }, i) => { const r = last.get(i); return r === undefined || fact.kind !== 'user' ? [] : [{ at: fact.at, text: fact.text, line: r.line, reply: r.text }]; });
}

/** A prompt of main's queue the user pulled back into the prompt bar before it was delivered: its words and the span of time its recorded fact can carry. */
export type Withdrawn = { text: string; from: number; to: number };

/** How early before its queue row the hooks may have stamped a prompt's fact (the transcript's row is written after the hook ran). */
const QUEUE_SKEW_MS = 5_000;

/**
 * Each `popAll` queue operation of the transcript, which follows a pull-back into the prompt bar, with the span from its prompt's
 * newest earlier `enqueue` of the same words (less the hooks' skew) to the pull-back. `remove` and `dequeue` also follow a normal
 * delivery, so they never withdraw. A prompt with no enqueue before it is skipped.
 */
export function withdrawnPrompts(entries: readonly LookBackEntry[]): Withdrawn[] {
  const enqueued = new Map<string, number>();
  const out: Withdrawn[] = [];
  for (const e of entries) {
    const r = e.record;
    if (r?.type !== 'queue-operation' || typeof r.content !== 'string' || e.at === undefined) continue;
    if (r.operation === 'enqueue') enqueued.set(r.content, e.at);
    else if (r.operation === 'popAll') {
      const from = enqueued.get(r.content);
      if (from !== undefined) out.push({ text: r.content, from: from - QUEUE_SKEW_MS, to: e.at });
      enqueued.delete(r.content);
    }
  }
  return out;
}

/** Whether a recorded prompt is one the user pulled back: its words equal a withdrawn prompt's and it was recorded within that prompt's span. */
export const isWithdrawn = (withdrawn: readonly Withdrawn[], e: { at: number; text: string }): boolean => withdrawn.some((w) => w.text === e.text && e.at >= w.from && e.at <= w.to);

/** The reply entry of a recorded prompt: the transcript prompt of the same words nearest its time; none when two are equally near. */
export function replyFinder(replies: readonly PromptReply[]): (e: { at: number; text: string }) => PromptReply | undefined {
  return (e) => {
    const same = replies.filter((r) => r.text === e.text).map((r) => ({ r, d: Math.abs(r.at - e.at) })).sort((a, b) => a.d - b.d);
    return same.length === 0 || (same.length > 1 && same[0]!.d === same[1]!.d) ? undefined : same[0]!.r;
  };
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
