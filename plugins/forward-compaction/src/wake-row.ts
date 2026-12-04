// The wake's built messages as the transcript draws them, and a message an install keeps drawn once (`copyRow`). Outside the expanded view the facts draw nothing and the
// message after them one dim line, with the install's measured sizes once they are known; the expanded view (ctrl+o, --verbose, an export) and the stored message, the one the
// model reads, keep every character. Pure: the row's props arrive as plain data and the tree leaves as plain data.

import type { KeptCopies } from './kept';
import { num } from './lists';
import { k } from './nudge';

/** How each message the wake builds opens: wake.ts writes these and a row is known as the wake's by them. */
export const WAKE_OPENING = {
  facts: '[forward-compaction: facts]',
  frontier: '[forward-compaction: frontier]',
  mechanical: '[forward-compaction: no frontier written by the model]',
} as const;

/** The one line a folded row draws, as what happened and where to read it, the measured sizes going between them; the facts row above it draws nothing, so each wake reads as this line alone. */
export const FOLDED_LINE = {
  frontier: ['forward-compaction installed the frontier', 'the transcript view (ctrl+o) shows it and the recorded facts in full'],
  mechanical: ['forward-compaction compacted mechanically, no frontier was written', 'the transcript view (ctrl+o) shows its note and the recorded facts in full'],
} as const;

/** The prompt the plugin sends (`$.prompt.submit`) once main's turn completed when a message joined its conversation while its reply was being written (decide.ts `replyStep`): that message is still unanswered. Its row folds by its opening (`wakeRow`). */
export const RAISE_OPENING = '[forward-compaction: a message arrived]';
export const RAISE_TEXT = `${RAISE_OPENING} A message above came during your last reply and is not acted on yet.`;
const RAISE_LINE = 'forward-compaction raised a message that arrived while the reply was being written: answered next';

/** The props of a user-role transcript row that decide its drawing (`ui.render`'s UserMessage). */
export type RowProps = { text: string; origin: { kind: string }; isExpanded: boolean };

/** A node of the tree drawn in the row's place: a Box or a Text, strings as a Text's children. */
export type RowNode = { type: 'Box' | 'Text'; props: Record<string, string | number | boolean>; children?: (RowNode | string)[] };

/**
 * The origins the engine stamps on a message the wake built: `unclassified` in the main view, `coordinator` in a
 * sub-agent's view, which draws every message its parent's side put in the sub-agent's transcript as "From main".
 */
const WAKE_ORIGINS: ReadonlySet<string> = new Set(['unclassified', 'coordinator']);

/** The texts of the messages a wake's folded line stands for, its frontier message or a mechanical wake's note, in the transcript's order. */
const wakeHeads = (messages: readonly unknown[]): string[] =>
  messages.map((m) => (typeof m === 'object' && m !== null && 'text' in m ? m.text : undefined)).filter((t): t is string => typeof t === 'string' && (t.startsWith(WAKE_OPENING.frontier) || t.startsWith(WAKE_OPENING.mechanical)));

/** The text of the message a wake's folded line stands for: what the adapter finds the row again by. */
export const wakeHead = (messages: readonly unknown[]): string | undefined => wakeHeads(messages)[0];

/** The frontier as both wakes carry it, between its two marker lines. */
export const frontierBlock = (frontier: string): string => `=== frontier ===\n${frontier}\n=== end of frontier ===`;

/** Whether a transcript holds a wake rendered with `frontier`: one of its wake messages carries that frontier whole between its markers. The party has then read it; an empty frontier is held by none. */
export const wakeHeld = (messages: readonly unknown[], frontier: string): boolean => frontier !== '' && wakeHeads(messages).some((text) => text.includes(frontierBlock(frontier)));

/**
 * What an install's card draws, kept for the session by its row's key (`rowKey`): the readings before it and after it
 * (`after` once a request after it measured it, `estimate` until then), the party's window the bar is scaled to (unknown: the larger reading),
 * its frontier's items and characters (a mechanical wake has none), the facts sections, the storage files listed and the
 * skills carried whole by name.
 */
export type WakeCard = { before?: number; after?: number; /** The after-size estimated at the install (window.ts `afterEstimate`), drawn `≈` until `after` is measured. */ estimate?: number; window?: number; items?: number; chars?: number; facts: number; storage: number; skills: string[]; /** The party whose first reading after the install is still to come: the card's `after`. */ party?: string };

/** The key a row's text is kept under in the session's tables: FNV-1a, 32 bits, hex, so a key costs eight characters whatever the text's length; hand-written as no runtime hash reaches a hooks module. */
export function rowKey(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
}

/** The card's widest row, in columns: the narrowest terminal it is read on. */
const CARD_COLUMNS = 80;
/** The bar's cells: its row's label fits beside it within `CARD_COLUMNS`. */
const BAR_CELLS = 30;
const DIM = { dimColor: true };
const cell = (value: string, props: RowNode['props'] = {}): RowNode => ({ type: 'Text', props, children: [value] });
const cardRow = (...cells: RowNode[]): RowNode => ({ type: 'Text', props: {}, children: cells });

/** The bar: the context after the install (theme `success`), measured, else estimated (`≈`), what the install freed (dim), the window left (dim dots), scaled to the window, else to the larger reading. */
function cardBar({ before, after, estimate, window }: WakeCard): RowNode | undefined {
  const now = after ?? estimate;
  if (before === undefined && now === undefined) return undefined;
  const scale = window ?? Math.max(before ?? 0, now ?? 0), cells = (tokens: number): number => Math.min(BAR_CELLS, tokens > 0 ? Math.max(1, Math.round((tokens / scale) * BAR_CELLS)) : 0);
  const kept = now === undefined ? 0 : cells(now), upTo = Math.max(kept, before === undefined ? kept : cells(before));
  const label = ` ${before === undefined ? 'unknown' : k(before)} → ${after !== undefined ? k(after) : estimate !== undefined ? `≈${k(estimate)}` : 'unknown'}${window === undefined ? '' : ` of ${k(window)}`} context`;
  return cardRow(cell('  '), cell('█'.repeat(kept), { color: 'success' }), cell('█'.repeat(upTo - kept), DIM), cell('·'.repeat(BAR_CELLS - upTo), DIM), cell(label));
}

/** The skills carried whole, by name, as many as fit one row, the rest counted. */
function cardSkills(skills: readonly string[]): RowNode | undefined {
  if (skills.length === 0) return undefined;
  const head = '  skills carried: ';
  let shown = 0;
  while (shown < skills.length) {
    const left = skills.length - shown - 1, line = `${head}${skills.slice(0, shown + 1).join(', ')}${left > 0 ? `, +${left} more` : ''}`;
    if (shown > 0 && line.length > CARD_COLUMNS) break;
    shown++;
  }
  return cardRow(cell(`${head}${skills.slice(0, shown).join(', ')}${shown < skills.length ? `, +${skills.length - shown} more` : ''}`, DIM));
}

/** A wake's card, at most four rows each within `CARD_COLUMNS`: what happened and where to read it, the bar, what the frontier and facts hold, the skills carried. */
function wakeCard(kind: 'frontier' | 'mechanical', card: WakeCard): RowNode {
  const plural = (n: number, one: string): string => `${num(n)} ${one}${n === 1 ? '' : 's'}`;
  const title = kind === 'frontier' ? cardRow(cell('forward-compaction installed the frontier', { color: 'success' }), cell(' · ctrl+o shows it in full', DIM)) : cardRow(cell('forward-compaction compacted mechanically', { color: 'warning' }), cell(' · ctrl+o shows its note in full', DIM));
  const held = kind === 'mechanical' && card.items === undefined ? 'no frontier was written' : `frontier ${plural(card.items ?? 0, 'item')} · ${num(card.chars ?? 0)} chars${kind === 'mechanical' ? ' as last held' : ''}`;
  const sizes = cardRow(cell(`  ${held} · ${plural(card.facts, 'fact')}${card.storage === 0 ? '' : ` · ${plural(card.storage, 'storage file')}`}`, DIM));
  return { type: 'Box', props: { flexDirection: 'column', marginTop: 1 }, children: [title, cardBar(card), sizes, cardSkills(card.skills)].filter((r): r is RowNode => r !== undefined) };
}

/**
 * What a user-role row draws in the engine's place, or undefined where the engine draws it: only a message the wake
 * built (stamped one of `WAKE_ORIGINS`; the user's own typing never folds) and only while folded. `card`: the
 * install's card (`WakeCard`), drawn in place of the one line when the session holds it.
 */
export function wakeRow(row: RowProps, card?: WakeCard): RowNode | undefined {
  if (row.origin.kind === 'plugin' && row.text.startsWith(RAISE_OPENING)) return dimLine(RAISE_LINE); // expanded too: Claude Code draws a plugin's prompt expanded under its label, and the line says all the fixed text does
  if (row.isExpanded || !WAKE_ORIGINS.has(row.origin.kind)) return undefined;
  if (row.text.startsWith(WAKE_OPENING.facts)) return { type: 'Box', props: { display: 'none' } };
  const kind = row.text.startsWith(WAKE_OPENING.frontier) ? 'frontier' : row.text.startsWith(WAKE_OPENING.mechanical) ? 'mechanical' : undefined;
  // The engine's blank row above a message belongs to its own drawing, so the folded line and the card bring their own.
  return kind === undefined ? undefined : card !== undefined ? wakeCard(kind, card) : dimLine(`${FOLDED_LINE[kind][0]}: ${FOLDED_LINE[kind][1]}`);
}

/** One dim line in a row's place, with the blank row above it the engine's own drawing would bring. */
const dimLine = (text: string): RowNode => ({ type: 'Box', props: { marginTop: 1 }, children: [{ type: 'Text', props: { dimColor: true }, children: [text] }] });

/** The props of a transcript message row that decide whether it is a kept message's copy: its text, and an assistant block's summary mark. */
export type CopyProps = { text: string; isSummary?: true };

/** What a message row draws in the engine's place: nothing for the copy of a message an install kept (kept.ts `KeptCopies`), else undefined, a summary row always. */
export function copyRow(copies: KeptCopies, role: 'user' | 'assistant', id: string, row: CopyProps): RowNode | undefined {
  return row.isSummary !== true && copies.hides(role, row.text, id) ? { type: 'Box', props: { display: 'none' } } : undefined;
}
