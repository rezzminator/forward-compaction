import { describe, expect, it } from 'vitest';
import {
  promptsKept, restorePrompts, PROMPT_WORDS_KEPT, wordsOf, newestWithinWords, skillsKept, restoreSkills,
  PERSON_ORIGINS, SUBMITTED_HELD, addEntry, attributeSkill, deliveryOf, enteredOf, factsFor, dropRunStart, holdSubmitted, isUserOrigin, markStart, newLedger, resolveSpawn, runStartOf, shellsOf,
  type EntryInput, type Ledger, type PartyKey, type Submitted,
} from '../plugins/forward-compaction/src/ledger.ts';

const user = (text: string, at = 1): EntryInput => ({ kind: 'user', party: 'main', text, at });
const skill = (party: PartyKey, name: string, text: string, at = 1): EntryInput => ({
  kind: 'skill', party, skill: name, text, how: 'skill-tool', at,
});
const build = (...entries: EntryInput[]): Ledger => entries.reduce(addEntry, newLedger());
const skillParty = (l: Ledger, name: string): string | undefined =>
  l.entries.flatMap((e) => (e.kind === 'skill' && e.skill === name ? [e.party] : []))[0];
const none = { keptTexts: [] as string[] };

describe('attributeSkill (D5)', () => {
  const base = { pendingCommand: undefined, pendingSpawns: new Set<string>(), skill: 'replay-rules' };

  it('names the party of the one in-flight Skill call', () => {
    expect(attributeSkill({ ...base, inFlightSkills: [{ party: 'agent:a1', tool_use_id: 't1' }] }))
      .toEqual({ party: 'agent:a1', how: 'skill-tool' });
  });

  it('prefers the in-flight call over a typed command and a pending spawn', () => {
    expect(attributeSkill({
      inFlightSkills: [{ party: 'main', tool_use_id: 't1' }], pendingCommand: 'replay-rules',
      pendingSpawns: new Set(['toolu_9']), skill: 'replay-rules',
    })).toEqual({ party: 'main', how: 'skill-tool' });
  });

  it('is main for a typed command naming the skill, plain or plugin-qualified', () => {
    const typed = { ...base, inFlightSkills: [] };
    expect(attributeSkill({ ...typed, pendingCommand: 'forward-compaction:replay-rules' }))
      .toEqual({ party: 'main', how: 'typed-command' });
    expect(attributeSkill({ ...typed, pendingCommand: 'replay-rules' })).toEqual({ party: 'main', how: 'typed-command' });
    expect(attributeSkill({ ...typed, pendingCommand: '/replay-rules' })).toEqual({ party: 'main', how: 'typed-command' });
  });

  it('does not take a command that merely ends in the skill name', () => {
    expect(attributeSkill({ ...base, inFlightSkills: [], pendingCommand: 'other-replay-rules' }))
      .toEqual({ party: 'unknown', how: 'ambiguous' });
  });

  it('is the spawn awaiting its result when it is the only one (preload)', () => {
    expect(attributeSkill({ ...base, inFlightSkills: [], pendingSpawns: new Set(['toolu_9']) }))
      .toEqual({ party: 'spawn:toolu_9', how: 'preload' });
  });

  it('is unknown when two Skill calls are in flight', () => {
    expect(attributeSkill({
      ...base, inFlightSkills: [{ party: 'main', tool_use_id: 't1' }, { party: 'agent:a1', tool_use_id: 't2' }],
    })).toEqual({ party: 'unknown', how: 'ambiguous' });
  });

  it('does not take a typed command or a pending spawn while two Skill calls are in flight', () => {
    expect(attributeSkill({
      pendingCommand: '/replay-rules', pendingSpawns: new Set(['s1']), skill: 'replay-rules',
      inFlightSkills: [{ party: 'agent:a1', tool_use_id: 't1' }, { party: 'agent:a2', tool_use_id: 't2' }],
    })).toEqual({ party: 'unknown', how: 'ambiguous' });
  });

  it('is unknown when nothing matches, or two spawns are pending', () => {
    expect(attributeSkill({ ...base, inFlightSkills: [] })).toEqual({ party: 'unknown', how: 'ambiguous' });
    expect(attributeSkill({ ...base, inFlightSkills: [], pendingSpawns: new Set(['a', 'b']) }))
      .toEqual({ party: 'unknown', how: 'ambiguous' });
  });
});

describe('PERSON_ORIGINS', () => {
  it('holds composer, bridge and sdk, and nothing that is a notification or a peer', () => {
    expect([...PERSON_ORIGINS].sort()).toEqual(['bridge', 'composer', 'sdk']);
    expect(isUserOrigin('composer')).toBe(true);
    expect(isUserOrigin('task-notification')).toBe(false);
    expect(isUserOrigin('peer')).toBe(false);
    expect(isUserOrigin(undefined)).toBe(false);
  });
});

describe('addEntry', () => {
  it('numbers entries in ledger order and keeps the clock value it was given', () => {
    const ledger = build(user('a', 100), user('b', 250));
    expect(ledger.entries.map((e) => [e.seq, e.at])).toEqual([[1, 100], [2, 250]]);
  });

  it('returns a new ledger and leaves the old one as it was', () => {
    const before = newLedger();
    const after = addEntry(before, user('a'));
    expect(before.entries).toHaveLength(0);
    expect(after.entries).toHaveLength(1);
  });

  it('replaces the previous shells entry (R10) and facts carry the latest at', () => {
    const ledger = build(
      { kind: 'shells', tasks: [{ id: 's1', type: 'shell', status: 'running', description: 'd', command: 'sleep 1' }], crons: [], at: 10 },
      user('x', 20),
      { kind: 'shells', tasks: [], crons: [{ id: 'c1', schedule: '* * * * *', recurring: true, prompt: 'p' }], at: 30 },
    );
    expect(ledger.entries.filter((e) => e.kind === 'shells')).toHaveLength(1);
    const shells = factsFor(ledger, 'main', none).shells;
    expect(shells?.at).toBe(30);
    expect(shells?.tasks).toEqual([]);
    expect(shells?.crons[0]?.id).toBe('c1');
  });

  it('gives a replaced shells entry a seq after the entries before it', () => {
    const ledger = build(
      { kind: 'shells', tasks: [], crons: [], at: 1 }, user('x'), { kind: 'shells', tasks: [], crons: [], at: 2 },
    );
    expect(ledger.entries.map((e) => e.seq)).toEqual([2, 3]);
  });
});

describe('markStart', () => {
  it('records when and why the ledger started, and keeps the entries', () => {
    const ledger = markStart(build(user('a')), 5000, 'resume');
    expect(ledger.startedAt).toBe(5000);
    expect(ledger.startReason).toBe('resume');
    expect(factsFor(ledger, 'main', none)).toMatchObject({ startedAt: 5000, startReason: 'resume' });
    expect(ledger.entries).toHaveLength(1);
  });

  it('has no start before session.start fires', () => {
    expect(factsFor(newLedger(), 'main', none)).toMatchObject({ startedAt: undefined, startReason: undefined });
  });
});

describe('deliveryOf', () => {
  const text = (t: string) => ({ type: 'text', text: t });
  it.each([
    ['a child agent\'s return into a running sub-agent', { agentId: 'a1', origin: { kind: 'task-notification' }, message: { content: [text('<system-reminder>\n<task-notification>done</task-notification>\n</system-reminder>')] } },
      { kind: 'received', party: 'agent:a1', origin: 'task-notification', text: '<system-reminder>\n<task-notification>done</task-notification>\n</system-reminder>', at: 7 }],
    ['a coordinator\'s note, its text blocks joined and other blocks left out', { agentId: 'a1', origin: { kind: 'coordinator' }, message: { content: [text('note'), { type: 'image', source: {} }, text('more')] } },
      { kind: 'received', party: 'agent:a1', origin: 'coordinator', text: 'note\nmore', at: 7 }],
    ['main, whose prompts enteredOf records', { origin: { kind: 'task-notification' }, message: { content: [text('done')] } }, undefined],
    ['a row with no text', { agentId: 'a1', origin: { kind: 'coordinator' }, message: { content: [{ type: 'image', source: {} }] } }, undefined],
  ])('%s', (_name, e, want) => {
    expect(deliveryOf(e, 7)).toEqual(want);
  });
});

describe('enteredOf', () => {
  const composer = { kind: 'composer' };
  const row = (door: string, body: string, extra: Record<string, unknown> = {}) => ({ door, origin: composer, message: { content: [{ type: 'text', text: body }] }, ...extra });
  // The reminder Claude Code 2.1.331 wraps a prompt delivered into a running turn in, as recorded.
  const reminder = (said: string) => `<system-reminder>\nThe user sent a new message while you were working:\n${said}\n\nThis is how Claude Code surfaces messages the user sends mid-turn — within the running turn, often alongside the next tool result, rather than as a separate conversation turn. Address the message above as you continue this turn.\n</system-reminder>`;
  const held = (said: string, command?: string): Submitted => ({ text: said, ...(command !== undefined ? { command } : {}) });
  const user = (said: string, command?: string) => ({ kind: 'user', party: 'main', at: 9, text: said, ...(command !== undefined ? { command } : {}) });
  const command = '<command-message>forward-compaction:replay-rules</command-message>\n<command-name>/forward-compaction:replay-rules</command-name>';
  it.each([
    ['a prompt typed while main is idle, or queued and taken at the turn end', [held('fix the parser')], row('prompt', 'fix the parser'), user('fix the parser'), []],
    ['a queued prompt delivered into the running turn', [held('queued ECHO mid-turn')], row('delivery', reminder('queued ECHO mid-turn')), user('queued ECHO mid-turn'), []],
    ['a pulled-back prompt edited and re-sent, the pulled-back one left held', [held('CHARLIE original'), held('CHARLIE original EDITED')], row('delivery', reminder('CHARLIE original EDITED')), user('CHARLIE original EDITED'), [held('CHARLIE original')]],
    ['a pulled-back prompt whose words the reminder holds, beside the delivered one', [held('continue this turn'), held('go')], row('delivery', reminder('go')), user('go'), [held('continue this turn')]],
    ['a pulled-back prompt that is a whole line of the reminder, beside the delivered one', [held('The user sent a new message while you were working:'), held('go')], row('delivery', reminder('go')), user('go'), [held('The user sent a new message while you were working:')]],
    ['two held prompts the delivery holds on their own lines: the longest', [held('fix'), held('fix\nand test')], row('delivery', reminder('fix\nand test')), user('fix\nand test'), [held('fix')]],
    ['the same prompt held twice: recorded once, the other left held', [held('yes'), held('yes')], row('prompt', 'yes'), user('yes'), [held('yes')]],
    ['a typed skill command', [held('/forward-compaction:replay-rules', 'forward-compaction:replay-rules')], row('command', command), user('/forward-compaction:replay-rules', 'forward-compaction:replay-rules'), []],
    ['a prompt held with no text, its row with none', [held('')], { door: 'prompt', origin: composer, message: { content: [{ type: 'image', source: {} }] } }, user(''), []],
    ['a prompt a plugin reload forgot: the row as it entered', [], row('prompt', 'typed before the reload'), user('typed before the reload'), []],
    ['a delivery a plugin reload forgot: the row as the model read it, its reminder whole', [], row('delivery', reminder('queued before the reload')), user(reminder('queued before the reload')), []],
    ['a command none held: a built-in the person never submitted', [held('fix the parser')], row('command', '<command-name>/compact</command-name>'), undefined, [held('fix the parser')]],
    ['a plain prompt is no command', [held('fix the parser')], row('command', command), undefined, [held('fix the parser')]],
    ['a command is no plain prompt', [held('/forward-compaction:replay-rules', 'forward-compaction:replay-rules')], row('prompt', '/forward-compaction:replay-rules'), user('/forward-compaction:replay-rules'), [held('/forward-compaction:replay-rules', 'forward-compaction:replay-rules')]],
    ['a notification entering main', [held('fix the parser')], { ...row('prompt', '<task-notification>done</task-notification>'), origin: { kind: 'task-notification' } }, undefined, [held('fix the parser')]],
    ['a meta prompt', [], row('prompt', 'a reminder', { message: { isMeta: true, content: [{ type: 'text', text: 'a reminder' }] } }), undefined, []],
    ["a sub-agent's row", [held('fix the parser')], row('prompt', 'fix the parser', { agentId: 'a1' }), undefined, [held('fix the parser')]],
    ['a row with no text and none held', [], { door: 'delivery', origin: composer, message: { content: [{ type: 'image', source: {} }] } }, undefined, []],
    ['the copy of a prompt an install kept, appended again: no new message', [], row('prompt', 'fix the parser'), undefined, [], ['fix the parser'], 'fix the parser'],
    ['the same words typed again while a kept copy is awaited: a new message', [held('fix the parser')], row('prompt', 'fix the parser'), user('fix the parser'), [], ['fix the parser']],
    ['a prompt none held whose words no install kept: the row as it entered', [], row('prompt', 'fix the parser'), user('fix the parser'), [], ['another prompt']],
    ["a delivery holding a kept prompt's words: a new message", [], row('delivery', reminder('fix the parser')), user(reminder('fix the parser')), [], ['fix the parser']],
  ])('%s', (_name, before, e, entry, after, kept: string[] = [], copy?: string) => {
    // Every fact is at the time its row entered (9), never the Enter time: the ledger's order is its times' order.
    expect(enteredOf(before, e, 9, kept)).toEqual({ ...(entry !== undefined ? { entry } : {}), held: after, ...(copy !== undefined ? { copy } : {}) });
  });

  it('holds the newest SUBMITTED_HELD submissions, letting the oldest go past them', () => {
    const many = (n: number): Submitted[] => Array.from({ length: n }, (_, i) => held(`prompt ${i}`));
    expect(SUBMITTED_HELD).toBe(10);
    expect(holdSubmitted(many(8), held('prompt 8'))).toEqual(many(9));
    expect(holdSubmitted(many(9), held('prompt 9'))).toEqual(many(10));
    expect(holdSubmitted(many(10), held('prompt 10'))).toEqual(many(11).slice(1));
  });
});

// Claude Code's reminder around a coordinator's message that starts a sub-agent's run.
const WOKE = 'woke';
const REMINDER = `The coordinator sent a message while you were working:\n${WOKE}\n\nAddress this before completing your current task.`;
const got = (origin: string, text: string): EntryInput => ({ kind: 'received', party: 'agent:a1', origin, text, at: 1 });

describe('runStartOf', () => {
  const fact = { kind: 'received', party: 'agent:a1', origin: 'run-start', text: 'woke', at: 7 };
  it.each([
    ['the message that woke the run', [], 'woke', fact],
    ['a run begun with no text', [], '', undefined],
    ['the resuming message agent.spawn recorded already', [got('resume', 'woke')], 'woke', undefined],
    ["the resuming message agent.spawn recorded already, inside Claude Code's reminder", [got('resume', 'woke')], REMINDER, undefined],
    ["another resume's text, inside Claude Code's reminder", [got('resume', 'other')], REMINDER, { ...fact, text: REMINDER }],
    ['the same text delivered before by another door', [got('coordinator', 'woke')], 'woke', fact],
    ['a resume older than the newest delivery', [got('resume', 'woke'), got('task-notification', 'done')], 'woke', fact],
    ['another party\'s resume', [{ ...got('resume', 'woke'), party: 'agent:a2' } as EntryInput], 'woke', fact],
  ])('%s', (_name, entries, text, want) => {
    expect(runStartOf(build(...entries), 'agent:a1', text, 7)).toEqual(want);
  });
});

describe('dropRunStart', () => {
  const other = { ...got('run-start', 'woke'), party: 'agent:a2' } as EntryInput;
  it.each([
    ['the run-start that is the resuming message', [got('run-start', 'woke')], []],
    ["the run-start that carries it inside Claude Code's reminder", [got('run-start', REMINDER)], []],
    ['a run-start of another message', [got('run-start', 'other')], [got('run-start', 'other')]],
    ['a run-start older than the newest delivery', [got('run-start', 'woke'), got('task-notification', 'done')], [got('run-start', 'woke'), got('task-notification', 'done')]],
    ['the same text delivered by another door', [got('coordinator', 'woke')], [got('coordinator', 'woke')]],
    ["another party's run-start", [other], [other]],
  ])('%s', (_name, entries, want) => {
    expect(dropRunStart(build(...entries), 'agent:a1', 'woke').entries.map(({ seq: _seq, ...entry }) => entry)).toEqual(want);
  });
});

describe('factsFor', () => {
  it('leaves out a user message already in the kept tail, exactly or contained (R9)', () => {
    const ledger = build(user('fix the parser'), user('also add tests'));
    expect(factsFor(ledger, 'main', { keptTexts: ['also add tests'] }).user.map((e) => e.text)).toEqual(['fix the parser']);
    expect(factsFor(ledger, 'main', { keptTexts: ['ok: fix the parser, thanks'] }).user.map((e) => e.text))
      .toEqual(['also add tests']);
  });

  it('counts the user messages left out because the tail holds them, so the wake never calls them unrecorded', () => {
    const ledger = build(user('fix the parser'), user('also add tests'));
    expect(factsFor(ledger, 'main', { keptTexts: ['fix the parser', 'also add tests'] })).toMatchObject({ user: [], userInTail: 2 });
    expect(factsFor(ledger, 'main', { keptTexts: ['also add tests'] }).userInTail).toBe(1);
    expect(factsFor(ledger, 'main', none).userInTail).toBe(0);
  });

  it('keeps everything when nothing is kept, and never drops on an empty text', () => {
    const ledger = build(user(''), user('hello'));
    expect(factsFor(ledger, 'main', { keptTexts: ['anything'] }).user.map((e) => e.text)).toEqual(['', 'hello']);
  });

  it('lists the user messages oldest first, and notices and received apart from them', () => {
    const ledger = build(
      user('one'),
      { kind: 'notice', party: 'main', origin: 'task-notification', text: 'bg done', at: 2 },
      user('two'),
      { kind: 'received', party: 'agent:a1', origin: 'coordinator', text: 'to a1', at: 3 },
      { kind: 'received', party: 'agent:a2', origin: 'coordinator', text: 'to a2', at: 4 },
    );
    const main = factsFor(ledger, 'main', none);
    expect(main.user.map((e) => e.text)).toEqual(['one', 'two']);
    expect(main.notices.map((e) => e.text)).toEqual(['bg done']);
    expect(main.received).toEqual([]);
    const a1 = factsFor(ledger, 'agent:a1', none);
    expect(a1.received.map((e) => e.text)).toEqual(['to a1']);
    expect(a1.user).toEqual([]);
    expect(a1.notices).toEqual([]);
  });

  it('gives a sub-agent its own brief and no other', () => {
    const brief = (id: string, text: string): EntryInput => ({
      kind: 'brief', party: `agent:${id}`, text, subagentType: 'general-purpose', description: 'd', spawnedBy: 'main', at: 1,
    });
    const ledger = build(brief('a1', 'brief one'), brief('a2', 'brief two'));
    expect(factsFor(ledger, 'agent:a2', none).brief?.text).toBe('brief two');
    expect(factsFor(ledger, 'agent:a2', none).brief?.subagentType).toBe('general-purpose');
    expect(factsFor(ledger, 'agent:a3', none).brief).toBeUndefined();
    expect(factsFor(ledger, 'main', none).brief).toBeUndefined();
    expect(factsFor(ledger, 'agent:a2', { keptTexts: ['the brief two is first'] }).brief).toBeUndefined();
  });

  it("names the party's children from their briefs, once each with the latest description, oldest first", () => {
    const brief = (id: string, spawnedBy: PartyKey, description: string): EntryInput => ({
      kind: 'brief', party: `agent:${id}`, text: 'b', subagentType: 'collector', description, spawnedBy, at: 1,
    });
    const ledger = build(
      brief('c1', 'agent:a1', 'first'), brief('c2', 'main', 'main\'s'), brief('c1', 'agent:a1', 'again'),
      { kind: 'brief', party: 'spawn:toolu_1', text: 'b', spawnedBy: 'agent:a1', at: 2 }, brief('c3', 'agent:a1', 'third'),
    );
    expect(factsFor(ledger, 'agent:a1', none).children).toEqual([
      { id: 'c1', subagentType: 'collector', description: 'again' }, { id: 'c3', subagentType: 'collector', description: 'third' },
    ]);
    expect(factsFor(ledger, 'main', none).children).toEqual([{ id: 'c2', subagentType: 'collector', description: 'main\'s' }]);
    expect(factsFor(ledger, 'agent:c1', none).children).toEqual([]);
  });

  it('carries the latest brief of a party that was briefed twice', () => {
    const brief = (text: string): EntryInput => ({ kind: 'brief', party: 'agent:a1', text, spawnedBy: 'main', at: 1 });
    expect(factsFor(build(brief('first brief'), brief('second brief')), 'agent:a1', none).brief?.text).toBe('second brief');
  });

  it('leaves out a notice, a received message and a skill whose text the kept tail holds', () => {
    const ledger = build(
      { kind: 'notice', party: 'main', origin: 'task-notification', text: 'bg done', at: 1 },
      { kind: 'received', party: 'main', origin: 'coordinator', text: 'peer says hi', at: 2 },
      skill('main', 'alpha', 'alpha body'),
    );
    const kept = factsFor(ledger, 'main', { keptTexts: ['x bg done x', 'peer says hi', '<skill>alpha body</skill>'] });
    expect([kept.notices, kept.received, kept.skills]).toEqual([[], [], []]);
    const fresh = factsFor(ledger, 'main', { keptTexts: ['unrelated'] });
    expect([fresh.notices.length, fresh.received.length, fresh.skills.length]).toEqual([1, 1, 1]);
  });

  it('keeps the latest text per skill name for the party, newest first', () => {
    const ledger = build(
      skill('main', 'alpha', 'alpha v1'), skill('main', 'beta', 'beta v1'), skill('main', 'alpha', 'alpha v2'),
      skill('agent:a1', 'gamma', 'gamma for a1'),
    );
    expect(factsFor(ledger, 'main', none).skills.map((s) => s.text)).toEqual(['alpha v2', 'beta v1']);
    expect(factsFor(ledger, 'agent:a1', none).skills.map((s) => s.skill)).toEqual(['gamma']);
  });

  it('names unattributed skills for every party, without a skill the party carries itself', () => {
    const ledger = build(
      skill('unknown', 'mystery', 'mystery text'), skill('unknown', 'mystery', 'mystery again'),
      skill('unknown', 'alpha', 'alpha unknown'), skill('main', 'alpha', 'alpha main'),
    );
    for (const party of ['main', 'agent:a1'] as const) {
      const names = factsFor(ledger, party, none).unattributedSkills.map((s) => s.skill);
      expect(names).toContain('mystery');
      expect(names.filter((n) => n === 'mystery')).toHaveLength(1);
    }
    expect(factsFor(ledger, 'main', none).unattributedSkills.map((s) => s.skill)).not.toContain('alpha');
    expect(factsFor(ledger, 'agent:a1', none).unattributedSkills.map((s) => s.skill)).toContain('alpha');
    expect(factsFor(ledger, 'main', none).skills.map((s) => s.skill)).not.toContain('mystery');
  });

  it('has no shells before any Stop event', () => {
    expect(factsFor(build(user('a')), 'main', none).shells).toBeUndefined();
  });

  it("gives a sub-agent the tasks tied to it (a shell whose command it ran, an agent it spawned), counts every other task and cron, and leaves it out of both; main's are the whole snapshot", () => {
    const task = (id: string, type: string, command?: string) => ({ id, type, status: 'running', description: `d-${id}`, ...(command !== undefined ? { command } : {}) });
    const ran = (party: PartyKey, command: string, at: number, background = false): EntryInput => ({ kind: 'work', party, at, fact: { kind: 'command', command, ...(background ? { background: true as const } : {}) } });
    const ledger = build(
      ran('agent:a1', 'npm test', 1), ran('main', 'sleep 900', 2, true),
      { kind: 'brief', party: 'agent:c1', text: 'child', spawnedBy: 'agent:a1', at: 3 },
      { kind: 'shells', at: 10, tasks: [task('a1', 'subagent'), task('s1', 'shell', 'npm test'), task('s2', 'shell', 'sleep 900'), task('c1', 'subagent'), task('x9', 'subagent')], crons: [{ id: 'k1', schedule: '* * * * *', recurring: true, prompt: 'p' }] },
      ran('agent:a1', 'npm run watch', 20, true), ran('main', 'sleep 5', 21, true),
    );
    const own = factsFor(ledger, 'agent:a1', none), main = factsFor(ledger, 'main', none);
    expect([own.shells?.tasks.map((t) => t.id), own.shells?.crons, own.otherTasks, own.backgroundSince]).toEqual([['s1', 'c1'], [], 3, 1]);
    expect([main.shells?.tasks.map((t) => t.id), main.shells?.crons.map((c) => c.id), main.otherTasks, main.backgroundSince]).toEqual([['a1', 's1', 's2', 'c1', 'x9'], ['k1'], undefined, 2]);
  });
});

describe('resolveSpawn', () => {
  it('moves a preloaded skill from its spawn to the child agent once the spawn returns', () => {
    const ledger = build(
      skill('spawn:toolu_9', 'replay-rules', 'rules'), skill('spawn:toolu_8', 'other', 'o'), skill('main', 'm', 'm'),
    );
    const resolved = resolveSpawn(ledger, 'toolu_9', 'a1');
    expect(factsFor(resolved, 'agent:a1', none).skills.map((s) => s.skill)).toEqual(['replay-rules']);
    expect(skillParty(resolved, 'other')).toBe('spawn:toolu_8');
    expect(factsFor(resolved, 'main', none).skills.map((s) => s.skill)).toEqual(['m']);
    expect(skillParty(ledger, 'replay-rules')).toBe('spawn:toolu_9');
  });
});

describe('shellsOf', () => {
  it("reads a Stop event's tasks and crons, and a field that is no list as none", () => {
    expect(shellsOf({ background_tasks: [{ id: 1, type: 'local_bash', status: 'running', command: 'sleep 1' }], session_crons: [{ id: 'c1', schedule: '* * * * *', recurring: true }] })).toEqual({
      tasks: [{ id: '1', type: 'local_bash', status: 'running', description: '', command: 'sleep 1' }],
      crons: [{ id: 'c1', schedule: '* * * * *', recurring: true, prompt: '' }],
    });
    expect(shellsOf({ background_tasks: 'x' })).toEqual({ tasks: [], crons: [] });
  });
});

describe('the prompts kept across a plugin reload', () => {
  const said = (n: number) => Array.from({ length: n }, (_, i) => i).reduce((l, i) => addEntry(l, { kind: 'user', party: 'main', at: i, text: `m${i}`, ...(i === 0 ? { command: 'god-speed' } : {}) }), newLedger());
  const agent = (n: number) => Array.from({ length: n }, (_, i) => i).reduce(
    (l, i) => addEntry(l, { kind: 'received', party: 'agent:a1', at: 100 + i, origin: 'coordinator', text: `r${i}` }),
    addEntry(newLedger(), { kind: 'brief', party: 'agent:a1', at: 1, text: 'the brief', subagentType: 'general-purpose', spawnedBy: 'main' }),
  );

  it("keeps main's messages oldest first, with their command", () => {
    expect(promptsKept(said(12), 'main').map((p) => p.text)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11']);
    expect(promptsKept(said(1), 'main')).toEqual([{ kind: 'user', at: 0, text: 'm0', command: 'god-speed' }]);
  });

  it('counts words as runs of non-space characters', () => {
    expect([wordsOf(''), wordsOf('  \n '), wordsOf('one'), wordsOf(' a  b\nc\td ')]).toEqual([0, 0, 1, 4]);
  });

  const B = PROMPT_WORDS_KEPT;
  const words = (n: number, tag: string): string => Array.from({ length: n }, (_, i) => (i === 0 ? tag : 'w')).join(' ');
  const budget: { name: string; sizes: number[]; kept: number[] }[] = [
    { name: 'the older ones add up to exactly the budget', sizes: [B - 5, 5], kept: [0, 1] },
    { name: 'the older ones are one word over the budget', sizes: [B - 4, 5], kept: [1] },
    { name: 'the older ones are one word under the budget', sizes: [B - 6, 5], kept: [0, 1] },
    { name: 'the newest alone is over the budget', sizes: [3, B + 50], kept: [1] },
    { name: 'a short older one lies beyond an overflowing one', sizes: [2, B - 1, 5], kept: [2] },
    { name: 'the walk keeps every one while the total fits', sizes: [10, 20, 30], kept: [0, 1, 2] },
  ];
  it.each(budget)('keeps the newest whole while the words fit: $name', ({ sizes, kept }) => {
    const l = sizes.reduce((acc, n, i) => addEntry(acc, { kind: 'user', party: 'main', at: i, text: words(n, `p${i}`) }), newLedger());
    expect(promptsKept(l, 'main').map((p) => p.text.split(' ')[0])).toEqual(kept.map((i) => `p${i}`));
    expect(promptsKept(l, 'main').map((p) => wordsOf(p.text))).toEqual(kept.map((i) => sizes[i]));
  });

  it('applies the same selection to a list of messages, the newest whole', () => {
    const items = [{ text: words(2, 'a') }, { text: words(B - 1, 'b') }, { text: words(1, 'c') }];
    expect(newestWithinWords(items).map((m) => m.text.split(' ')[0])).toEqual(['b', 'c']);
    expect(newestWithinWords([])).toEqual([]);
  });

  it("keeps a sub-agent's brief and its coordinator's messages by the same words, and no other party's", () => {
    const kept = promptsKept(agent(12), 'agent:a1');
    expect(kept.map((p) => p.text)).toEqual(['the brief', ...Array.from({ length: 12 }, (_, i) => `r${i}`)]);
    expect(kept[0]).toEqual({ kind: 'brief', at: 1, text: 'the brief', subagentType: 'general-purpose', spawnedBy: 'main' });
    expect(promptsKept(agent(2), 'main')).toEqual([]);
    const big = [0, 1, 2].reduce((l, i) => addEntry(l, { kind: 'received', party: 'agent:a1', at: i, origin: 'coordinator', text: words(B - 5, `r${i}`) }), agent(0));
    expect(promptsKept(big, 'agent:a1').map((p) => p.text.split(' ')[0])).toEqual(['the', 'r2']);
  });

  it('puts them back ahead of what was recorded since, each once, leaving out anything else', () => {
    const since = addEntry(newLedger(), { kind: 'user', party: 'main', at: 50, text: 'after the reload' });
    const back = restorePrompts(since, 'main', [{ kind: 'user', at: 1, text: 'a', command: 'x' }, { kind: 'user', at: 'no', text: 'b' }, null, { kind: 'received', at: 2, text: 'not main' }, { kind: 'person', at: 3, text: 'saved by the previous build' }, { kind: 'user', at: 50, text: 'after the reload' }]);
    expect(back.entries.map((e) => (e as { text: string }).text)).toEqual(['a', 'saved by the previous build', 'after the reload']);
    expect(factsFor(back, 'main', { keptTexts: [] }).user.map((p) => p.text)).toEqual(['a', 'saved by the previous build', 'after the reload']);
  });

  it("puts a sub-agent's brief back only when it has none, and its coordinator's messages under it", () => {
    const back = restorePrompts(newLedger(), 'agent:a1', promptsKept(agent(2), 'agent:a1'));
    const facts = factsFor(back, 'agent:a1', { keptTexts: [] });
    expect(facts.brief?.text).toBe('the brief');
    expect(facts.received.map((r) => [r.text, r.origin])).toEqual([['r0', 'coordinator'], ['r1', 'coordinator']]);
    const own = addEntry(newLedger(), { kind: 'brief', party: 'agent:a1', at: 5, text: 'its own brief', spawnedBy: 'main' });
    expect(restorePrompts(own, 'agent:a1', [{ kind: 'brief', at: 1, text: 'the brief' }])).toBe(own);
  });

  it('leaves the ledger as it is for a value that is not a list', () => {
    const own = said(2);
    expect(restorePrompts(own, 'main', undefined)).toBe(own);
    expect(restorePrompts(own, 'main', { at: 1 })).toBe(own);
  });
  it('keeps every answer to a question, however old and however long, outside the word budget', () => {
    const text = `Which quote?\nAnswer: ${words(B + 10, 'Segment')}`;
    const answer: EntryInput = { kind: 'user', party: 'main', at: 0, text, answer: 'Segment' };
    const l = build(answer, user(words(B, 'old'), 1), user(words(2, 'new'), 2));
    expect(promptsKept(l, 'main').map((p) => p.text.split(/\s/)[0])).toEqual(['Which', 'new']);
    const back = restorePrompts(newLedger(), 'main', promptsKept(l, 'main'));
    expect(back.entries[0]).toMatchObject({ kind: 'user', text, answer: 'Segment' });
  });
});

describe('the skills kept across a plugin reload', () => {
  const loaded = [['a', 'A1'], ['b', 'B1'], ['a', 'A2']].reduce((l, [skill, text], i) => addEntry(l, { kind: 'skill', party: 'main', at: i, skill: skill!, text: text!, how: 'skill-tool' }), newLedger());

  it('keeps the latest text of each skill a party loaded, oldest first, and no other party\'s', () => {
    expect(skillsKept(loaded, 'main').map((s) => [s.skill, s.text])).toEqual([['b', 'B1'], ['a', 'A2']]);
    expect(skillsKept(loaded, 'agent:a1')).toEqual([]);
  });

  it('puts back only the skills the party has not loaded since, leaving out anything else', () => {
    const since = addEntry(newLedger(), { kind: 'skill', party: 'main', at: 9, skill: 'a', text: 'A3', how: 'typed-command' });
    const back = restoreSkills(since, 'main', [...skillsKept(loaded, 'main'), { skill: 'x' }, null]);
    expect(factsFor(back, 'main', { keptTexts: [] }).skills.map((s) => [s.skill, s.text])).toEqual([['a', 'A3'], ['b', 'B1']]);
    expect(restoreSkills(since, 'main', undefined)).toBe(since);
  });
});
