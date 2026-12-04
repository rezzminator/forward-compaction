// The engine's own messages a wake hands back untouched: a sub-agent's start, first (`keptStart`), and what came after
// the frontier's call (`splitAtCall`), the newest of it that fits (`fitTail`); and the copies Claude Code appends of what
// an install kept (`KeptCopies`). Pure: the messages arrive as values.
import { WAKE_OPENING } from './wake-row';

/** A message in `session.compact`'s shape; a SessionMessage fits. */
export type WakeMessage = {
  role: 'user' | 'assistant';
  text: string;
  toolUses: readonly { tool_use_id: string; tool?: string; input?: unknown; text?: string }[];
  toolResults?: readonly { tool_use_id: string; text?: string }[];
  handle?: string;
};

/** A message this module builds; no handle, so the engine reads it as built. */
export type BuiltMessage = { role: 'user' | 'assistant'; text: string; toolUses: [] };

export type Sibling = { tool: string; input: unknown; text: string };

/** The assistant line that ends a kept start: one constant text, so the engine's own copy of it is known again at the next compaction. */
export const START_END = 'My context was compacted here. What follows is the record of my work and my frontier as forward-compaction holds them.';

/**
 * A sub-agent's start: the user messages its transcript opens with (its brief; what the engine attached to a message
 * stays with it) and the assistant line that ends them, the engine's own once a wake has installed it. Handed back first
 * and by handle, the start is the same request prefix after every compaction, so each one after the first reads it from
 * the prompt cache; without it the engine sends its instructions and listings again and they are written anew. The line
 * is there because the engine marks the prompt cache at an assistant message: what a wake builds has to follow one.
 * Undefined for a transcript that opens any other way: with a wake built without a start, or a message with no handle.
 */
export function keptStart<M extends WakeMessage>(messages: readonly M[]): { start: M[]; end: M | BuiltMessage } | undefined {
  const openings: readonly string[] = Object.values(WAKE_OPENING);
  const leads = (m: M): boolean => m.role === 'user' && m.handle !== undefined && (m.toolResults?.length ?? 0) === 0 && !openings.some((opening) => m.text.startsWith(opening));
  let lead = 0;
  while (lead < messages.length && leads(messages[lead]!)) lead++;
  if (lead === 0) return undefined;
  const next = messages[lead];
  const own = next !== undefined && next.role === 'assistant' && next.handle !== undefined && next.text === START_END && next.toolUses.length === 0;
  return { start: messages.slice(0, lead), end: own ? next : { role: 'assistant', text: START_END, toolUses: [] } };
}

/** Characters to tokens, only ever at the party's measured ratio (`charsPerToken` in window.ts), never at a fixed one. */
export const tokensOf = (chars: number, ratio: number): number => Math.ceil(chars / ratio);

/**
 * The anchor is the last assistant message whose tool uses hold `toolUseId`; the response is the run of assistant
 * messages around it; the user messages right after it whose results all answer that response's calls are its results.
 * `tail` is everything after them, the same objects (handles kept); `siblings` are the response's other calls with
 * their result text; `own` is the call's own result (its receipt and experimental line), which the tail no longer holds.
 * Undefined when the anchor is not in `messages`.
 */
export function splitAtCall<M extends WakeMessage>(messages: readonly M[], toolUseId: string): { tail: M[]; siblings: Sibling[]; own?: string } | undefined {
  let at = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'assistant' && m.toolUses.some((u) => u.tool_use_id === toolUseId)) {
      at = i;
      break;
    }
  }
  if (at < 0) return undefined;
  let first = at;
  while (first > 0 && messages[first - 1]!.role === 'assistant') first--;
  let last = at;
  while (last + 1 < messages.length && messages[last + 1]!.role === 'assistant') last++;
  const uses = messages.slice(first, last + 1).flatMap((m) => m.toolUses);
  const ids = new Set(uses.map((u) => u.tool_use_id));
  const results = new Map<string, string>();
  let next = last + 1;
  while (next < messages.length) {
    const m = messages[next]!;
    const answers = m.toolResults ?? [];
    if (m.role !== 'user' || answers.length === 0 || !answers.every((r) => ids.has(r.tool_use_id))) break;
    for (const r of answers) results.set(r.tool_use_id, r.text ?? '');
    next++;
  }
  const siblings = uses
    .filter((u) => u.tool_use_id !== toolUseId)
    .map((u) => ({ tool: u.tool ?? 'tool', input: u.input, text: results.get(u.tool_use_id) ?? u.text ?? '(no result recorded)' }));
  const own = results.get(toolUseId);
  return { tail: messages.slice(next), siblings, ...(own !== undefined ? { own } : {}) };
}

/** A message's size at `ratio` characters a token: its text, its tool inputs and its tool results (a call's own result text is the answer's, counted there). */
export function messageTokens(m: WakeMessage, ratio: number): number {
  let chars = m.text.length;
  for (const u of m.toolUses) chars += JSON.stringify(u.input ?? {}).length;
  for (const r of m.toolResults ?? []) chars += (r.text ?? '').length;
  return tokensOf(chars, ratio);
}

/**
 * The newest whole messages that fit `budgetTokens`: the oldest are dropped until the rest fits, then any leading user
 * message carrying tool results too, so no result stands without its call. The kept messages are the input objects.
 */
export function fitTail<M extends WakeMessage>(messages: readonly M[], budgetTokens: number, ratio: number): { messages: M[]; dropped: number } {
  let total = messages.reduce((sum, m) => sum + messageTokens(m, ratio), 0);
  let from = 0;
  while (from < messages.length && total > budgetTokens) total -= messageTokens(messages[from++]!, ratio);
  while (from < messages.length && messages[from]!.role === 'user' && (messages[from]!.toolResults?.length ?? 0) > 0) from++;
  return { messages: messages.slice(from), dropped: from };
}

/** Every text a kept message holds, for the facts to leave out what the tail already says. */
export function keptTexts(kept: readonly WakeMessage[]): string[] {
  return kept.flatMap((m) => [m.text, ...m.toolUses.map((u) => u.text ?? ''), ...(m.toolResults ?? []).map((r) => r.text ?? '')]).filter((t) => t !== '');
}

/** How many drawn texts, and how many prompt copies' ids, `KeptCopies` remembers, the newest kept: a kept message is among the newest drawn. */
const DRAWN_MAX = 200;

type Role = 'user' | 'assistant';
const keyOf = (role: Role, text: string): string => `${role}\n${text.trim()}`;
/** A user message an install hands back that the person wrote: no tool results, some text, not a message a wake built. */
const isPrompt = (m: WakeMessage): boolean => m.role === 'user' && (m.toolResults?.length ?? 0) === 0 && m.text.trim() !== '' && !Object.values(WAKE_OPENING).some((opening) => m.text.startsWith(opening));

/**
 * The messages an install handed back by handle (`splitAtCall`), which Claude Code appends again as new rows below the
 * originals: such a row is a copy, no new message and no new drawing. A kept prompt's copy enters main's conversation
 * (`session.append` door `prompt`) with no submission held for it, and is no new message from the user (ledger.ts
 * `enteredOf` asks `prompts`); a user who sends the same words again submits them first, so they are a new message.
 * Claude Code draws a user row under its row's uuid (a typed prompt under a placeholder id until its row is appended,
 * which can come after the install), so the copy draws nothing under the uuid it entered with. A kept reply's first
 * drawing under an id it was not drawn under before the install is its copy, and draws nothing under that id ever
 * after. Every other drawing is the engine's: a text this process never drew before the install, and every row of a
 * resumed chat, whose table starts empty and which draws only from its last compaction boundary, so the kept row draws
 * there once. A reloaded plugin reads the table back from `$.state`.
 */
/** What `KeptCopies` keeps in the session (`$.state` key `copies`), so a plugin reload still draws a kept message's copy as nothing: each kept message with the ids it was drawn under before its install, the kept prompts whose copy has not entered yet, the ids copies and a wake's facts entered under. What was drawn before an install is the process's alone: drawing writes nothing. */
export type KeptCopiesTable = { kept: [string, string[]][]; waiting: string[]; entries: string[] };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

export class KeptCopies {
  private readonly drawn = new Map<string, Set<string>>();
  private readonly kept = new Map<string, { seen: ReadonlySet<string>; copy?: string }>();
  private waiting: string[] = [];
  private readonly entries = new Set<string>();

  /**
   * Keeps an install's messages handed back by handle: main's prompts (`prompts`), whose copies are awaited, and the
   * assistant texts of a turn-end install (`replies`), each one this process drew kept with the ids it was drawn
   * under. Returns those replies, for the debug row.
   */
  keep(messages: readonly WakeMessage[], kinds: { prompts: boolean; replies: boolean }): { role: Role; text: string; seen: string[] }[] {
    const handed = messages.filter((m) => m.handle !== undefined && ((kinds.prompts && isPrompt(m)) || (kinds.replies && m.role === 'assistant' && m.text.trim() !== '')));
    if (kinds.prompts) this.waiting = handed.filter((m) => m.role === 'user').map((m) => m.text.trim());
    return handed.flatMap((m) => {
      if (m.role === 'user') return [];
      const key = keyOf(m.role, m.text), seen = this.drawn.get(key);
      if (seen === undefined) return [];
      this.kept.set(key, { seen: new Set(seen) });
      return [{ role: m.role, text: m.text.trim().slice(0, 40), seen: [...seen] }];
    });
  }

  /** The texts of the prompts the last install of main kept whose copy has not entered its conversation yet. */
  get prompts(): readonly string[] {
    return this.waiting;
  }

  /** A kept prompt's copy entered main's conversation as row `id`: no other row is that copy, and that row draws nothing. */
  entered(text: string, id: string): void {
    const at = this.waiting.indexOf(text.trim());
    if (at >= 0) this.waiting = this.waiting.filter((_, i) => i !== at);
    this.built(id);
  }

  /**
   * A wake's facts entered main's conversation as row `id`. Claude Code draws a user row quoting a task notification as
   * that notification's line, so facts holding one that arrived after the call draw it again under the original, which
   * stays on screen above the install: that row draws nothing. A resumed chat draws nothing before the install, so
   * there, knowing no such row, the facts draw the line once.
   */
  built(id: string): void {
    this.entries.add(id);
    if (this.entries.size > DRAWN_MAX) this.entries.delete(this.entries.values().next().value!);
  }

  /** The table the session keeps, the newest `DRAWN_MAX` kept messages. */
  snapshot(): KeptCopiesTable {
    return { kept: [...this.kept].slice(-DRAWN_MAX).map(([key, { seen }]) => [key, [...seen]]), waiting: [...this.waiting], entries: [...this.entries] };
  }

  /** Takes back the table the session kept before a plugin reload, read leniently; what this process already holds wins. */
  restore(table: unknown): void {
    if (typeof table !== 'object' || table === null) return;
    const { kept, waiting, entries } = table as Record<string, unknown>;
    for (const pair of Array.isArray(kept) ? kept : []) if (Array.isArray(pair) && typeof pair[0] === 'string' && !this.kept.has(pair[0])) this.kept.set(pair[0], { seen: new Set(strings(pair[1])) });
    if (this.waiting.length === 0) this.waiting = strings(waiting);
    for (const id of strings(entries)) this.entries.add(id);
  }

  /** Whether the drawing of `text` under `id` is a kept message's copy, which draws nothing; any other drawing is noted as drawn. */
  hides(role: Role, text: string, id: string): boolean {
    if (role === 'user') return this.entries.has(id);
    const key = keyOf(role, text), kept = this.kept.get(key);
    if (kept !== undefined && !kept.seen.has(id) && (kept.copy ?? id) === id) return (kept.copy = id), true;
    const ids = this.drawn.get(key) ?? new Set<string>();
    this.drawn.delete(key), this.drawn.set(key, ids.add(id)); // set again, so the oldest drawn goes first
    if (this.drawn.size > DRAWN_MAX) this.drawn.delete(this.drawn.keys().next().value!);
    return false;
  }
}
