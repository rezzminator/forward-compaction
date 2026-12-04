// The forward_compaction tool as the model sees it: its name, description and input schema, each field's description
// the model-facing contract. frontier.ts reads what a call sends against it.

import type { ListName } from './lists';

/** The tool's name as registered; the model sees `mcp__forward-compaction__forward_compaction`. */
export const FORWARD_TOOL = 'forward_compaction';

export const FORWARD_TOOL_DESCRIPTION =
  'Compacts your context — call it when a forward-compaction notice asks; a call on a small context only updates your frontier. A compaction drops what you have read; the frontier stays: numbered lists, so send only changes: add texts, remove or edit by number; what you leave out stays. One fact or step per item. MANDATORY: keep it clean: each call removes what is finished, lifted or wrong, edits what changed. Always stores. Example: forward_compaction({"next": "Run the gate", "done": {"add": ["Parser merged, 41 tests pass"]}, "remaining": {"remove": [3]}}). Exact old detail later → look_back.';

/** What each list holds, as its field's description says it. */
const LIST_DESCRIPTION: Record<ListName, string> = {
  decisions: "Every ruling the user gave on how something gets done, in the user's words, each with its undo when one exists. A question the user put on hold goes to blocked.",
  done: 'Finished pieces, each with how it was verified; every figure with the command that produced it.',
  remaining: 'Every step left, in order. An added step lands last, or before a step it names: {"before": 4, "text": "..."}.',
  blocked: "Every question or choice on hold until the user answers, in the user's words; removed once answered.",
  findings: 'Your own choices with why, errors verbatim, the commands and recipes you will need again.',
  orders:
    "Every rule of the user's that binds the rest of the work (a prohibition, a limit, a rule), in the user's words; several may share one item. An instruction for one part of the work is no order: it goes to remaining. A rule the user changes is edited. You lift a rule given only for an objective now reached; every other rule only the user lifts. A lifted rule leaves entirely, never kept as a LIFTED note: remove its item, or edit the item down to its other rules. Example: [2] reads 'Never push. Tests go in tests/. One CHANGELOG line per fix.' and the user drops the CHANGELOG rule. Wrong: {\"edit\": [{\"id\": 2, \"text\": \"Never push. Tests go in tests/. LIFTED: one CHANGELOG line per fix.\"}]}. Right: {\"edit\": [{\"id\": 2, \"text\": \"Never push. Tests go in tests/.\"}]}.",
};

/** One list field: its three operations, each optional. */
const listSchema = (name: ListName) => ({
  type: 'object',
  additionalProperties: false,
  description: LIST_DESCRIPTION[name],
  properties: {
    add: {
      type: 'array',
      description: 'New items, one text each; the result gives each its number. Your first call has only adds.',
      items: name === 'remaining' ? { anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: false, required: ['text'], properties: { before: { type: 'integer' }, text: { type: 'string' } } }] } : { type: 'string' },
    },
    remove: { type: 'array', description: 'Numbers of items to drop, as the wake shows them: [2, 5].', items: { type: 'integer' } },
    edit: { type: 'array', description: 'Replaces one item\'s whole text: [{"id": 4, "text": "..."}].', items: { type: 'object', additionalProperties: false, required: ['id', 'text'], properties: { id: { type: 'integer' }, text: { type: 'string' } } } },
  },
});

export const FORWARD_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    objective: { type: 'string', description: 'What the work is for and what done means. Send it on your first call, then only when it changes. Once it is reached, the call that sends the next one reviews every order.' },
    next: { type: 'string', description: 'Every call: the first concrete action after the wake.' },
    decisions: listSchema('decisions'),
    done: listSchema('done'),
    remaining: listSchema('remaining'),
    blocked: listSchema('blocked'),
    findings: listSchema('findings'),
    orders: listSchema('orders'),
    storage: {
      type: 'object',
      additionalProperties: false,
      description: 'Markdown files you keep for a later step and read or edit yourself with Read and Edit; the wake lists each by name and description.',
      properties: {
        add: {
          type: 'array',
          description: '[{"name": "survey.md", "description": "one line the wake shows", "value": "the whole content"}] writes the file; without value it lists a file you wrote in the storage folder, or changes a listed entry\'s description.',
          items: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string' }, description: { type: 'string' }, value: { type: 'string' } } },
        },
        remove: { type: 'array', description: 'Names to stop listing: ["survey.md"].', items: { type: 'string' } },
      },
    },
    load_files: {
      type: 'array',
      description: 'Files read into the new context when it installs: each up to 250 lines; a longer file or range carries its first 250 and names where to Read the rest.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['path'],
        properties: {
          path: { type: 'string', description: 'Absolute path.' },
          lines: { type: 'string', description: 'Line ranges, like "10-40" or "1-60,160-185".' },
          why: { type: 'string', description: "One line, shown as the caption above the file's content." },
        },
      },
    },
    keep_skills: { type: 'array', items: { type: 'string' }, description: 'Names of loaded skills or commands whose text the compaction this call feeds carries whole, for this call only. Every other skill is listed by name and description, to load again with the Skill tool.' },
    model: { type: 'string', description: 'The model the main chat continues on; only when the user asked for it in their own words, never on your own judgment.' },
    cache_1h: { type: 'boolean', description: "True: the main chat's prompt cache lasts 1 hour from the compaction this call feeds; false: 5 minutes. The compaction rewrites the cache anyway, so the change adds only the system-and-tools prefix written once. Omit to leave it as it is." },
    reply_next: { type: 'boolean', description: 'True when your next message ends your turn, with no tool call before it: the main chat\'s reply to the user (a final report, a question, a wait on agents) or a sub-agent\'s message to its parent (its final report, a wait on its own agents). That message is then written on everything you have read, and the frontier installs after it: the main chat\'s when the turn ends, a sub-agent\'s before its next run, if a later message resumes it. next then names what follows that message, never the message itself.' },
  },
} as const;
