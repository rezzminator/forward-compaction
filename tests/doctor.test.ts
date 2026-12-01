import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe as suite, expect, it } from 'vitest';

// libexec/doctor run by the real /bin/sh against fixture log folders; every line is held to the contract grammar.
const PLUGIN_ROOT = resolve(__dirname, '../plugins/forward-compaction');
const DOCTOR = join(PLUGIN_ROOT, 'libexec/doctor');
const SINCE = '2026-11-30T12:00:00Z';
const GRAMMAR = /^(ok|WARN|FAIL) [a-z0-9][a-z0-9.-]*: .+$/;

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) { spawnSync('chmod', ['-R', 'u+rwx', root]); rmSync(root, { recursive: true, force: true }); } });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'forward-compaction-doctor-'));
  roots.push(root);
  const home = join(root, 'home');
  mkdirSync(home);
  return { root, home, dir: join(root, 'forward-compaction') };
}

function doctor(env: Record<string, string>, args: string[] = ['--since', SINCE]) {
  // pfm kills a doctor at 30 s; this bound turns a blocked doctor into a failed test.
  const out = spawnSync('/bin/sh', [DOCTOR, ...args], { cwd: PLUGIN_ROOT, encoding: 'utf8', timeout: 25_000, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, ...env } });
  const lines = out.stdout.split('\n').filter((line) => line !== '');
  for (const line of lines) expect(line, `${DOCTOR} printed a line outside the grammar`).toMatch(GRAMMAR);
  return { code: out.status, lines, stderr: out.stderr };
}

const row = (ts: string, event: string, msg: string) => `${JSON.stringify({ ts, plugin: 'forward-compaction', level: 'x', event, msg, where: 'w' })}\n`;
// A pid that just exited: node itself, since /bin/true is missing on macOS.
const deadPid = () => {
  const { pid, error } = spawnSync(process.execPath, ['-e', '']);
  if (error || !pid) throw new Error(`could not spawn ${process.execPath} for a dead pid: ${error}`);
  return pid;
};
const iso = (epoch: number) => new Date(epoch * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const tail = (home: string) => [
  'ok runtime: /bin/sh runs the log writers and the retentions',
  `ok state-dir: no state folder yet (${home}/.local/state/forward-compaction is made at the first frontier)`,
];

suite('libexec/doctor', () => {
  it('prints one ok line per base check for an empty log folder', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home })).toEqual({ code: 0, stderr: '', lines: [
      `ok log-dir: ${dir} writable`,
      'ok errors: no errors.jsonl yet',
      'ok warnings: no warnings.jsonl yet',
      `ok lock: no lock held in ${dir}`,
      'ok log-size: 0 level files, each under 80 % of the 20 MiB cap',
      ...tail(home),
      'ok decisions: no decisions folder yet',
    ] });
  });

  it('groups the rows since --since by event, FAIL or WARN from the table, unlisted warnings summed', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    writeFileSync(join(dir, 'errors.jsonl'),
      row('2026-11-29T23:00:00.000Z', 'decision-log-write-error', 'before since') +
      row('2026-11-30T12:00:00.500Z', 'decision-log-write-error', 'first') +
      row('2026-12-01T08:00:00.000Z', 'unlisted-error', 'odd') +
      'not json at all\n');
    writeFileSync(join(dir, 'errors.jsonl.1'), row('2026-12-01T09:30:00.000Z', 'decision-log-write-error', 'forward-compaction: writing the decision log for decisions/s1.jsonl failed: EROFS\nline two'));
    writeFileSync(join(dir, 'warnings.jsonl'),
      row('2026-12-01T10:56:11.123Z', 'window-unknown', "general-purpose a1b2c3's context window is unknown: no Anthropic credential the Models API takes — fix: pin the window") +
      row('2026-12-01T10:00:00.000Z', 'unlisted-warning', 'x') + row('2026-12-01T10:00:01.000Z', 'unlisted-warning', 'y'));
    expect(doctor({ PLUGIN_LOG_DIR: `${root}/`, HOME: home }).lines.slice(1, 6)).toEqual([
      `FAIL errors: 2 decision-log-write-error rows since ${SINCE}, last 2026-12-01T09:30:00Z: forward-compaction: writing the decision log for decisions/s1.jsonl failed: EROFS line two — fix: make the plugin log folder writable and clear a stale lock`,
      `WARN errors: 1 unlisted-error rows since ${SINCE}, last 2026-12-01T08:00:00Z: odd`,
      `WARN errors: 1 rows without a readable ts in ${dir}/errors.jsonl ${dir}/errors.jsonl.1`,
      `WARN warnings: 1 window-unknown rows since ${SINCE}, last 2026-12-01T10:56:11Z: general-purpose a1b2c3's context window is unknown: no Anthropic credential the Models API takes — fix: give the session an Anthropic credential the Models API takes, or set FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT`,
      `ok warnings: 2 other warning rows since ${SINCE}`,
    ]);
  });

  it('flags a file lock of a dead pid, a live directory lock past 60 s and a dead writer leftover; passes a fresh live lock', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    const now = Math.floor(Date.now() / 1000);
    const dead = deadPid();
    writeFileSync(join(dir, '.lock'), `${dead} ${now - 5} b1 done\n`);
    writeFileSync(join(dir, `.lock.dead.${dead}`), `${dead} ${now - 5} b0\n`);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((line) => line.includes(' lock: '))).toEqual([
      `WARN lock: ${dir}/.lock held by dead pid ${dead} since ${iso(now - 5)} — fix: rm -f ${dir}/.lock`,
      `WARN lock: ${dir}/.lock.dead.${dead} is left by dead writer ${dead} — fix: rm -rf ${dir}/.lock.dead.${dead}`,
    ]);
    rmSync(join(dir, '.lock')); rmSync(join(dir, `.lock.dead.${dead}`));
    mkdirSync(join(dir, '.lock'));
    writeFileSync(join(dir, '.lock', 'pid'), `${process.pid} ${now - 120}\n`);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((line) => line.includes(' lock: '))).toEqual([
      `WARN lock: ${dir}/.lock held by live pid ${process.pid} since ${iso(now - 120)}, over 60 s — fix: rm -rf ${dir}/.lock once pid ${process.pid} has exited`,
    ]);
    writeFileSync(join(dir, '.lock', 'pid'), `${process.pid} ${now}\n`);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((line) => line.includes(' lock: '))).toEqual([
      `ok lock: ${dir}/.lock held by live pid ${process.pid} since ${iso(now)}`,
    ]);
  });

  it('reads no lock token through a FIFO: a pid entry that is no regular file is flagged, and the doctor goes on', () => {
    const { root, home, dir } = fixture();
    mkdirSync(join(dir, '.lock'), { recursive: true });
    expect(spawnSync('mkfifo', [join(dir, '.lock', 'pid')]).status).toBe(0);
    const out = doctor({ PLUGIN_LOG_DIR: root, HOME: home });
    expect([out.code, out.lines.filter((line) => line.includes(' lock: ')), out.lines.at(-1)]).toEqual([0, [
      `WARN lock: could not read ${dir}/.lock/pid: not a readable file — fix: rm -rf ${dir}/.lock`,
    ], 'ok decisions: no decisions folder yet']);
  }, 30_000);

  it('turns a warning awk writes on stderr while scanning into a WARN line of its own, the grammar kept', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    writeFileSync(join(dir, 'errors.jsonl'), row('2026-12-01T10:00:00.000Z', 'hook-error', 'x'));
    const bin = join(root, 'bin');
    mkdirSync(bin);
    const awk = spawnSync('/bin/sh', ['-c', 'command -v awk'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(join(bin, 'awk'), `#!/bin/sh\necho 'awk: warning: odd escape' >&2\nexec ${awk} "$@"\n`, { mode: 0o755 });
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home, PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin'}` }).lines.filter((line) => line.includes(' errors: '))).toEqual([
      `WARN errors: 1 hook-error rows since ${SINCE}, last 2026-12-01T10:00:00Z: x`,
      `WARN errors: awk warned while reading ${dir}/errors.jsonl: awk: warning: odd escape`,
    ]);
  });

  it('says each check over the log folder could not look when no PLUGIN_LOG_DIR and no HOME resolve one', () => {
    const blind = 'could not look: no PLUGIN_LOG_DIR and no HOME, so no log folder';
    expect(doctor({}).lines).toEqual([
      'FAIL log-dir: no PLUGIN_LOG_DIR and no HOME: the plugin has no log folder — fix: set PLUGIN_LOG_DIR or HOME for Claude Code',
      `WARN errors: ${blind}`,
      `WARN warnings: ${blind}`,
      `WARN lock: ${blind}`,
      `WARN log-size: ${blind}`,
      'ok runtime: /bin/sh runs the log writers and the retentions',
      'FAIL state-dir: could not read the state folder: HOME is not set, so frontiers are held in memory only — fix: set HOME for Claude Code',
      `WARN decisions: ${blind}`,
    ]);
    const f = fixture();
    mkdirSync(f.dir, 0o300);
    const unread = `could not look: ${f.dir} is not readable and searchable`;
    expect(doctor({ PLUGIN_LOG_DIR: f.root, HOME: f.home }).lines).toEqual([
      `FAIL log-dir: ${f.dir} is not readable and searchable: no row is written — fix: chmod u+rwx ${f.dir}`,
      `WARN errors: ${unread}`,
      `WARN warnings: ${unread}`,
      `WARN lock: ${unread}`,
      `WARN log-size: ${unread}`,
      ...tail(f.home),
      `WARN decisions: ${unread}`,
    ]);
  });

  it.each([
    ['an absent log folder', (f: ReturnType<typeof fixture>) => ({ PLUGIN_LOG_DIR: f.root, HOME: f.home }), (f: ReturnType<typeof fixture>) => `ok log-dir: ${f.dir} absent: no rows yet`],
    ['no PLUGIN_LOG_DIR and no HOME', () => ({}), () => 'FAIL log-dir: no PLUGIN_LOG_DIR and no HOME: the plugin has no log folder — fix: set PLUGIN_LOG_DIR or HOME for Claude Code'],
    ['the HOME fallback', (f: ReturnType<typeof fixture>) => ({ HOME: f.home }), (f: ReturnType<typeof fixture>) => `ok log-dir: ${f.home}/.local/state/forward-compaction/logs absent: no rows yet`],
    ['a log folder it cannot write', (f: ReturnType<typeof fixture>) => { mkdirSync(f.dir, 0o500); return { PLUGIN_LOG_DIR: f.root, HOME: f.home }; }, (f: ReturnType<typeof fixture>) => `FAIL log-dir: ${f.dir} is not writable: no row is written — fix: chmod u+w ${f.dir}`],
  ])('reports %s', (_, env, first) => {
    const f = fixture();
    const out = doctor(env(f));
    expect([out.code, out.lines[0]]).toEqual([0, first(f)]);
  });

  it.each([
    ['old and young session folders', (f: ReturnType<typeof fixture>) => {
      const state = join(f.home, '.local/state/forward-compaction');
      const now = Date.now() / 1000;
      // app/rewritten: the folder's own mtime is old, a file in it was rewritten today, so retention keeps it.
      mkdirSync(join(state, 'app/rewritten'), { recursive: true }); writeFileSync(join(state, 'app/rewritten/frontier.json'), '{}');
      for (const [name, age] of [['app/old', 31 * 86_400], ['app/edge', 30 * 86_400 + 120], ['app/young', 30 * 86_400 - 120], ['app/rewritten', 31 * 86_400], ['other/young', 0], ['logs/decisions', 60 * 86_400]] as const) {
        mkdirSync(join(state, name), { recursive: true }); utimesSync(join(state, name), now - age, now - age);
      }
      return { HOME: f.home, PLUGIN_LOG_DIR: f.root };
    }, (f: ReturnType<typeof fixture>) => `WARN state-dir: 2 of 5 session folders in ${f.home}/.local/state/forward-compaction hold nothing changed within 30 days: retention runs once a session, after its first decision row — fix: start a session: its retention removes them`],
    ['only young session folders', (f: ReturnType<typeof fixture>) => {
      mkdirSync(join(f.home, '.local/state/forward-compaction/app/s1'), { recursive: true });
      return { HOME: f.home, PLUGIN_LOG_DIR: f.root };
    }, (f: ReturnType<typeof fixture>) => `ok state-dir: ${f.home}/.local/state/forward-compaction writable, 1 session folders, none older than 30 days`],
    ['a state folder it cannot read', (f: ReturnType<typeof fixture>) => {
      mkdirSync(join(f.home, '.local/state/forward-compaction'), { recursive: true, mode: 0o300 });
      return { HOME: f.home, PLUGIN_LOG_DIR: f.root };
    }, // The find of this host words the refusal; the doctor passes its first line on.
    (f: ReturnType<typeof fixture>) => `WARN state-dir: could not read ${f.home}/.local/state/forward-compaction: ${spawnSync('find', [`${f.home}/.local/state/forward-compaction`, '-mindepth', '2', '-maxdepth', '2'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } }).stderr.split('\n')[0]}`],
    ['a state folder that is a file', (f: ReturnType<typeof fixture>) => {
      mkdirSync(join(f.home, '.local/state'), { recursive: true }); writeFileSync(join(f.home, '.local/state/forward-compaction'), '');
      return { HOME: f.home, PLUGIN_LOG_DIR: f.root };
    }, (f: ReturnType<typeof fixture>) => `FAIL state-dir: ${f.home}/.local/state/forward-compaction is not a writable directory: no frontier survives a restart — fix: chmod u+w ${f.home}/.local/state/forward-compaction`],
    ['no HOME', () => ({ PLUGIN_LOG_DIR: '/nonexistent-forward-compaction-logs' }), () => 'FAIL state-dir: could not read the state folder: HOME is not set, so frontiers are held in memory only — fix: set HOME for Claude Code'],
  ])('reports %s', (_, env, line) => {
    const f = fixture();
    const out = doctor(env(f));
    expect(out.lines.filter((l) => l.includes(' state-dir: '))).toEqual([line(f)]);
  });

  it('counts the decision logs past the 14 days retention, other files not counted', () => {
    const { root, home, dir } = fixture();
    const decisions = join(dir, 'decisions');
    mkdirSync(decisions, { recursive: true });
    const now = Date.now() / 1000;
    for (const [name, age] of [['s-old.jsonl', 15 * 86_400], ['s-edge.jsonl', 14 * 86_400 + 120], ['s-young.jsonl', 14 * 86_400 - 120], ['s-old.jsonl.1', 30 * 86_400], ['s-old.jsonl.lock.done', 30 * 86_400]] as const) {
      writeFileSync(join(decisions, name), '{}\n'); utimesSync(join(decisions, name), now - age, now - age);
    }
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((l) => l.includes(' decisions: '))).toEqual([
      `WARN decisions: 2 of 3 decision logs in ${decisions} are older than 14 days: retention runs once a session, after its first decision row — fix: start a session, or delete them: find ${decisions} -maxdepth 1 -name '*.jsonl' -mmin +20160 -exec rm -f {} +`,
    ]);
  });

  it('flags a decision log lock of a dead pid, the plugin lock glob reaching each session', () => {
    const { root, home, dir } = fixture();
    const decisions = join(dir, 'decisions');
    mkdirSync(decisions, { recursive: true });
    const now = Math.floor(Date.now() / 1000);
    const dead = deadPid();
    writeFileSync(join(decisions, 's1.jsonl.lock'), `${dead} ${now - 5} b1\n`);
    writeFileSync(join(decisions, `s2.jsonl.lock.dead.${dead}`), `${dead} ${now - 5} b2\n`);
    expect(doctor({ PLUGIN_LOG_DIR: root, HOME: home }).lines.filter((line) => line.includes(' lock: '))).toEqual([
      `WARN lock: ${decisions}/s1.jsonl.lock held by dead pid ${dead} since ${iso(now - 5)} — fix: rm -f ${decisions}/s1.jsonl.lock`,
      `WARN lock: ${decisions}/s2.jsonl.lock.dead.${dead} is left by dead writer ${dead} — fix: rm -rf ${decisions}/s2.jsonl.lock.dead.${dead}`,
    ]);
  });

  it.each([
    [['--bogus'], 'doctor: unknown argument: --bogus'],
    [['--since'], 'doctor: --since needs a value'],
    [['--since', 'yesterday'], 'doctor: --since yesterday is not RFC3339 UTC'],
  ])('exits 2 with the cause on stderr for %j', (args, cause) => {
    const { root, home } = fixture();
    const out = doctor({ PLUGIN_LOG_DIR: root, HOME: home }, args);
    expect([out.code, out.lines, out.stderr.split('\n')[0]]).toEqual([2, [], cause]);
  });

  it('reads two full 20 MiB level files within the 20-second budget and flags their size, a full debug ring not', () => {
    const { root, home, dir } = fixture();
    mkdirSync(dir);
    const line = row('2026-12-01T10:00:00.000Z', 'hook-error', `request failed: ${'x'.repeat(300)}`);
    const full = line.repeat(Math.floor(20_000_000 / line.length));
    writeFileSync(join(dir, 'errors.jsonl'), full);
    writeFileSync(join(dir, 'errors.jsonl.1'), full);
    writeFileSync(join(dir, 'debug.jsonl'), full);
    const started = Date.now();
    const out = doctor({ PLUGIN_LOG_DIR: root, HOME: home });
    const took = Date.now() - started;
    const rows = 2 * Math.floor(20_000_000 / line.length);
    expect(out.lines.filter((l) => / (errors|log-size): /.test(l))).toEqual([
      `WARN errors: ${rows} hook-error rows since ${SINCE}, last 2026-12-01T10:00:00Z: request failed: ${'x'.repeat(184)}`,
      `WARN log-size: ${dir}/errors.jsonl is 19 MiB, over 80 % of the 20 MiB cap — fix: lower the row rate of its busiest event`,
    ]);
    expect(took, `the doctor took ${took} ms`).toBeLessThan(20_000);
  }, 60_000);
});

