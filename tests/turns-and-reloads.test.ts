import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fakeEngine, typePrompt, usage, type Script } from './fakes/engine.ts';
import { PROMPT_WORDS_KEPT } from '../plugins/handoff-compaction/src/ledger.ts';
import { fromFacts, store, transcript } from './fakes/session.ts';

// The adapter's wiring of session-lifetime facts: a new turn ends the request-too-long inference (D8), the user's
// messages outlive a plugin reload through the host's session state, finished tool calls record the party's work, and a
// sub-agent far past its nudges has every call run, unrefused.

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

async function begin(script: Script = {}, reason = 'startup'): Promise<Fake> {
  const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_MAIN_CEILING: '120000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '30000', HANDOFF_COMPACTION_MAIN_NUDGE_EVERY: '10000' };
  const f = fakeEngine({ window: 1_000_000, ...script, env: { ...env, ...script.env } });
  fakes.push(f);
  await f.dispatch('session.start', { reason }, async () => ({}));
  return f;
}

const step = (f: Fake, tokens: number) =>
  f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
const messages = [
  { role: 'user', text: 'start', toolUses: [], handle: 'h0' },
  { role: 'assistant', text: 'working', toolUses: [], handle: 'h1' },
];
const ask = (f: Fake) => f.dispatch('session.compact', { trigger: 'auto', messages }, async () => ({ skip: 'native ran' }));
const WAITING = { skip: "handoff-compaction: holding Claude Code's compaction for main until its frontier is stored or the ceiling is reached" };

describe('a request too long (D8)', () => {
  it('reads a second held ask with no step between as too long inside a turn, but not across a new turn', async () => {
    const f = await begin();
    await step(f, 110_000);
    expect(await ask(f)).toEqual(WAITING);
    await f.dispatch('turn.start', { text: '', turnId: 't2' }, async () => ({}));
    expect(await ask(f)).toEqual(WAITING);
    const r = await ask(f); // the same turn, no step between: too long, so the mechanical wake
    expect(r.messages[1].text).toMatch(/^\[handoff-compaction: no frontier written by the model\].*Claude Code reported your request too long/);
  });
});

type Held = Map<string, { value: unknown; version: number; lasts?: string }>;
/** The two ways a party's process starts again over the same files: a plugin reload keeps every `$.state` value, a resume
 *  only those kept with the conversation. */
const restarts: [string, (held: Held) => Held, string][] = [
  ['a plugin reload', (held) => held, 'startup'],
  ['a resume, which brings back only what was kept with the conversation', (held) => new Map([...held].filter(([, v]) => v.lasts === 'transcript')), 'resume'],
];

describe('a session across a restart', () => {
  const before = async (f: Fake) => {
    await typePrompt(f, 'typed before the restart');
    await f.dispatch('tool.call', { tool: 'Skill', tool_use_id: 'tu-skill', skill: 'god-speed' }, async () => {
      await f.dispatch('skill.prompt', { skill: 'god-speed', text: 'GOD SPEED BODY', frontmatter: {} }, async () => ({ text: 'GOD SPEED BODY' }));
      return { result: 'loaded' };
    });
    await f.dispatch('tool.call', { tool: 'Edit', tool_use_id: 'tu-edit', file_path: '/w/edited.ts' }, async () => ({ result: {}, text: 'ok' }));
    await f.dispatch('tool.call', { tool: 'Bash', tool_use_id: 'tu-bash', command: 'make check', description: 'Run the checks' }, async () => ({ result: 'ok' }));
    await step(f, 64_000);
    await store(f);
  };
  const after = async (f: Fake) => {
    await typePrompt(f, 'typed after the restart');
    await step(f, 125_000);
    const r = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
    return r.messages.map((m: { text: string }) => m.text.replaceAll(f.home, '{home}'));
  };

  it.each(restarts)('wakes after %s with the facts, frontier and skills of a process that never stopped', async (_name, kept, reason) => {
    const still = await begin();
    await before(still);
    const woken = await after(still);
    for (const fact of [
      '## Arrived after you wrote your frontier: you have not read these yet\n### 2026-10-23T12:00:00.000Z (user)\ntyped after the restart\n',
      "## The user's messages, oldest first (1 of 1 recorded)\n### 2026-10-23T12:00:00.000Z\ntyped before the restart\n",
      '## Skills not carried\nTheir text is not in your context: load one again with the Skill tool before doing work it governs.\n- god-speed (unknown source)\n',
      '## Files touched, newest first (R read, E edited, W written)\nE /w/edited.ts\n',
      '## Shell commands you ran, newest first\n### Run the checks\nmake check\n',
    ]) expect(woken[0]).toContain(fact);
    expect(woken[1]).toContain('## Objective\nShip U5.');
    const state: Held = new Map(), files = {};
    const first = await begin({ state, files });
    await before(first);
    expect(await after(await begin({ state: kept(state), files, home: first.home }, reason))).toEqual(woken);
  });

  it.each([
    [restarts[0]![0], restarts[0]![1], restarts[0]![2], '## Background shells and crons (session-wide, from the Stop event 0s before install)\n- shell b7 running: sleep 1800'],
    [restarts[1]![0], restarts[1]![1], restarts[1]![2], '## Background shells and crons\n(unknown: no Stop event yet in this process)'],
  ])('carries the background shells across %s only when its process is the same', async (_name, kept, reason, shells) => {
    const state: Held = new Map(), files = {};
    const first = await begin({ state, files });
    await first.dispatch('classic.Stop', { background_tasks: [{ id: 'b7', type: 'shell', status: 'running', description: 'Sleep', command: 'sleep 1800' }], session_crons: [] }, async () => ({}));
    const f = await begin({ state: kept(state), files, home: first.home }, reason);
    await step(f, 125_000);
    expect((await ask(f)).messages[0].text).toContain(shells);
  });

  it('wakes a chat resumed from a build that kept no record on disk with the facts its transcript holds', async () => {
    const home = mkdtempSync(join(tmpdir(), 'fc-resumed-'));
    const at = (minute: number) => `2026-10-23T11:${String(minute).padStart(2, '0')}:00.000Z`;
    const rows = [
      { type: 'user', timestamp: at(1), origin: { kind: 'human' }, message: { role: 'user', content: 'typed before this build' } },
      { type: 'assistant', timestamp: at(2), message: { role: 'assistant', content: [{ type: 'text', text: 'the reply to it' }] } },
      { type: 'assistant', timestamp: at(2), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu-e', name: 'Edit', input: { file_path: '/w/edited-earlier.ts' } }] } },
      { type: 'user', timestamp: at(3), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu-e', content: 'ok' }] } },
      { type: 'user', timestamp: '2026-10-23T12:00:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: 'typed after the resume' } }, // the running turn's prompt, as Claude Code writes it
    ];
    mkdirSync(join(home, '.claude/projects/p'), { recursive: true });
    writeFileSync(join(home, '.claude/projects/p/session-1.jsonl'), rows.map((r) => JSON.stringify({ parentUuid: null, ...r })).join('\n') + '\n');
    const files = { [join(home, '.local/state/handoff-compaction', basename(home), 'session-1/floor.json')]: { content: '{"floor": 42000, "settled": true}' } }; // the folder the earlier build wrote
    const f = await begin({ home, files }, 'resume');
    await typePrompt(f, 'typed after the resume');
    await step(f, 125_000);
    const facts = (await ask(f)).messages[0].text;
    expect(facts).toContain(`## The user's messages, oldest first (2 of 2 recorded)\n### ${at(1)}\n(your reply: look_back entry 2)\ntyped before this build\n### 2026-10-23T12:00:00.000Z\ntyped after the resume\n`);
    expect(facts).toContain('## Files touched, newest first (R read, E edited, W written)\nE /w/edited-earlier.ts\n');
  });
});

describe('a sub-agent across a restart', () => {
  it.each(restarts)("carries a sub-agent's brief and its coordinator's messages from before %s into its wake, a resumed run's message once", async (_name, kept, reason) => {
    const state: Held = new Map(), files = {};
    const before = await begin({ state, files });
    await before.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief for agent one', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: 'a1b2c3d4e5' }));
    const note = '<system-reminder>\nThe coordinator sent a message while you were working:\nalso check the docs\n\nAddress this before completing your current task.\n</system-reminder>';
    await before.dispatch('session.append', { door: 'delivery', origin: { kind: 'coordinator' }, uuid: 'u-1', agentId: 'a1b2c3d4e5', message: { type: 'attachment', name: 'queued_command', role: 'user', content: [{ type: 'text', text: note }] } }, async (e: unknown) => e);
    await before.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, agentId: 'a1b2c3d4e5' }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'end_turn', ...usage(20_000) })); // its folder loaded, so its journal takes what follows
    await before.dispatch('turn.start', { text: 'Continue with item 2', turnId: 't2', agentId: 'a1b2c3d4e5' }, async () => ({})); // a resumed run's message, journaled as its run-start before the resume's spawn says it
    await before.dispatch('agent.spawn', { tool_use_id: 'tu-resume', prompt: 'Continue with item 2', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' }, resume: { agentId: 'a1b2c3d4e5' } }, async () => ({ model: 'sonnet', agentId: 'a1b2c3d4e5' }));
    const after = await begin({ state: kept(state), files, home: before.home, agents: () => [{ id: 'a1b2c3d4e5', type: 'general-purpose', status: 'running', description: 'one' }] }, reason);
    await after.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, agentId: 'a1b2c3d4e5' }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(170_000) }));
    const r = await after.dispatch('session.compact', { trigger: 'auto', agentId: 'a1b2c3d4e5', messages }, async () => ({ skip: 'native ran' }));
    expect(fromFacts(r)[0]!.text).toContain('## Your brief\nBrief for agent one');
    expect(fromFacts(r)[0]!.text).toContain(`(coordinator)\n${note}`);
    expect(fromFacts(r)[0]!.text).toMatch(/\(resume\)\nContinue with item 2\n/);
    expect(fromFacts(r)[0]!.text.split('Continue with item 2').length - 1, fromFacts(r)[0]!.text).toBe(1);
  });
});

describe('the compaction card across a plugin reload', () => {
  it("measures the card's context after at the first request after a reload that came between the install and that request", async () => {
    const state = new Map<string, { value: unknown; version: number }>();
    const cards = () => Object.values((state.get(JSON.stringify({ plugin: 'handoff-compaction', key: 'cards' }))?.value ?? {}) as Record<string, { before?: number; after?: number; party?: string }>).map((c) => [c.before, c.after, c.party]);
    const before = await begin({ state });
    await step(before, 64_000);
    await store(before);
    await before.dispatch('session.compact', { trigger: 'auto', messages: transcript() }, async () => ({ skip: 'native ran' }));
    expect(cards()).toEqual([[64_000, undefined, 'main']]);
    await step(await begin({ state }), 41_000);
    expect(cards()).toEqual([[64_000, 41_000, undefined]]);
  });
});

describe('the skills across a restart', () => {
  it.each(restarts)("carries main's skills loaded before %s into the wake after it, one loaded since winning, every one pinned by HANDOFF_COMPACTION_KEEP_SKILLS=* set at the restart", async (_name, kept, reason) => {
    const state: Held = new Map(), files = {};
    const env = { HANDOFF_COMPACTION_KEEP_SKILLS: '*' };
    const before = await begin({ state, files });
    for (const [skill, text] of [['god-speed', 'GOD SPEED BODY'], ['ponytail', 'OLD PONYTAIL']]) {
      await before.dispatch('tool.call', { tool: 'Skill', tool_use_id: `tu-${skill}`, skill }, async () => {
        await before.dispatch('skill.prompt', { skill, text, frontmatter: {} }, async () => ({ text }));
        return { result: 'loaded' };
      });
    }
    const after = await begin({ state: kept(state), files, home: before.home, env }, reason);
    await after.dispatch('tool.call', { tool: 'Skill', tool_use_id: 'tu-p2', skill: 'ponytail' }, async () => {
      await after.dispatch('skill.prompt', { skill: 'ponytail', text: 'NEW PONYTAIL', frontmatter: {} }, async () => ({ text: 'NEW PONYTAIL' }));
      return { result: 'loaded' };
    });
    await step(after, 125_000);
    const facts = (await ask(after)).messages[0].text;
    expect(facts).toContain('## Skills in force, as loaded\n### ponytail (unknown source, pinned)\nNEW PONYTAIL\n### god-speed (unknown source, pinned)\nGOD SPEED BODY');
    expect(facts).not.toContain('OLD PONYTAIL');
  });
});

describe("the party's work, from its finished tool calls", () => {
  it('lists the files and tasks of the calls that finished, never a denied one', async () => {
    const f = await begin();
    await f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'r1', file_path: '/w/read.ts' }, async () => ({ result: {}, text: 'body' }));
    await f.dispatch('tool.call', { tool: 'Edit', tool_use_id: 'e1', file_path: '/w/edited.ts' }, async () => ({ result: {}, text: 'ok' }));
    await f.dispatch('tool.call', { tool: 'Write', tool_use_id: 'w1', file_path: '/w/denied.ts' }, async () => ({ deny: 'not allowed' }));
    await f.dispatch('tool.call', { tool: 'TodoWrite', tool_use_id: 't1', todos: [{ content: 'ship', status: 'in_progress' }] }, async () => ({ result: {}, text: 'ok' }));
    await step(f, 125_000);
    const facts = (await ask(f)).messages[0].text;
    expect(facts).toContain('## Files touched, newest first (R read, E edited, W written)\nE /w/edited.ts\nR /w/read.ts');
    expect(facts).toContain('## Tasks, as last set\n[~] ship');
    expect(facts).not.toContain('/w/denied.ts');
  });
});

describe('a sub-agent far past its nudges', () => {
  const A = 'a1b2c3d4e5';
  const agentStep = (f: Fake, tokens: number) => f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, agentId: A }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
  const write = (f: Fake) => f.dispatch('tool.call', { tool: 'Write', tool_use_id: 'w', file_path: '/w/a.ts', content: 'x', agentId: A }, async () => ({ result: {}, text: 'body' }));

  it('has every call run, below its ceiling, and no nudge says any call waits', async () => {
    const f = await begin({ env: { HANDOFF_COMPACTION_SUBAGENT_NUDGE_START: '80k', HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY: '20k' } });
    await f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: A }));
    const nudges: string[] = [];
    for (const tokens of [85_000, 105_000, 125_000, 150_000]) {
      await agentStep(f, tokens);
      const r = await write(f);
      expect(r).toMatchObject({ text: 'body' });
      expect(r.deny).toBeUndefined();
      nudges.push(...(r.context ?? []).map(String));
    }
    expect(nudges.length).toBeGreaterThan(1);
    for (const n of nudges) expect(n).not.toMatch(/your other calls wait|did not run/);
  });
});

describe("the user's answers to AskUserQuestion", () => {
  it("records main's answered questions as the user's words and carries each into the wake beside the typed ones that fit the word budget, and keeps both an answer and a file read that finish at the same moment", async () => {
    // The Read's stamp (its first clock call once the tool ran) is held until the answer is recorded: two calls finishing together.
    let reading = false, release: (() => void) | undefined;
    const f = await begin({ beforeNow: () => (reading && release === undefined ? new Promise<void>((resolve) => { release = resolve; }) : undefined) });
    const questions = [{ question: 'What should notes and guidance show?', header: 'Quotes', options: [], multiSelect: false }];
    const result = { questions, answers: { 'What should notes and guidance show?': 'Quote if verbatim, else segment' }, annotations: {} };
    const read = f.dispatch('tool.call', { tool: 'Read', tool_use_id: 'tu-r1', file_path: '/work/a.ts' }, async () => (reading = true, { result: 'read' }));
    for (let i = 0; i < 400 && release === undefined; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(release, "the Read's clock call is held").toBeDefined();
    await f.dispatch('tool.call', { tool: 'AskUserQuestion', tool_use_id: 'tu-q1', questions }, async () => ({ result }));
    release!();
    await read;
    await typePrompt(f, `typed 0. ${'w '.repeat(PROMPT_WORDS_KEPT)}`);
    await typePrompt(f, 'typed 1.');
    await step(f, 125_000);
    const text = (await ask(f)).messages[0].text;
    expect(text).toContain("## The user's messages, oldest first (2 of 3 recorded, 1 of them answering your questions; the 1 oldest recorded are not carried: look_back finds them)");
    expect(text).toMatch(/### \S+ \(the user answering your question\)\nWhat should notes and guidance show\?\nAnswer: Quote if verbatim, else segment\n/);
    expect(text).not.toContain('typed 0.');
    expect(text).toContain('typed 1.');
    expect(text).toContain('## Files touched, newest first (R read, E edited, W written)\nR /work/a.ts\n');
  });
});
