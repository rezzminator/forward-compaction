import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeEngine, usage, type Script } from './fakes/engine.ts';

// A hook that waits on past its dispatch's abort is a "runaway plugin in the hooks worker" to Claude Code: after a few
// in a row, every other plugin's tool.call fails open ("ignored its signal 2 times in a row"). These drive the hooks
// with a `$` call that never settles and an abort, and require the hook to be back at once.

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

const HUNG = Symbol('hung');
const tick = (ms: number) => new Promise<typeof HUNG>((resolve) => setTimeout(() => resolve(HUNG), ms));

function engine(hang: Script['hang']): Fake {
  const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, hang });
  fakes.push(f);
  return f;
}

/** The hook's result, with the dispatch aborted a moment in; HUNG when it is still waiting well after. */
async function afterAbort(run: (signal: AbortSignal) => Promise<unknown>): Promise<unknown> {
  const controller = new AbortController();
  const hook = run(controller.signal);
  await tick(10);
  controller.abort();
  return Promise.race([hook, tick(300)]);
}

describe('hooks return once their dispatch is aborted', () => {
  it('tool.call: a session id that never settles does not hold a Read past its abort', async () => {
    const cc = engine(['session.id']);
    const out = await afterAbort((signal) => cc.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-r', file_path: '/x' }, async () => ({ result: 'read' }), signal));
    expect(out).toEqual({ result: 'read' });
  });

  it('session.start: a registration that never settles does not hold the hook past its abort', async () => {
    const cc = engine(['tool.register']);
    const out = await afterAbort((signal) => cc.dispatch('session.start', { reason: 'startup' }, async () => ({ started: true }), signal));
    expect(out).toEqual({ started: true });
  });

  it('skill.prompt: a dispatch already aborted still records its skill, after the hook settled', async () => {
    // Every clock read is held from the dispatch on: the skill's stamp among them, so its record can only follow the release.
    const held: (() => void)[] = [];
    let holding = false;
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, beforeNow: () => (holding ? new Promise<void>((resolve) => void held.push(resolve)) : undefined) });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await tick(50);
    holding = true;
    const out = await Promise.race([f.dispatch('skill.prompt', { skill: 'dataviz', text: 'DATAVIZ BODY', frontmatter: {} }, async () => ({ text: 'DATAVIZ BODY' }), AbortSignal.abort()), tick(300)]);
    expect(out).toEqual({ text: 'DATAVIZ BODY' });
    expect(held.length, 'clock reads held when the hook settled').toBeGreaterThan(0);
    holding = false;
    for (const release of held.splice(0)) release();
    await until(() => decisions(f).some((r) => r.event === 'skill'));
    expect(decisions(f).filter((r) => r.event === 'skill' || r.event === 'hook-aborted').map((r) => [r.event, r.skill ?? r.where]), `rows of ${decisionDir(f)}`).toEqual([['hook-aborted', 'skill.prompt'], ['skill', 'dataviz']]);
  });
});

// A party's restore is one promise every hook of that party waits on, made by the first hook's `$` calls: the waiting
// hook's own budget runs on while it waits, so its abort must end the wait, whoever's restore it is.
describe('a hook waiting on a restore another hook began returns once its dispatch is aborted', () => {
  const A = 'a5f844a014cdd3a21';
  const FORWARD = 'mcp__forward-compaction__forward_compaction';
  const brief = [{ role: 'user', text: 'Brief', toolUses: [], handle: 'h0' }];
  const aborted = "the hook's dispatch was aborted while it waited";
  const rows: [string, string, unknown, (signal: AbortSignal, f: Fake) => Promise<unknown>, unknown][] = [
    ['session.compact', 'kept restore', { skip: `forward-compaction: the compaction ask for agent:${A} was abandoned while it waited; nothing was installed` },
      (signal, f) => f.dispatch('session.compact', { trigger: 'auto', agentId: A, messages: brief }, async () => ({ skip: 'native ran' }), signal), undefined],
    ['turn.step', 'turn.step', { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(60_000) },
      (signal, f) => f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-haiku-4-5', messageCount: 4, agentId: A }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(60_000) }), signal), undefined],
    ['agent.spawn', 'agent.spawn', { model: 'haiku', agentId: A },
      (signal, f) => f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief', description: 'one', subagentType: 'office-lander', provider: { kind: 'local' } }, async () => ({ model: 'haiku', agentId: A }), signal), undefined],
    ['session.append', 'session.append', { door: 'delivery', origin: { kind: 'task-notification' }, uuid: 'u-1', agentId: A, message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text', text: 'child done' }] } },
      (signal, f) => f.dispatch('session.append', { door: 'delivery', origin: { kind: 'task-notification' }, uuid: 'u-1', agentId: A, message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text', text: 'child done' }] } }, async (e) => e, signal), undefined],
    ['tool.call forward_compaction', 'answerForward', `forward_compaction failed, nothing stored: agent:${A}'s forward_compaction call: ${aborted}`,
      (signal, f) => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-fc', agentId: A, objective: 'o', next: 'n' }, async () => ({ result: 'not ours' }), signal), (out: { result: string }) => out.result.split('\n')[0]],
  ];

  it.each(rows)('%s', async (_hook, where, expected, run, pick) => {
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, stateGet: (ref) => (ref.id === `session-1/agent:${A}` ? new Promise(() => {}) : undefined) });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    // The first hook of the party begins its restore, whose `$.state.get` never settles, and is never aborted.
    void f.dispatch('session.compact', { trigger: 'auto', agentId: A, messages: brief }, async () => ({ skip: 'native ran' }));
    await tick(10);
    const out = await afterAbort((signal) => run(signal, f));
    expect(out).not.toBe(HUNG);
    expect(pick === undefined ? out : (pick as (o: unknown) => unknown)(out)).toEqual(expected);
    await tick(50);
    expect(decisions(f).filter((r) => r.event === 'hook-aborted').map((r) => r.where), `rows of ${decisionDir(f)}`).toEqual([where]);
  });
});

const decisionDir = (f: Fake) => join(f.home, '.local/state/forward-compaction/logs/decisions');
/** Every decision row the session wrote. */
function decisions(f: Fake): Record<string, unknown>[] {
  const dir = decisionDir(f);
  return readdirSync(dir).filter((n) => n.endsWith('.jsonl')).flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
}
/** Polls, bounded, until `ready` holds. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ready(); i++) await tick(5);
}

describe('look_back returns once its dispatch is aborted', () => {
  it('a session id that never settles ends in its failure text, with nothing on screen', async () => {
    const cc = engine(['session.id']);
    await afterAbort((signal) => cc.dispatch('session.start', { reason: 'startup' }, async () => ({ started: true }), signal));
    const out = await afterAbort((signal) => cc.dispatch('tool.call', { tool: 'mcp__forward-compaction__look_back', tool_use_id: 'tu-lb', query: 'gate' }, async () => ({ result: 'not ours' }), signal));
    expect(out).toEqual({ result: "Look back failed: reading the session id: the hook's dispatch was aborted while it waited" });
    expect(cc.texts()).toEqual([]);
  });
});

// The abort ends the hook's wait, never the call itself unseen: one caught before its apply began stops there, one caught
// applying goes on, and the answer says which (decide.ts `forwardAborted`).
describe("an aborted forward_compaction call's answer holds", () => {
  const call = { tool: 'mcp__forward-compaction__forward_compaction', tool_use_id: 'tu-fc', objective: 'Ship it.', next: 'Run the gate.' };
  const NONE = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const ANSWERED = { isAnswered: true, text: 'OK', usage: { ...NONE, input_tokens: 18, output_tokens: 4 } };
  const outcome = (f: Fake) => decisions(f).filter((r) => r.event === 'stored' || r.event === 'hook-aborted').map((r) => (r.event === 'stored' ? { event: r.event, party: r.party } : { event: r.event, where: r.where, applying: r.applying }));

  it('caught before its apply began, it says nothing was stored, and nothing is once its wait ends', async () => {
    // The read of the session's folder a relative load file needs comes after the restore, before the apply.
    let release: ((cwd: string) => void) | undefined;
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, cwd: () => new Promise<string>((resolve) => (release = resolve)) });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    const controller = new AbortController();
    const hook = f.dispatch('tool.call', { ...call, load_files: [{ path: 'notes.md' }] }, async () => ({ result: 'not ours' }), controller.signal);
    await until(() => release !== undefined);
    expect(release, "the call's read of the session's folder is held").toBeDefined();
    controller.abort();
    const out = await Promise.race([hook, tick(300)]);
    expect(out).not.toBe(HUNG);
    expect((out as { result: string }).result.split('\n')[0]).toBe("forward_compaction failed, nothing stored: main's forward_compaction call: the hook's dispatch was aborted while it waited");
    release!(f.home);
    await tick(50);
    expect(outcome(f), `rows of ${decisionDir(f)}`).toEqual([{ event: 'hook-aborted', where: 'answerForward', applying: false }]);
  });

  it('caught applying, it says the call goes on, and the call is stored once applied', async () => {
    let answer: ((result: unknown) => void) | undefined;
    const f = fakeEngine({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000' }, complete: () => new Promise((resolve) => (answer = resolve)) });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    const controller = new AbortController();
    const hook = f.dispatch('tool.call', { ...call, model: 'opus' }, async () => ({ result: 'not ours' }), controller.signal);
    await until(() => answer !== undefined);
    expect(answer, "the call's model trial is held").toBeDefined();
    controller.abort();
    const out = await Promise.race([hook, tick(300)]);
    expect(out).not.toBe(HUNG);
    expect((out as { result: string }).result.split('\n')[0]).toBe("forward_compaction: main's forward_compaction call was being applied when the hook's dispatch was aborted; it goes on and is stored once applied, and a failure is said then");
    answer!(ANSWERED);
    await until(() => outcome(f).length === 2);
    expect(outcome(f), `rows of ${decisionDir(f)}`).toEqual([{ event: 'hook-aborted', where: 'answerForward', applying: true }, { event: 'stored', party: 'main' }]);
  });
});
