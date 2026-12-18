// A handoff_compaction call as the transcript draws it. Outside the expanded view the call's row draws what the call did
// in place of its raw arguments and result: every list with what it holds and its changes by item number, both texts,
// the storage, the load files, the reply's length when sent, the model and the prompt-cache length it changes, the skills its wake drops and carries, what it wrote, the frontier's size, the done items its wake shows and names elsewhere, and whether it compacts, changed by the call or not.
// The expanded view (ctrl+o, --verbose, an export) and the stored result, the one the model reads,
// keep every character. Pure: the row's props arrive as plain data and the tree leaves as plain data.

import { SUBAGENT_CACHE } from './cache-ttl';
import type { SkillNames } from './carry';
import { FORWARD_TOOL } from './frontier-schema';
import { REWRITE_TOOL } from './frontier-rewrite-text';
import { LISTS, num, TEXTS, type ListName, type TextName } from './lists';
import { k } from './nudge';
import { rowKey, type RowNode } from './wake-row';

/** The props of a tool call's transcript row that decide its drawing (`ui.render`'s ToolUse; a ToolResult row has no `input`). */
export type CallProps = { tool: string; input?: unknown; output?: unknown; isRunning?: boolean; isErrored: boolean; isInterrupted?: boolean; isExpanded?: boolean };

/** What Claude Code measured of the request that made a call (`turn.step` usage): the tokens it wrote, and the context with them; and the skills the party's wake drops and carries as of the call (carry.ts `skillsNamed`). */
export type CallMeasure = { output?: number; context?: number; skills?: SkillNames };

/** One list's changes by item number, as the result's lines name them. */
export type ListChange = { added: number[]; edited: number[]; removed: number[] };

/** A call's `model` or `cache_1h` as its result's line says it (model-switch.ts `switchAsk`, cache-ttl.ts `cacheAsk`): `changes` at the compaction the call feeds; `waits` for main's next one (a result written before a changing call compacted at any size); `same`, already so; `refused`, a name not taken or a forced 5-minute cache; `ignored`. `value`: the model name or the length; `note`: when, or why not. */
export type CallSetting = { state: 'changes' | 'waits' | 'same' | 'refused' | 'ignored'; value?: string; note?: string };

/** What a call's result says it did and holds. `model`, `cache`: the call's model and cache_1h, absent when it sent none. `when`: the receipt's own words for the install; `sizes`: the result's size line, `held` each list's items by it (a list it leaves out holds none); `storage.held`: the listed files by the result's storage line, absent when it has none; `done`: the result's done line (lists.ts `doneLines`), absent when no done item is earlier. */
export type CallStats = {
  compacts: boolean; when?: string; files: number; without?: string;
  lists: Partial<Record<ListName, ListChange>>; texts: Partial<Record<TextName, 'set' | 'replaced'>>;
  storage: { stored: string[]; described: string[]; unlisted: string[]; held?: string[] };
  sizes?: { chars: string; items: string }; held?: Record<ListName, number>;
  done?: { shown: number; earlier: number; file: string };
  model?: CallSetting; cache?: CallSetting;
};

/** A call's key in the adapter's measures: its arguments as JSON, which the step that asked for it and its row both carry (a step names no call id). */
export const callKey = (input: unknown): string => rowKey(JSON.stringify(input) ?? '');

const isList = (name: string): name is ListName => (LISTS as readonly string[]).includes(name);
const ids = (text: string): number[] => [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));

/** A result line about the call's `model` or `cache_1h` read back; undefined for any other line. */
function settingOf(line: string): { key: 'model' | 'cache'; setting: CallSetting } | undefined {
  if (line === SUBAGENT_CACHE) return { key: 'cache', setting: { state: 'same', note: "the main chat's process-wide length" } };
  const m = /^(model|cache_1h) (.+)$/.exec(line);
  if (m === null) return undefined;
  const key = m[1] === 'model' ? ('model' as const) : ('cache' as const), named = /^(\S+): (.+)$/.exec(m[2]!);
  if (m[2]!.endsWith(': ignored.') || named === null) return { key, setting: { state: 'ignored', note: m[2]!.replace(/: ignored\.$/, '') } };
  const value = key === 'model' ? named[1]! : named[1] === 'true' ? '1 hour' : '5 minutes', said = named[2]!, refused = /^not taken \((.*)\); you stay on /.exec(said);
  if (/from your next request\.$/.test(said)) return { key, setting: { state: 'changes', value, note: 'from its next request' } };
  if (/after this compaction\.$|from this compaction on\.$/.test(said)) return { key, setting: { state: 'changes', value, note: key === 'model' ? 'from the first request after this compaction' : 'from this compaction on' } };
  if (/your next compaction|main's next compaction on/.test(said)) return { key, setting: { state: 'waits', value, note: "waits for main's next compaction" } };
  if (/already/.test(said)) return { key, setting: { state: 'same', value, note: key === 'model' ? 'already on it' : 'already so' } };
  if (refused !== null) return { key, setting: { state: 'refused', value, note: refused[1]! } };
  if (said.startsWith('FORCE_PROMPT_CACHING_5M=1 ')) return { key, setting: { state: 'refused', value, note: 'FORCE_PROMPT_CACHING_5M=1 keeps 5 minutes' } };
  return { key, setting: { state: 'ignored', value, note: said } };
}

/**
 * Reads a call's result (frontier.ts `receipt` after lists.ts `listApply`, `textApply`, `sizeLines`, `doneLines` and storage.ts
 * `storageApply`, `storageHeld`) back into what it did; undefined for a text that is no stored or updated frontier (a failed call).
 */
export function callStats(result: string): CallStats | undefined {
  const lines = result.split('\n'), door = lines.map((line) => /^Frontier (stored|updated)(?: with (\d+) files? to load)?(?:, without ([^:]+):)?.*$/.exec(line)).find((m) => m !== null);
  if (door === undefined || door === null) return undefined;
  const when = /[Ii]t installs ([^.:,]+)/.exec(door[0])?.[1]?.replace(/\byour\b/g, 'the'); // the receipt's first words on the install: "at the end of this turn"
  const stats: CallStats = { compacts: door[1] === 'stored', files: Number(door[2] ?? 0), lists: {}, texts: {}, storage: { stored: [], described: [], unlisted: [] }, ...(when !== undefined && door[1] === 'stored' ? { when } : {}), ...(door[3] !== undefined ? { without: door[3] } : {}) };
  const change = (name: string): ListChange | undefined => (isList(name) ? (stats.lists[name] ??= { added: [], edited: [], removed: [] }) : undefined);
  for (const line of lines) {
    const setting = settingOf(line); if (setting !== undefined) { stats[setting.key] = setting.setting; continue; }
    const list = /^(Added to|Edited in|Removed from) (\w+): (.*)$/.exec(line), text = /^(\w+) (set|replaced)$/.exec(line), size = /^Frontier: ([\d,]+) characters in (\d+) items(?: \((.+)\))?$/.exec(line), store = /^Storage: (?:none|\d+ files? \((.*)\))$/.exec(line), done = /^Done: (\d+) newest items? stays? in your wake, (\d+) earlier in (.+)$/.exec(line);
    if (list !== null) change(list[2]!)?.[list[1] === 'Added to' ? 'added' : list[1] === 'Edited in' ? 'edited' : 'removed'].push(...(list[1] === 'Added to' ? ids(list[3]!) : ids(list[3]!).slice(0, 1)));
    else if (text !== null && (TEXTS as readonly string[]).includes(text[1]!)) stats.texts[text[1] as TextName] = text[2] as 'set' | 'replaced';
    else if (size !== null) (stats.sizes = { chars: size[1]!, items: size[2]! }), (stats.held = Object.fromEntries(LISTS.map((name) => [name, Number(new RegExp(`\\b${name} (\\d+)`).exec(size[3] ?? '')?.[1] ?? 0)])) as Record<ListName, number>);
    else if (done !== null) stats.done = { shown: Number(done[1]), earlier: Number(done[2]), file: done[3]!.split('/').at(-1)! };
    else if (store !== null) stats.storage.held = store[1] === undefined ? [] : store[1].split(', ');
    else if (line.startsWith('Stored ')) stats.storage.stored.push(line.slice(7).split(' ')[0]!);
    else if (line.startsWith('Described ')) stats.storage.described.push(line.slice(10));
    else if (line.startsWith('Storage no longer lists ')) stats.storage.unlisted.push(line.slice(24));
  }
  return stats;
}

const DIM = { dimColor: true }, LABEL_WIDTH = 11, COUNT_WIDTH = 3;
const text = (value: string, props: RowNode['props'] = {}): RowNode => ({ type: 'Text', props, children: [value] });
/** One line of the block under the row: a dim label column, then its cells two spaces apart. */
const line = (label: string, ...cells: (RowNode | undefined)[]): RowNode => ({ type: 'Text', props: {}, children: [text(label.padEnd(LABEL_WIDTH), DIM), ...cells.filter((c) => c !== undefined).flatMap((c, i) => (i === 0 ? [c] : ['  ', c]))] });
const marked = (mark: string, numbers: number[], color: string): RowNode | undefined => (numbers.length === 0 ? undefined : text(`${mark}${numbers.length} ${numbers.map((n) => `[${n}]`).join(' ')}`, { color }));
const named = (mark: string, names: string[], color: string): RowNode | undefined => (names.length === 0 ? undefined : text(names.map((n) => `${mark}${n}`).join(' '), { color }));

/** A cell that says a part holds nothing or did not change. */
const quiet = (value: string): RowNode => text(value, DIM);
/** What a part holds, before its changes: padded to the count column when changes follow, dim when it holds nothing. */
const holds = (count: number | undefined, changes: (RowNode | undefined)[]): RowNode | undefined => (count === undefined ? undefined : text(changes.some((c) => c !== undefined) ? String(count).padEnd(COUNT_WIDTH) : String(count), count === 0 ? DIM : {}));

/**
 * The lines under a call's row, every one on every call: each list with what it holds and its changes, each text
 * (set, replaced, unchanged or missing), the storage's listed files and its changes, the load files, the reply's length when the call passed one (its text is never drawn here: it is delivered as the party's final message below), the model and the prompt-cache length (`unchanged` when the call sent none), the skills its wake drops and carries, then what the
 * call wrote, the frontier's size, the done split when an item is earlier, and the context. A result with no storage line (a build before it) reads `not reported`.
 */
function statLines(stats: CallStats, input: unknown, measure: CallMeasure | undefined): RowNode[] {
  const lacks = stats.without?.split(' and ') ?? [], held = stats.storage.held, sent = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).reply : undefined, reply = typeof sent === 'string' && sent.trim() !== '' ? sent : undefined;
  const stored = [named('+', stats.storage.stored, 'success'), named('~', stats.storage.described, 'warning'), named('-', stats.storage.unlisted, 'error')];
  return [
    ...LISTS.map((name) => { const c = stats.lists[name], cells = c === undefined ? [] : [marked('+', c.added, 'success'), marked('~', c.edited, 'warning'), marked('-', c.removed, 'error')]; return line(name, holds(stats.held?.[name], cells), ...cells); }),
    ...TEXTS.map((name) => line(name, stats.texts[name] !== undefined ? text(stats.texts[name], { color: stats.texts[name] === 'set' ? 'success' : 'warning' }) : lacks.includes(name) ? text('missing', { color: 'error' }) : quiet('unchanged'))),
    line('storage', held === undefined ? (stored.some((c) => c !== undefined) ? undefined : quiet('not reported')) : held.length === 0 ? quiet('none') : text(`${held.length} ${held.length === 1 ? 'file' : 'files'}: ${held.join(', ')}`), ...stored),
    line('load_files', stats.files === 0 ? quiet('none') : text(`${stats.files} read in at the install`)),
    ...(reply === undefined ? [] : [line('reply', text(`${num(reply.length)} chars`), quiet('delivered as the final message below'))]),
    settingLine('model', stats.model), settingLine('cache', stats.cache),
    skillsLine(measure?.skills),
    line('wrote', text(`${num((JSON.stringify(input) ?? '').length)} chars of arguments${measure?.output === undefined ? '' : ` · its request wrote ${num(measure.output)} tokens`}`)),
    ...(stats.sizes === undefined ? [] : [line('frontier', text(`${stats.sizes.chars} chars · ${stats.sizes.items} ${stats.sizes.items === '1' ? 'item' : 'items'}`))]),
    ...(stats.done === undefined ? [] : [line('done split', text(`${stats.done.shown} newest in the wake · ${stats.done.earlier} earlier in ${stats.done.file}`))]),
    ...(measure?.context === undefined ? [] : [line('context', text(`${k(measure.context)} at the call`))]),
  ];
}

/** The call's model or prompt-cache length: the value it changes to (green) and when, one that waits (yellow), one not taken (red) and why, `unchanged` (dim) for a call that sent none. */
function settingLine(label: string, s: CallSetting | undefined): RowNode {
  if (s === undefined) return line(label, quiet('unchanged'));
  const note = s.note === undefined ? undefined : quiet(s.note);
  if (s.state === 'changes' || s.state === 'waits') return line(label, text(s.value ?? '', { color: s.state === 'changes' ? 'success' : 'warning' }), note);
  if (s.state === 'refused') return line(label, text(`${s.value ?? ''} not taken`, { color: 'error' }), note);
  return line(label, quiet(s.state === 'same' ? `${s.value ?? ''} ${s.note ?? ''}`.trim() : `ignored${s.note === undefined ? '' : `: ${s.note}`}`));
}

/** The skills the party's coming wake drops (red) and carries whole, by name, those the call's keep_skills carries marked `(keep_skills)`, as of the call; `none loaded` (dim) when it loaded none, and said not known for a call this process never answered (a plugin reload, a resumed chat). */
function skillsLine(skills: SkillNames | undefined): RowNode {
  if (skills === undefined) return line('skills', quiet('not known: the call came before a plugin reload or a resume'));
  if (skills.drops.length === 0 && skills.carries.length === 0) return line('skills', quiet('none loaded'));
  const drops = skills.drops.length === 0 ? undefined : text(`drops ${skills.drops.length}: ${skills.drops.join(', ')}`, { color: 'error' }), carries = skills.carries.length === 0 ? undefined : text(`carries ${skills.carries.length}: ${skills.carries.map((n) => (skills.kept?.includes(n) ? `${n} (keep_skills)` : n)).join(', ')}`);
  return line('skills', drops, drops !== undefined && carries !== undefined ? quiet('·') : undefined, carries);
}

const ours = (row: CallProps): boolean => row.isExpanded !== true && !row.isErrored && row.isInterrupted !== true && (row.tool.endsWith(`__${FORWARD_TOOL}`) || row.tool.endsWith(`__${REWRITE_TOOL}`));

/**
 * What a tool call's row draws in the engine's place, or undefined where the engine draws it: only a handoff_compaction
 * call, folded, running or answered with a stored or updated frontier. `measure`: what Claude Code measured of its request.
 */
export function callRow(row: CallProps, measure?: CallMeasure): RowNode | undefined {
  if (!ours(row)) return undefined;
  const stats = typeof row.output === 'string' ? callStats(row.output) : undefined;
  if (stats === undefined && row.output !== undefined) return undefined;
  const state = stats === undefined ? [text('  writing the frontier', DIM)]
    : stats.compacts ? [text('  frontier stored', { color: 'success' }), text(` · compacts${stats.when === undefined ? '' : ` ${stats.when}`}`, DIM)]
    : [text('  frontier updated', { color: 'warning' }), text(' · nothing compacts, the context is still small', DIM)];
  const head: RowNode = { type: 'Text', props: {}, children: [text('● ', stats === undefined ? DIM : { color: 'success' }), text(row.tool.endsWith(`__${REWRITE_TOOL}`) ? REWRITE_TOOL : FORWARD_TOOL, { bold: true }), ...state, ...(stats?.without === undefined ? [] : [text(` · without ${stats.without}`, { color: 'warning' })])] };
  const block: RowNode[] = stats === undefined ? [] : [{ type: 'Box', props: { flexDirection: 'row' }, children: [text('  ⎿  ', DIM), { type: 'Box', props: { flexDirection: 'column' }, children: statLines(stats, row.input, measure) }] }];
  return { type: 'Box', props: { flexDirection: 'column', marginTop: 1 }, children: [head, ...block] };
}

/** What the result block under a call's row draws: nothing for a call `callRow` drew whole, else undefined (the engine's). */
export function callResultRow(row: CallProps): RowNode | undefined {
  return ours(row) && typeof row.output === 'string' && callStats(row.output) !== undefined ? { type: 'Box', props: { display: 'none' } } : undefined;
}
