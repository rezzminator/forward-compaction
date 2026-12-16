import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { renameArgv } from '../plugins/handoff-compaction/src/rename.ts';

const put = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const run = (argv: string[]) => spawnSync(argv[0]!, argv.slice(1), { cwd: '/', encoding: 'utf8' });

describe('the rename from forward-compaction moves its folders into this plugin\'s at session start', () => {
  it('names the state folder, and the plugin log folder only when PLUGIN_LOG_DIR puts it outside', () => {
    expect(renameArgv('/h/', undefined, 'handoff-compaction').slice(3)).toEqual(['rename', '/h/.local/state/forward-compaction', '/h/.local/state/handoff-compaction']);
    expect(renameArgv('/h', '/logs/', 'handoff-compaction').slice(3)).toEqual(['rename', '/h/.local/state/forward-compaction', '/h/.local/state/handoff-compaction', '/logs/forward-compaction', '/logs/handoff-compaction']);
  });

  it('renames a folder the new name lacks, and merges into one it holds: missing entries move, logs join old then new, the newer file stays', () => {
    const home = mkdtempSync(join(tmpdir(), 'hc-rename-'));
    const state = (plugin: string, rel: string) => join(home, '.local/state', plugin, rel), logs = join(home, 'logs');
    try {
      put(state('forward-compaction', 'app/s1/next.md'), 'old frontier');
      put(state('forward-compaction', 'app/s2/next.md'), 'old only');
      put(state('forward-compaction', 'install-id'), 'old id');
      put(state('forward-compaction', '.hidden'), 'dot');
      put(state('handoff-compaction', 'app/s1/next.md'), 'new frontier');
      put(state('handoff-compaction', 'install-id'), 'new id');
      put(join(logs, 'forward-compaction', '2026-12-01.jsonl'), '{"old":1}\n');
      put(join(logs, 'handoff-compaction', '2026-12-01.jsonl'), '{"new":1}\n');
      put(state('forward-compaction', 'facts/0001.jsonl'), 'a\nb\nc\n');
      put(state('handoff-compaction', 'facts/0001.jsonl'), 'a\nb\nc\nd\n');
      put(state('forward-compaction', 'facts/0002.jsonl'), 'a\nb');
      put(state('handoff-compaction', 'facts/0002.jsonl'), 'b\nc\nb\n');
      const out = run(renameArgv(home, logs, 'handoff-compaction'));
      expect([out.status, out.stdout, out.stderr]).toEqual([0, `${state('forward-compaction', '')}\n${join(logs, 'forward-compaction')}\n`.replace(/\/\n/g, '\n'), '']);
      expect([existsSync(state('forward-compaction', '')), existsSync(join(logs, 'forward-compaction'))]).toEqual([false, false]);
      const read = (rel: string): string => readFileSync(state('handoff-compaction', rel), 'utf8');
      expect([read('app/s1/next.md'), read('app/s2/next.md'), read('install-id'), read('.hidden')]).toEqual(['new frontier', 'old only', 'new id', 'dot']);
      expect([read('facts/0001.jsonl'), read('facts/0002.jsonl')]).toEqual(['a\nb\nc\nd\n', 'a\nb\nc\n']);
      expect(readFileSync(join(logs, 'handoff-compaction', '2026-12-01.jsonl'), 'utf8')).toBe('{"old":1}\n{"new":1}\n');
      expect(run(renameArgv(home, logs, 'handoff-compaction'))).toMatchObject({ status: 0, stdout: '', stderr: '' });
      rmSync(state('handoff-compaction', ''), { recursive: true });
      put(state('forward-compaction', 'app/s3/next.md'), 'moved whole');
      expect(run(renameArgv(home, undefined, 'handoff-compaction'))).toMatchObject({ status: 0, stdout: `${state('forward-compaction', '').replace(/\/$/, '')}\n` });
      expect(readFileSync(state('handoff-compaction', 'app/s3/next.md'), 'utf8')).toBe('moved whole');
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  it('keeps an old folder it cannot move, or a link in its place, names it on stderr and exits 1', () => {
    const home = mkdtempSync(join(tmpdir(), 'hc-rename-'));
    const old = join(home, '.local/state/forward-compaction');
    try {
      put(join(old, 'app/s1/next.md'), 'x');
      mkdirSync(join(home, '.local/state/handoff-compaction'));
      chmodSync(join(home, '.local/state/handoff-compaction'), 0o500);
      const out = run(renameArgv(home, undefined, 'handoff-compaction'));
      expect([out.status, out.stdout, out.stderr.split('\n').at(-2)]).toEqual([1, '', `could not move ${old} into ${home}/.local/state/handoff-compaction`]);
      expect(readFileSync(join(old, 'app/s1/next.md'), 'utf8')).toBe('x');
      chmodSync(join(home, '.local/state/handoff-compaction'), 0o700);
      rmSync(old, { recursive: true });
      symlinkSync(join(home, 'elsewhere'), old);
      const linked = run(renameArgv(home, undefined, 'handoff-compaction'));
      expect([linked.status, linked.stdout, linked.stderr]).toEqual([1, '', `could not move ${old} into ${home}/.local/state/handoff-compaction\n`]);
    } finally { chmodSync(join(home, '.local/state/handoff-compaction'), 0o700); rmSync(home, { recursive: true, force: true }); }
  });
});
