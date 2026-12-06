import { describe, expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as log from '../plugins/forward-compaction/src/log.ts';
import { levelRow } from '../plugins/forward-compaction/src/plugin-log.ts';
import { runCwd, sessionLogPath } from '../plugins/forward-compaction/src/log.ts';

// Optional lookup lets the unimplemented writer fail on the required output, not an import error.
const future: Record<string, any> = log;
const exec = promisify(execFile);
const rows = (dir: string, file: string): any[] => existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];

describe('sessionLogPath', () => {
  it.each([
    ['/tmp/sac/decisions.jsonl', 'abc-123', '/tmp/sac/decisions.abc-123.jsonl'],
    ['/tmp/sac/decisions', 'abc-123', '/tmp/sac/decisions.abc-123'],
    ['/tmp/sac.d/decisions', 'abc', '/tmp/sac.d/decisions.abc'],
    ['/tmp/sac/.decisions', 'abc', '/tmp/sac/.decisions.abc'],
    ['/tmp/sac/a.b.jsonl', 'abc', '/tmp/sac/a.b.abc.jsonl'],
    ['/x/logs/forward-compaction/decisions/.jsonl', 's1', '/x/logs/forward-compaction/decisions/s1.jsonl'],
  ])('%s + %s → %s', (file, session, path) => {
    expect(sessionLogPath(file, session)).toBe(path);
    expect(log.sessionLogId(file, path)).toBe(session); // the id the state retention spares
  });

  it('keeps a session id from escaping the log directory', () => {
    expect(sessionLogPath('/tmp/sac/decisions.jsonl', '../../etc/x y')).toBe('/tmp/sac/decisions.______etc_x_y.jsonl');
  });

  it('rejects an empty session id', () => {
    expect(() => sessionLogPath('/tmp/sac/decisions.jsonl', '')).toThrow(/empty session id/);
  });
});

describe('decision log rows', () => {
  it('names the writing version right after ts', () => {
    expect(future.decisionLine?.({ event: 'start', ts: '2026-12-01T10:00:00.000Z', party: 'main' }, '1.2.3')).toBe('{"ts":"2026-12-01T10:00:00.000Z","version":"1.2.3","event":"start","party":"main"}');
    expect(future.decisionLine?.({ ts: 'b', event: 'skips', count: 2 }, '1.2.3')).toBe('{"ts":"b","version":"1.2.3","event":"skips","count":2}');
  });
});

describe('decision events in the level files', () => {
  it.each([
    ...['turn-end-rejected', 'tool-register-failed', 'look-back-manual-error', 'option-error'].map((event) => [event, 'error', event, {}] as [string, string, string, Record<string, unknown>]),
    ...['compact-window', 'ceiling-below-ask', 'decision-retention-failed', 'unseen-compaction'].map((event) => [event, 'warning', event, {}] as [string, string, string, Record<string, unknown>]),
    ['compact', 'error', 'compact-error', { decision: 'error', error: 'bad reading' }],
  ])('routes %s as %s without carrying tool bodies', (event, level, output, extra) => {
    const routed = future.pluginLogEvent?.({ event, ...extra as object, line: 'diagnostic', party: 'main', error: 'diagnostic failure', focus: 'private prompt', text: 'private frontier', query: 'private query', input: { body: 'private input' } });
    expect(routed).toMatchObject({ level, event: output, where: 'hooks/forward-compaction.ts#record' });
    expect(routed.detail).toEqual({ party: 'main', error: 'diagnostic failure', ...('why' in (extra as object) ? { why: (extra as any).why } : {}), ...('decision' in (extra as object) ? { decision: (extra as any).decision } : {}) });
  });
  it('logs unexpected API shapes without serializing transcript bodies', () => {
    expect(future.pluginLogEvent?.({ event: 'decision-retention-failed', problem: 'transcript: unreadable ({"body":"private transcript"})' })).toMatchObject({ level: 'warning', event: 'decision-retention-failed', msg: 'transcript: unreadable (unexpected API shape)', detail: { problem: 'transcript: unreadable (unexpected API shape)' } });
  });
  it('files routine hook traffic at info, keeping errors and warnings at their levels', () => {
    const traffic = [{ event: 'nudge', party: 'main', tokens: 51_000, focus: 'private' }, { event: 'option-error', error: 'seating failed' }, { event: 'stored', party: 'main', chars: 40, line: 'stored 40 characters' }, { event: 'compact', party: 'main', decision: 'install', why: 'stored', line: 'main frontier landed' }];
    expect(traffic.flatMap((row) => future.pluginLogEvent?.(row) ?? []).map((row: any) => [row.level, row.event, row.msg])).toEqual([
      ['info', 'nudge', 'nudge'], ['error', 'option-error', 'seating failed'], ['info', 'stored', 'stored 40 characters'], ['info', 'compact', 'main frontier landed'],
    ]);
    expect(future.pluginLogEvent?.({ event: 'nudge', party: 'main', tokens: 51_000, focus: 'private' }).detail).toEqual({ party: 'main', tokens: 51_000 });
    expect(future.pluginLogEvent?.({ event: 'stored', party: 'main', chars: 40, files: 2, tokens: 9 }).detail).toEqual({ party: 'main', chars: 40, files: 2, tokens: 9 });
    expect(future.pluginLogEvent?.({ event: 'skips', party: 'main', count: 7 })).toMatchObject({ level: 'info', event: 'skips', msg: '7 more held compaction asks folded' });
    expect(future.pluginLogEvent?.({ event: 'nudge', party: 'main', level: 2, tokens: 9 }).detail).toEqual({ party: 'main', level: 2, tokens: 9 });
    expect(future.pluginLogEvent?.({ event: 'compact', party: 'main', trigger: 'auto', decision: 'skip', why: 'waiting', tokens: 9 }).detail).toEqual({ party: 'main', trigger: 'auto', decision: 'skip', why: 'waiting', tokens: 9 });
    expect(future.pluginLogEvent?.({ event: 'skips', party: 'main', count: 4, from: 'a', to: 'b', firstTokens: 1, lastTokens: 2, ts: 'b' }).detail).toEqual({ party: 'main', count: 4, from: 'a', to: 'b', firstTokens: 1, lastTokens: 2 });
  });
  it("files a sub-agent's known window at debug with its figures, and an unknown window as a warning that names why, the fallback it is measured against and the fix", () => {
    const row = { event: 'window', party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 1_000_000, source: 'models-api', ceiling: 800_000 };
    expect(future.pluginLogEvent?.(row)).toEqual({ level: 'debug', event: 'window', msg: 'window', where: 'hooks/forward-compaction.ts#record', detail: { party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-sonnet-5-5', maxContext: 1_000_000, source: 'models-api', ceiling: 800_000 } });
    const unknown = { ...row, model: 'claude-no-such-model-9', maxContext: 200_000, source: 'fallback', ceiling: 160_000, unknown: 'the Models API does not list this model (404 not_found_error)' };
    expect(future.pluginLogEvent?.(unknown)).toEqual({ level: 'warning', event: 'window-unknown', msg: "collector a1b2c3's context window is unknown: the Models API does not list this model (404 not_found_error); it is measured against the 200000-token fallback — fix: give the session an Anthropic credential the Models API takes, or pin the window with FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT", where: 'hooks/forward-compaction.ts#record', detail: { party: 'agent:a1', label: 'collector a1b2c3', model: 'claude-no-such-model-9', maxContext: 200_000, source: 'fallback', ceiling: 160_000, unknown: 'the Models API does not list this model (404 not_found_error)' } });
  });
  it.each([
    ['start', 'debug'], ['tool-registered', 'debug'], ['ignore', 'debug'], ['window', 'debug'], ['stored', 'info'], ['nudge', 'info'],
  ])('files the every-process %s row at %s', (event, level) => {
    expect(future.pluginLogEvent?.({ event, party: 'main' })?.level).toBe(level);
  });
  it('shows a standing unknown window once, its repeats at debug, and drops debug rows only once debug is off', () => {
    const warned = new Set<string>();
    const unknown = { level: 'warning', event: 'window-unknown', msg: 'm', where: 'w', detail: {} } as const;
    const debug = { level: 'debug', event: 'start', msg: 'm', where: 'w', detail: {} } as const;
    expect([log.levelShown(unknown, warned, false)?.level, log.levelShown(unknown, warned, false)?.level, log.levelShown(unknown, new Set(), false)?.level]).toEqual(['warning', 'debug', 'warning']);
    expect([log.levelShown(debug, warned, true), log.levelShown(debug, warned, false)?.level, log.levelShown(undefined, warned, false)]).toEqual([undefined, 'debug', undefined]);
  });
  it.each([
    ['$.session.compact: a turn is running (t2)', true], ['$.session.compact: a turn is in flight', true], ['Not enough messages to compact.', true], ['Request was aborted.', true],
    ['$.session.compact: no session is bound', false], ['ENOSPC: no space left on device', false], ['', false],
  ])('takes %j as a cause outside the plugin: %s', (error, outside) => {
    expect(log.outsideCause(error)).toBe(outside);
  });
  it('stamps a folded skips row with its streak\'s time and any other row with the writing time', () => {
    const stamp = (fields: object, now: number) => JSON.parse(levelRow({ plugin: 'p', version: '1.2.3', level: 'info', event: 'skips', msg: 'm', where: 'w', ...fields }, now)).ts;
    const late = Date.parse('2026-10-24T00:06:52.411Z');
    expect(stamp({}, late)).toBe('2026-10-24T00:06:52.411Z');
    expect(stamp({ ts: '2026-10-24T00:06:25.004Z' }, late)).toBe('2026-10-24T00:06:25.004Z');
    expect(stamp({ ts: 'not a time' }, late)).toBe('2026-10-24T00:06:52.411Z');
    expect((future.pluginLogEvent?.({ event: 'skips', party: 'main', count: 4, ts: '2026-10-24T00:06:25.004Z' }) as any).ts).toBe('2026-10-24T00:06:25.004Z');
    expect((future.pluginLogEvent?.({ event: 'nudge', party: 'main', ts: '2026-10-24T00:06:25.004Z' }) as any).ts).toBeUndefined();
  });

  it('takes `where` from the row, the function that raised it, and falls back to the writer', () => {
    expect(log.pluginLogEvent({ event: 'turn-end-rejected', where: 'turnEnds', error: 'busy' })).toMatchObject({ level: 'error', where: 'hooks/forward-compaction.ts#turnEnds' });
    expect(log.pluginLogEvent({ event: 'stored', party: 'main' })).toMatchObject({ level: 'info', where: 'hooks/forward-compaction.ts#record' });
  });
  it('maps no said row (say writes its own) and no plugin-log failure (it would recurse into the failing log)', () => {
    expect(future.pluginLogEvent?.({ event: 'said', line: 'x', shown: false })).toBeUndefined();
    expect(future.pluginLogEvent?.({ event: 'plugin-log-failed', error: 'EACCES', dropped: 1 })).toBeUndefined();
  });
});

describe('decision log', () => {
  it('reports at session end what the bound cut and every row the hold dropped, the cut branch included', () => {
    const at = { boundMs: 400, levelRows: 0, error: 'EACCES', path: '/logs/d.jsonl' };
    const cut = future.endReport?.({ ...at, timedOut: true, decisionRows: 7, held: 7, dropped: 3 });
    expect(cut?.cut).toBe('forward-compaction: the session-end bound (400 ms) ran out before the logs were written; 7 decision rows may be lost');
    expect(cut?.lost).toEqual({ line: 'forward-compaction: 3 decision rows were not written to /logs/d.jsonl (3 of them dropped past the 2000-row hold): EACCES', rows: 3, dropped: 3, error: 'EACCES' });
    expect(future.endReport?.({ ...at, timedOut: true, decisionRows: 0, held: 0, dropped: 0 })).toEqual({ cut: 'forward-compaction: the session-end bound (400 ms) ran out while the log writes were finishing; no row was in flight' });
    expect(future.endReport?.({ ...at, timedOut: false, decisionRows: 2, held: 2, dropped: 0 })?.lost?.rows).toBe(2);
    expect(future.endReport?.({ ...at, timedOut: false, decisionRows: 0, held: 0, dropped: 0 })).toEqual({});
  });

  const runSh = (argv: string[], stdin = '', env: NodeJS.ProcessEnv = process.env): Promise<{ code: number | null; stderr: string }> =>
    new Promise((resolve, reject) => {
      const child = spawn(argv[0]!, argv.slice(1), { env });
      let stderr = '';
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('close', (code) => resolve({ code, stderr }));
      // A child that exits before reading its stdin (the retention script reads none) closes the pipe: EPIPE is that race, any other error fails the test.
      child.stdin.on('error', (err: NodeJS.ErrnoException) => { if (err.code !== 'EPIPE') reject(err); });
      child.stdin.end(stdin);
    });
  const append = (path: string, lines: string[]) => appendWith(path, lines);
  const lines = (path: string): string[] => existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : [];
  const skip = (ts: string, tokens: number, agentId: string | null = null, trigger = 'auto') => ({ ts, event: 'compact', party: agentId ? `agent:${agentId}` : 'main', trigger, decision: 'skip', why: trigger === 'precompute' ? 'precompute' : 'waiting', tokens });

  it('writes the first skip of a streak, folds the rest, and closes the streak at the party\'s next decision or at a skip held for another reason', () => {
    const fold = future.SkipFold ? new future.SkipFold() : undefined;
    const out: any[] = [];
    const unfinished = (ts: string, tokens: number) => ({ ...skip(ts, tokens), why: 'unfinished' });
    for (let i = 0; i < 5; i++) out.push(...(fold?.add(skip(`t${i}`, 1000 + i)) ?? []));
    out.push(...(fold?.add(unfinished('u0', 2000)) ?? []), ...(fold?.add(unfinished('u1', 2001)) ?? []));
    out.push(...(fold?.add({ ts: 't5', event: 'said', line: 'x' }) ?? []));
    out.push(...(fold?.add({ ts: 't6', event: 'compact', party: 'main', trigger: 'auto', decision: 'install', why: 'stored', tokens: 125_000 }) ?? []));
    expect(out).toEqual([
      skip('t0', 1000),
      { ts: 't4', event: 'skips', party: 'main', trigger: 'auto', count: 4, from: 't1', to: 't4', firstTokens: 1001, lastTokens: 1004 },
      unfinished('u0', 2000),
      { ts: 't5', event: 'said', line: 'x' },
      { ts: 'u1', event: 'skips', party: 'main', trigger: 'auto', count: 1, from: 'u1', to: 'u1', firstTokens: 2001, lastTokens: 2001 },
      { ts: 't6', event: 'compact', party: 'main', trigger: 'auto', decision: 'install', why: 'stored', tokens: 125_000 },
    ]);
  });

  it('folds each party and trigger on its own, closes every 100 folded skips, and drains what is open at the end', () => {
    const fold = future.SkipFold ? new future.SkipFold() : undefined;
    const out: any[] = [];
    for (let i = 0; i < 102; i++) out.push(...(fold?.add(skip(`m${i}`, i)) ?? []));
    out.push(...(fold?.add(skip('a0', 7, 'agent-1')) ?? []), ...(fold?.add(skip('a1', 8, 'agent-1')) ?? []));
    out.push(...(fold?.add(skip('p0', 9, null, 'precompute')) ?? []));
    out.push(...(fold?.add({ ts: 'w', event: 'compact', party: 'main', trigger: 'precompute', decision: 'error', error: 'bad reading' }) ?? []));
    out.push(...(fold?.drain() ?? []));
    expect(out.map((row: any) => [row.event, row.ts, row.count ?? null, row.party])).toEqual([
      ['compact', 'm0', null, 'main'],
      ['skips', 'm100', 100, 'main'],
      ['compact', 'a0', null, 'agent:agent-1'],
      ['compact', 'p0', null, 'main'],
      ['skips', 'm101', 1, 'main'],
      ['compact', 'w', null, 'main'],
      ['skips', 'a1', 1, 'agent:agent-1'],
    ]);
    expect(fold?.drain()).toEqual([]);
  });

  const appendWith = (path: string, lines: string[], opts: { cap?: number; over?: boolean; torn?: boolean; id?: string; env?: NodeJS.ProcessEnv } = {}) =>
    runSh(future.decisionAppendArgv?.(path, { epoch: Math.floor(Date.now() / 1000), id: opts.id ?? 'b1', over: opts.over ?? false, torn: opts.torn ?? false }, ...(opts.cap === undefined ? [] : [opts.cap])) ?? ['/bin/sh', '-c', 'exit 9'], lines.map((line) => `${line}\n`).join(''), opts.env);
  const deadPid = (): number => { const dead = 999_999; expect(() => process.kill(dead, 0)).toThrow(); return dead; };

  it('appends the rows on stdin to a private file and keeps the rows already there', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'decision-log-'));
    const path = join(parent, 'logs', 'decisions.s1.jsonl');
    try {
      expect((await append(path, ['{"a":1}', '{"a":2}'])).code).toBe(0);
      expect((await append(path, ['{"a":3}'])).code).toBe(0);
      expect(lines(path)).toEqual(['{"a":1}', '{"a":2}', '{"a":3}']);
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(statSync(join(parent, 'logs')).mode & 0o777).toBe(0o700);
      expect(existsSync(`${path}.lock`)).toBe(false);
      // An append killed mid-row left a torn last line: the retried rows start on a line of their own.
      appendFileSync(path, '{"torn":');
      expect((await appendWith(path, ['{"a":4}'], { torn: true })).code).toBe(0);
      expect(lines(path).slice(-2)).toEqual(['{"torn":', '{"a":4}']);
    } finally { rmSync(parent, { recursive: true, force: true }); }
  });

  it('an uncontended append execs only mv, its release: every other step is a builtin or a fork', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'decision-log-'));
    const path = join(parent, 'decisions.s1.jsonl');
    try {
      writeFileSync(path, '{"a":0}\n');
      const argv = future.decisionAppendArgv?.(path, { epoch: Math.floor(Date.now() / 1000), id: 'b1', over: false, torn: false }) ?? ['/bin/sh', '-c', 'exit 9'];
      const out = await runSh(['/bin/sh', '-x', ...argv.slice(1)], '{"a":1}\n{"a":2}\n');
      expect(out.code, out.stderr).toBe(0);
      const words = [...new Set(out.stderr.split('\n').filter((line) => line.startsWith('+')).map((line) => line.replace(/^\++\s*/, '').split(/\s+/)[0]!).filter((word) => word !== '' && !word.includes('=')))];
      expect(words.length).toBeGreaterThan(5);
      const execs: string[] = [];
      for (const word of words) if (/ is \//.test((await promisify(execFile)('/bin/sh', ['-c', 'command -V "$1" 2>&1 || :', 'sh', word])).stdout)) execs.push(word);
      expect(execs, out.stderr).toEqual(['mv']);
      expect(lines(path)).toEqual(['{"a":0}', '{"a":1}', '{"a":2}']);
      expect(existsSync(`${path}.lock`)).toBe(false);
      expect(readFileSync(`${path}.lock.released`, 'utf8').replace(/^[0-9]+ /, '')).toMatch(/^[0-9]+ b1 done\n$/);
    } finally { rmSync(parent, { recursive: true, force: true }); }
  });

  it('a run whose release exec never ran leaves its token done, which the hook reads as written, and the next writer keeps aside when it breaks it', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'decision-log-'));
    const stalled = mkdtempSync(join(tmpdir(), 'decision-log-rm-'));
    const path = join(parent, 'decisions.s1.jsonl');
    try {
      writeFileSync(join(stalled, 'mv'), '#!/bin/sh\nexit 0\n'); chmodSync(join(stalled, 'mv'), 0o755);
      const epoch = Math.floor(Date.now() / 1000);
      const out = await runSh(future.decisionAppendArgv?.(path, { epoch, id: 'k1', over: false, torn: false }) ?? ['/bin/sh', '-c', 'exit 9'], '{"a":1}\n', { ...process.env, PATH: `${stalled}:${process.env.PATH}` });
      expect(out.code, out.stderr).toBe(0);
      const text = readFileSync(`${path}.lock`, 'utf8');
      expect(text.replace(/^[0-9]+ /, '')).toBe(`${epoch} k1 done\n`);
      expect(future.decisionBatchDone?.([text, ''], { epoch, id: 'k1' })).toBe(true);
      expect(future.decisionBatchDone?.(['', text], { epoch, id: 'k1' })).toBe(true); // the copy a writer breaking it kept
      expect(future.decisionBatchDone?.([text, ''], { epoch, id: 'k2' })).toBe(false);
      expect(future.decisionBatchDone?.([text.replace(' done', ''), ''], { epoch, id: 'k1' })).toBe(false);
      expect(lines(path)).toEqual(['{"a":1}']);
      // The next writer breaks the dead holder's done lock, keeping it aside as that batch's proof, and appends.
      const next = await runSh(future.decisionAppendArgv?.(path, { epoch, id: 'k2', over: false, torn: false }) ?? ['/bin/sh', '-c', 'exit 9'], '{"a":2}\n');
      expect(next.code, next.stderr).toBe(0);
      expect(readFileSync(`${path}.lock.done`, 'utf8')).toBe(text);
      expect(readFileSync(`${path}.lock.released`, 'utf8').replace(/^[0-9]+ /, '')).toBe(`${epoch} k2 done\n`);
      expect(lines(path)).toEqual(['{"a":1}', '{"a":2}']);
    } finally { rmSync(parent, { recursive: true, force: true }); rmSync(stalled, { recursive: true, force: true }); }
  });

  it('loses no row when four writers append at once across a rotation', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'decision-log-'));
    const path = join(parent, 'decisions.s1.jsonl');
    try {
      const writers = [0, 1, 2, 3].map(async (w) => {
        for (let i = 0; i < 25; i++) {
          const out = await appendWith(path, [0, 1, 2, 3].map((k) => JSON.stringify({ w, i, k, pad: 'x'.repeat(40) })), { cap: 4096, over: true, id: `w${w}i${i}` });
          expect(out.code, out.stderr).toBe(0);
        }
      });
      await Promise.all(writers);
      const all = [...lines(`${path}.1`), ...lines(path)].map((line) => JSON.parse(line));
      expect(statSync(`${path}.1`).size).toBeGreaterThan(4096);
      expect(lines(path).length).toBeGreaterThan(0);
      // .1 keeps only the last rotated part: every row of the current file and .1 parses, and nothing is cut.
      expect(all.every((row) => typeof row.w === 'number' && row.pad.length === 40)).toBe(true);
      // A done copy one writer kept on reading another's done lock just as its pid went is a proof slot by design: it may stand.
      expect(readdirSync(parent).filter((name) => name.includes('.lock') && !name.endsWith('.lock.done'))).toEqual(['decisions.s1.jsonl.lock.released']);
    } finally { rmSync(parent, { recursive: true, force: true }); }
    // Real processes contending for one lock: about 2 s on an idle machine, past vitest's 5 s default on a loaded one.
  }, 30_000);

  it.each([
    ['over the cap, said so', true, 100, 20, 1],
    ['over the cap, not said so: no measure', false, 100, 0, 21],
    ['said so, under the cap', true, 10_000, 0, 21],
  ])('moves a file aside only when %s', async (_name, over, cap, rotated, current) => {
    const parent = mkdtempSync(join(tmpdir(), 'decision-log-'));
    const path = join(parent, 'decisions.s1.jsonl');
    try {
      writeFileSync(path, `${'{"old":1}\n'.repeat(20)}`);
      expect((await appendWith(path, ['{"new":1}'], { cap, over })).code).toBe(0);
      expect(lines(`${path}.1`)).toHaveLength(rotated);
      expect(lines(path)).toHaveLength(current);
    } finally { rmSync(parent, { recursive: true, force: true }); }
  });

  it('waits on a lock its live holder keeps and appends once it is released', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'decision-log-'));
    const path = join(parent, 'decisions.s1.jsonl');
    try {
      writeFileSync(`${path}.lock`, `${process.pid} ${Math.floor(Date.now() / 1000)} held\n`);
      const pending = append(path, ['{"a":1}']);
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(lines(path)).toEqual([]);
      rmSync(`${path}.lock`, { force: true });
      expect((await pending).code).toBe(0);
      expect(lines(path)).toEqual(['{"a":1}']);
    } finally { rmSync(parent, { recursive: true, force: true }); }
  });

  it.each([
    ['a v2 lock whose holder is gone', (lock: string, dead: number) => writeFileSync(lock, `${dead} ${Math.floor(Date.now() / 1000)} old\n`)],
    ['a v1 directory lock whose holder is gone', (lock: string, dead: number) => { mkdirSync(lock); writeFileSync(join(lock, 'pid'), `${dead}\n`); }],
    ['a lock a claimer died in before its token', (lock: string) => writeFileSync(lock, '')],
  ])('breaks %s', async (_name, make) => {
    const parent = mkdtempSync(join(tmpdir(), 'decision-log-'));
    const path = join(parent, 'decisions.s1.jsonl');
    try {
      make(`${path}.lock`, deadPid());
      const out = await append(path, ['{"a":1}']);
      expect(out.code, out.stderr).toBe(0);
      expect(lines(path)).toEqual(['{"a":1}']);
      expect(readdirSync(parent).filter((name) => name.includes('.lock'))).toEqual(['decisions.s1.jsonl.lock.released']);
    } finally { rmSync(parent, { recursive: true, force: true }); }
  }, 30_000);

  describe('retention', () => {
    const uuid = (n: number) => `0000000${n % 10}-aaaa-4bbb-8ccc-${String(n).padStart(12, '0')}`;
    const age = (path: string, days: number) => { const t = (Date.now() - days * 86_400_000) / 1000; utimesSync(path, t, t); };
    const retain = (logFile: string, self: string, policy?: { days: number; keep: number }) => runSh(future.retentionArgv?.(logFile, self, ...(policy ? [policy] : [])) ?? ['/bin/sh', '-c', 'exit 9']);

    it('passes the 14-day, 200-file policy by default', () => {
      expect(future.retentionArgv?.('/d/decisions.jsonl', `/d/decisions.${uuid(1)}.jsonl`)?.slice(3)).toEqual(['decision-retention', '/d', 'decisions.', '.jsonl', '14', '200', `decisions.${uuid(1)}.jsonl`]);
      expect(future.retentionArgv?.('/d/logs/.jsonl', `/d/logs/${uuid(1)}.jsonl`)?.slice(4, 7)).toEqual(['/d/logs', '', '.jsonl']);
      expect(future.retentionArgv?.('/d/decisions', `/d/decisions.${uuid(1)}`)?.slice(4, 7)).toEqual(['/d', 'decisions.', '']);
    });

    it('deletes this log\'s session files past the age and past the newest count, never the session\'s own or another file', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'decision-retention-'));
      const file = (name: string, days: number, row = '{"ts":"2026-10-01T00:00:00.000Z","event":"start"}') => { writeFileSync(join(dir, name), `${row}\n`); age(join(dir, name), days); return name; };
      try {
        const self = file(`decisions.${uuid(0)}.jsonl`, 30);
        const old = file(`decisions.${uuid(1)}.jsonl`, 20); const oldRotated = file(`${old}.1`, 20);
        const orphan = file(`decisions.${uuid(2)}.jsonl.1`, 20);
        const fresh = [3, 4, 5, 6].map((n) => file(`decisions.${uuid(n)}.jsonl`, n - 2));
        const freshRotated = file(`${fresh[3]}.1`, 4);
        const foreign = [file('decisions.notes.jsonl', 40), file('other.jsonl', 40), file(`audit.${uuid(7)}.jsonl`, 40), file(`decisions.${uuid(8)}.jsonl`, 40, '{"type":"user","sessionId":"x"}')];
        const out = await retain(join(dir, 'decisions.jsonl'), join(dir, self), { days: 14, keep: 3 });
        expect(out.code, out.stderr).toBe(0);
        const left = readdirSync(dir).sort();
        expect(left).toEqual([self, fresh[0], fresh[1], ...foreign].sort());
        for (const gone of [old, oldRotated, orphan, fresh[2], fresh[3], freshRotated]) expect(left).not.toContain(gone);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('deletes a session file just past the age and keeps one just short of it', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'decision-retention-'));
      const file = (name: string, days: number) => { writeFileSync(join(dir, name), '{"ts":"2026-10-01T00:00:00.000Z","event":"start"}\n'); age(join(dir, name), days); return name; };
      try {
        const self = file(`decisions.${uuid(0)}.jsonl`, 0);
        const short = file(`decisions.${uuid(1)}.jsonl`, 14 - 1 / 24);
        file(`decisions.${uuid(2)}.jsonl`, 14 + 1 / 24);
        const out = await retain(join(dir, 'decisions.jsonl'), join(dir, self), { days: 14, keep: 200 });
        expect(out.code, out.stderr).toBe(0);
        expect(readdirSync(dir).sort()).toEqual([self, short].sort());
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('prunes 260 session files to the 200-file cap with one find, not one process per file', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'decision-retention-'));
      const bin = mkdtempSync(join(tmpdir(), 'decision-retention-bin-'));
      const counter = join(bin, 'finds');
      const realFind = ['/usr/bin/find', '/bin/find'].find((path) => existsSync(path))!;
      writeFileSync(join(bin, 'find'), `#!/bin/sh\necho x >> '${counter}'\nexec '${realFind}' "$@"\n`);
      chmodSync(join(bin, 'find'), 0o755);
      try {
        const names = Array.from({ length: 260 }, (_, n) => `decisions.${uuid(n + 1)}.jsonl`);
        names.forEach((name, n) => { writeFileSync(join(dir, name), '{"ts":"2026-10-01T00:00:00.000Z","event":"start"}\n'); age(join(dir, name), n / 1000); });
        const self = names[259]!;
        const started = Date.now();
        const out = await runSh(future.retentionArgv?.(join(dir, 'decisions.jsonl'), join(dir, self)) ?? ['/bin/sh', '-c', 'exit 9'], '', { ...process.env, PATH: `${bin}:${process.env.PATH}` });
        const ms = Date.now() - started;
        expect(out.code, out.stderr).toBe(0);
        const left = readdirSync(dir);
        expect(left).toHaveLength(200);
        expect(left).toContain(self);
        expect(left).toEqual(expect.arrayContaining(names.slice(0, 199)));
        expect(existsSync(counter) ? readFileSync(counter, 'utf8').split('\n').filter(Boolean).length : 0).toBeLessThanOrEqual(1);
        expect(ms).toBeLessThan(5_000);
      } finally { rmSync(dir, { recursive: true, force: true }); rmSync(bin, { recursive: true, force: true }); }
    });

    it('goes on with the names find printed when an entry vanishes mid-listing', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'decision-retention-'));
      const bin = mkdtempSync(join(tmpdir(), 'decision-retention-bin-'));
      const realFind = ['/usr/bin/find', '/bin/find'].find((path) => existsSync(path))!;
      // find exits 1 when an entry another session removes goes missing under it, after printing the rest.
      writeFileSync(join(bin, 'find'), `#!/bin/sh\n'${realFind}' "$@"\nexit 1\n`);
      chmodSync(join(bin, 'find'), 0o755);
      try {
        const old = `decisions.${uuid(1)}.jsonl`;
        const self = `decisions.${uuid(2)}.jsonl`;
        for (const name of [old, self]) writeFileSync(join(dir, name), '{"ts":"2026-10-01T00:00:00.000Z","event":"start"}\n');
        age(join(dir, old), 30);
        const out = await runSh(future.retentionArgv?.(join(dir, 'decisions.jsonl'), join(dir, self)) ?? ['/bin/sh', '-c', 'exit 9'], '', { ...process.env, PATH: `${bin}:${process.env.PATH}` });
        expect(out.code, out.stderr).toBe(0);
        expect(readdirSync(dir)).toEqual([self]);
      } finally { rmSync(dir, { recursive: true, force: true }); rmSync(bin, { recursive: true, force: true }); }
    });

    it('ages a symlinked session file by the link\'s own time, as it deletes the link and never its target', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'decision-retention-'));
      const elsewhere = mkdtempSync(join(tmpdir(), 'decision-retention-target-'));
      try {
        const target = join(elsewhere, 'kept.jsonl');
        writeFileSync(target, '{"ts":"2026-10-01T00:00:00.000Z","event":"start"}\n');
        const link = `decisions.${uuid(1)}.jsonl`;
        const self = `decisions.${uuid(2)}.jsonl`;
        symlinkSync(target, join(dir, link));
        writeFileSync(join(dir, self), '{"ts":"2026-10-01T00:00:00.000Z","event":"start"}\n');
        const t = (Date.now() - 30 * 86_400_000) / 1000;
        lutimesSync(join(dir, link), t, t);
        const out = await retain(join(dir, 'decisions.jsonl'), join(dir, self));
        expect(out.code, out.stderr).toBe(0);
        expect(readdirSync(dir)).toEqual([self]);
        expect(existsSync(target)).toBe(true);
      } finally { rmSync(dir, { recursive: true, force: true }); rmSync(elsewhere, { recursive: true, force: true }); }
    });

    it.each([
      ['an empty lock 130 s old goes', '', 130, false],
      ['an empty lock 50 s old stays', '', 50, true],
      ['a lock of a bare pid 130 s old goes', 'PID\n', 130, false],
      ['a lock of a bare pid 50 s old stays', 'PID\n', 50, true],
      ['a v1 directory lock with no pid 130 s old goes', null, 130, false],
      ['a v1 directory lock with no pid 50 s old stays', null, 50, true],
    ])("another session's token-less lock: %s", async (_name, text, seconds, kept) => {
      const dir = mkdtempSync(join(tmpdir(), 'decision-retention-'));
      try {
        const self = `decisions.${uuid(0)}.jsonl`;
        writeFileSync(join(dir, self), '{"ts":"2026-10-01T00:00:00.000Z","event":"start"}\n');
        // The session's own lock is never the retention's, however old.
        writeFileSync(join(dir, `${self}.lock`), ''); age(join(dir, `${self}.lock`), 1);
        const lock = join(dir, `decisions.${uuid(1)}.jsonl.lock`);
        if (text === null) mkdirSync(lock); else writeFileSync(lock, text.replace('PID', String(process.pid)));
        const t = Date.now() / 1000 - seconds; utimesSync(lock, t, t);
        const out = await retain(join(dir, 'decisions.jsonl'), join(dir, self));
        expect(out.code, out.stderr).toBe(0);
        expect(readdirSync(dir).sort()).toEqual([self, `${self}.lock`, ...(kept ? [`decisions.${uuid(1)}.jsonl.lock`] : [])].sort());
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it("sweeps the locks other sessions' dead writers left, and keeps a live holder's and the session's own", async () => {
      const dir = mkdtempSync(join(tmpdir(), 'decision-retention-'));
      const dead = 999_999;
      expect(() => process.kill(dead, 0)).toThrow();
      const now = Math.floor(Date.now() / 1000);
      try {
        const self = `decisions.${uuid(0)}.jsonl`;
        writeFileSync(join(dir, self), '{"ts":"2026-10-01T00:00:00.000Z","event":"start"}\n');
        writeFileSync(join(dir, `${self}.lock`), `${dead} ${now} own\n`);
        writeFileSync(join(dir, `decisions.${uuid(1)}.jsonl.lock.dead.${dead}`), `${dead} ${now} b\n`);
        writeFileSync(join(dir, `decisions.${uuid(2)}.jsonl.lock.${dead}`), '');
        writeFileSync(join(dir, `decisions.${uuid(3)}.jsonl.lock`), `${dead} ${now} c done\n`);
        mkdirSync(join(dir, `decisions.${uuid(4)}.jsonl.lock`)); writeFileSync(join(dir, `decisions.${uuid(4)}.jsonl.lock`, 'pid'), `${dead} ${now}\n`);
        writeFileSync(join(dir, `decisions.${uuid(5)}.jsonl.lock`), `${process.pid} ${now} live\n`);
        writeFileSync(join(dir, `decisions.${uuid(6)}.jsonl.lock.dead.${process.pid}`), '');
        writeFileSync(join(dir, `other.${uuid(7)}.jsonl.lock.dead.${dead}`), '');
        writeFileSync(join(dir, `decisions.${uuid(8)}.jsonl.lock.done`), `${dead} ${now} d done\n`);
        writeFileSync(join(dir, `decisions.${uuid(9)}.jsonl.lock.done`), `${process.pid} ${now} e done\n`);
        writeFileSync(join(dir, `decisions.${uuid(8)}.jsonl.lock.released`), `${dead} ${now} f done\n`);
        // A done copy or a released lock is the proof a killed writer's JS side reads next: a dead holder's goes once over a minute old.
        for (const name of [`decisions.${uuid(8)}.jsonl.lock.done`, `decisions.${uuid(8)}.jsonl.lock.released`]) utimesSync(join(dir, name), now - 180, now - 180);
        writeFileSync(join(dir, `decisions.${uuid(1)}.jsonl.lock.released`), `${dead} ${now} g done\n`);
        const out = await retain(join(dir, 'decisions.jsonl'), join(dir, self));
        expect(out.code, out.stderr).toBe(0);
        expect(readdirSync(dir).sort()).toEqual([self, `${self}.lock`, `decisions.${uuid(5)}.jsonl.lock`, `decisions.${uuid(6)}.jsonl.lock.dead.${process.pid}`, `other.${uuid(7)}.jsonl.lock.dead.${dead}`, `decisions.${uuid(9)}.jsonl.lock.done`, `decisions.${uuid(1)}.jsonl.lock.released`].sort());
      } finally { rmSync(dir, { recursive: true, force: true }); }
    });

    it('passes over a log directory that does not exist', async () => {
      const out = await retain('/nonexistent-sac/decisions.jsonl', `/nonexistent-sac/decisions.${uuid(0)}.jsonl`);
      expect(out.code, out.stderr).toBe(0);
    });
  });
});

describe('runCwd', () => {
  it('runs a script of absolute paths from /, and one with a relative path from the session directory', () => {
    expect(runCwd('/logs/decisions.s.jsonl')).toEqual({ cwd: '/' });
    expect(runCwd('/logs/decisions/.jsonl', '/logs/decisions/s.jsonl')).toEqual({ cwd: '/' });
    expect(runCwd('logs/x.jsonl')).toEqual({});
    expect(runCwd('')).toEqual({});
    expect(runCwd()).toEqual({});
  });
});

describe('hookRow: the debug row of a hook entry', () => {
  it('names the hook, the party, and the trigger, model and tool the event carries', () => {
    expect(log.hookRow('session.compact', { agentId: 'a1', trigger: 'auto', messages: [] })).toEqual({ hook: 'session.compact', party: 'agent:a1', trigger: 'auto', model: null, tool: null });
    expect(log.hookRow('turn.step', { model: 'claude-haiku-4-5' })).toEqual({ hook: 'turn.step', party: 'main', trigger: null, model: 'claude-haiku-4-5', tool: null });
    expect(log.hookRow('tool.call', { tool: 'Read', agentId: '' })).toEqual({ hook: 'tool.call', party: 'main', trigger: null, model: null, tool: 'Read' });
    expect(log.hookRow('session.end', undefined)).toEqual({ hook: 'session.end', party: 'main', trigger: null, model: null, tool: null });
  });
});
