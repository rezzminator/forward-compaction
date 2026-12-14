// The handoff_compaction tool as registered (frontier-schema.ts): its name, description and every field's schema, exact.
import { describe, expect, it } from 'vitest';
import { FORWARD_INPUT_SCHEMA, FORWARD_TOOL, FORWARD_TOOL_DESCRIPTION } from '../plugins/handoff-compaction/src/frontier-schema.ts';
import { LOAD_FILE_MAX_LINES, WHY_MAX_CHARS } from '../plugins/handoff-compaction/src/frontier.ts';
import { LISTS } from '../plugins/handoff-compaction/src/lists.ts';

describe('the handoff_compaction tool as registered', () => {
  it('is named handoff_compaction, says changes go by number, and holds one example call', () => {
    expect(FORWARD_TOOL).toBe('handoff_compaction');
    expect(FORWARD_TOOL_DESCRIPTION).toBe('Compacts your context — call it when a handoff-compaction notice asks, and when the user asks for another model ("change the model", "jump into opus"): a call with `model` is the switch and always compacts; any other call on a small context only updates your frontier. A compaction drops what you have read; the frontier stays: numbered lists, so send only changes: add texts, remove or edit by number; what you leave out stays. One fact or step per item. MANDATORY: keep it clean: each call removes what is finished, lifted or wrong, edits what changed. Always stores. Example: handoff_compaction({"next": "Run the gate", "done": {"add": ["Parser merged, 41 tests pass"]}, "remaining": {"remove": [3]}}). Exact text you stored → Read its storage file; one you did not foresee → look_back.');
  });

  it('closes the schema: two texts, six lists each with add, remove and edit, storage, load_files, keep_skills, model and cache_1h, reply first, keep_skills alone required', () => {
    expect(FORWARD_INPUT_SCHEMA).toMatchObject({ type: 'object', additionalProperties: false });
    expect(FORWARD_INPUT_SCHEMA.required).toEqual(['keep_skills']);
    expect(Object.keys(FORWARD_INPUT_SCHEMA.properties)).toEqual(['reply', 'objective', 'next', 'decisions', 'done', 'remaining', 'blocked', 'findings', 'orders', 'storage', 'load_files', 'keep_skills', 'model', 'cache_1h']);
    expect(FORWARD_INPUT_SCHEMA.properties.keep_skills).toEqual({ type: 'array', items: { type: 'string' }, description: 'Every call: the loaded skills and commands the work ahead still follows, by name; [] when none. Each named one is carried whole. One left out is gone from your context, only its name stays, and its rules stop applying unless you load it again: keep a mode the user switched on until they lift it and a manual for a step still ahead, drop a manual whose step is finished.' });
    expect(FORWARD_INPUT_SCHEMA.properties.objective.description).toBe('What the work is for and what done means. Send it on your first call, then only when it changes. Once it is reached, the call that sends the next one reviews every order.');
    expect(FORWARD_INPUT_SCHEMA.properties.next.description).toBe('Every call: the first concrete action after the wake.');
    expect(FORWARD_INPUT_SCHEMA.properties.model).toEqual({ type: 'string', description: 'The model you continue on, as the user names it (opus, sonnet, haiku or a full id): send it whenever the user asks for another model ("change the model", "jump into opus", "switch to sonnet"), a sub-agent only when its brief asks; this call is the only model switch, never /model or a reload. Never on your own judgment.' });
    expect(FORWARD_INPUT_SCHEMA.properties.cache_1h).toEqual({ type: 'boolean', description: "True: the main chat's prompt cache lasts 1 hour from the compaction this call feeds; false: 5 minutes. The compaction rewrites the cache anyway, so the change adds only the system-and-tools prefix written once. Omit to leave it as it is." });
    expect(FORWARD_INPUT_SCHEMA.properties.reply).toEqual({ type: 'string', description: "Your final message of this turn, whole and word for word: the main chat's reply to the user (a final report, a question, a wait on agents) or a sub-agent's message to its parent. Pass it only when no tool call is left this turn: the call ends your turn and delivers this text as your message, so write nothing after it. next then names what follows the reply, never the reply itself." });
    expect(Object.fromEntries(LISTS.map((name) => [name, FORWARD_INPUT_SCHEMA.properties[name].description]))).toEqual({
      orders: `Every rule of the user's that binds the rest of the work (a prohibition, a limit, a rule), in the user's words; several may share one item. An instruction for one part of the work is no order: it goes to remaining. A rule the user changes is edited. You lift a rule given only for an objective now reached; every other rule only the user lifts. A lifted rule leaves entirely, never kept as a LIFTED note: remove its item, or edit the item down to its other rules. Example: [2] reads 'Never push. Tests go in tests/. One CHANGELOG line per fix.' and the user drops the CHANGELOG rule. Wrong: {"edit": [{"id": 2, "text": "Never push. Tests go in tests/. LIFTED: one CHANGELOG line per fix."}]}. Right: {"edit": [{"id": 2, "text": "Never push. Tests go in tests/."}]}.`,
      decisions: "Every ruling the user gave on how something gets done, in the user's words, each with its undo when one exists. A question the user put on hold goes to blocked.",
      done: 'Finished pieces, each with how it was verified; every figure with the command that produced it.',
      remaining: 'Every step left, in order. An added step lands last, or before a step it names: {"before": 4, "text": "..."}.',
      blocked: "Every question or choice on hold until the user answers, in the user's words; removed once answered.",
      findings: 'Everything the work found out: each cause, measurement and result of an investigation, audit or test, one per item with its figure and where it came from, kept until it is acted on or disproved; then your own choices with why, errors verbatim, the commands and recipes you will need again.',
    });
    const done = FORWARD_INPUT_SCHEMA.properties.done.properties;
    expect([done.add.description, done.remove.description, done.edit.description]).toEqual(['New items, one text each; the result gives each its number. Your first call has only adds.', 'Numbers of items to drop, as the wake shows them: [2, 5].', 'Replaces one item\'s whole text: [{"id": 4, "text": "..."}].']);
    expect(done.add.items).toEqual({ type: 'string' });
    expect(FORWARD_INPUT_SCHEMA.properties.remaining.properties.add.items).toEqual({ anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: false, required: ['text'], properties: { before: { type: 'integer' }, text: { type: 'string' } } }] });
    expect(FORWARD_INPUT_SCHEMA.properties.storage.description).toBe('Files that outlive every compaction, for text you will need again word for word and that is too long for a findings item: a brief or prompt you sent to an agent and may send again or check, a command recipe, a result table, a report you still act on. Write each once (name, description, value) and Read it when needed; the wake lists each by name and description.');
    expect(FORWARD_INPUT_SCHEMA.properties.load_files.description).toBe('Files read into the new context when it installs: each up to 250 lines; a longer file or range carries its first 250 and names where to Read the rest.');
    expect(Object.keys(FORWARD_INPUT_SCHEMA.properties.load_files.items.properties)).toEqual(['path', 'lines', 'why']);
    expect([LOAD_FILE_MAX_LINES, WHY_MAX_CHARS]).toEqual([250, 200]);
  });
});
