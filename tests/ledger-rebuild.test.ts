import { describe, expect, it } from 'vitest';
import { ledgerRestore, seqAfter, transcriptFacts } from '../plugins/forward-compaction/src/ledger-rebuild.ts';
import { addEntry, newLedger } from '../plugins/forward-compaction/src/ledger.ts';
import type { LookBackEntry } from '../plugins/forward-compaction/src/look-back.ts';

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
      said(5, '[forward-compaction: facts] a wake', { rowSource: 'hook', origin: { kind: 'human' } }),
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
