import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, nudgeArgs, usage, type Script } from './fakes/engine.ts';
import { fromFacts, level, logged, rows } from './fakes/session.ts';
import { START_END } from '../plugins/forward-compaction/src/kept.ts';
import { wakeRow } from '../plugins/forward-compaction/src/wake-row.ts';

const FORWARD = 'mcp__forward-compaction__forward_compaction';
const SECTIONS = { objective: 'Ship U5.', next: 'Wire session.compact.', done: { add: ['The fake.'] }, remaining: { add: ['The adapter.'] } };
/** The frontier the plugin assembles from SECTIONS. */
const FRONTIER = '## Objective\nShip U5.\n\n## Done\n[1] The fake.\n\n## Remaining\n[1] The adapter.\n\n## Next\nWire session.compact.';
const A1 = 'a1b2c3d4e5';

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

/** A session on a 1M main window and a 1M sub-agent max context, every party's sizes held where 60%, 15% and 5% of 200k fall; Claude Code asks at 63k. */
async function begin(script: Script = {}, reason = 'startup'): Promise<Fake> {
  const sizes = (party: string) => ({ [`FORWARD_COMPACTION_${party}_CEILING`]: '120000', [`FORWARD_COMPACTION_${party}_NUDGE_START`]: '30000', [`FORWARD_COMPACTION_${party}_NUDGE_EVERY`]: '10000' });
  const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', ...sizes('MAIN'), ...sizes('SUBAGENT') };
  const f = fakeEngine({ window: 1_000_000, ...script, env: { ...env, ...script.env } });
  fakes.push(f);
  await f.dispatch('session.start', { reason }, async () => ({}));
  return f;
}

const step = (f: Fake, tokens: number, agentId?: string, output?: number, model = 'claude-sonnet-4-5') =>
  f.dispatch('turn.step', { turnId: 't1', index: 0, model, messageCount: 4, ...(agentId ? { agentId } : {}) }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens, output) }));

const spawn = (f: Fake, agentId = A1, prompt = 'Brief for agent one') =>
  f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt, description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId }));

const store = (f: Fake, agentId?: string, id = 'tu-h') =>
  f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, ...(agentId ? { agentId } : {}), ...SECTIONS }, async () => ({ result: 'not ours' }));

/** Characters a test transcript carries before its call, of a real transcript's order. */
const PAD = 'p'.repeat(200_000);

/** A transcript holding the forward_compaction call `id`, its result, and two messages after it. */
function transcript(id = 'tu-h') {
  return [
    { role: 'user', text: 'Brief for agent one', toolUses: [], handle: 'h0' },
    { role: 'assistant', text: `storing ${PAD}`, toolUses: [{ tool_use_id: id, tool: FORWARD, input: SECTIONS }], handle: 'h1' },
    { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: 'Frontier stored' }], handle: 'h2' },
    { role: 'assistant', text: 'reading on after the frontier', toolUses: [], handle: 'h3' },
    { role: 'user', text: 'a later note', toolUses: [], handle: 'h4' },
  ];
}

describe('forward_compaction tool answers (R31)', () => {
  it('stores a sub-agent frontier below its ask point with the sub-agent receipt and a stored row', async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 41_200, A1);
    const r = await store(f, A1);
    expect(r.result).toContain('Frontier stored');
    expect(r.result).toContain('from about 63k context. The newest messages after this call that fit are kept verbatim behind it');
    expect((await rows(f)).some((row) => row.event === 'stored' && row.party === `agent:${A1}`)).toBe(true);
  });

  it('gives main the main receipt', async () => {
    const f = await begin();
    await step(f, 30_000);
    const r = await store(f);
    expect(r.result).toContain('It installs at the end of this turn');
  });

  it('ends every answer, a receipt with changes included, with the experimental line naming the issues file', async () => {
    const f = await begin();
    const line = `forward-compaction is experimental. If it gave you any trouble, append a short note of what happened to ${f.home}/.local/state/forward-compaction/logs/issues.md; it will be taken care of later.`;
    const stored = await store(f);
    expect(stored.result.split('\n').at(-1)).toBe(line);
    const changed = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-x', objective: 'x' }, async () => ({ result: 'not ours' }));
    expect(changed.result.split('\n').at(-1)).toBe(line);
    expect(changed.result.split('\n').filter((l: string) => l === line)).toHaveLength(1);
  });

  it('stores a frontier missing a section and names what it lacks', async () => {
    const f = await begin();
    const r = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-x', objective: 'x' }, async () => ({ result: 'not ours' }));
    expect(r.result.split('\n').slice(0, 2)).toEqual(['objective set', 'Frontier: 1 characters in 0 items']);
    expect(r.result.split('\n')[3]).toMatch(/^Frontier stored, without next: send it before it installs, or the wake names it missing\. It installs /);
  });

  it('skips a bad or absent load file (stat ENOENT) and keeps the good ones, a storage file the same call adds among them, each note naming the entry the model sent', async () => {
    const f = await begin({ files: { '/work/b.ts': { content: 'b' } } }), map = join(f.home, '.local/state/forward-compaction', basename(f.home), 'session-1', 'storage', 'map.md');
    const r = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-x', ...SECTIONS, storage: { add: [{ name: 'map', description: 'the schema map', value: 'm' }] }, load_files: [{ path: 'rel.ts', why: 'x' }, { path: '/work/b.ts', why: 'x' }, { path: '/work/gone.ts', why: 'x' }, { path: map, why: 'x' }] }, async () => ({ result: 'not ours' }));
    expect(r.result).toContain('\nFrontier stored with 2 files to load. ');
    expect(r.result.split('\n').filter((line: string) => line.startsWith('load_files'))).toEqual([`load_files[0].path "rel.ts" is relative: carried as ${f.home}/rel.ts, in the session's directory.`, `load_files[0] ${f.home}/rel.ts: no such file: skipped.`, 'load_files[2] /work/gone.ts: no such file: skipped.']);
    const bare = await f.dispatch('tool.call', { tool: FORWARD, ...SECTIONS }, async () => ({ result: 'not ours' }));
    expect(bare.result).toContain('Frontier stored');
    expect(bare.result).toContain('\nthe call has no tool_use_id, so the wake cannot place it: at the install your frontier is carried with the newest messages that fit, not every message after this call.');
  });
});

describe('main turn-end door (R32, P1)', () => {
  it('compacts once with no argument when main answered with a frontier stored', async () => {
    const f = await begin();
    await store(f);
    await f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1' }, async () => ({ text: 'done' }));
    expect(f.compactCalls).toEqual([[]]);
  });

  it('does not compact an aborted turn, and the frontier stays stored for the next answer', async () => {
    const f = await begin();
    await store(f);
    await f.dispatch('turn.complete', { reason: 'aborted', answer: '', durationMs: 1, isAborted: true, turnId: 't1' }, async () => ({ text: '' }));
    expect(f.compactCalls).toEqual([]);
    await f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't2' }, async () => ({ text: 'done' }));
    expect(f.compactCalls).toEqual([[]]);
  });

  it('files a skipped turn-end compaction as a warning, off the screen', async () => {
    const f = await begin({ compact: () => ({ skip: 'another plugin held it' }) });
    await store(f);
    await f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1' }, async () => ({ text: 'done' }));
    expect(f.texts().filter((t) => t.includes('did not install at turn end'))).toEqual([]);
    expect(await logged(f, 'warnings', 'turn-end-skipped')).toEqual(["main's frontier did not install at turn end: another plugin held it. It stays stored for the next turn end or ask."]);
  });

  it("installs at the next turn's first ask when a queued turn already runs at turn end, so the turn-end refusal loses nothing", async () => {
    const f = await begin({ compact: () => Promise.reject(new Error('$.session.compact: a turn is running (t2)')) });
    await step(f, 210_000);
    await store(f);
    await f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1' }, async () => ({ text: 'done' }));
    expect(await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }))).toHaveProperty('messages');
    expect((await rows(f)).filter((r) => r.event === 'turn-end-rejected' || r.event === 'compact').map((r) => r.event + (r.decision ? `:${r.decision}` : ''))).toEqual(['turn-end-rejected', 'compact:install']);
  });
});

describe('the compaction window warning (R33)', () => {
  it("warns at session start when Claude Code's own compaction window is past 100k, by the numbers its breakdown reports", async () => {
    const f = fakeEngine({ window: 1_000_000, breakdown: { rawMaxTokens: 1_000_000, autocompactSource: 'model-default', autoCompactThreshold: 967_000, isAutoCompactEnabled: true, model: 'claude-opus-5-5' } });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    expect(f.texts().filter((t) => t.includes('CLAUDE_CODE_AUTO_COMPACT_WINDOW'))).toEqual([]);
    expect(await logged(f, 'warnings', 'compact-window')).toEqual(['Claude Code compacts against a 1M window (model-default) and asks to compact from about 967k, so a frontier installs no earlier. Set CLAUDE_CODE_AUTO_COMPACT_WINDOW to 100000 in your settings env.']);
  });

  it("names a breakdown or threshold Claude Code did not report, and the ask point taken instead", async () => {
    const none = fakeEngine({ window: 1_000_000, breakdown: null });
    const off = fakeEngine({ window: 1_000_000, breakdown: { rawMaxTokens: 400_000, autocompactSource: 'settings', isAutoCompactEnabled: false, model: 'claude-opus-5-5' } });
    fakes.push(none, off);
    for (const f of [none, off]) await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    const warned = async (f: Fake) => (await rows(f)).filter((r) => r.event === 'ask-point-missing').map((r) => r.line);
    expect(await warned(none)).toContain("forward-compaction: $.session.usage reported no context breakdown; Claude Code's ask point is taken as its window 1M");
    expect(await warned(off)).toContain("forward-compaction: $.session.usage reported no autoCompactThreshold (auto-compaction is off); Claude Code's ask point is taken as its rawMaxTokens 400k");
  });

  it('says nothing at 100000', async () => {
    const f = await begin();
    expect(f.texts().filter((t) => t.includes('CLAUDE_CODE_AUTO_COMPACT_WINDOW'))).toEqual([]);
  });
});

describe('session.compact', () => {
  it('installs a sub-agent frontier at an auto ask: [start, end line, F, H, ...tail] with the start and the tail objects unchanged, and the landed line (R34, R36)', async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 64_000, A1);
    await store(f, A1);
    const messages = transcript();
    const r = await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages }, async () => ({ skip: 'native ran' }));
    expect(r.messages).toHaveLength(6);
    expect(r.messages[0]).toBe(messages[0]); // the brief, by handle
    expect(r.messages[1]).toEqual({ role: 'assistant', text: START_END, toolUses: [] });
    expect(r.messages[2].text).toMatch(/^\[forward-compaction: facts\]/);
    expect(r.messages[2].text).toContain('Your brief is the first message above, kept verbatim.');
    expect(r.messages[2].text).not.toContain('## Your brief');
    expect(r.messages[3].text).toContain(`=== frontier ===\n${FRONTIER}\n=== end of frontier ===`);
    expect(r.messages.slice(4)).toEqual([messages[3], messages[4]]);
    expect(r.messages[4]).toBe(messages[3]);
    expect(r.tokensBefore).toBe(64_000); // the last reading, never an estimate beside it
    expect(r.tokensAfter).toBeUndefined(); // no character count stands in for it: the next reading measures it (M2)
    await step(f, 12_000, A1);
    expect(f.texts().filter((t) => t.includes('frontier landed'))).toEqual([]); // a chosen frontier is routine: logged, never on screen
    const landed = (await rows(f)).filter((r) => r.event === 'landed');
    expect(landed).toHaveLength(1);
    expect(landed[0]!.line).toContain('general-purpose a1b2c3 frontier landed — 64k → 12k context, measured;'); // both figures are readings: before the install and the first after
  });

  it('holds an auto ask with nothing stored below the ceiling (C9) and passes a manual one untouched (C1)', async () => {
    const f = await begin();
    await step(f, 64_000);
    const held = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
    expect(held).toEqual({ skip: "forward-compaction: holding Claude Code's compaction for main until its frontier is stored or the ceiling is reached" });
    await store(f);
    const manual = await f.dispatch('session.compact', { trigger: 'manual', messages: transcript() }, async () => ({ skip: 'native ran' }));
    expect(manual).toEqual({ skip: 'native ran' });
    expect(f.texts()).toContain("/compact ran Claude Code's own summary; main's stored frontier was dropped.");
  });

  it('installs a stored frontier whose call left the transcript, with the newest messages that fit, and warns (C8)', async () => {
    const f = await begin();
    await step(f, 64_000);
    await store(f, undefined, 'tu-old');
    const r = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-other') }, async () => ({ skip: 'native ran' }));
    expect(r.messages[1].text).toContain('=== frontier ===\n## Objective\nShip U5.');
    expect(r.messages[1].text).toContain('Your forward_compaction call is not in the transcript, so which transcript entries came after it is unknown');
    expect((await rows(f)).filter((row) => row.event === 'said').map((row) => row.line)).toContain("main's forward_compaction call tu-old is not in its transcript: its frontier installed with the newest messages that fit instead of every message after the call.");
  });

  it.each([[false, 'had no frontier'], [true, 'had not compacted its frontier']])('installs a mechanical wake at the ceiling with no compacted frontier (C10), one held %s: main %s', async (held, says) => {
    const f = await begin();
    if (held) expect((await step(f, 5_000), await store(f)).result).not.toContain('It installs');
    await step(f, 125_000);
    const r = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
    expect(r.messages[1].text).toMatch(/^\[forward-compaction: no frontier written by the model\]/);
    await step(f, 30_000);
    expect(f.texts().filter((t) => t.includes('mechanical wake installed'))).toEqual([]);
    expect(await logged(f, 'info', 'landed')).toEqual([`main ${says} at 125k (ceiling 120k) — mechanical wake installed, 125k → 30k context, measured.`]);
  });

  it("re-reads main's window after /model: the ceiling follows the new model's window", async () => {
    let window = 1_000_000;
    const f = await begin({ window: () => window, env: { FORWARD_COMPACTION_MAIN_CEILING: '' } });
    const mainStep = (tokens: number, model: string) =>
      f.dispatch('turn.step', { turnId: 't1', index: 0, model, messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
    await mainStep(40_000, 'claude-opus-5[1m]');
    window = 400_000;
    await mainStep(245_000, 'claude-opus-5');
    const r = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
    expect(r).toHaveProperty('messages');
    await mainStep(30_000, 'claude-opus-5');
    expect(await logged(f, 'info', 'landed')).toEqual([expect.stringMatching(/^main had no frontier at 245k \(ceiling 240k\)/)]);
  });

  it('passes a foreign party to Claude Code (C6)', async () => {
    const f = await begin();
    const r = await f.dispatch('session.compact', { trigger: 'auto', agentId: 'fork-1', messages: transcript() }, async () => ({ skip: 'native ran' }));
    expect(r).toEqual({ skip: 'native ran' });
  });

  it('installs a mechanical wake with the C11 line when building the wake throws (R35)', async () => {
    const f = await begin({ agents: () => 'not an array' });
    await spawn(f);
    await step(f, 64_000, A1);
    await store(f, A1);
    const r = await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' }));
    expect(r).toHaveProperty('messages');
    expect(fromFacts(r)[1]!.text).toMatch(/^\[forward-compaction: no frontier written by the model\]/);
    expect(f.texts().some((t) => /^error in session\.compact for general-purpose a1b2c3: .+; a mechanical wake was installed\.$/.test(t))).toBe(true);
    expect([r.tokensBefore, (await rows(f)).filter((row) => row.where === 'compactFailed').map((row) => [row.skills, row.storage])]).toEqual([64_000, [[{ carried: 0, listed: 0 }, 0]]]); // the same reading C1-C10 decides on, and the wake's counts
  });

  it("returns next(e)'s result when the mechanical wake throws too (R35)", async () => {
    const f = await begin();
    await step(f, 125_000); // past the ceiling: the mechanical wake reads the poisoned messages
    const poisoned = [{ role: 'user', get text(): string { throw new Error('unreadable message'); }, toolUses: [] }];
    const r = await f.dispatch('session.compact', { trigger: 'auto', messages: poisoned }, async () => ({ skip: 'native ran' }));
    expect(r).toEqual({ skip: 'native ran' });
    expect(f.texts()).toContain("error in session.compact for main: unreadable message; Claude Code's own summary ran.");
  });
});

describe('nudges (R37)', () => {
  it('appends the informative nudge to main\'s tool result at 51,000, and none again at 52,000', async () => {
    const f = await begin();
    await step(f, 51_000);
    const first = await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-1', file_path: '/x' }, async () => ({ result: 'file', context: ['other'] }));
    expect(first.context.at(-1)).toMatch(/^forward-compaction: context 51k and increasing\. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call /);
    expect(first.context[0]).toBe('other');
    await step(f, 52_000);
    const second = await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-2', file_path: '/x' }, async () => ({ result: 'file' }));
    expect(second.context ?? []).toEqual([]);
  });

  it('starts at 15% of the window and steps every 5%: 60k, then 80k on a 400k window, the second notice in its own words', async () => {
    const f = await begin({ window: 400_000, env: { FORWARD_COMPACTION_MAIN_CEILING: '', FORWARD_COMPACTION_MAIN_NUDGE_START: '', FORWARD_COMPACTION_MAIN_NUDGE_EVERY: '' } });
    const read = (id: string) => f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, file_path: '/x' }, async () => ({ result: 'file' }));
    await step(f, 59_999);
    expect((await read('tu-1')).context ?? []).toEqual([]);
    await step(f, 60_000);
    expect((await read('tu-2')).context?.at(-1)).toContain('context 60k and increasing.');
    await step(f, 79_999);
    expect((await read('tu-3')).context ?? []).toEqual([]);
    await step(f, 80_000);
    expect((await read('tu-4')).context?.at(-1)).toBe('forward-compaction: context 80k, and every request re-sends all of it. As soon as the step in hand has its result saved and checked, and before any reading for the next step, call mcp__forward-compaction__forward_compaction ' + nudgeArgs(f) + '. If the whole work finishes first, call it with the final report passed as reply, the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report: the call delivers the report as your final message and ends the turn. Only if mcp__forward-compaction__forward_compaction is missing from your tools, carry on without it.');
  });

  it('a held ask adds no nudge of its own: the level already delivered is not repeated', async () => {
    const f = await begin();
    const read = (id: string) => f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, file_path: '/x' }, async () => ({ result: 'file' }));
    await step(f, 64_000);
    expect((await read('tu-1')).context?.at(-1)).toContain('context 64k and increasing.');
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-none') }, async () => ({ skip: 'native ran' }));
    await step(f, 65_000);
    expect((await read('tu-2')).context ?? []).toEqual([]);
  });

  it('settles the floor over the first two readings after an install: an agent installed, read at 61k then 66k, is nudged next once it grew by its working room (the 30k start) past the larger, at 96k', async () => {
    const f = await begin();
    const read = (id: string) => f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, agentId: A1, file_path: '/x' }, async () => ({ result: 'file' }));
    await spawn(f);
    await step(f, 89_000, A1);
    await store(f, A1);
    const r = await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' }));
    expect(r).toHaveProperty('messages');
    await step(f, 61_000, A1);
    expect((await read('tu-1')).context ?? []).toEqual([]);
    await step(f, 66_000, A1);
    expect((await read('tu-2')).context ?? []).toEqual([]);
    await step(f, 95_999, A1);
    expect((await read('tu-3')).context ?? []).toEqual([]);
    await step(f, 96_000, A1);
    expect((await read('tu-4')).context?.at(-1)).toContain('context 96k and increasing.');
  });
});

describe('skill attribution (R38)', () => {
  it("attributes a skill.prompt during agent:a1's one Skill call to agent:a1, returns next(e) unchanged, and lists it in its wake, its text left out", async () => {
    const f = await begin();
    await spawn(f);
    const answer = { text: 'expanded skill', marker: 1 };
    let inner: unknown;
    await f.dispatch('tool.call', { tool: 'Skill', tool_use_id: 'tu-skill', agentId: A1, skill: 'rules' }, async () => {
      inner = await f.dispatch('skill.prompt', { skill: 'rules', text: 'RULES SKILL BODY', frontmatter: { description: 'The house rules.' }, source: 'projectSettings', path: '/s/rules/SKILL.md' }, async () => answer);
      return { result: 'loaded' };
    });
    expect(inner).toBe(answer);
    await step(f, 125_000, A1);
    const r = await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript('tu-none') }, async () => ({ skip: 'native ran' }));
    expect(fromFacts(r)[0]!.text).toContain('## Skills not carried\nTheir text is not in your context: load one again with the Skill tool before doing work it governs.\n- rules (projectSettings, /s/rules/SKILL.md): The house rules.');
    expect(fromFacts(r)[0]!.text).not.toContain('RULES SKILL BODY');
  });
});

describe('the log rows the hook writes reach their folds and levels', () => {

  it("folds main's held asks (C9) into the first skip row and one skips row", async () => {
    const f = await begin();
    for (let i = 0; i < 3; i++) {
      await step(f, 64_000 + i);
      await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
    }
    const asks = (await rows(f)).filter((r) => r.event === 'compact' || r.event === 'skips');
    expect(asks.map((r) => [r.event, r.party, r.decision ?? null, r.count ?? null])).toEqual([['compact', 'main', 'skip', null], ['skips', 'main', null, 2]]);
  });

  it('files the operational events at info, held asks folded, each said line once', async () => {
    const f = await begin();
    await step(f, 51_000);
    await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-1', file_path: '/x' }, async () => ({ result: 'file' }));
    for (let i = 0; i < 3; i++) {
      await step(f, 64_000 + i);
      await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
    }
    await store(f);
    const info = await level(f, 'info');
    expect(info.every((r) => r.level === 'info')).toBe(true);
    const events = info.map((r) => r.event);
    expect(events).toEqual(expect.arrayContaining(['nudge', 'stored', 'compact', 'skips']));
    expect(events.filter((e) => ['start', 'tool-registered', 'ignore', 'window'].includes(String(e)))).toEqual([]); // every process's own rows go to debug.jsonl
    expect(events.filter((e) => e === 'compact')).toHaveLength(1);
    expect(info.find((r) => r.event === 'skips')?.msg).toBe('2 more held compaction asks folded');
    expect(info.filter((r) => r.event === 'said')).toEqual([]);
  });

  it('files an unseen compaction as a warning and a failed compaction as an error', async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 120_000, A1);
    await step(f, 30_000, A1);
    await step(f, 125_000); // past the ceiling: the mechanical wake reads the poisoned messages
    const poisoned = [{ role: 'user', get text(): string { throw new Error('unreadable message'); }, toolUses: [] }];
    await f.dispatch('session.compact', { trigger: 'auto', messages: poisoned }, async () => ({ skip: 'native ran' }));
    expect((await level(f, 'warnings')).map((r) => r.event)).toContain('unseen-compaction');
    expect((await level(f, 'errors')).map((r) => r.event)).toContain('compact-error');
  });
});

describe('ignored models: FORWARD_COMPACTION_IGNORE_MODELS, Haiku by default', () => {
  const read = (f: Fake, id: string, agentId?: string) => f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, file_path: '/x', ...(agentId ? { agentId } : {}) }, async () => ({ result: 'file' }));
  const haikuStep = (f: Fake, tokens: number, agentId = A1) =>
    f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-haiku-4-5-20251001', messageCount: 4, ...(agentId ? { agentId } : {}) }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
  /** The shipped sub-agent sizes: a 200k max context, the ceiling at 80%, nudges from 165k every 65k, so past the 160k ceiling. */
  const defaults = { FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT: '', FORWARD_COMPACTION_SUBAGENT_CEILING: '', FORWARD_COMPACTION_SUBAGENT_NUDGE_START: '', FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY: '' };

  it("holds a Haiku sub-agent Claude Code asks at 64k, never compacting it there, and passes its ask to Claude Code's own summary at the 160k sub-agent ceiling, lower than the 250k ignore ceiling", async () => {
    const f = await begin({ env: { ...defaults, FORWARD_COMPACTION_SUBAGENT_NUDGE_START: '80k', FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY: '20k' } });
    await spawn(f);
    await haikuStep(f, 64_000);
    expect(await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' }))).toEqual({ skip: "forward-compaction: holding Claude Code's compaction for general-purpose a1b2c3: its model is on the ignore list, so Claude Code's own summary compacts it at its ceiling" });
    await haikuStep(f, 120_000);
    expect((await read(f, 'tu-1', A1)).context ?? []).toEqual([]); // past 80k, 100k and 120k: no nudge for an ignored model
    await haikuStep(f, 160_000);
    expect(await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' }))).toEqual({ skip: 'native ran' });
    const all = await rows(f);
    expect(all.filter((row) => row.event === 'compact').map((row) => [row.decision, row.why, row.tokens, row.ceiling, row.matched])).toEqual([['skip', 'ignored-model', 64_000, 160_000, 'haiku'], ['native', 'ceiling', 160_000, 160_000, 'haiku']]);
    expect(all.filter((row) => row.event === 'native').map((row) => [row.party, row.why, row.model, row.matched])).toEqual([[`agent:${A1}`, 'ceiling', 'claude-haiku-4-5-20251001', 'haiku']]);
  });

  it("with a working room of 60k and a step of 15k set, nudges a managed sub-agent on a 200k max context once it grew by that room, held two steps below its 160k ceiling (130k after a first reading of 79k), a step later as the last notice, and gives it the mechanical wake at 160k, its nudges then starting the room above the floor the wake's first two readings settle (101k after 40k and 41k)", async () => {
    const f = await begin({ env: { ...defaults, FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM: '60k', FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY: '15k' } });
    await spawn(f);
    const nudged: number[] = [];
    for (const tokens of [79_000, 100_000, 129_999, 130_000, 144_999, 145_000]) {
      await step(f, tokens, A1);
      const r = await read(f, `tu-${tokens}`, A1);
      expect(r.deny).toBeUndefined();
      if ((r.context ?? []).length > 0) nudged.push(tokens);
    }
    expect(nudged).toEqual([130_000, 145_000]);
    await step(f, 160_000, A1);
    expect(fromFacts(await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' })))[1]!.text).toMatch(/past the 160k ceiling/);
    for (const tokens of [40_000, 41_000, 100_999, 101_000]) (await step(f, tokens, A1), await read(f, `tw-${tokens}`, A1));
    expect((await rows(f)).filter((r) => r.event === 'nudge').map((r) => [r.tokens, r.level, r.notice, r.last, r.start, r.every])).toEqual([[130_000, 1, 1, false, 130_000, 15_000], [145_000, 2, 2, true, 130_000, 15_000], [101_000, 1, 1, false, 101_000, 15_000]]);
  });

  it("writes a managed sub-agent's floor at its first reading, and a restarted plugin reads it back: with a working room of 60k set, its nudges still start that room above it", async () => {
    const files: NonNullable<Script['files']> = {};
    const roomy = { ...defaults, FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM: '60k', FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY: '15k' };
    const before = await begin({ env: roomy, files });
    await spawn(before);
    await step(before, 40_000, A1);
    const kept = JSON.parse(files[join(before.home, '.local/state/forward-compaction', basename(before.home), 'session-1', 'agents', A1, 'state.json')]?.content ?? 'null');
    expect([kept?.floor, kept?.settled]).toEqual([40_000, true]);
    const after = await begin({ env: roomy, files, home: before.home });
    await spawn(after);
    await step(after, 99_999, A1);
    expect((await read(after, 'tu-1', A1)).context ?? []).toEqual([]);
    await step(after, 100_000, A1);
    await read(after, 'tu-2', A1);
    expect((await rows(after)).filter((r) => r.event === 'nudge').map((r) => [r.party, r.tokens, r.start])).toEqual([[`agent:${A1}`, 100_000, 100_000]]);
  });

  it("answers an ignored party's forward_compaction call with a fixed text, stores nothing, and leaves its next ask to Claude Code's own summary", async () => {
    const TEXT = 'Nothing stored: on this model Claude Code compacts your context by itself, and forward_compaction does nothing. Do not call it again. Continue your work.';
    const f = await begin({ env: defaults });
    await spawn(f);
    await haikuStep(f, 30_000);
    expect((await store(f, A1)).result).toBe(TEXT);
    expect((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-r', agentId: A1, ...SECTIONS, reply: 'Final report' }, async () => ({ result: 'not ours' }))).result).toBe(`${TEXT} Your reply was not delivered: write it as your message.`);
    await haikuStep(f, 64_000);
    expect(await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' }))).toMatchObject({ skip: expect.stringContaining('on the ignore list') });
    const all = await rows(f), declined = (reply: boolean) => ({ event: 'declined', party: `agent:${A1}`, model: 'claude-haiku-4-5-20251001', matched: 'haiku', tokens: 30_000, argChars: expect.any(Number), reply });
    expect([all.filter((row) => row.event === 'stored'), all.filter((row) => row.event === 'declined').map(({ ts, ...row }) => row), all.filter((row) => row.event === 'compact').map((row) => [row.decision, row.why])]).toMatchObject([[], [declined(false), declined(true)], [['skip', 'ignored-model']]]);
    await step(f, 30_000, A1);
    expect([(await store(f, A1, 'tu-s')).result.split('\n')[6], (await rows(f)).filter((row) => row.event === 'stored').length]).toEqual([expect.stringMatching(/^Frontier updated\. /), 1]); // a managed party's call still stores
  });

  it("gives main no nudge and no ceiling until its window is read, and manages it against FORWARD_COMPACTION_MAIN_MAX_CONTEXT when that is set", async () => {
    const unread = await begin({ window: () => { throw new Error('usage unavailable'); } });
    await step(unread, 51_000);
    expect((await read(unread, 'tu-1')).context ?? []).toEqual([]);
    await step(unread, 900_000);
    expect(await unread.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }))).toMatchObject({ skip: expect.stringContaining('holding') });
    const set = await begin({ window: () => { throw new Error('usage unavailable'); }, env: { FORWARD_COMPACTION_MAIN_MAX_CONTEXT: '400k' } });
    await step(set, 51_000);
    expect((await read(set, 'tu-1')).context?.at(-1)).toContain('context 51k and increasing.');
  });
});

describe('a resumed sub-agent with no reading yet', () => {
  it('is held as no-reading at its first ask, gets no nudge, then is managed against its max context once its step reads', async () => {
    const f = await begin({ agents: () => [{ id: A1, type: 'code-builder', status: 'running', description: 'one' }], env: { FORWARD_COMPACTION_SUBAGENT_CEILING: '60%', FORWARD_COMPACTION_SUBAGENT_NUDGE_START: '15%', FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY: '5%' } });
    const read = (id: string) => f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, agentId: A1, file_path: '/x' }, async () => ({ result: 'file' }));
    const big = [...transcript('tu-none'), { role: 'user', text: 'z'.repeat(660_000), toolUses: [], handle: 'h5' }];
    expect(await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: big }, async () => ({ skip: 'native ran' }))).toEqual({ skip: "forward-compaction: holding Claude Code's compaction for code-builder a1b2c3: it has no reading yet, and its next reading decides" });
    expect((await read('tu-1')).context ?? []).toEqual([]);
    await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-5-5', messageCount: 4, agentId: A1 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(189_000) }));
    expect((await read('tu-2')).context?.at(-1)).toContain('context 189k and increasing.');
    expect((await read('tu-2')).context ?? []).toEqual([]);
    expect(await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: big }, async () => ({ skip: 'native ran' }))).toMatchObject({ skip: expect.stringContaining('until its frontier is stored') });
    const compacts = (await rows(f)).filter((row) => row.event === 'compact');
    expect(compacts.map((row) => [row.decision, row.why, row.tokens])).toEqual([['skip', 'no-reading', null], ['skip', 'waiting', 189_000]]); // the second ask is held for another reason, so it is a row of its own
    expect(f.texts().some((t) => /mechanical wake/.test(t))).toBe(false);
  });
});

describe("a reading includes the response's own output (H1)", () => {
  it('nudges, stores and asks on 147.0K input + 12,878 output: the 159.9K the next request carries', async () => {
    const f = await begin({ env: { FORWARD_COMPACTION_MAIN_NUDGE_START: '150000', FORWARD_COMPACTION_MAIN_NUDGE_EVERY: '50000', FORWARD_COMPACTION_MAIN_CEILING: '600000' } });
    await step(f, 147_000, undefined, 12_878);
    const nudged = await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-1', file_path: '/x' }, async () => ({ result: 'ok' }));
    expect(nudged.context?.at(-1)).toContain('context 160k and increasing.');
    await store(f);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-none') }, async () => ({ skip: 'native ran' }));
    const logged = await rows(f);
    expect(logged.filter((r) => r.event === 'nudge')).toEqual([expect.objectContaining({ level: 1, tokens: 159_878 })]);
    expect(logged.filter((r) => r.event === 'stored')).toEqual([expect.objectContaining({ tokens: 159_878 })]);
  });
});

describe('an ignore row records each judgement once (H3)', () => {
  const judged = async (f: Fake) => (await rows(f)).filter((r) => r.event === 'ignore').map((r) => [r.party, r.model ?? null, r.judged, r.matched]);

  it('records main unknown until a step names its model and a sub-agent judged on the model its spawn resolved, managed once named, and nothing again while that holds', async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 20_000, A1, undefined, 'claude-sonnet-5-5');
    await step(f, 21_000, A1, undefined, 'claude-sonnet-5-5');
    await step(f, 22_000);
    expect(await judged(f)).toEqual([['main', null, 'unknown', null], ['agent:a1b2c3d4e5', 'sonnet', 'managed', null], ['main', 'claude-sonnet-4-5', 'managed', null]]);
  });

  it('records an agent resumed with no spawn as unknown, then ignored with the entry its Haiku model matched, never managed between', async () => {
    const f = await begin();
    await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' }));
    await step(f, 30_000, A1, undefined, 'claude-haiku-4-5');
    expect((await judged(f)).filter(([party]) => party === `agent:${A1}`)).toEqual([[`agent:${A1}`, null, 'unknown', null], [`agent:${A1}`, 'claude-haiku-4-5', 'ignored', 'haiku']]);
  });

  it('reaches the debug log, never info.jsonl, and every decision row the debug log too', async () => {
    const f = await begin();
    await rows(f);
    const dir = join(f.home, '.local/state/forward-compaction/logs');
    for (let i = 0; i < 50 && !existsSync(join(dir, 'debug.jsonl')); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    const level = (file: string) => readFileSync(join(dir, file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const debug = level('debug.jsonl');
    expect(debug.filter((r) => r.event === 'ignore')).toEqual([expect.objectContaining({ level: 'debug', detail: expect.objectContaining({ party: 'main', judged: 'unknown', matched: null }) })]);
    expect(existsSync(join(dir, 'info.jsonl')) ? level('info.jsonl').filter((r) => r.event === 'ignore') : []).toEqual([]);
    expect(debug.find((r) => r.event === 'row:ignore')).toMatchObject({ level: 'debug', detail: { event: 'ignore', party: 'main', judged: 'unknown' } });
    expect(debug.find((r) => r.event === 'session.usage')).toMatchObject({ detail: { window: 1_000_000, autoCompactThreshold: 63_000, rawMaxTokens: 100_000, autocompactSource: 'env' } });
    expect(debug.find((r) => r.event === 'options')?.detail).toMatchObject({ ignoreModels: ['haiku'], debug: true, subagent: { maxContext: 1_000_000 } });
    expect(debug.find((r) => r.event === 'hook')).toMatchObject({ detail: { hook: 'session.start', party: 'main' } });
  });

  it('writes no debug row with FORWARD_COMPACTION_DEBUG=0', async () => {
    const f = await begin({ env: { FORWARD_COMPACTION_DEBUG: '0' } });
    await step(f, 20_000);
    expect((await rows(f)).filter((r) => r.event === 'ignore').map((r) => r.judged)).toEqual(['unknown', 'managed']); // the decision log ran
    expect(existsSync(join(f.home, '.local/state/forward-compaction/logs/debug.jsonl'))).toBe(false);
  });
});

describe('a folded skips row is stamped once (H2)', () => {
  it('carries one timestamp in the decision log and the level log', async () => {
    const real = Date.prototype.toISOString;
    let ms = 0;
    // Every stamp of the present a new instant; a stamp already given (2026-10-24) re-serializes as itself.
    Date.prototype.toISOString = function (this: Date) { return real.call(this.getTime() < Date.UTC(2026, 9, 25) ? this : new Date(Date.UTC(2026, 9, 24, 0, 0, 0, ++ms % 1000))); };
    try {
      const f = await begin();
      for (let i = 0; i < 3; i++) {
        await step(f, 64_000 + i);
        await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
      }
      const decisions = (await rows(f)).filter((r) => r.event === 'skips');
      const path = join(f.home, '.local/state/forward-compaction/logs/info.jsonl');
      for (let i = 0; i < 50 && !existsSync(path); i++) await new Promise((resolve) => setTimeout(resolve, 10));
      const info = readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === 'skips');
      expect(decisions).toHaveLength(1);
      expect(info).toHaveLength(1);
      expect(info[0].ts).toBe(decisions[0]!.ts);
    } finally {
      Date.prototype.toISOString = real;
    }
  });
});


describe('audit r4: readings only, measured landed lines, the milestone nudge, load_files carried whole, own agents', () => {
  const read = (f: Fake, id: string, chars = 4, agentId?: string) => f.dispatch('tool.call', { tool: 'Read', tool_use_id: id, file_path: '/x', ...(agentId ? { agentId } : {}) }, async () => ({ result: 'x'.repeat(chars) }));
  const ask = (f: Fake, messages: unknown[], agentId?: string) => f.dispatch('session.compact', { trigger: 'auto', messages, ...(agentId ? { agentId } : {}) }, async () => ({ skip: 'native ran' }));
  // A landed line, chosen frontier or mechanical wake, is a logged row only; the screen never shows it.
  const landedLines = (f: Fake) => f.texts().filter((t) => t.includes('frontier landed') || t.includes('mechanical wake installed'));
  const frontierLanded = async (f: Fake) => (expect(landedLines(f)).toEqual([]), (await rows(f)).filter((r) => r.event === 'landed').map((r) => r.line));
  const installAgent = async (f: Fake) => {
    await spawn(f);
    await step(f, 64_000, A1);
    await store(f, A1);
    return ask(f, transcript(), A1);
  };

  it('M1 nudges on the last reading alone: results delivered since it add nothing until the next reading, and main past its finish start, one nudge step above its floor, reads the finish notice once', async () => {
    const f = await begin({ env: { FORWARD_COMPACTION_MAIN_NUDGE_START: '150000', FORWARD_COMPACTION_MAIN_NUDGE_EVERY: '50000', FORWARD_COMPACTION_MAIN_CEILING: '600000' } });
    await step(f, 76_800); // main's floor: its finish notice waits one nudge step, 50k, above it
    expect((await read(f, 'tu-floor')).context ?? []).toEqual([]);
    await step(f, 126_799);
    expect((await read(f, 'tu-below')).context ?? []).toEqual([]);
    await step(f, 126_800);
    expect((await read(f, 'tu-1', 70_000)).context).toEqual(['forward-compaction: context 127k. Nothing to do yet. When the whole work is finished, call mcp__forward-compaction__forward_compaction with your final report passed as reply, so the user\'s reply meets a small context: the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report. The call delivers the report as your final message and ends the turn. Only if mcp__forward-compaction__forward_compaction is missing from your tools, carry on without it.']);
    expect((await read(f, 'tu-2', 77_000)).context ?? []).toEqual([]);
    await step(f, 173_100);
    expect((await read(f, 'tu-3')).context?.at(-1)).toContain('context 173k and increasing.');
    expect((await rows(f)).filter((r) => r.event === 'nudge' || r.event === 'finish-notice')).toEqual([expect.objectContaining({ event: 'finish-notice', party: 'main', tokens: 126_800, start: 100_000 }), expect.objectContaining({ event: 'nudge', level: 1, notice: 1, last: false, tokens: 173_100 })]);
  });

  it('M1 stores the frontier at the last reading, and neither the receipt nor the wake prints a size for the call', async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 41_200, A1);
    await read(f, 'tu-1', 70_000, A1);
    const r = await store(f, A1);
    expect(r.result).toContain("it installs at Claude Code's next ask, from about 63k context. The newest messages after this call that fit are kept verbatim behind it");
    expect(r.result).not.toContain('you are at');
    const wake = await ask(f, transcript(), A1);
    expect(fromFacts(wake)[1]!.text.startsWith('[forward-compaction: frontier] Below is your frontier as forward-compaction holds it: continue from its ## Next.')).toBe(true);
    expect((await rows(f)).filter((row) => row.event === 'stored')).toEqual([expect.objectContaining({ tokens: 41_200 })]);
  });

  it('M1 decides the ceiling on the reading, and holds an ask with no reading as no-reading, never on a character count', async () => {
    const f = await begin();
    await step(f, 110_000);
    const jumped = [...transcript(), { role: 'assistant', text: 'reading', toolUses: [{ tool_use_id: 'r1', tool: 'Read', input: {} }], handle: 'h5' },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'r1', text: 'z'.repeat(175_000) }], handle: 'h6' }];
    expect(await ask(f, jumped)).toEqual({ skip: "forward-compaction: holding Claude Code's compaction for main until its frontier is stored or the ceiling is reached" });
    await spawn(f);
    expect(await ask(f, jumped, A1)).toMatchObject({ skip: expect.stringContaining('it has no reading yet') });
    const compacts = (await rows(f)).filter((r) => r.event === 'compact');
    expect(compacts.map((r) => [r.party, r.tokens, r.why, 'estimated' in r])).toEqual([['main', 110_000, 'waiting', false], [`agent:${A1}`, null, 'no-reading', false]]);
  });

  it('M2 writes the landed line at the first reading after the install, measured, beside a landed row, and its card draws the same after a plugin reload and a resume', async () => {
    const state = new Map<string, { value: unknown; version: number; lasts?: string }>(), f = await begin({ state }), cardsKey = JSON.stringify({ plugin: 'forward-compaction', key: 'cards' });
    const head: string = (await installAgent(f)).messages.find((m: { text: string }) => m.text.startsWith('[forward-compaction: frontier]')).text, props = { text: head, origin: { kind: 'coordinator' }, isExpanded: false }, draw = (g: Fake) => g.dispatch('ui.render', { surface: 'terminal', component: 'UserMessage', requestId: 'm1', props }, async () => 'the engine');
    const pending = { before: 64_000, estimate: 64_326, window: 1_000_000, items: 2, chars: 50, facts: 0, storage: 0, skills: [] }; expect([await draw(f), await draw(await begin({ state }))]).toEqual([wakeRow(props, pending), wakeRow(props, pending)]); // until a request measures it, the card draws the size estimated at the install, the same after a plugin reload
    // The first request after the install: 41k of context, 30k of it read from the prompt cache and 10,998 written; one landed line at that reading, never at the second.
    await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, agentId: A1 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', usage: { input_tokens: 2, cache_read_input_tokens: 30_000, cache_creation_input_tokens: 10_998 } }));
    await step(f, 42_000, A1);
    expect(await frontierLanded(f)).toEqual([expect.stringMatching(new RegExp(`^general-purpose a1b2c3 frontier landed — 64k → 41k context, measured; ${FRONTIER.length} characters, \\d+ facts, 2 transcript entries kept verbatim\\.$`))]);
    const all = await rows(f);
    expect([all.filter((r) => r.event === 'compact' && r.decision === 'install').length, all.filter((r) => r.event === 'landed')]).toEqual([1, [expect.objectContaining({ party: `agent:${A1}`, kind: 'frontier', before: 64_000, after: 41_000, read: 30_000, written: 10_998 })]]);
    // The wake's folded row draws those sizes as its card, kept in the session's state, so the reloaded plugin draws it the same; Claude Code was asked once, at the measuring, to draw the rows again.
    const card = { before: 64_000, after: 41_000, window: 1_000_000, items: 2, chars: 50, facts: 0, storage: 0, skills: [] };
    expect([await draw(f), await draw(await begin({ state }))]).toEqual([wakeRow(props, card), wakeRow(props, card)]);
    // A resume brings back only what was kept with the conversation: the cards alone (each party's facts and values are in its folder), never the kept copies, whose originals a resumed chat does not draw. A reloaded plugin that could not read the tables writes nothing over them, however much it installs.
    const kept = new Map([...state].filter(([, held]) => held.lasts === 'transcript')), cards = state.get(cardsKey);
    expect([[...kept.keys()], await draw(await begin({ state: kept }, 'resume'))]).toEqual([[cardsKey], wakeRow(props, card)]);
    expect([(await installAgent(await begin({ state, stateGet: (ref) => (ref.key === 'cards' ? Promise.reject(new Error('state read failed')) : undefined) }))).messages.length > 0, state.get(cardsKey)]).toEqual([true, cards]);
    expect(f.invalidated).toEqual(['ui.render']);
  });

  it('M2 says at an agent end with no reading after its install that the size after was never measured', async () => {
    const f = await begin();
    await installAgent(f);
    await f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', agentId: A1 }, async () => ({ text: 'done' }));
    expect(await frontierLanded(f)).toEqual([expect.stringMatching(/^general-purpose a1b2c3 frontier landed — 64k → unknown context \(it ended before a request after the install measured it\); /)]);
    expect((await rows(f)).filter((r) => r.event === 'landed')).toEqual([expect.objectContaining({ before: 64_000, after: null })]);
  });

  it('M2 holds the mechanical line for the measured reading too, and says so at session end when none came', async () => {
    const f = await begin();
    await step(f, 125_000);
    expect(await ask(f, transcript())).toHaveProperty('messages');
    await step(f, 30_000);
    await step(f, 125_000);
    await ask(f, transcript());
    expect(await frontierLanded(f)).toEqual([
      'main had no frontier at 125k (ceiling 120k) — mechanical wake installed, 125k → 30k context, measured.',
      'main had no frontier at 125k (ceiling 120k) — mechanical wake installed, 125k → unknown context (it ended before a request after the install measured it).',
    ]);
  });

  it('M3 nudges with the milestone wording, asking a party that holds nothing for a first frontier, verbatim', async () => {
    const f = await begin();
    await step(f, 51_000);
    expect((await read(f, 'tu-1')).context?.at(-1)).toBe('forward-compaction: context 51k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call mcp__forward-compaction__forward_compaction ' + nudgeArgs(f) + '. If the whole work finishes first, call it with the final report passed as reply, the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report: the call delivers the report as your final message and ends the turn. Only if mcp__forward-compaction__forward_compaction is missing from your tools, carry on without it.');
  });

  it("L6 stores and carries every load file, with no room and no count cap, each up to 250 lines with where to Read the rest", async () => {
    const [big, mid, many] = ['/work/big.md', '/work/mid.md', Array.from({ length: 10 }, (_, i) => `/work/f${i}.md`)];
    const lines = Array.from({ length: 400 }, (_, i) => `b${i + 1}`).join('\n');
    let chars = 60_000;
    const messages = () => [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(chars) }] }];
    const f = await begin({ messages, files: { [big]: { content: lines }, [mid]: { content: 'm'.repeat(2_000_000) }, ...Object.fromEntries(many.map((p) => [p, { content: p }])) } });
    await spawn(f);
    await step(f, 24_000, A1);
    chars = 160_000;
    await step(f, 64_000, A1);
    const r = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', agentId: A1, ...SECTIONS, load_files: [mid, big, ...many].map((path) => ({ path, why: 'needed' })) }, async () => ({ result: 'not ours' }));
    expect(r.result).toContain('\nFrontier stored with 12 files to load. ');
    const wake = fromFacts(await ask(f, transcript(), A1))[0]!.text;
    expect(wake).toContain('## Files you asked to carry\n### /work/mid.md — needed\n' + 'm'.repeat(2_000_000));
    expect(wake).toContain('### /work/big.md lines 1-250 — needed\nb1\n');
    expect(wake).toContain('\nb250\n[150 more lines not carried: Read /work/big.md from line 251]');
    for (const p of many) expect(wake).toContain(`### ${p} — needed\n${p}`);
    expect(wake).not.toContain('## Files not carried');
  });

  it("M5 lists only a sub-agent's own children in its wake, and every agent in main's", async () => {
    const [B, C] = ['b9c8d7e6f5', 'c1c2c3c4c5'];
    const f = await begin({ agents: () => [
      { id: A1, type: 'general-purpose', status: 'running', description: 'one' },
      { id: B, type: 'code-builder', status: 'running', description: 'sibling' },
      { id: C, type: 'collector', status: 'running', description: 'child', parentId: A1 },
    ] });
    const sub = fromFacts(await installAgent(f))[0]!.text;
    expect(sub).toContain(`## Agents, listed at install\n- ${C} collector running: child`);
    expect(sub).not.toContain(B);
    await step(f, 125_000);
    expect((await ask(f, transcript())).messages[0].text).toContain(`## Agents, listed at install\n- ${A1} general-purpose running: one\n- ${B} code-builder running: sibling\n- ${C} collector running: child`);
  });
});

describe('the ratio is measured on the growth since the base, so the fixed overhead cancels', () => {
  const ask = (f: Fake, messages: unknown[], agentId?: string) => f.dispatch('session.compact', { trigger: 'auto', messages, ...(agentId ? { agentId } : {}) }, async () => ({ skip: 'native ran' }));
  const BRIEF = 'b'.repeat(12_000);
  /** A sub-agent transcript in row form (`e.messages`): its brief, `grown` characters of work before its forward_compaction call `id`, the result and two messages after. */
  const work = (grown: number, id = 'tu-h') => [
    { role: 'user', text: BRIEF, toolUses: [], handle: 'h0' },
    { role: 'assistant', text: 'w'.repeat(grown), toolUses: [{ tool_use_id: id, tool: FORWARD, input: SECTIONS }], handle: 'h1' },
    { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: 'Frontier stored' }], handle: 'h2' },
    { role: 'assistant', text: 'reading on after the frontier', toolUses: [], handle: 'h3' },
    { role: 'user', text: 'a later note', toolUses: [], handle: 'h4' },
  ];
  /** A live window of `n` characters in Messages API form, as `$.session.messages({ as: 'api' })` answers. */
  const window = (n: number) => [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(n) }] }];
  /** The session's row history past the 4096 entries `$.session.messages()` answers: the same newest 4096 at every read. */
  const HISTORY = Array.from({ length: 4096 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'h'.repeat(100), toolUses: [] }));
  /** The debug rows of `event`, read once session.end has flushed them. */
  async function debugRows(f: Fake, event: string): Promise<Record<string, unknown>[]> {
    await rows(f);
    const file = join(f.home, '.local/state/forward-compaction/logs/debug.jsonl');
    for (let i = 0; i < 50 && !existsSync(file); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === event).map((r) => r.detail);
  }
  /**
   * A sub-agent spawned with the 12,000-character brief, its base taken at `baseTokens` over the brief alone. The api read
   * answers the live window `set` holds; the row read the 4096-entry history, never the window.
   */
  async function agent(baseTokens: number, script: Script = {}) {
    let live: unknown = window(12_000);
    const f = await begin({ ...script, messages: (args) => ((args as { as?: string } | undefined)?.as === 'api' ? live : HISTORY) });
    await spawn(f, A1, BRIEF);
    await step(f, baseTokens, A1);
    return { f, set: (next: unknown) => void (live = next) };
  }

  it('carries a 12,000-character brief whole for a sub-agent with 40k tokens of overhead growing 2.5 characters a token', async () => {
    const { f, set } = await agent(44_800); // 40k of system prompt and tools, plus the brief's 4,800
    set(window(60_000));
    await step(f, 64_000, A1); // 19,200 tokens grown: 48,000 characters at 2.5
    await store(f, A1);
    const wake = await ask(f, work(48_000), A1);
    expect(wake.messages[0].text).toBe(BRIEF); // whole: the sub-agent's first message, kept by handle
    expect(await debugRows(f, 'wake')).toEqual([expect.objectContaining({ party: `agent:${A1}`, start: 2, kept: 2 })]); // the brief and its end line before the facts, two messages after the call
    expect(await debugRows(f, 'ratio')).toEqual([expect.objectContaining({ party: `agent:${A1}`, at: 'compact', baseChars: 12_000, baseTokens: 44_800, chars: 60_000, reading: 64_000, ratio: 2.5 })]);
  });

  it('measures the live window past 4096 row entries: the api read, never the newest 4096 rows, and never e.messages', async () => {
    const { f, set } = await agent(44_800);
    set(window(60_000));
    await step(f, 64_000, A1);
    await store(f, A1);
    await ask(f, work(400_000), A1); // e.messages counts 412k characters: not the read
    expect(await debugRows(f, 'ratio')).toEqual([expect.objectContaining({ baseChars: 12_000, chars: 60_000, ratio: 2.5 })]);
  });

  it('takes the first reading after an install as the new base', async () => {
    const { f, set } = await agent(44_800);
    set(window(60_000));
    await step(f, 64_000, A1);
    await store(f, A1);
    await ask(f, work(48_000), A1);
    set(window(30_000)); // the wake, the live window after the install
    await step(f, 41_000, A1); // the first reading after the install
    await step(f, 41_000, A1); // the second settles the floor
    set(window(30_000 + 30_000 * 3));
    await step(f, 71_000, A1); // the 30k nudge start above the floor: a call compacts again
    await store(f, A1, 'tu-2');
    await ask(f, work(30_000 * 3, 'tu-2'), A1);
    const bases = await debugRows(f, 'ratio-base');
    expect(bases).toEqual([{ party: `agent:${A1}`, chars: 12_000, tokens: 44_800 }, { party: `agent:${A1}`, chars: 30_000, tokens: 41_000 }]);
    expect((await debugRows(f, 'ratio')).at(-1)).toMatchObject({ baseChars: 30_000, baseTokens: 41_000, chars: 120_000, reading: 71_000, ratio: 3 });
  });

  it('leaves the ratio unmeasured, and every section uncapped, while the growth is under the minimum', async () => {
    const { f, set } = await agent(60_000);
    set(window(13_000));
    await step(f, 63_000, A1); // 3,000 tokens grown, under RATIO_MIN_GROWTH
    await store(f, A1);
    const wake = await ask(f, work(1_000), A1);
    expect(wake.messages[0].text).toBe(BRIEF); // whole: the sub-agent's first message, kept by handle
    expect(await debugRows(f, 'ratio-unmeasured')).toEqual([expect.objectContaining({ party: `agent:${A1}`, why: 'below-min-growth', baseChars: 12_000, baseTokens: 60_000, chars: 13_000, reading: 63_000 })]);
  });

  it('leaves a ratio outside the sanity range unmeasured, its row naming the ratio and its four inputs', async () => {
    const { f, set } = await agent(44_800);
    set(window(212_000));
    await step(f, 64_000, A1);
    await store(f, A1);
    const wake = await ask(f, work(200_000), A1);
    expect(wake.messages[0].text).toBe(BRIEF); // whole: the sub-agent's first message, kept by handle
    const [row] = await debugRows(f, 'ratio-unmeasured');
    expect(row).toMatchObject({ party: `agent:${A1}`, at: 'compact', why: 'out-of-range', baseChars: 12_000, baseTokens: 44_800, chars: 212_000, reading: 64_000 });
    expect(row!.delta).toBeCloseTo(200_000 / 19_200, 6);
  });

  it("leaves the ratio unmeasured on an agent's deny, its row naming the deny", async () => {
    const f = await begin({ messages: () => ({ deny: 'agent a1b2c3d4e5 finished; no transcript saved' }) });
    await spawn(f, A1, BRIEF);
    await step(f, 44_800, A1);
    await step(f, 64_000, A1);
    await store(f, A1);
    const wake = await ask(f, work(48_000), A1);
    expect(wake.messages[0].text).toBe(BRIEF); // whole: the sub-agent's first message, kept by handle
    expect(await debugRows(f, 'session.messages-denied')).toContainEqual({ party: `agent:${A1}`, deny: 'agent a1b2c3d4e5 finished; no transcript saved' });
    expect(await debugRows(f, 'ratio-unmeasured')).toEqual([expect.objectContaining({ party: `agent:${A1}`, why: 'no-base', chars: null })]);
  });
  it('backs off reading a denied window instead of reading it again on every step', async () => { let reads = 0; const f = await begin({ messages: () => (reads++, { deny: 'agent a1b2c3d4e5 finished' }) }); await spawn(f, A1, BRIEF); for (let i = 0; i < 10; i++) await step(f, 44_800 + i * 1_000, A1); expect([reads > 0, reads <= 4]).toEqual([true, true]); });
});
