#!/usr/bin/env node
// The wording arms: each a list of exact text edits applied to a snapshot of the plugin at the arms' base commit, so
// a bench arm runs one wording and nothing else of the working tree. An edit whose text the snapshot lacks fails
// the whole apply: the arm would otherwise run the base wording under another name.
// Usage: node wording.mjs <plugin-dir> <wording>      node wording.mjs --list
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SCHEMA = 'src/frontier-schema.ts', NUDGE = 'src/nudge.ts', HOOK = 'hooks/forward-compaction.ts';

const KEEP_TODAY = "description: 'Names of loaded skills or commands whose text the compaction this call feeds carries whole, for this call only. Every other skill is listed by name and description, to load again with the Skill tool.' }";
const STORAGE_TODAY = "description: 'Markdown files you keep for a later step and read or edit yourself with Read and Edit; the wake lists each by name and description.',";
const LOOK_BACK_TODAY = 'Exact old detail later → look_back.';

/** Each edit: the file, the exact text it replaces (once), the new text. */
const EDITS = {
  required: { file: SCHEMA, find: "export const FORWARD_INPUT_SCHEMA = {\n  type: 'object',\n  additionalProperties: false,\n", replace: "export const FORWARD_INPUT_SCHEMA = {\n  type: 'object',\n  additionalProperties: false,\n  required: ['keep_skills'],\n" },
  keepDescription: {
    file: SCHEMA,
    find: KEEP_TODAY,
    replace: "description: 'Every call: the loaded skills and commands the work ahead still follows, by name; [] when none. Each named one is carried whole. One left out is gone from your context, only its name stays, and its rules stop applying unless you load it again: keep a mode the user switched on until they lift it and a manual for a step still ahead, drop a manual whose step is finished.' }",
  },
  noticeInput: { file: NUDGE, find: '  held?: boolean;\n};', replace: '  held?: boolean;\n  /** The skills and commands the party has loaded, by name: the notice names them for keep_skills. */\n  skills?: readonly string[];\n};' },
  noticeText: {
    file: NUDGE,
    find: "export function nudgeText({ tokens, tool = DEFAULT_TOOL, party = 'main', notice = 1, last = false, storage, held = false }: NudgeInput): string {\n  const size = k(tokens), call = `${tool} ${args(held, storage)}`,",
    replace: "export function nudgeText({ tokens, tool = DEFAULT_TOOL, party = 'main', notice = 1, last = false, storage, held = false, skills = [] }: NudgeInput): string {\n  const size = k(tokens), call = `${tool} ${args(held, storage)}${skills.length > 0 ? `; keep_skills names each loaded skill the work ahead still follows (loaded now: ${skills.join(', ')})` : ''}`,",
  },
  noticeFor: { file: NUDGE, find: 'ignore: readonly string[], tool?: string): Notice {', replace: 'ignore: readonly string[], tool?: string, skills: readonly string[] = []): Notice {' },
  noticeForPass: { file: NUDGE, find: 'held: holds(held), ...(files', replace: 'held: holds(held), skills, ...(files' },
  noticeCallSite: {
    file: HOOK,
    find: 'noticeFor(st.parties, key, tokens, m, st.config.ignoreModels, st.toolNames.forward_compaction);',
    replace: 'noticeFor(st.parties, key, tokens, m, st.config.ignoreModels, st.toolNames.forward_compaction, [...new Set(factsFor(st.ledger, key, { keptTexts: [] }).skills.map((s) => s.skill))]);',
  },
  storageDescription: {
    file: SCHEMA,
    find: STORAGE_TODAY,
    replace: "description: 'Files that outlive every compaction, for text you will need again word for word and that is too long for a findings item: a brief or prompt you sent to an agent and may send again or check, a command recipe, a result table, a report you still act on. Write each once (name, description, value) and Read it when needed; the wake lists each by name and description.',",
  },
  storageNotice: { file: NUDGE, find: 'what only a later step reads goes in storage (', replace: 'what only a later step reads goes in storage, and so does every brief you sent an agent, whole, and any command recipe or result table you may need again word for word (' },
  findingsFacts: {
    file: SCHEMA,
    find: "findings: 'Your own choices with why, errors verbatim, the commands and recipes you will need again.',",
    replace: "findings: 'Your own choices with why, errors verbatim, the commands and recipes you will need again, and every fact you read that a later step or the final answer uses (a name, value, place or quote), exact, never only the file it came from.',",
  },
  lookBackLast: { file: SCHEMA, find: LOOK_BACK_TODAY, replace: 'Exact text you stored → Read its storage file; one you did not foresee → look_back.' },
};

/** The arms' wordings, by name: the edits each applies, in order. */
export const WORDINGS = {
  today: [],
  'keep-required': ['required'],
  'keep-described': ['required', 'keepDescription'],
  'keep-named': ['required', 'keepDescription', 'noticeInput', 'noticeText', 'noticeFor', 'noticeForPass', 'noticeCallSite'],
  'store-c4': ['storageDescription', 'lookBackLast'],
  'store-notice': ['storageDescription', 'lookBackLast', 'storageNotice'],
  'findings-facts': ['findingsFacts'],
};

export function applyWording(dir, wording) {
  const edits = WORDINGS[wording];
  if (!edits) throw new Error(`wording: no wording named ${wording}; known: ${Object.keys(WORDINGS).join(', ')}`);
  for (const id of edits) {
    const { file, find, replace } = EDITS[id], path = join(dir, file), text = readFileSync(path, 'utf8');
    const at = text.indexOf(find);
    if (at < 0 || text.indexOf(find, at + 1) >= 0) throw new Error(`wording: edit ${id} expects its text exactly once in ${path}; found ${at < 0 ? 'none' : 'more than one'}`);
    writeFileSync(path, text.slice(0, at) + replace + text.slice(at + find.length));
  }
  return edits;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir, wording] = process.argv.slice(2);
  if (dir === '--list') { console.log(Object.keys(WORDINGS).join('\n')); process.exit(0); }
  if (!dir || !wording) { console.error('usage: node wording.mjs <plugin-dir> <wording> | --list'); process.exit(2); }
  try { console.log(`wording ${wording}: ${applyWording(dir, wording).join(', ') || 'no edit'} in ${dir}`); } catch (error) { console.error(error.message); process.exit(1); }
}
