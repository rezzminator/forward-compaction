import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { descriptionOf, keepLines, keepOutcome, pinned, pinnedBy, skillSplit, skillsNamed, FRONTMATTER_KEEP, SKILL_MAX_CHARS } from '../plugins/forward-compaction/src/carry.ts';
import { fakeEngine, usage, type Script } from './fakes/engine.ts';

// What a wake carries whole and what it lists: a skill's text only when pinned; every other skill by name.

const FORWARD = 'mcp__forward-compaction__forward_compaction';
const SECTIONS = { objective: 'Ship U5.', done: { add: ['The fake.'] }, remaining: { add: ['The adapter.'] }, next: 'Wire session.compact.' };
const A1 = 'a1b2c3d4e5';
const PIN = { [FRONTMATTER_KEEP]: true };
const SKILLS_NOTE = 'Their text is not in your context: load one again with the Skill tool before doing work it governs.';

describe('pinnedBy and pinned', () => {
  it('reads the frontmatter key set to true, as YAML or as a quoted string, and nothing else', () => {
    expect([PIN, { [FRONTMATTER_KEEP]: 'true' }, { [FRONTMATTER_KEEP]: ' True ' }].map(pinnedBy)).toEqual([true, true, true]);
    expect([{}, { [FRONTMATTER_KEEP]: false }, { [FRONTMATTER_KEEP]: 'yes please' }, { [FRONTMATTER_KEEP]: 1 }, null, undefined, 'x'].map(pinnedBy)).toEqual([false, false, false, false, false, false, false]);
  });

  it.each([
    [{ skill: 'notes', keep: true as const }, [], true],
    [{ skill: 'notes' }, ['notes'], true],
    [{ skill: 'notes' }, ['*'], true],
    [{ skill: 'notes' }, ['god-speed'], false],
    [{ skill: 'notes' }, [], false],
  ])('loaded %j, FORWARD_COMPACTION_KEEP_SKILLS %j -> pinned %s', (skill, keep, want) => {
    expect(pinned(skill, keep)).toBe(want);
  });
});

describe('skillSplit: what a wake carries whole and what it lists, and the names the call row draws', () => {
  const loaded = (skill: string, chars: number, keep?: true) => ({ skill, text: 'x'.repeat(chars), ...(keep ? { keep } : {}) });
  it.each<[string, ReturnType<typeof loaded>[], { skill: string }[], string[], { carried: string[]; listed: string[]; skipped: string[]; unattributed: string[]; kept?: string[] }, string[]?]>([
    ['none loaded', [], [], [], { carried: [], listed: [], skipped: [], unattributed: [] }],
    ['an unpinned skill is listed, a pinned one carried', [loaded('dataviz', 10), loaded('god-speed', 10, true)], [], [], { carried: ['god-speed'], listed: ['dataviz'], skipped: [], unattributed: [] }],
    ['FORWARD_COMPACTION_KEEP_SKILLS pins by name', [loaded('dataviz', 10), loaded('ultimate', 10)], [], ['ultimate'], { carried: ['ultimate'], listed: ['dataviz'], skipped: [], unattributed: [] }],
    ['a pinned skill past the room left is skipped, a smaller one after it still carried', [...Array.from({ length: 5 }, (_, i) => loaded(`big-${i}`, SKILL_MAX_CHARS + 1, true)), loaded('small', 10, true)], [], [], { carried: ['big-0', 'big-1', 'big-2', 'big-3', 'big-4'], listed: [], skipped: ['small'], unattributed: [] }],
    ['a skill an unidentified party loaded is listed apart', [], [{ skill: 'replay-rules' }], [], { carried: [], listed: [], skipped: [], unattributed: ['replay-rules'] }],
    ["a name the call's keep_skills holds carries that skill, in load order with the pinned ones, told apart from them", [loaded('dataviz', 10), loaded('ultimate', 10), loaded('god-speed', 10, true)], [], [], { carried: ['ultimate', 'god-speed'], listed: ['dataviz'], skipped: [], unattributed: [], kept: ['ultimate'] }, ['ultimate']],
    ['a kept name that is pinned already is counted pinned, never kept', [loaded('god-speed', 10, true)], [], [], { carried: ['god-speed'], listed: [], skipped: [], unattributed: [] }, ['god-speed']],
    ['a kept skill past the room left is skipped like a pinned one', [loaded('big', SKILL_MAX_CHARS + 1, true), ...Array.from({ length: 4 }, (_, i) => loaded(`pin-${i}`, SKILL_MAX_CHARS, true)), loaded('kept', 10)], [], [], { carried: ['big', 'pin-0', 'pin-1', 'pin-2', 'pin-3'], listed: [], skipped: ['kept'], unattributed: [] }, ['kept']],
  ])('%s', (_name, skills, unattributed, keep, want, kept = []) => {
    const split = skillSplit(skills, unattributed, keep, kept);
    expect({ carried: split.carried.map((s) => s.skill), listed: split.listed.map((s) => s.skill), skipped: split.skipped.map((s) => s.skill), unattributed: split.unattributed.map((s) => s.skill), kept: split.kept }).toEqual({ kept: [], ...want });
    expect(skillsNamed(split)).toEqual({ drops: [...want.listed, ...want.skipped, ...want.unattributed], carries: want.carried, kept: want.kept ?? [] });
  });
});

describe("keepOutcome and keepLines: what a call's keep_skills does, as its result says it", () => {
  const loaded = [{ skill: 'ultimate' }, { skill: 'dataviz' }, { skill: 'god-speed', keep: true as const }, { skill: 'notes' }];
  it.each<[string, { name: string; at?: number }[], boolean, string[], { kept: string[]; pinned: string[]; unknown: { name: string; at?: number }[] }, string[]]>([
    ['none asked', [], true, [], { kept: [], pinned: [], unknown: [] }, []],
    ['one loaded name, sent as one string', [{ name: 'ultimate' }], true, [], { kept: ['ultimate'], pinned: [], unknown: [] }, ['keep_skills: the compaction this call feeds carries ultimate whole.']],
    ['loaded, pinned by frontmatter and by FORWARD_COMPACTION_KEEP_SKILLS, unknown and repeated names', [{ name: 'ultimate', at: 0 }, { name: 'god-speed', at: 1 }, { name: 'nope', at: 2 }, { name: 'dataviz', at: 3 }, { name: 'ultimate', at: 4 }, { name: 'notes', at: 5 }], true, ['notes'], { kept: ['ultimate', 'dataviz'], pinned: ['god-speed', 'notes'], unknown: [{ name: 'nope', at: 2 }] }, ['keep_skills: the compaction this call feeds carries ultimate and dataviz whole.', 'keep_skills: god-speed and notes are pinned: carried whole in every compaction already.', 'keep_skills[2] "nope" is no skill or command loaded in your context: skipped.']],
    ['one pinned name, sent as one string never loaded', [{ name: 'god-speed', at: 0 }, { name: 'gone' }], true, [], { kept: [], pinned: ['god-speed'], unknown: [{ name: 'gone' }] }, ['keep_skills: god-speed is pinned: carried whole in every compaction already.', 'keep_skills "gone" is no skill or command loaded in your context: skipped.']],
    ['a call that compacts nothing carries none for it', [{ name: 'ultimate', at: 0 }], false, [], { kept: ['ultimate'], pinned: [], unknown: [] }, ['keep_skills: this call compacts nothing, so nothing is carried for it: ultimate.']],
  ])('%s', (_name, asked, compacts, keepSkills, want, lines) => {
    const outcome = keepOutcome(loaded, asked, keepSkills);
    expect(outcome).toEqual(want);
    expect(keepLines(outcome, compacts)).toEqual(lines);
  });
});

describe('descriptionOf', () => {
  it.each([
    [{ description: ' Notes on the work. ' }, 'Notes on the work.'],
    [{ description: '   ' }, undefined],
    [{ description: 3 }, undefined],
    [{}, undefined],
    [null, undefined],
  ])('frontmatter %j -> %j', (frontmatter, want) => {
    expect(descriptionOf(frontmatter)).toBe(want);
  });
});

type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [];
afterEach(() => {
  for (const f of fakes.splice(0)) {
    expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]);
    f.cleanup();
  }
});

// Each case drives several frontier cycles over a 200k-character transcript through the hooks:
// CPU-bound seconds that a loaded host stretches past vitest's 5 s default.
describe('a sub-agent\'s skills through the hooks', { timeout: 30_000 }, () => {
  async function begin(env: Record<string, string> = {}, script: Script = {}): Promise<Fake> {
    const f = fakeEngine({ window: 1_000_000, ...script, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', FORWARD_COMPACTION_SUBAGENT_NUDGE_START: '30000', FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY: '10000', ...env } });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief for agent one', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: A1 }));
    await load(f, 'notes', 'NOTES SKILL BODY', { description: 'Notes on the work.' });
    await load(f, 'god-speed', 'GOD SPEED BODY', PIN);
    return f;
  }
  const load = (f: Fake, skill: string, text: string, frontmatter: Record<string, unknown> = {}) =>
    f.dispatch('tool.call', { tool: 'Skill', tool_use_id: `tu-${skill}`, agentId: A1, skill }, async () => {
      await f.dispatch('skill.prompt', { skill, text, frontmatter, source: 'user', path: `/s/${skill}/SKILL.md` }, async () => ({ text }));
      return { result: 'loaded' };
    });
  const transcript = () => [
    { role: 'user', text: 'Brief for agent one', toolUses: [], handle: 'h0' },
    { role: 'assistant', text: `storing ${'p'.repeat(200_000)}`, toolUses: [{ tool_use_id: 'tu-h', tool: FORWARD, input: SECTIONS }], handle: 'h1' },
    { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'tu-h', text: 'Frontier stored' }], handle: 'h2' },
  ];
  /** Readings past the sub-agent's 30k nudge start, so its call compacts, then the call with `args` besides its sections; its receipt. */
  async function store(f: Fake, args: Record<string, unknown> = {}, readings: readonly number[] = [90_000]): Promise<string> {
    for (const tokens of readings) await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4, agentId: A1 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
    return ((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', agentId: A1, ...SECTIONS, ...args }, async () => ({ result: 'not ours' }))) as { result: string }).result;
  }
  /** The install at Claude Code's ask; the wake's text. */
  async function compact(f: Fake): Promise<string> {
    const w = (await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript() }, async () => ({ skip: 'native ran' }))) as { messages: { text: string }[] };
    return w.messages.map((m) => m.text).join('\n');
  }
  /** One frontier cycle: `store`, then `compact`; the receipt and the wake's text. */
  async function cycle(f: Fake, args: Record<string, unknown> = {}, readings?: readonly number[]): Promise<{ receipt: string; wake: string }> {
    const receipt = await store(f, args, readings);
    return { receipt, wake: await compact(f) };
  }
  /** The decision log's rows, once session.end has flushed them. */
  async function decisions(f: Fake): Promise<Record<string, unknown>[]> {
    await f.dispatch('session.end', { reason: 'other' }, async () => ({}));
    const dir = join(f.home, '.local/state/forward-compaction/logs/decisions');
    return readdirSync(dir).filter((n) => n.endsWith('.jsonl')).flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>));
  }
  /** The decision log's installing `compact` rows, once session.end has flushed them. */
  const installs = async (f: Fake): Promise<Record<string, unknown>[]> => (await decisions(f)).filter((r) => r.event === 'compact' && r.decision === 'install');

  it('lists a loaded skill by name, source and description, with none of its text, and carries a pinned one whole', async () => {
    const f = await begin();
    await load(f, 'plain', 'PLAIN SKILL BODY');
    const { wake } = await cycle(f);
    expect(wake).toContain(`## Skills not carried\n${SKILLS_NOTE}\n- plain (user, /s/plain/SKILL.md)\n- notes (user, /s/notes/SKILL.md): Notes on the work.\n\n`);
    expect(wake).toContain('## Skills in force, as loaded\n### god-speed (user, /s/god-speed/SKILL.md, pinned)\nGOD SPEED BODY\n\n');
    expect(wake).not.toContain('NOTES SKILL BODY');
    expect(wake).not.toContain('PLAIN SKILL BODY');
    expect((await installs(f)).map((r) => [r.skills, r.storage])).toEqual([[{ carried: 1, listed: 2 }, 0]]);
  });

  it.each([
    ['notes', '### notes (user, /s/notes/SKILL.md, pinned)\nNOTES SKILL BODY'],
    ['*', '### notes (user, /s/notes/SKILL.md, pinned)\nNOTES SKILL BODY'],
  ])('carries every skill FORWARD_COMPACTION_KEEP_SKILLS=%s pins whole, though its file sets nothing', async (keep, block) => {
    const f = await begin({ FORWARD_COMPACTION_KEEP_SKILLS: keep });
    const { wake } = await cycle(f);
    expect(wake).toContain(block);
    expect(wake).toContain('GOD SPEED BODY');
    expect(wake).not.toContain('## Skills not carried');
  });

  it.each([
    ['drop_skills', ['notes'], 'drop_skills is no field: ignored.'],
  ])('stores a call that still passes %s, ignoring it with a note, and lists the skill as before', async (field, value, note) => {
    const f = await begin();
    const { receipt, wake } = await cycle(f, { [field]: value });
    expect(receipt.split('\n').slice(0, 5)).toEqual(['objective set', 'Added to done: [1]', 'Added to remaining: [1]', 'next set', note]);
    expect(wake).toContain(`## Skills not carried\n${SKILLS_NOTE}\n- notes (user, /s/notes/SKILL.md): Notes on the work.\n\n`);
    expect(wake).not.toContain('NOTES SKILL BODY');
  });
  it('carries a skill its call names in keep_skills whole in that wake, told apart from a pinned one, and lists it in the next wake, whose call does not name it', async () => {
    const f = await begin();
    const kept = await cycle(f, { keep_skills: ['notes'] });
    expect(kept.receipt.split('\n').slice(0, 5)).toEqual(['objective set', 'Added to done: [1]', 'Added to remaining: [1]', 'next set', 'keep_skills: the compaction this call feeds carries notes whole.']);
    expect(kept.wake).toContain('## Skills in force, as loaded\n### god-speed (user, /s/god-speed/SKILL.md, pinned)\nGOD SPEED BODY\n### notes (user, /s/notes/SKILL.md, named in your keep_skills)\nNOTES SKILL BODY\n\n');
    expect(kept.wake).not.toContain('## Skills not carried');
    const after = await cycle(f, {}, [20_000, 20_000, 90_000]); // the first two readings after the install settle its floor: the call is made past it
    expect(after.receipt).not.toContain('keep_skills');
    expect(after.wake).toContain(`## Skills not carried\n${SKILLS_NOTE}\n- notes (user, /s/notes/SKILL.md): Notes on the work.\n\n`);
    expect(after.wake).not.toContain('NOTES SKILL BODY');
    const rows = await decisions(f);
    expect(rows.filter((r) => r.event === 'stored').map((r) => r.keep)).toEqual([{ kept: ['notes'], pinned: [], unknown: [] }, undefined]);
    expect(rows.filter((r) => r.event === 'compact' && r.decision === 'install').map((r) => r.skills)).toEqual([{ carried: 2, listed: 0 }, { carried: 1, listed: 1 }]);
  });

  it('keeps nothing for a call without keep_skills, though an earlier call since the last wake named the skill', async () => {
    const f = await begin();
    await store(f, { keep_skills: ['notes'] });
    expect((await store(f)).split('\n').filter((l) => l.includes('keep_skills'))).toEqual([]);
    const wake = await compact(f);
    expect(wake).toContain(`## Skills not carried\n${SKILLS_NOTE}\n- notes (user, /s/notes/SKILL.md): Notes on the work.\n\n`);
    expect(wake).not.toContain('NOTES SKILL BODY');
  });

  it.each<[string, unknown, string[], boolean]>([
    ['one name sent as a string', 'notes', ['keep_skills: the compaction this call feeds carries notes whole.'], true],
    ['the text of its JSON', '["notes"]', ['keep_skills arrived as the text of its JSON: read as JSON.', 'keep_skills: the compaction this call feeds carries notes whole.'], true],
    ['entries that are no name, one not loaded and one pinned', ['notes', 'nope', 'god-speed', 3, ' '], ['keep_skills[3] must be a non-blank string; got number: skipped.', 'keep_skills[4] must be a non-blank string; got string: skipped.', 'keep_skills: the compaction this call feeds carries notes whole.', 'keep_skills: god-speed is pinned: carried whole in every compaction already.', 'keep_skills[1] "nope" is no skill or command loaded in your context: skipped.'], true],
    ['an object', { notes: true }, ['keep_skills must be an array of skill or command names; got object: none kept.'], false],
    ['an empty array', [], [], false],
  ])('reads keep_skills sent as %s, never refusing the call, each name skipped with a note naming its place', async (_name, value, lines, carried) => {
    const f = await begin();
    const { receipt, wake } = await cycle(f, { keep_skills: value });
    expect(receipt.split('\n').filter((l) => l.includes('keep_skills'))).toEqual(lines);
    expect(wake.includes('### notes (user, /s/notes/SKILL.md, named in your keep_skills)\nNOTES SKILL BODY')).toBe(carried);
    expect(wake.includes('- notes (user, /s/notes/SKILL.md): Notes on the work.')).toBe(!carried);
  });
});

describe("main's keep_skills through the hooks", { timeout: 30_000 }, () => {
  it("carries a skill main's call names whole in the wake that installs it, and lists it at the next install, whose call does not name it", async () => {
    const f = fakeEngine({ window: 1_000_000, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', FORWARD_COMPACTION_MAIN_CEILING: '120000', FORWARD_COMPACTION_MAIN_NUDGE_START: '30000', FORWARD_COMPACTION_MAIN_NUDGE_EVERY: '10000' } });
    fakes.push(f);
    await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    await f.dispatch('tool.call', { tool: 'Skill', tool_use_id: 'tu-ultimate', skill: 'ultimate' }, async () => {
      await f.dispatch('skill.prompt', { skill: 'ultimate', text: 'ULTIMATE BODY', frontmatter: { description: 'Ultimate work.' }, source: 'user', path: '/s/ultimate/SKILL.md' }, async () => ({ text: 'ULTIMATE BODY' }));
      return { result: 'loaded' };
    });
    const messages = [
      { role: 'user', text: 'start', toolUses: [], handle: 'h0' },
      { role: 'assistant', text: `storing ${'p'.repeat(200_000)}`, toolUses: [{ tool_use_id: 'tu-h', tool: FORWARD, input: SECTIONS }], handle: 'h1' },
      { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 'tu-h', text: 'Frontier stored' }], handle: 'h2' },
    ];
    const cycle = async (args: Record<string, unknown>, readings: readonly number[]): Promise<{ receipt: string; wake: string }> => {
      for (const tokens of readings) await f.dispatch('turn.step', { turnId: 't1', index: 0, model: 'claude-sonnet-4-5', messageCount: 4 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
      const receipt = ((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', ...SECTIONS, ...args }, async () => ({ result: 'not ours' }))) as { result: string }).result;
      const w = (await f.dispatch('session.compact', { trigger: 'auto', messages }, async () => ({ skip: 'native ran' }))) as { messages: { text: string }[] };
      return { receipt, wake: w.messages.map((m) => m.text).join('\n') };
    };
    const kept = await cycle({ keep_skills: ['ultimate'] }, [90_000]);
    expect(kept.receipt.split('\n').filter((l) => l.includes('keep_skills'))).toEqual(['keep_skills: the compaction this call feeds carries ultimate whole.']);
    expect(kept.wake).toContain('## Skills in force, as loaded\n### ultimate (user, /s/ultimate/SKILL.md, named in your keep_skills)\nULTIMATE BODY\n\n');
    const listed = await cycle({}, [20_000, 20_000, 90_000]); // the first two readings after the install settle its floor: the call is made past it
    expect(listed.wake).toContain(`## Skills not carried\n${SKILLS_NOTE}\n- ultimate (user, /s/ultimate/SKILL.md): Ultimate work.\n\n`);
    expect(listed.wake).not.toContain('ULTIMATE BODY');
  });
});
