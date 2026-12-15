import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SHIM = join(import.meta.dirname, '../plugins/forward-compaction/hooks/migrate.sh');
const listed = (...installs: [string, string][]): string => JSON.stringify(installs.map(([id, scope]) => ({ id, version: '1.0.0', scope, enabled: true })), null, 2);

/** Runs the shim with a fake `claude` first on PATH: each call is logged; `list` is its plugin list, and a verb in `fails` exits 1 with a line on stderr carrying an ESC and a CR, which the message drops. */
function runShim(list: string | null, fails: string[] = []): { message: string; calls: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'hc-shim-'));
  try {
    writeFileSync(join(dir, 'list.json'), list ?? '');
    writeFileSync(join(dir, 'claude'), `#!/bin/sh
echo "$*" >> "${dir}/calls"
case "$2" in
  list) ${list === null ? 'echo "config unreadable" >&2; exit 1' : `cat "${dir}/list.json"`} ;;
  ${fails.length ? fails.join('|') : 'never'}) printf '\\033Error: %s refused\\r\\n' "$2" >&2; exit 1 ;;
esac
`);
    chmodSync(join(dir, 'claude'), 0o755);
    const out = spawnSync('/bin/sh', [SHIM], { encoding: 'utf8', env: { PATH: `${dir}:/usr/bin:/bin` } });
    expect([out.status, out.stderr]).toEqual([0, '']);
    return { message: JSON.parse(out.stdout).systemMessage, calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('the forward-compaction shim moves a marketplace user to handoff-compaction at session start', () => {
  it('installs handoff-compaction at each scope the shim holds, then uninstalls the shim there, and says to reload', () => {
    expect(runShim(listed(['forward-compaction@professor', 'user'], ['forward-compaction@professor', 'project'], ['flights@professor', 'local']))).toEqual({
      message: 'forward-compaction is now handoff-compaction: handoff-compaction@professor is installed at scope user and forward-compaction@professor removed. handoff-compaction@professor is installed at scope project and forward-compaction@professor removed. Run /reload-plugins to load it; rename any FORWARD_COMPACTION_* variable to HANDOFF_COMPACTION_*.',
      calls: ['plugin list --json', 'plugin install handoff-compaction@professor --scope user', 'plugin uninstall forward-compaction@professor --scope user', 'plugin install handoff-compaction@professor --scope project', 'plugin uninstall forward-compaction@professor --scope project'],
    });
  });

  it('only uninstalls itself where handoff-compaction is already installed', () => {
    expect(runShim(listed(['handoff-compaction@professor', 'user'], ['forward-compaction@professor', 'user'])).calls).toEqual(['plugin list --json', 'plugin uninstall forward-compaction@professor --scope user']);
    const compact = JSON.stringify([{ id: 'forward-compaction@professor', scope: 'project' }]);
    expect(runShim(compact).calls).toEqual(['plugin list --json', 'plugin install handoff-compaction@professor --scope project', 'plugin uninstall forward-compaction@professor --scope project']);
    const oneLine = JSON.stringify([{ id: 'forward-compaction@professor', scope: 'project' }, { id: 'flights@professor', scope: 'local' }, { id: 'forward-compaction@professor', scope: 'user' }]);
    expect(runShim(oneLine).calls).toEqual(['plugin list --json', 'plugin install handoff-compaction@professor --scope project', 'plugin uninstall forward-compaction@professor --scope project', 'plugin install handoff-compaction@professor --scope user', 'plugin uninstall forward-compaction@professor --scope user']);
  });

  it('keeps itself and gives the commands to run by hand when a step fails', () => {
    expect(runShim(listed(['forward-compaction@professor', 'local']), ['install'])).toEqual({
      message: 'forward-compaction is now handoff-compaction. installing handoff-compaction@professor at scope local failed (Error: install refused); run by hand: claude plugin install handoff-compaction@professor --scope local; claude plugin uninstall forward-compaction@professor --scope local. Then run /reload-plugins.',
      calls: ['plugin list --json', 'plugin install handoff-compaction@professor --scope local'],
    });
    expect(runShim(listed(['forward-compaction@professor', 'user']), ['uninstall']).message).toBe('forward-compaction is now handoff-compaction. handoff-compaction@professor is installed at scope user, but removing forward-compaction@professor failed (Error: uninstall refused); run by hand: claude plugin uninstall forward-compaction@professor --scope user. Then run /reload-plugins.');
    expect(runShim(null)).toEqual({
      message: 'forward-compaction is now handoff-compaction, but listing the installed plugins failed (config unreadable). Run by hand: claude plugin install handoff-compaction@professor --scope user; claude plugin uninstall forward-compaction@professor --scope user, then /reload-plugins.',
      calls: ['plugin list --json'],
    });
  });
});
