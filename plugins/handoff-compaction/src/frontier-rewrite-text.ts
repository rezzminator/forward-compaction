// Every model-facing word of the over-sized frontier flow (frontier-rewrite.ts): the wake's ATTENTION block and its
// saved-file line, the lines a call's result adds, the notice's wording, and the frontier_rewrite tool's description
// and field descriptions. Wording only, no logic: a bench tunes the flow by editing this one file.

import type { ListName } from './lists';

/** The tool's name as registered; the model sees `mcp__handoff-compaction__frontier_rewrite`. */
export const REWRITE_TOOL = 'frontier_rewrite';

/** The wake's block directly before the frontier while it is over the limit; `limit` is the limit as `25k`. */
export const attentionBlock = (limit: string): string =>
  [
    '===== ATTENTION: FRONTIER OVER-SIZED =====',
    `Your frontier is over ${limit} tokens. handoff_compaction is disabled: at your next compaction, call frontier_rewrite and rewrite the frontier from scratch. Look around and gather all the data you need; make sure you miss and forget NOTHING.`,
    'Get your shit together: lose no data when you compact the items, sort everything, keep the frontier efficient and clean.',
    'Your storage files stay as they are. Move most of what you do not need now into a storage file named in the frontier, and sort and tidy your storage files too.',
    'What stays in front of you stays whole: the objective, every order, every remaining step and every question on hold keep each condition, name, number and path they carry. The objective and the next step change only where the work since this wake changed them, never because the latest messages were about something else. Orders are copied, never rewritten: each order you hold goes in word for word, and only one the user lifted is left out. The goal is a frontier clearly under the limit, not the smallest one: finished work and findings are where the size goes, and only they move out.',
    'The call saves the frontier it replaces whole, every item under the number it has now, the earlier done items included; its result and your next wake name that file. It is the safety net, not the filing: what you will need again goes into the frontier or a storage file.',
    '=====',
  ].join('\n');

/** The wake's head clause while over-sized, in place of the one asking for changes by item number. */
export const ATTENTION_HEAD = 'Your next compaction call is frontier_rewrite, as the ATTENTION block below says.';

/** A mechanical wake's clause while over-sized, in place of the one asking to bring the frontier up to date by item number. */
export const MECHANICAL_REWRITE = 'rewrite the frontier with one frontier_rewrite call, as the ATTENTION block below says.';

/** The wake's one line after the frontier, naming the file the last rewrite saved the frontier it replaced to. */
export const replacedWakeLine = (path: string): string => `The frontier your frontier_rewrite call replaced is saved whole, every list numbered as it was, in ${path}; the frontier each earlier rewrite replaced is beside it, as frontier-replaced*.md.`;

/** A handoff_compaction call's result line while the stored frontier stays over the limit; sizes as `31,250`. */
export const oversizedLine = (tokens: string, limit: string): string =>
  `Your frontier is ${tokens} tokens, over the ${limit} limit: your next compaction call is frontier_rewrite, which rewrites the whole frontier from scratch.`;

/** One size of the rewrite receipt: items and tokens, before and after. */
export type RewriteSize = { items: number; tokens: string };

/** A frontier_rewrite call's receipt: the whole frontier, then each list, old → new; `still` holds the sizes as `31,250` when the new frontier is still over the limit. */
export function rewriteLines(total: { before: RewriteSize; after: RewriteSize }, lists: readonly { name: ListName; before: RewriteSize; after: RewriteSize }[], still?: { tokens: string; limit: string }): string[] {
  const row = (label: string, s: { before: RewriteSize; after: RewriteSize }): string => `${label}: ${s.before.items} → ${s.after.items} items, ${s.before.tokens} → ${s.after.tokens} tokens`;
  return [
    row('Frontier rewritten', total),
    ...lists.map((l) => row(l.name, l)),
    ...(still === undefined ? [] : [`Still over-sized: ${still.tokens} tokens, over the ${still.limit} limit. It is stored as sent; your next compaction call is frontier_rewrite again.`]),
  ];
}

/** The result's line naming the file the replaced frontier was saved to. */
export const replacedSavedLine = (path: string): string => `The frontier you replaced is saved whole in ${path}.`;

export const doneEarlierEmptiedLine = (count: number, path: string): string => `done-earlier.md is emptied by this rewrite: the ${count} ${count === 1 ? 'mention' : 'mentions'} of it in your frontier now ${count === 1 ? 'names' : 'name'} ${path}.`;

/** The result's line when the replaced frontier could not be saved; each replaced item is still in the party's history files. */
export const replacedUnsavedLine = (error: string, history: string): string => `Saving the frontier you replaced failed (${error}); each item it held is in ${history}.`;

/** The text of the saved file when the replaced frontier held nothing. */
export const REPLACED_EMPTY = 'The replaced frontier held nothing.';

/** The notice's words on what the call sends while over-sized, in place of the changes by item number. */
export const REWRITE_NOTICE_ARGS = 'with your whole frontier rewritten from scratch: objective, next and every list as plain arrays of texts, nothing that is still needed left out';

export const REWRITE_TOOL_DESCRIPTION =
  'Only when a notice says your frontier is over-sized: rewrites your whole frontier from scratch, as that compaction\'s call in place of handoff_compaction. It compacts, stores and ends your turn exactly as handoff_compaction does (reply, load_files, keep_skills, model, cache_1h and storage work the same). objective, next and each list are sent whole: they replace what the frontier held, and a list you leave out or send empty is empty afterwards. Lose no item still needed: merge duplicates, drop what is lifted or wrong, sort each list. Texts carry no item number: the plugin numbers them. The frontier you replace is saved whole, every item under its old number, earlier done items included, in a file the result and the next wake name.';

/** What each list holds, sent whole: one field description each. */
export const REWRITE_LIST_DESCRIPTION: Record<ListName, string> = {
  orders: "The whole list, as plain texts: every order you hold copied word for word, each condition, exception, name, number, date and quoted phrase, never shortened, two joined only when they say the same thing; then each rule the user gave since (a prohibition, a limit, a rule), in the user's words. Leave out only a rule the user lifted. Left out or empty, you hold no orders.",
  decisions: "The whole list, as plain texts: every ruling the user gave on how something gets done, in the user's words, each with its undo when one exists. A ruling that shapes work still ahead stays here whole; the others move whole, never as a gist, into a storage file this list names: the final report needs each with its undo.",
  done: 'The whole list, as plain texts: finished pieces, each with how it was verified and every figure with the command that produced it; merge related pieces into one item. What was done since the wake goes in with what it produced: each value, name and path, a side request already answered included.',
  remaining: 'The whole list, as plain texts: every step left, in order, each whole: every file, name, number, condition and question it carries, never shortened and never moved to a storage file.',
  blocked: "The whole list, as plain texts: every question or choice on hold until the user answers, in the user's words.",
  findings: 'The whole list, as plain texts: each cause, measurement and result still acted on, with its figure and where it came from, a fact learned since the wake included; your own choices with why, errors verbatim. Long text you do not need now goes to a storage file named here.',
};

export const REWRITE_OBJECTIVE_DESCRIPTION = 'What the work is for and what done means: the objective you hold, carried over whole, every requirement, definition and path, changed only where the work since the wake changed it; a side request answered since is no new objective. Send it: left out, the frontier holds none.';

export const REWRITE_NEXT_DESCRIPTION = 'The first concrete action after the wake: the next step you hold, unless it is finished, then the one after it; a wait for the user only when the work is finished or the user ordered the wait. Send it: left out, the frontier holds none.';
