import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { ledgerRestore, replyFinder, seqAfter, transcriptFacts } from '../plugins/handoff-compaction/src/ledger-rebuild.ts';
import { restartReplies, restartReplyOf } from '../plugins/handoff-compaction/src/restart.ts';
import { entryArgv, parseEntries, processOutput } from '../plugins/handoff-compaction/src/look-back.ts';
import { addEntry, factsFor, newLedger } from '../plugins/handoff-compaction/src/ledger.ts';
import type { LookBackEntry } from '../plugins/handoff-compaction/src/look-back.ts';

// The facts a transcript holds, read back for a process that did not see them happen: the rows the ledger records live, and
// each fact the ledger already holds standing for one read back.

const row = (at: number, record: Record<string, unknown>): LookBackEntry => ({ line: at, time: '', kind: String(record.type), text: '', uses: [], results: [], warnings: [], at, record });
const said = (at: number, content: unknown, more: Record<string, unknown> = {}) => row(at, { type: 'user', message: { role: 'user', content }, ...more });

describe("a transcript's facts", () => {
  it("reads main's typed messages, typed commands, notices and finished work, leaving out meta rows, the plugin's own, a compaction's kept copy and every row from the time given on", () => {
    const entries = [
      said(1, 'first prompt', { origin: { kind: 'human' } }),
      said(2, '<command-name>/review</command-name><command-args>src</command-args>', { origin: { kind: 'human' } }),
      said(3, [{ type: 'text', text: '<task-notification>done</task-notification>' }], { origin: { kind: 'task-notification' } }),
      said(4, 'caveat', { isMeta: true, origin: { kind: 'human' } }),
      said(5, '[handoff-compaction: facts] a wake', { rowSource: 'hook', origin: { kind: 'human' } }),
      row(6, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu-e', name: 'Edit', input: { file_path: '/w/a.ts' } }, { type: 'tool_use', id: 'tu-w', name: 'Write', input: { file_path: '/w/denied.ts' } }] } }),
      said(7, [{ type: 'tool_result', tool_use_id: 'tu-e', content: 'ok' }]),
      said(8, [{ type: 'tool_result', tool_use_id: 'tu-w', content: 'no' }], { permissionDecision: { decision: 'reject', reason: 'not allowed' } }),
      row(9, { type: 'system', subtype: 'compact_boundary' }),
      said(10, 'first prompt', { origin: { kind: 'human' } }),
      said(11, 'typed after the boundary', { origin: { kind: 'human' } }),
      said(20, 'typed from the time given on', { origin: { kind: 'human' } }),
    ];
    expect(transcriptFacts(entries, 'main', 20)).toEqual([
      { kind: 'user', party: 'main', at: 1, text: 'first prompt' },
      { kind: 'user', party: 'main', at: 2, text: '/review src', command: 'review' },
      { kind: 'notice', party: 'main', at: 3, origin: 'task-notification', text: '<task-notification>done</task-notification>' },
      { kind: 'work', party: 'main', at: 7, fact: { kind: 'file', path: '/w/a.ts', tag: 'E' } },
      { kind: 'user', party: 'main', at: 11, text: 'typed after the boundary' },
    ]);
  });

  it("reads a sub-agent's first message as its brief and a coordinator's message as delivered to it", () => {
    const note = '<system-reminder>\nThe coordinator sent a message while you were working:\nalso check the docs\n</system-reminder>';
    const entries = [
      said(1, 'Brief for agent one'),
      row(2, { type: 'attachment', attachment: { type: 'queued_command', prompt: 'also check the docs', origin: { kind: 'coordinator' } }, rendered: [{ content: note }] }),
    ];
    expect(transcriptFacts(entries, 'agent:a1', 10)).toEqual([
      { kind: 'brief', party: 'agent:a1', text: 'Brief for agent one', spawnedBy: 'unknown', at: 1 },
      { kind: 'received', party: 'agent:a1', origin: 'coordinator', text: note, at: 2 },
    ]);
  });
});

describe('the facts put back into a ledger', () => {
  it('puts back only what the ledger lacks, each fact it holds standing for the newest copy, numbered below its own and in time order', () => {
    const ledger = addEntry(newLedger(), { kind: 'user', party: 'main', at: 5, text: 'a' });
    const back = ledgerRestore(ledger, [{ kind: 'user', party: 'main', at: 1, text: 'a' }, { kind: 'user', party: 'main', at: 2, text: 'a' }, { kind: 'user', party: 'main', at: 3, text: 'b' }]);
    expect([back.entries, back.restored, back.nextSeq]).toEqual([[{ kind: 'user', party: 'main', at: 1, text: 'a', seq: -1 }, { kind: 'user', party: 'main', at: 3, text: 'b', seq: 0 }, { kind: 'user', party: 'main', at: 5, text: 'a', seq: 1 }], 2, 2]);
    expect([seqAfter(back, 2), seqAfter(back, 5), seqAfter(back, 0)]).toEqual([0, 2, -1]);
  });
});

describe("the reply entry of each prompt, read through look_back's own reader", () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString();
  const human = (n: number, content: string) => ({ type: 'user', timestamp: at(n), origin: { kind: 'human' }, message: { role: 'user', content } });
  const said = (n: number, text: string) => ({ type: 'assistant', timestamp: at(n), message: { role: 'assistant', content: [{ type: 'text', text }] } });
  const working = (n: number, id: string) => ({ type: 'assistant', timestamp: at(n), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: '/w/a.ts' } }] } });
  const result = (n: number, id: string) => ({ type: 'user', timestamp: at(n), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  const run = async (argv: string[], cwd: string) => {
    try { return { exitCode: 0, ...(await promisify(execFile)(argv[0]!, argv.slice(1), { cwd, encoding: 'utf8' })) }; }
    catch (error) { const e = error as { code?: number; stdout?: string; stderr?: string }; return { exitCode: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' }; }
  };

  it('names the last assistant text of each closed turn, across a compaction inside it, none for the newest turn, and the entry it names returns that reply', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fc-replies-'));
    try {
      const rows = [
        human(1, 'first ask'), // 1
        said(2, 'first answer, early'), // 2
        working(3, 'tu-1'), result(4, 'tu-1'), // 3, 4
        { type: 'user', timestamp: at(5), origin: { kind: 'task-notification' }, message: { role: 'user', content: 'background job finished' } }, // 5: a notice, not a prompt
        said(6, 'first answer, final'), // 6
        human(7, 'silent ask'), // 7: a turn with no assistant text
        working(8, 'tu-2'), result(9, 'tu-2'), // 8, 9
        human(10, 'cut ask'), // 10
        said(11, 'cut answer'), // 11
        { type: 'system', subtype: 'compact_boundary', timestamp: at(12) }, // 12
        said(13, 'after the boundary'), // 13: a reply call that compacted lands its reply here
        human(14, 'open ask'), // 14: the newest turn, still running
        said(15, 'open narration'), // 15
      ];
      const home = join(dir, 'cfg'), file = join(home, 'projects/p/main.jsonl');
      mkdirSync(join(home, 'projects/p'), { recursive: true });
      writeFileSync(file, rows.map((r) => JSON.stringify({ parentUuid: null, ...r })).join('\n') + '\n');
      const find = replyFinder(await restartReplies(run, home, 'main'));
      const prompt = (n: number, text: string) => find({ at: Date.parse(at(n)), text });
      expect([prompt(1, 'first ask')?.line, prompt(7, 'silent ask'), prompt(10, 'cut ask')?.line, prompt(14, 'open ask'), prompt(1, 'unknown words')]).toEqual([6, undefined, 13, undefined, undefined]);
      for (const [n, words] of [[6, 'first answer, final'], [13, 'after the boundary']] as const) {
        const out = await run(entryArgv(file, n), dir);
        expect(parseEntries(processOutput(out, 'entry', true))[0]).toMatchObject({ line: n, text: words });
      }
      const errors: unknown[] = [], passed = await restartReplyOf(run, home, 'main', ' first answer, final\n', (error) => errors.push(error)); // the reply the call hands over is delivered after the install
      expect([passed?.({ at: Date.parse(at(1)), text: 'first ask' }), passed?.({ at: Date.parse(at(10)), text: 'cut ask' })?.line, errors]).toEqual([undefined, 13, []]);
      const broken = await restartReplyOf(async () => ({ exitCode: 2, stdout: '', stderr: 'find: boom' }), home, 'main', undefined, (error) => errors.push(String(error)));
      expect([broken, errors.length]).toEqual([undefined, 1]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("drops a prompt the user pulled back before delivery from the wake's user messages, keeps the one re-sent and one delivered then removed", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fc-withdrawn-'));
    try {
      const q = (ms: number, operation: string, content: string) => ({ type: 'queue-operation', operation, timestamp: new Date(Date.UTC(2026, 11, 1, 10, 0, 0, ms)).toISOString(), content });
      const rows = [
        q(1000, 'enqueue', 'delivered words'), q(1500, 'remove', 'delivered words'), // a normal delivery: `remove` follows it
        q(3000, 'enqueue', 'pulled words'), q(4000, 'popAll', 'pulled words'), // pulled back into the prompt bar
        q(9000, 'enqueue', 'pulled words'), q(9400, 'remove', 'pulled words'), // sent again, delivered
      ];
      const home = join(dir, 'cfg'), file = join(home, 'projects/p/main.jsonl');
      mkdirSync(join(home, 'projects/p'), { recursive: true });
      writeFileSync(file, rows.map((r) => JSON.stringify({ parentUuid: null, ...r })).join('\n') + '\n');
      const t = (ms: number) => Date.UTC(2026, 11, 1, 10, 0, 0, ms);
      const ledger = [['delivered words', 900], ['pulled words', 2900], ['pulled words', 8900]].reduce((l, [text, at]) => addEntry(l, { kind: 'user', party: 'main', at: t(at as number), text: text as string }), newLedger());
      const replyOf = await restartReplyOf(run, home, 'main', undefined, (error) => { throw error; });
      expect(factsFor(ledger, 'main', { keptTexts: [], replyOf }).user.map((e) => [e.text, e.at - t(0)])).toEqual([['delivered words', 900], ['pulled words', 8900]]);
      expect(factsFor(ledger, 'main', { keptTexts: [] }).user.map((e) => [e.text, e.at - t(0)])).toEqual([['delivered words', 900], ['pulled words', 2900], ['pulled words', 8900]]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('matches a repeated prompt to the transcript prompt nearest in time, and names none when two are as near', () => {
    const find = replyFinder([{ at: 1000, text: 'yes', line: 4, reply: 'a' }, { at: 5000, text: 'yes', line: 9, reply: 'b' }]);
    expect([find({ at: 1200, text: 'yes' })?.line, find({ at: 4000, text: 'yes' })?.line, find({ at: 3000, text: 'yes' })]).toEqual([4, 9, undefined]);
  });
});
