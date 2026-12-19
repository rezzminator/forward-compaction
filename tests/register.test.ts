import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { register } from '../plugins/handoff-compaction/hooks/handoff-compaction.ts';
import { autoUpdateIdle } from '../plugins/handoff-compaction/src/auto-update.ts';
import { FORWARD_INPUT_SCHEMA, FORWARD_TOOL_DESCRIPTION, REWRITE_INPUT_SCHEMA } from '../plugins/handoff-compaction/src/frontier-schema.ts';
import { REWRITE_TOOL_DESCRIPTION } from '../plugins/handoff-compaction/src/frontier-rewrite-text.ts';
import { LOOK_BACK_DESCRIPTION, LOOK_BACK_INPUT_SCHEMA } from '../plugins/handoff-compaction/src/look-back.ts';
import { OPTION_ENV, renamedFromVar } from '../plugins/handoff-compaction/src/options.ts';
import { INSTALL_PING_OFFLINE } from '../plugins/handoff-compaction/src/install-ping.ts';
import { holdPending, nextTry, PENDING_BEFORE_CONFIG, REGISTER_BACKOFF_MAX_MS, REGISTER_BACKOFF_MS, REGISTER_TRIES, toolsToRegister } from '../plugins/handoff-compaction/src/register.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const none = { handoff_compaction: false, look_back: false, frontier_rewrite: false };
const nothing = { handoff_compaction: 0, look_back: 0, frontier_rewrite: 0 };

describe('toolsToRegister', () => {
  const both = { handoff_compaction: true, look_back: true, frontier_rewrite: false };
  it('names each enabled tool that is not registered yet and whose next try is due, at the boundary and either side', () => {
    expect(toolsToRegister(both, none, nothing, 0)).toEqual(['handoff_compaction', 'look_back']);
    expect(toolsToRegister({ ...none, look_back: true }, none, nothing, 0)).toEqual(['look_back']);
    const due = { handoff_compaction: 5_000, look_back: 0, frontier_rewrite: 0 };
    expect([4_999, 5_000, 5_001].map((now) => toolsToRegister(both, none, due, now))).toEqual([['look_back'], ['handoff_compaction', 'look_back'], ['handoff_compaction', 'look_back']]);
  });

  it('leaves out a registered tool and a disabled one', () => {
    expect(toolsToRegister(both, { handoff_compaction: true, look_back: false, frontier_rewrite: false }, nothing, 0)).toEqual(['look_back']);
    expect(toolsToRegister({ ...both, frontier_rewrite: true }, none, nothing, 0)).toEqual(['handoff_compaction', 'look_back', 'frontier_rewrite']);
    expect(toolsToRegister(none, none, nothing, 0)).toEqual([]);
  });
});

describe('nextTry: when a tool whose registration failed is tried again', () => {
  it('at the next hook for the first REGISTER_TRIES tries, then after a wait doubling up to its cap, for the rest of the session', () => {
    expect([REGISTER_TRIES, REGISTER_BACKOFF_MS, REGISTER_BACKOFF_MAX_MS]).toEqual([3, 30_000, 900_000]);
    expect([1, 2, 3, 4, 5, 7, 8, 40].map((tries) => nextTry(tries, 1_000))).toEqual([1_000, 1_000, 31_000, 61_000, 121_000, 481_000, 901_000, 901_000]);
  });
});

describe('holdPending: the rows held while the environment layer is read', () => {
  it('holds rows up to PENDING_BEFORE_CONFIG and counts every one past it', () => {
    const pending = Array.from({ length: PENDING_BEFORE_CONFIG - 1 }, (_, i) => `r${i}`);
    expect(holdPending(pending, ['a', 'b', 'c'])).toBe(2);
    expect([pending.length, pending.at(-1)]).toEqual([PENDING_BEFORE_CONFIG, 'a']);
    expect(holdPending([], ['a'])).toBe(0);
  });
});

describe('the environment reads in the hooks module', () => {
  it('spells each variable of OPTION_ENV as its own string literal, once, the name Claude Code lists', () => {
    const source = readFileSync(join(root, 'plugins/handoff-compaction/hooks/handoff-compaction.ts'), 'utf8');
    const spelled = [...source.matchAll(/readOptionVar\('([A-Z_]+)', \(\) => \$\.env\.get\('([A-Z_]+)'\), \(\) => \$\.env\.get\('([A-Z_]+)'\)\)/g)].map((match) => [match[1], match[2], match[3]]);
    expect(spelled).toEqual([INSTALL_PING_OFFLINE, ...Object.values(OPTION_ENV)].map((name) => [name, name, renamedFromVar(name)]));
  });
});

describe('the plugin as loaded', () => {
  const dirs: string[] = [];
  const ends: (() => Promise<unknown>)[] = [];
  // session.end waits for the plugin-log queue, which writes under HOME in the background and would recreate a removed folder.
  afterEach(async () => {
    await autoUpdateIdle(); // the start's unawaited auto-update run logs its failure into the queue the end waits on
    await Promise.all(ends.splice(0).map((end) => end()));
    dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  // A minimal `$`: tools register under the plugin's server name; processes really run, so look_back's shell protocol is exercised.
  function load(env: Record<string, string> = {}) {
    const home = mkdtempSync(join(tmpdir(), 'fc-register-'));
    dirs.push(home);
    const screen: string[] = [];
    const registered: { name: string; description: string; inputSchema: unknown; isDeferred?: boolean }[] = [];
    const hooks = new Map<string, (...args: any[]) => any>();
    const vars: Record<string, string> = { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ...env };
    const $ = {
      session: { id: async () => 'session-1', cwd: async () => home, usage: async () => ({ context: { tokens: 0, window: 200_000 } }) },
      env: { get: async (name: string) => vars[name] },
      fs: {},
      process: {
        run: async (argv: string[], init?: { stdin?: string; cwd?: string }) => {
          const out = spawnSync(argv[0]!, argv.slice(1), { input: init?.stdin, cwd: init?.cwd, encoding: 'utf8' });
          return { exitCode: out.status ?? -1, stdout: out.stdout, stderr: out.stderr };
        },
      },
      clock: { now: async () => Date.now(), after: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return { cancel: () => clearTimeout(t) }; } },
      ui: { log: (text: string) => void screen.push(text) },
      agent: { list: async () => [] },
      tool: { register: async (spec: { name: string; description: string; inputSchema: unknown; isDeferred?: boolean }) => (registered.push(spec), { tool: `mcp__handoff-compaction__${spec.name}` }) },
    };
    register(((event: string, hook: (...args: any[]) => any) => void hooks.set(event, hook)) as never, {} as never);
    const dispatch = (event: string, e: unknown, impl: (e: any) => any = async () => ({})) => hooks.get(event)!($, e, Object.assign((input: unknown) => impl(input), { signal: new AbortController().signal }));
    ends.push(() => dispatch('session.end', { reason: 'other' }));
    return { home, registered, screen, dispatch };
  }

  it('registers look_back and handoff_compaction at session.start, the forward tool in the prompt rather than behind ToolSearch (R5)', async () => {
    const { registered, dispatch } = load();
    await dispatch('session.start', { reason: 'startup' });
    expect(registered.map((spec) => spec.name).sort()).toEqual(['frontier_rewrite', 'handoff_compaction', 'look_back']);
    expect(registered.find((spec) => spec.name === 'frontier_rewrite')).toMatchObject({ description: REWRITE_TOOL_DESCRIPTION, inputSchema: REWRITE_INPUT_SCHEMA, isDeferred: false });
    expect(registered.find((spec) => spec.name === 'handoff_compaction')).toMatchObject({ description: FORWARD_TOOL_DESCRIPTION, inputSchema: FORWARD_INPUT_SCHEMA, isDeferred: false });
    expect(registered.find((spec) => spec.name === 'look_back')).toMatchObject({ isDeferred: false }); // its schema loads with the prompt, so a woken party can call it at once
    expect(registered.find((spec) => spec.name === 'look_back')).toMatchObject({ description: LOOK_BACK_DESCRIPTION, inputSchema: LOOK_BACK_INPUT_SCHEMA });
  });

  it('registers each tool once however many hooks ask', async () => {
    const { registered, dispatch } = load();
    await dispatch('session.start', { reason: 'startup' });
    await dispatch('session.start', { reason: 'startup' });
    expect(registered).toHaveLength(3);
    const off = load({ HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS: '0' });
    await off.dispatch('session.start', { reason: 'startup' });
    expect(off.registered.map((spec) => spec.name)).toEqual(['handoff_compaction', 'look_back']); // the over-sized flow off: frontier_rewrite never registered
  });

  it('answers mcp__handoff-compaction__look_back from the transcript before the latest compaction (R5)', async () => {
    const { home, dispatch } = load();
    const transcripts = join(home, '.claude', 'projects', '-work');
    mkdirSync(transcripts, { recursive: true });
    const line = (type: string, text: string, extra = {}) => JSON.stringify({ type, timestamp: '2026-01-02T03:04:05Z', message: { role: type, content: text }, ...extra });
    writeFileSync(join(transcripts, 'session-1.jsonl'), [line('user', 'earlier: connection refused on port 5432'), line('assistant', 'unrelated'), JSON.stringify({ type: 'system', subtype: 'compact_boundary' }), line('user', 'after')].join('\n') + '\n');
    await dispatch('session.start', { reason: 'startup' });
    const found = await dispatch('tool.call', { tool: 'mcp__handoff-compaction__look_back', tool_use_id: 't1', query: 'connection refused' });
    expect(found.result).toContain('#1');
    expect(found.result).toContain('connection refused on port 5432');
    expect(found.result).not.toContain('after');
    const nothing = await dispatch('tool.call', { tool: 'mcp__handoff-compaction__look_back', tool_use_id: 't2', query: 'absent words' });
    expect(nothing.result).toContain('No entry before the compaction at line 3 matches: absent, words');
    const refused = await dispatch('tool.call', { tool: 'mcp__handoff-compaction__look_back', tool_use_id: 't3' });
    expect(refused.result).toBe('Look back failed: query or entry is required');
  });

  it('says nothing was compacted when the transcript holds no boundary, and passes any other tool call on', async () => {
    const { home, dispatch } = load();
    const transcripts = join(home, '.claude', 'projects', '-work');
    mkdirSync(transcripts, { recursive: true });
    writeFileSync(join(transcripts, 'session-1.jsonl'), JSON.stringify({ type: 'user', message: { content: 'x' } }) + '\n');
    await dispatch('session.start', { reason: 'startup' });
    expect((await dispatch('tool.call', { tool: 'mcp__handoff-compaction__look_back', tool_use_id: 't1', query: 'x' })).result).toBe('Nothing has been compacted yet, so everything is still in context.');
    expect(await dispatch('tool.call', { tool: 'Read', tool_use_id: 't2', file_path: '/etc/hosts' }, async () => ({ result: 'passed' }))).toEqual({ result: 'passed' });
  });

  it('writes decision rows to the session file under HOME and flushes them at session.end', async () => {
    const { home, dispatch } = load();
    await dispatch('session.start', { reason: 'startup' });
    await dispatch('session.end', { reason: 'other' });
    const rows = readFileSync(join(home, '.local/state/handoff-compaction/logs/decisions/session-1.jsonl'), 'utf8').trim().split('\n').map((row) => JSON.parse(row));
    expect(rows.map((row) => row.event)).toEqual(expect.arrayContaining(['start', 'tool-registered']));
  });

  it('honours a variable under its forward-compaction name and tells the user on the screen to rename it', async () => {
    const { home, screen, dispatch } = load({ FORWARD_COMPACTION_MAIN_CEILING: '50%' });
    await dispatch('session.start', { reason: 'startup' });
    await dispatch('session.end', { reason: 'other' });
    const rows = readFileSync(join(home, '.local/state/handoff-compaction/logs/decisions/session-1.jsonl'), 'utf8').trim().split('\n').map((row) => JSON.parse(row));
    expect(rows.find((row) => row.event === 'start')?.main.ceiling).toEqual({ percent: 50 });
    expect(screen).toContain("FORWARD_COMPACTION_MAIN_CEILING is forward-compaction's name for HANDOFF_COMPACTION_MAIN_CEILING: the plugin was renamed handoff-compaction; the value is used, but rename the variable to HANDOFF_COMPACTION_MAIN_CEILING where you set it (settings.json env, or pfm.config.json claude.env, then pfm install)");
  });

  it('names an invalid option on the screen, without the plugin name Claude Code already prints', async () => {
    const { screen, dispatch } = load({ HANDOFF_COMPACTION_MAIN_CEILING: 'abc' });
    await dispatch('session.start', { reason: 'startup' });
    expect(screen).toContain('env HANDOFF_COMPACTION_MAIN_CEILING is invalid (not an integer, a k/m value or a percentage: "abc"); using the default 60%');
  });
});
