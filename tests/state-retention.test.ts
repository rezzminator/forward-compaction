import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stateRetentionArgv } from '../plugins/handoff-compaction/src/state-retention.ts';

describe('state retention: session folders unchanged for 30 days go at session start', () => {
  it('removes only the old folders of other sessions, keeping the own, the recent, the log folder and a symlinked one', () => {
    const home = mkdtempSync(join(tmpdir(), 'fc-state-retention-'));
    const root = join(home, '.local/state/handoff-compaction');
    const day = 86_400_000, now = Date.now();
    const folder = (rel: string, ageDays: number, files: Record<string, number> = { 'next.md': ageDays }): void => {
      mkdirSync(join(root, rel), { recursive: true });
      for (const [name, age] of Object.entries(files)) { mkdirSync(join(root, rel, name, '..'), { recursive: true }); writeFileSync(join(root, rel, name), 'x'); utimesSync(join(root, rel, name), (now - age * day) / 1000, (now - age * day) / 1000); }
      utimesSync(join(root, rel), (now - ageDays * day) / 1000, (now - ageDays * day) / 1000);
    };
    try {
      folder('app/old-session', 31);
      folder('app/edge-session', 29);
      folder('app/own-session', 60);
      folder('app/nested-recent', 40, { 'next.md': 40, 'agents/a1/next.md': 1 });
      folder('logs/decisions', 60, { 'x.jsonl': 60 });
      folder('other/old-too', 31);
      const outside = mkdtempSync(join(tmpdir(), 'fc-state-outside-'));
      mkdirSync(join(outside, 'old-linked')); utimesSync(join(outside, 'old-linked'), (now - 60 * day) / 1000, (now - 60 * day) / 1000);
      symlinkSync(outside, join(root, 'linked'));
      symlinkSync(join(outside, 'old-linked'), join(root, 'app/linked-session'));
      writeFileSync(join(root, 'install-id'), 'id');
      const argv = stateRetentionArgv(`${home}/`, 'own-session');
      expect(argv.slice(3)).toEqual(['state-retention', root, 'own-session', '43200']);
      const out = spawnSync(argv[0]!, argv.slice(1), { cwd: '/', encoding: 'utf8' });
      expect([out.status, out.stderr]).toEqual([0, '']);
      expect(readdirSync(join(root, 'app')).sort()).toEqual(['edge-session', 'linked-session', 'nested-recent', 'own-session']);
      expect(readdirSync(root).sort()).toEqual(['app', 'install-id', 'linked', 'logs', 'other']);
      expect(readdirSync(join(root, 'other'))).toEqual([]);
      expect(readdirSync(join(root, 'logs'))).toEqual(['decisions']);
      expect(lstatSync(join(outside, 'old-linked')).isDirectory()).toBe(true);
      rmSync(outside, { recursive: true, force: true });
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  it('exits 0 with no state folder yet', () => {
    const argv = stateRetentionArgv('/nonexistent-fc-home', 's1');
    expect(spawnSync(argv[0]!, argv.slice(1), { cwd: '/', encoding: 'utf8' }).status).toBe(0);
  });
});
