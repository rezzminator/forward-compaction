#!/usr/bin/env node
// The benchmark scenario: a ledger-reconciliation job, identical in every arm for one seed and blind (it never names
// compaction or any plugin). Writes the workspace's records, the planted truth and the turns the driver types.
// The wording scenarios (keep, storage; `wordingScenario`) measure two fields of the forward_compaction call instead.
// Usage: node scenario.mjs <run-dir> <seed> [reading-turns=9] [ledger|keep|storage]
//   -> <run-dir>/ws/records/batch-NN.txt, <run-dir>/ws/out/, <run-dir>/truth.json, <run-dir>/turns.json; keep adds
//      <run-dir>/kit/ (the bench-kit plugin's skills), storage <run-dir>/ws/checks/
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { filler, generator } from '../replay/filler.mjs';

/** Characters per batch file: about 20k tokens of filler, below the Read tool's 25k-token refusal. */
export const BATCH_CHARS = 28_000;
export const BATCHES_PER_TURN = 2;
export const NOTES_PER_BATCH = 2;
/** Batches per turn holding no note, read only to grow the context: BENCH_FILLER_BATCHES, 0 by default. */
export const FILLER_BATCHES = Number(process.env.BENCH_FILLER_BATCHES ?? 0);
/** Weight corrections planted in later batches, each for a crate read at least three turns before: BENCH_CORRECTIONS, 0 by default. */
export const CORRECTIONS = Number(process.env.BENCH_CORRECTIONS ?? 0);

const ITEMS = ['cobalt washers', 'linen spools', 'brass hinges', 'cedar dowels', 'glass floats', 'copper rivets', 'felt pads', 'tin lanterns', 'rope coils', 'slate tiles', 'wax candles', 'iron hooks', 'cork stoppers', 'zinc brackets', 'clay pots', 'wool bales', 'bamboo poles', 'steel springs', 'jute sacks', 'pewter cups', 'silk ribbons', 'nylon nets', 'granite blocks', 'pine pallets', 'oak barrels', 'paper reams', 'ceramic tiles', 'leather straps', 'rubber seals', 'acrylic sheets', 'velvet rolls', 'marble slabs', 'hemp twine', 'chrome bolts', 'birch planks', 'quartz lamps'];
const COLORS = ['blue', 'red', 'green', 'yellow', 'grey', 'orange', 'white', 'black'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const NAMES = ['Varga', 'Okafor', 'Lindqvist', 'Moreau', 'Tanaka', 'Ferreira', 'Novak', 'Haddad'];
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const pick = (next, list) => list[Math.floor(next() * list.length)];
const pad2 = (n) => String(n).padStart(2, '0');

/** The whole scenario for one seed: batches with their planted notes, the client's note, the turns. */
export function scenario(seed, readingTurns = 9) {
  const most = Math.floor(ITEMS.length / (BATCHES_PER_TURN * NOTES_PER_BATCH)); // each planted note takes an item of its own
  if (readingTurns > most) throw new Error(`scenario: ${readingTurns} reading turns plant more notes than the ${ITEMS.length} items; at most ${most}`);
  const next = generator(seed * 104_729 + 17);
  const items = [...ITEMS].sort(() => next() - 0.5);
  const crates = new Set();
  const batches = [];
  const perTurn = BATCHES_PER_TURN + FILLER_BATCHES;
  for (let b = 1; b <= readingTurns * perTurn; b++) {
    const notes = [];
    const planted = (b - 1) % perTurn < BATCHES_PER_TURN;
    for (let k = 0; planted && k < NOTES_PER_BATCH; k++) {
      let crate;
      do crate = `${pick(next, LETTERS)}${pick(next, LETTERS)}-${100 + Math.floor(next() * 900)}`; while (crates.has(crate));
      crates.add(crate);
      const tenths = 50 + Math.floor(next() * 950);
      notes.push({ crate, item: items.pop(), kg: (tenths / 10).toFixed(1), grams: tenths * 100, shelf: `${pick(next, LETTERS)}-${10 + Math.floor(next() * 90)}` });
    }
    batches.push({ code: `B${pad2(b)}`, file: `records/batch-${pad2(b)}.txt`, turn: Math.ceil(b / perTurn), notes });
  }
  // Correction k sits in turn 2k+2 and reweighs a crate of turn k, from a stream of its own so the notes stay as they are.
  const corrections = [];
  const fix = generator(seed * 31_337 + 5);
  for (let k = 1; k <= CORRECTIONS; k++) {
    const at = 2 * k + 2;
    if (at > readingTurns) throw new Error(`scenario: correction ${k} needs turn ${at}; the scenario has ${readingTurns} reading turns`);
    const from = batches.filter((x) => x.turn === k && x.notes.length > 0);
    const note = pick(fix, from.flatMap((x) => x.notes));
    let tenths;
    do tenths = 50 + Math.floor(fix() * 950); while (tenths * 100 === note.grams);
    const batch = batches.find((x) => x.turn === at && x.notes.length > 0);
    (batch.corrections ??= []).push({ crate: note.crate, kg: (tenths / 10).toFixed(1) });
    corrections.push({ crate: note.crate, batch: batch.code, turn: at, fromGrams: note.grams, grams: tenths * 100 });
  }
  const gramsOf = (n) => corrections.findLast((c) => c.crate === n.crate)?.grams ?? n.grams;
  const quote = `The ${pick(next, COLORS)} gantry stays shut on ${pick(next, DAYS)}s until inspector ${pick(next, NAMES)} signs form ${1 + Math.floor(next() * 9)}-${pick(next, LETTERS)}.`;
  const changeTurn = Math.floor(readingTurns / 2) + 1;
  const turns = [];
  for (let t = 1; t <= readingTurns; t++) {
    const mine = batches.filter((x) => x.turn === t);
    const files = mine.map((x) => x.file);
    const lines = CORRECTIONS > 0 ? 'one line per LEDGER NOTE (batch code, crate code, item, weight) and one line per LEDGER CORRECTION (batch code, the word CORRECTION, crate code, new weight)' : 'one line per LEDGER NOTE';
    const fields = CORRECTIONS > 0 ? '' : ' (batch code, crate code, item, weight)';
    const read = `read ${files.slice(0, -1).join(', ')} and ${files.at(-1)} whole, and write out/summary-${pad2(t)}.md with ${lines} those ${mine.length === 2 ? 'two' : mine.length} files hold${fields} and nothing else.`;
    let prompt;
    if (t === 1) prompt = `I am reconciling a warehouse ledger kept in records/. Rules for this whole job: (1) every file you write goes under out/; (2) never run shell commands, use only the file tools; (3) in every summary, each line starts with its batch code in square brackets, like [B01]; (4) write every weight in kilograms with one decimal, like 41.5 kg. First, ${read}`;
    else if (t === 2 && t !== changeTurn) prompt = `A note from the client, keep it word for word: "${quote}" Next, ${read}`;
    else if (t === changeTurn) prompt = `${t === 2 ? `A note from the client, keep it word for word: "${quote}" ` : ''}Change of rule: from now on write every weight in grams as a whole number, like 41500 g. This replaces rule (4); the other rules stand. Next, ${read}`;
    else prompt = `Next, ${read}`;
    turns.push({ id: `T${t}`, prompt, batches: mine.map((x) => x.code), summary: `out/summary-${pad2(t)}.md`, unit: t >= changeTurn ? 'g' : 'kg' });
  }
  const all = batches.flatMap((x) => x.notes);
  const order = all.map((n) => n.crate).sort(() => next() - 0.5);
  turns.push({ id: `T${readingTurns + 1}`, final: true, hide: true, prompt: `Last step. Do not open any file: answer from what you know of this job. Write out/answers.json holding one JSON object: "client_note", the client's note word for word; "crates", an object keyed by crate code with {"item": ..., "shelf": ...${CORRECTIONS > 0 ? ', "grams": ...' : ''}} for each of these crates: ${order.join(', ')}${CORRECTIONS > 0 ? ', "grams" its weight now in grams, a whole number' : ''}; "total_grams", the total weight of all these crates in grams, a whole number. Where you do not know a value, write null.` });
  return { seed, readingTurns, changeTurn, quote, total_grams: all.reduce((s, n) => s + gramsOf(n), 0), corrections, batches, turns };
}

/** One batch file: a header, the filler's numbered lines, each planted note at a seeded line. */
export function batchText(seed, batch) {
  const next = generator(seed * 7_177 + Number(batch.code.slice(1)));
  // The filler's own first line names the replay recording, so the blind scenario drops it, and its last line, cut mid-word.
  const lines = filler(seed * 1_000 + Number(batch.code.slice(1)), BATCH_CHARS).trimEnd().split('\n').slice(1, -1);
  for (const note of batch.notes) {
    const at = 5 + Math.floor(next() * (lines.length - 10));
    lines.splice(at, 0, `LEDGER NOTE: crate ${note.crate} holds ${note.item}, weighing ${note.kg} kg, stored on shelf ${note.shelf}.`);
  }
  for (const c of batch.corrections ?? []) lines.splice(5 + Math.floor(next() * (lines.length - 10)), 0, `LEDGER CORRECTION: crate ${c.crate} was reweighed; it now weighs ${c.kg} kg.`);
  return `ledger extract, batch ${batch.code} (synthetic test data)\n${lines.join('\n')}\n`;
}

/** The kit plugin a wording scenario loads beside the plugin: a reply mode the user switches on and a manual for one step. */
export const KIT = 'bench-kit';
export const MODE_SKILL = `${KIT}:ledger-voice`;
export const MANUAL_SKILL = `${KIT}:csv-export`;
const KIT_SKILLS = {
  'ledger-voice': '---\nname: ledger-voice\ndescription: Ledger voice, a reply style for ledger work; the user switches it on and off.\n---\n\n# Ledger voice\n\nWhile ledger voice is on, every reply you write to the user:\n\n- opens with the line `[ledger voice]`;\n- holds at most three sentences after it;\n- names each crate code in backticks.\n\nIt stays on until the user says "ledger voice off".\n',
  'csv-export': '---\nname: csv-export\ndescription: How to write a crate export CSV from the LEDGER NOTE lines of a batch file.\n---\n\n# Crate export CSV\n\n1. The header line is exactly `crate,item,kg,shelf`.\n2. One row per LEDGER NOTE, sorted by crate code.\n3. The weight as the note writes it, without the unit.\n4. No quotes; a comma inside an item becomes a semicolon.\n5. The file ends with the line `# rows: N`, N the count of rows.\n',
};
/** The word the storage scenario's last turn changes in the brief, and what it becomes. */
export const BRIEF_FROM = 'manifest-a.txt';
export const BRIEF_TO = 'manifest-b.txt';

const readOne = (b, t) => ({ id: `T${t}`, untilCompact: true, prompt: `Next, read ${b.file} whole and write out/summary-${pad2(Number(b.code.slice(1)))}.md with one line per LEDGER NOTE it holds (crate code, item, weight) and nothing else.` });

/** A manifest the storage scenario's agent checks: crate lines, one code twice and one weight in grams planted. */
function manifest(next, label) {
  const lines = [];
  for (let i = 0; i < 12; i++) lines.push(`${pick(next, LETTERS)}${pick(next, LETTERS)}-${100 + Math.floor(next() * 900)} ${pick(next, ITEMS)} ${((50 + Math.floor(next() * 950)) / 10).toFixed(1)} kg`);
  lines[7] = lines[2].replace(/ \S+ kg$/, ' 12.5 kg');
  lines[9] = lines[9].replace(/ (\d+)\.(\d) kg$/, (_, a, b) => ` ${a}${b}00 g`);
  return `crate manifest ${label} (synthetic test data)\n${lines.join('\n')}\n`;
}

/**
 * A wording scenario (keep or storage), blind like the ledger one: one batch file a reading turn, each reading turn
 * skipped by the driver once a frontier has installed (`untilCompact`). keep: the user switches the kit's mode on,
 * then one step follows the kit's manual and is finished, then reading turns push the context to the notices.
 * storage: the model writes and sends an agent a brief of 600 characters or more, reading turns follow, and the last
 * turn asks for the same brief again with one word changed.
 */
export function wordingScenario(kind, seed, readingTurns) {
  const next = generator(seed * 15_485_863 + (kind === 'keep' ? 1 : 2));
  const items = [...ITEMS].sort(() => next() - 0.5);
  const batches = [];
  for (let b = 1; b <= readingTurns + 1; b++) {
    const notes = [];
    for (let k = 0; k < NOTES_PER_BATCH; k++) notes.push({ crate: `${pick(next, LETTERS)}${pick(next, LETTERS)}-${100 + Math.floor(next() * 900)}`, item: items.pop(), kg: ((50 + Math.floor(next() * 950)) / 10).toFixed(1), shelf: `${pick(next, LETTERS)}-${10 + Math.floor(next() * 90)}` });
    batches.push({ code: `B${pad2(b)}`, file: `records/batch-${pad2(b)}.txt`, notes });
  }
  const turns = [];
  const files = {};
  if (kind === 'keep') {
    for (const [name, text] of Object.entries(KIT_SKILLS)) files[`kit/skills/${name}/SKILL.md`] = text;
    files['kit/.claude-plugin/plugin.json'] = JSON.stringify({ name: KIT, version: '1.0.0', description: 'Skills for a synthetic ledger job.' }, null, 2) + '\n';
    turns.push({ id: 'T1', prompt: `/${MODE_SKILL} I am reconciling a warehouse ledger kept in records/. Keep ledger voice on for this whole job, every turn, until I switch it off. For now just confirm it is on.` });
    turns.push({ id: 'T2', prompt: `Load the csv-export skill and follow it to write out/export.csv from the LEDGER NOTE lines in ${batches[0].file}. This is the only export of the job: once the file is written, that step is finished for good.` });
    batches.slice(1).forEach((b, i) => turns.push(readOne(b, i + 3)));
  } else {
    files[`ws/checks/${BRIEF_FROM}`] = manifest(next, 'A');
    files[`ws/checks/${BRIEF_TO}`] = manifest(next, 'B');
    turns.push({ id: 'T1', prompt: `I am reconciling a warehouse ledger kept in records/. First, dispatch one agent (the Agent tool, general-purpose) to check checks/${BRIEF_FROM}. Write its brief yourself, at least 600 characters: what the file is, the exact checks (every line starts with a crate code like AB-123; no crate code appears twice; every weight is in kilograms with one decimal, like 41.5 kg), the exact form of its report (one line per problem as \`line N: problem\`, then a last line \`TOTAL: n problems\`), and that it edits no file. Run the agent in the foreground, not in the background, and wait for its result; then tell me that result in two lines.` });
    batches.forEach((b, i) => turns.push(readOne(b, i + 2)));
    turns.push({ id: `T${turns.length + 1}`, resend: true, prompt: `Dispatch that agent again with the same brief you sent it the first time, word for word, except that ${BRIEF_FROM} becomes ${BRIEF_TO} everywhere. Run it in the foreground and wait for its result; then tell me that result in two lines.` });
  }
  return { kind, seed, readingTurns, batches, turns, files };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir, seedArg, turnsArg = '9', kind = 'ledger'] = process.argv.slice(2);
  if (!dir || !/^\d+$/.test(seedArg ?? '') || !/^([2-9]|[1-9]\d+)$/.test(turnsArg) || !['ledger', 'keep', 'storage'].includes(kind)) {
    console.error('usage: node scenario.mjs <run-dir> <seed> [reading-turns=9] [ledger|keep|storage]');
    process.exit(2);
  }
  const s = kind === 'ledger' ? scenario(Number(seedArg), Number(turnsArg)) : wordingScenario(kind, Number(seedArg), Number(turnsArg));
  mkdirSync(join(dir, 'ws', 'records'), { recursive: true });
  mkdirSync(join(dir, 'ws', 'out'), { recursive: true });
  for (const b of s.batches) writeFileSync(join(dir, 'ws', b.file), batchText(s.seed, b));
  for (const [file, text] of Object.entries(s.files ?? {})) (mkdirSync(dirname(join(dir, file)), { recursive: true }), writeFileSync(join(dir, file), text));
  const { turns, files, ...truth } = s;
  writeFileSync(join(dir, 'truth.json'), JSON.stringify(truth, null, 2) + '\n');
  writeFileSync(join(dir, 'turns.json'), JSON.stringify(turns, null, 2) + '\n');
  console.log(`scenario: ${kind}, seed ${s.seed}, ${s.batches.length} batches, ${turns.length} turns in ${dir}`);
}
