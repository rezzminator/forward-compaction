import { describe, expect, it } from 'vitest';
import { callCompacts, finishText, k, lastNudge, noticeFor, nudgeLevel, nudgeStart, nudgeText } from '../plugins/handoff-compaction/src/nudge.ts';
import { Parties } from '../plugins/handoff-compaction/src/parties.ts';
import { emptyHeld } from '../plugins/handoff-compaction/src/lists.ts';

describe('nudgeLevel (R29)', () => {
  it('is 0 below the start, 1 at it, and one more per step of growth', () => {
    expect(nudgeLevel(0, 50_000, 10_000)).toBe(0);
    expect(nudgeLevel(49_000, 50_000, 10_000)).toBe(0);
    expect(nudgeLevel(50_000, 50_000, 10_000)).toBe(1);
    expect(nudgeLevel(59_999, 50_000, 10_000)).toBe(1);
    expect(nudgeLevel(60_000, 50_000, 10_000)).toBe(2);
    expect(nudgeLevel(71_000, 50_000, 10_000)).toBe(3);
  });

  it('never divides by a step below 1', () => {
    expect(nudgeLevel(50_005, 50_000, 0)).toBe(6);
  });
});

describe('lastNudge', () => {
  it('is true once one more step of growth reaches the ceiling', () => {
    expect([109_999, 110_000, 110_001].map((tokens) => lastNudge(tokens, 10_000, 120_000))).toEqual([false, true, true]);
  });
});

describe('nudgeStart', () => {
  it.each<[floor: number, ceiling: number, room: number | undefined, want: number]>([
    [42_000, 800_000, undefined, 200_000], // no working room: the nudge start, whatever the floor
    [250_000, 800_000, undefined, 200_000],
    [42_000, 800_000, 60_000, 102_000], // far from the ceiling: the whole 60k room
    [69_999, 160_000, 60_000, 129_999], // the whole room still fits two steps below the ceiling
    [70_001, 160_000, 60_000, 130_000], // held to two steps below the ceiling
    [110_000, 160_000, 60_000, 130_000],
    [115_001, 160_000, 60_000, 130_001], // never under one step
    [150_000, 160_000, 60_000, 165_000],
  ])('a floor of %i under a ceiling of %i with the working room %s starts the nudges at %i', (floor, ceiling, room, want) => {
    expect(nudgeStart(floor, { start: 200_000, every: 15_000, ceiling, ...(room === undefined ? {} : { room }) })).toBe(want);
  });
});

const TOOL = 'mcp__handoff-compaction__handoff_compaction';
const DEV_TOOL = 'mcp__handoff-compaction-dev__handoff_compaction';
const WHERE = 'what only a later step reads goes in storage, and so does every brief you sent an agent, whole, and any command recipe or result table you may need again word for word (its value in storage.add); load_files only what the next step reads, a long file by its line range';
const ARGS = `with objective, next and what the rest of the work needs added to orders, decisions, done, remaining and findings; ${WHERE}`;
const CHANGED = `with only what changed since your last frontier, by item number: remove what is finished, lifted or wrong, edit what changed, add what is new; ${WHERE}`;
const FINISH = 'If the whole work finishes first, call it with the final report passed as reply, the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report: the call delivers the report as your final message and ends the turn.';
const END = `Only if ${TOOL} is missing from your tools, carry on without it.`;
const lastText = (size: string, how: string, limit?: string): string => `context ${size}${limit === undefined ? '' : `, the plugin's limit ${limit}`}. Last notice: call ${TOOL} now, before your next reply or tool call; a reply you have ready goes in it as reply. Without it the plugin compacts this context itself${limit === undefined ? '' : ` at ${limit}`}, with no frontier from you: you wake on its recorded facts alone, and every finding, edit and open question you have not stored is gone. Send it ${how}.`;

describe('nudgeText (R29)', () => {
  it('gives every notice since the last compaction its own text, each firmer than the one before', () => {
    const rows: [notice: number, party: 'main' | 'subagent', text: string][] = [
      [1, 'main', `handoff-compaction: context 55k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${ARGS}. ${FINISH} ${END}`],
      [2, 'main', `handoff-compaction: context 55k, and every request re-sends all of it. As soon as the step in hand has its result saved and checked, and before any reading for the next step, call ${TOOL} ${ARGS}. ${FINISH} ${END}`],
      [3, 'main', `handoff-compaction: context 55k. Start no new step and read nothing new: save the work in hand, then call ${TOOL} ${ARGS}. What later steps need travels in the frontier and storage. ${FINISH} ${END}`],
      [1, 'subagent', `handoff-compaction: context 55k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${ARGS}. Skip it if all your work ends within a few calls. ${END}`],
      [2, 'subagent', `handoff-compaction: context 55k, and every request re-sends all of it. As soon as the step in hand has its result saved and checked, and before any reading for the next step, call ${TOOL} ${ARGS}. Skip it only if your work ends within a few calls. ${END}`],
      [3, 'subagent', `handoff-compaction: context 55k. Start no new step and read nothing new: save the work in hand, then call ${TOOL} ${ARGS}. What later steps need travels in the frontier and storage. Skip it only if the step in hand is your last. ${END}`],
      [4, 'main', `handoff-compaction: context 55k. Compact now: your next call is ${TOOL} ${ARGS}. An unfinished step goes in remaining and next: a frontier needs no finished step. ${END}`],
      [5, 'main', `handoff-compaction: context 55k. Nothing ahead needs this context: the frontier, storage and load_files carry what you will use, and look_back finds any exact old detail. Stop and call ${TOOL} ${ARGS}. ${END}`],
      [6, 'main', `handoff-compaction: context 55k, 5 notices unanswered. Leave the work where it stands, finished or not, and call ${TOOL} ${ARGS}. ${END}`],
      [7, 'main', `handoff-compaction: context 55k, 6 notices unanswered. Call ${TOOL} ${ARGS}, and nothing else: all other work waits for the wake. ${END}`],
      [9, 'subagent', `handoff-compaction: context 55k, 8 notices unanswered. Call ${TOOL} ${ARGS}, and nothing else: all other work waits for the wake. ${END}`],
    ];
    for (const [notice, party, text] of rows) expect(nudgeText({ tokens: 55_400, party, notice })).toBe(text);
  });

  it('gives a sub-agent the same text as main from the fourth notice on', () => {
    for (const notice of [4, 5, 6, 7]) expect(nudgeText({ tokens: 55_400, party: 'subagent', notice })).toBe(nudgeText({ tokens: 55_400, party: 'main', notice }));
  });

  it('is the first notice to a main that holds no frontier when only the size is given, with the exact text', () => {
    expect(nudgeText({ tokens: 55_400 })).toBe(
      'handoff-compaction: context 55k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call mcp__handoff-compaction__handoff_compaction with objective, next and what the rest of the work needs added to orders, decisions, done, remaining and findings; what only a later step reads goes in storage, and so does every brief you sent an agent, whole, and any command recipe or result table you may need again word for word (its value in storage.add); load_files only what the next step reads, a long file by its line range. If the whole work finishes first, call it with the final report passed as reply, the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report: the call delivers the report as your final message and ends the turn. Only if mcp__handoff-compaction__handoff_compaction is missing from your tools, carry on without it.',
    );
  });

  it('asks a party that holds a frontier for its changes by item number, in every notice and with the exact text', () => {
    expect(nudgeText({ tokens: 55_400, held: true })).toBe(
      'handoff-compaction: context 55k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call mcp__handoff-compaction__handoff_compaction with only what changed since your last frontier, by item number: remove what is finished, lifted or wrong, edit what changed, add what is new; what only a later step reads goes in storage, and so does every brief you sent an agent, whole, and any command recipe or result table you may need again word for word (its value in storage.add); load_files only what the next step reads, a long file by its line range. If the whole work finishes first, call it with the final report passed as reply, the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report: the call delivers the report as your final message and ends the turn. Only if mcp__handoff-compaction__handoff_compaction is missing from your tools, carry on without it.',
    );
    expect(nudgeText({ tokens: 55_400, held: true, notice: 4 })).toBe(`handoff-compaction: context 55k. Compact now: your next call is ${TOOL} ${CHANGED}. An unfinished step goes in remaining and next: a frontier needs no finished step. ${END}`);
    expect(nudgeText({ tokens: 213_000, held: true, last: true })).toBe(`handoff-compaction: ${lastText('213k', CHANGED)} ${END}`);
  });

  it('names what the plugin does next in the last notice before the ceiling, whatever its count or party', () => {
    const last = `handoff-compaction: ${lastText('213k', ARGS)} ${END}`;
    expect(nudgeText({ tokens: 213_000, notice: 1, last: true })).toBe(last);
    expect(nudgeText({ tokens: 213_000, party: 'subagent', notice: 4, last: true })).toBe(last);
    expect(nudgeText({ tokens: 213_000, notice: 4, last: true, ceiling: 240_000 })).toBe(`handoff-compaction: ${lastText('213k', ARGS, '240k')} ${END}`);
  });

  it('names the storage folder when the party has one, so a later step\'s material is written there once and listed by name', () => {
    expect(nudgeText({ tokens: 55_400, notice: 4, storage: '/h/.local/state/handoff-compaction/shop/s1/storage' })).toBe(
      `handoff-compaction: context 55k. Compact now: your next call is ${TOOL} with objective, next and what the rest of the work needs added to orders, decisions, done, remaining and findings; what only a later step reads goes in storage, and so does every brief you sent an agent, whole, and any command recipe or result table you may need again word for word (write it as a .md file in /h/.local/state/handoff-compaction/shop/s1/storage/, then storage.add its name and description); load_files only what the next step reads, a long file by its line range. An unfinished step goes in remaining and next: a frontier needs no finished step. ${END}`,
    );
  });

  it('names the registered tool, so a -dev copy is called by its own name', () => {
    expect(nudgeText({ tokens: 213_000, tool: DEV_TOOL, notice: 4 })).toBe(
      `handoff-compaction: context 213k. Compact now: your next call is ${DEV_TOOL} ${ARGS}. An unfinished step goes in remaining and next: a frontier needs no finished step. Only if ${DEV_TOOL} is missing from your tools, carry on without it.`,
    );
  });
});

describe('finishText', () => {
  it('tells main, with the exact text, to compact when the whole work is finished, before the final report', () => {
    expect(finishText({ tokens: 126_800 })).toBe(
      'handoff-compaction: context 127k. Nothing to do yet. When the whole work is finished, call mcp__handoff-compaction__handoff_compaction with your final report passed as reply, so the user\'s reply meets a small context: the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report. The call delivers the report as your final message and ends the turn. Only if mcp__handoff-compaction__handoff_compaction is missing from your tools, carry on without it.',
    );
  });

  it('names the registered tool', () => {
    expect(finishText({ tokens: 100_000, tool: DEV_TOOL })).toBe(
      `handoff-compaction: context 100k. Nothing to do yet. When the whole work is finished, call ${DEV_TOOL} with your final report passed as reply, so the user's reply meets a small context: the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report. The call delivers the report as your final message and ends the turn. Only if ${DEV_TOOL} is missing from your tools, carry on without it.`,
    );
  });
});

describe('noticeFor', () => {
  const MARKS = { start: 150_000, every: 50_000, ceiling: 600_000, finish: 100_000 };
  const haiku = (): Parties => { const parties = new Parties(); parties.describe('main', { label: 'main', model: 'claude-haiku-4-5' }); return parties; };

  it('names why no nudge goes, and sends nothing, with no reading, no marks, below both starts, or to an ignored model', () => {
    expect(noticeFor(new Parties(), 'main', undefined, MARKS, ['haiku'])).toEqual({ level: 0, withheld: 'no-reading' });
    expect(noticeFor(new Parties(), 'main', 120_000, undefined, ['haiku'])).toEqual({ level: 0, withheld: 'window-unknown' });
    expect(noticeFor(new Parties(), 'main', 99_999, MARKS, ['haiku'])).toEqual({ level: 0, withheld: 'below-start' });
    expect(noticeFor(haiku(), 'main', 120_000, MARKS, ['haiku'])).toEqual({ level: 0, withheld: 'below-start' });
    expect(noticeFor(haiku(), 'main', 160_000, MARKS, ['haiku'])).toEqual({ level: 1, withheld: 'ignored-model' });
  });

  it('sends the finish notice once to a party with a finish start, and none to one without', () => {
    const parties = new Parties();
    const text = 'handoff-compaction: context 120k. Nothing to do yet. When the whole work is finished, call mcp__handoff-compaction__handoff_compaction with your final report passed as reply, so the user\'s reply meets a small context: the finished steps removed from remaining, what the next turn needs added to done and findings, and next naming what follows the report. The call delivers the report as your final message and ends the turn. Only if mcp__handoff-compaction__handoff_compaction is missing from your tools, carry on without it.';
    expect(noticeFor(parties, 'main', 120_000, MARKS, ['haiku'])).toEqual({ level: 0, withheld: 'below-start', sent: { row: { event: 'finish-notice', party: 'main', tokens: 120_000, start: 100_000 }, text } });
    expect(noticeFor(parties, 'main', 130_000, MARKS, ['haiku'])).toEqual({ level: 0, withheld: 'below-start' });
    expect(noticeFor(new Parties(), 'agent:a1', 120_000, { start: 150_000, every: 50_000, ceiling: 600_000 }, ['haiku'])).toEqual({ level: 0, withheld: 'below-start' });
  });

  it('sends each nudge from a set start with its count since the last compaction, a sub-agent\'s in its own words, asking a party that holds nothing for a first frontier, the one before the ceiling as the last', () => {
    const parties = new Parties();
    expect(noticeFor(parties, 'agent:a1', 160_000, MARKS, ['haiku'], DEV_TOOL)).toEqual({
      level: 1,
      sent: { row: { event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 160_000, start: 150_000, every: 50_000 }, text: `handoff-compaction: context 160k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call ${DEV_TOOL} ${ARGS}. Skip it if all your work ends within a few calls. Only if ${DEV_TOOL} is missing from your tools, carry on without it.` },
    });
    expect(noticeFor(parties, 'agent:a1', 170_000, MARKS, ['haiku'])).toEqual({ level: 1, withheld: 'not-due' });
    expect(noticeFor(parties, 'agent:a1', 550_000, MARKS, ['haiku'])).toEqual({
      level: 9,
      sent: { row: { event: 'nudge', party: 'agent:a1', level: 9, notice: 2, last: true, tokens: 550_000, start: 150_000, every: 50_000 }, text: `handoff-compaction: ${lastText('550k', ARGS, '600k')} ${END}` },
    });
  });

  it('names frontier_rewrite and asks for the whole frontier while the party is over-sized, in a nudge and the finish notice; a party under its limit is asked by handoff_compaction', () => {
    const REWRITE = 'mcp__handoff-compaction__frontier_rewrite', parties = new Parties(), whole = `with your whole frontier rewritten from scratch: objective, next and every list as plain arrays of texts, nothing that is still needed left out; ${WHERE}`;
    parties.get('agent:a1').oversized = true, parties.get('main').oversized = true;
    expect(noticeFor(parties, 'agent:a1', 160_000, MARKS, ['haiku'], DEV_TOOL, REWRITE).sent?.text).toBe(`handoff-compaction: context 160k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call ${REWRITE} ${whole}. Skip it if all your work ends within a few calls. Only if ${REWRITE} is missing from your tools, carry on without it.`);
    expect(noticeFor(parties, 'main', 120_000, MARKS, ['haiku'], DEV_TOOL, REWRITE).sent?.text).toBe(finishText({ tokens: 120_000, tool: REWRITE }));
    expect(noticeFor(new Parties(), 'agent:a1', 160_000, MARKS, ['haiku'], DEV_TOOL, REWRITE).sent?.text).toBe(`handoff-compaction: context 160k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call ${DEV_TOOL} ${ARGS}. Skip it if all your work ends within a few calls. Only if ${DEV_TOOL} is missing from your tools, carry on without it.`);
  });

  it('with a working room set, starts a party\'s nudges that room above its floor, whatever its nudge start, again above the larger of its first two readings after a compaction, and again as the first notice above a reading that fell below its floor; a party with no floor yet is at its floor, and a floor alone is no frontier', () => {
    const marks = { start: 165_000, room: 60_000, every: 15_000, ceiling: 800_000 };
    const parties = new Parties();
    const at = (tokens: number) => (parties.read('agent:a1', tokens), noticeFor(parties, 'agent:a1', tokens, marks, ['haiku']));
    expect(noticeFor(parties, 'agent:a2', 70_000, marks, ['haiku'])).toEqual({ level: 0, withheld: 'below-start' });
    expect([at(42_000), at(101_999)]).toEqual([{ level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }]);
    expect(at(102_000)).toEqual({
      level: 1,
      sent: { row: { event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 102_000, start: 102_000, every: 15_000 }, text: `handoff-compaction: context 102k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${ARGS}. Skip it if all your work ends within a few calls. ${END}` },
    });
    parties.installed('agent:a1');
    expect([at(45_000), at(52_000), at(111_999)]).toEqual([{ level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }]);
    expect(at(112_000).sent?.row).toEqual({ event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 112_000, start: 112_000, every: 15_000 });
    expect(at(126_999)).toEqual({ level: 1, withheld: 'not-due' });
    expect(at(127_000).sent?.row).toEqual({ event: 'nudge', party: 'agent:a1', level: 2, notice: 2, last: false, tokens: 127_000, start: 112_000, every: 15_000 });
    expect([at(30_000), at(89_999)]).toEqual([{ level: 0, withheld: 'below-start' }, { level: 0, withheld: 'below-start' }]); // a compaction this plugin did not make
    expect(at(90_000).sent?.row).toEqual({ event: 'nudge', party: 'agent:a1', level: 1, notice: 1, last: false, tokens: 90_000, start: 90_000, every: 15_000 });
  });

  it('asks a party holding a frontier for its changes by item number and shows it no list, in every notice of a cycle', () => {
    const parties = new Parties(), held = emptyHeld();
    held.objective = 'Fix the parser';
    held.lists.orders.items.push({ id: 1, text: 'no new dependencies' });
    parties.get('main').held = held;
    expect(noticeFor(parties, 'main', 160_000, MARKS, ['haiku'])?.sent?.text).toBe(`handoff-compaction: context 160k and increasing. A compaction drops what you have read, so reading done just before one is done twice: once the step in hand has its result saved and checked, and before you read for the next step, call ${TOOL} ${CHANGED}. ${FINISH} ${END}`);
    expect(noticeFor(parties, 'main', 210_000, MARKS, ['haiku'])?.sent?.text).toBe(`handoff-compaction: context 210k, and every request re-sends all of it. As soon as the step in hand has its result saved and checked, and before any reading for the next step, call ${TOOL} ${CHANGED}. ${FINISH} ${END}`);
  });
});

describe('k', () => {
  it('callCompacts judges a call by the marks the party\'s notices go by: its nudge start, its working room above its floor when one is set, main\'s finish start; no marks are not judged; a sub-agent of a type the host names compacts at any size', () => {
    const START = { start: 165_000, every: 65_000, ceiling: 800_000 }, ROOM = { ...START, every: 15_000, room: 60_000 }, MAIN = { start: 200_000, every: 50_000, ceiling: 600_000, finish: 100_000 };
    const at = (key: string, floor: number, tokens: number, marks: typeof START & { room?: number; finish?: number } | undefined, type?: string) => {
      const parties = new Parties();
      if (type !== undefined) parties.describe(key, { type });
      parties.read(key, floor);
      parties.read(key, tokens);
      return callCompacts(parties, key, tokens, marks, ['Explore', 'flights:lander']);
    };
    expect([164_999, 165_000].map((tokens) => at('agent:a1', 42_000, tokens, START))).toEqual([false, true]);
    expect([101_999, 102_000].map((tokens) => at('agent:a1', 42_000, tokens, ROOM))).toEqual([false, true]);
    expect([107_999, 108_000].map((tokens) => at('main', 58_000, tokens, MAIN))).toEqual([false, true]);
    expect([at('agent:a1', 42_000, 43_000, undefined), at('agent:a1', 42_000, 43_000, START)]).toEqual([true, false]);
    expect([at('agent:a1', 42_000, 43_000, START, 'flights:lander'), at('agent:a1', 42_000, 43_000, START, 'flights:foreman')]).toEqual([true, false]);
  });

  it('prints thousands as k and a million or more as M with at most one decimal', () => {
    expect([0, 999, 51_400, 999_499].map(k)).toEqual(['0k', '1k', '51k', '999k']);
    expect([999_500, 1_000_000, 1_049_999, 1_500_000, 2_000_000].map(k)).toEqual(['1M', '1M', '1M', '1.5M', '2M']);
  });
});
