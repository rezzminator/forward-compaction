import { describe, expect, it } from 'vitest';
import { START_END } from '../plugins/forward-compaction/src/kept.ts';
import { afterEstimate, ESTIMATE_RATIO, askPointOf, ceilingTokens, charsPerToken, ignoredBy, ignoredMarks, partyMarks, RATIO_MIN_GROWTH, RATIO_RANGE, startWarnings, apiChars } from '../plugins/forward-compaction/src/window.ts';

describe('askPointOf: the ask point from $.session.usage', () => {
  it("is the breakdown's autoCompactThreshold when Claude Code reports one", () => {
    expect(askPointOf({ autoCompactThreshold: 63_000, rawMaxTokens: 100_000, autocompactSource: 'env' }, 1_000_000)).toEqual({ tokens: 63_000, source: 'autoCompactThreshold' });
  });

  it('falls back to rawMaxTokens with auto-compaction off, naming the threshold missing', () => {
    expect(askPointOf({ rawMaxTokens: 1_000_000, autocompactSource: 'model-default' }, 1_000_000)).toEqual({ tokens: 1_000_000, source: 'rawMaxTokens', missing: 'autoCompactThreshold' });
  });

  it("falls back to main's context.window with no breakdown, naming the breakdown missing, and is undefined with no window either", () => {
    expect(askPointOf(undefined, 200_000)).toEqual({ tokens: 200_000, source: 'window', missing: 'breakdown' });
    expect(askPointOf({}, 200_000)).toEqual({ tokens: 200_000, source: 'window', missing: 'autoCompactThreshold' });
    expect(askPointOf(undefined, undefined)).toBeUndefined();
    expect(askPointOf({ autoCompactThreshold: 0 }, 0)).toBeUndefined();
  });
});

describe('ignoredBy (Ignored models)', () => {
  it('is the list entry the model id holds, case-insensitive', () => {
    expect(ignoredBy('claude-haiku-4-5-20251001', ['haiku'])).toBe('haiku');
    expect(ignoredBy('us.anthropic.Claude-HAIKU-5-5', ['haiku'])).toBe('haiku');
    expect(ignoredBy('gpt-6-sol', ['haiku', 'gpt'])).toBe('gpt');
  });

  it('is undefined for a model no entry matches, an empty list, an empty entry or a model not known yet', () => {
    expect(ignoredBy('claude-opus-5-5', ['haiku'])).toBeUndefined();
    expect(ignoredBy('claude-haiku-4-5', [])).toBeUndefined();
    expect(ignoredBy('claude-haiku-4-5', [''])).toBeUndefined();
    expect(ignoredBy(undefined, ['haiku'])).toBeUndefined();
  });
});

describe('ceilingTokens', () => {
  it("is the size against the party's max context", () => {
    expect(ceilingTokens({ percent: 60 }, 200_000)).toBe(120_000);
    expect(ceilingTokens({ percent: 60 }, 1_000_000)).toBe(600_000);
    expect(ceilingTokens({ tokens: 40_000 }, 200_000)).toBe(40_000);
  });
});

describe('apiChars and charsPerToken: the ratio measured on the growth', () => {
  const file = 'x'.repeat(35_000);
  const window = [
    { role: 'user', content: [{ type: 'text', text: 'read the files' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'both files', signature: 'sig' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.go' } }, { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'b.go' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: file }, { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: file }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }] }] },
  ];

  it("counts a live window's text, thinking, tool inputs as JSON and tool results' text, and no media", () => {
    expect(apiChars(window)).toBe(14 + 10 + 2 * JSON.stringify({ file_path: 'a.go' }).length + 70_000);
    expect(apiChars([window[2]!])).toBe(70_000);
    expect(apiChars([{ role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'Bash' }] }])).toBe(2);
    expect(apiChars([])).toBe(0);
  });

  it('is the character growth over the token growth since the base: 40k of fixed overhead cancels', () => {
    // base: a 12,000-character brief at a 44,800 reading (40k system prompt and tools); then 48,000 characters over 19,200 tokens
    expect(charsPerToken({ chars: 12_000, tokens: 44_800 }, 60_000, 64_000)).toEqual({ ratio: 2.5 });
  });

  it('is unmeasured with no base, reading or characters', () => {
    expect(charsPerToken(undefined, 70_000, 64_000)).toEqual({ why: 'no-base' });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, 70_000, undefined)).toEqual({ why: 'no-reading' });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, undefined, 64_000)).toEqual({ why: 'no-chars' });
  });

  it('is unmeasured while the growth is under RATIO_MIN_GROWTH tokens, and measured from it', () => {
    expect(RATIO_MIN_GROWTH).toBe(5_000);
    expect(charsPerToken({ chars: 12_000, tokens: 60_000 }, 21_997, 63_999)).toEqual({ why: 'below-min-growth' });
    expect(charsPerToken({ chars: 12_000, tokens: 60_000 }, 24_500, 65_000)).toEqual({ ratio: 2.5 });
  });

  it('is unmeasured outside RATIO_RANGE, naming the ratio it found', () => {
    expect(RATIO_RANGE).toEqual({ min: 1, max: 8 });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, 200_000, 60_000)).toEqual({ why: 'out-of-range', delta: 10 });
    expect(charsPerToken({ chars: 100_000, tokens: 40_000 }, 110_000, 60_000)).toEqual({ why: 'out-of-range', delta: 0.5 });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, 20_000, 60_000)).toEqual({ ratio: 1 });
    expect(charsPerToken({ chars: 0, tokens: 40_000 }, 160_000, 60_000)).toEqual({ ratio: 8 });
  });
});

describe("afterEstimate: a wake's first reading, estimated at its install", () => {
  const row = (id: string, tokens: number, kind = 'used') => ({ id, name: id, tokens, kind });
  const ROWS = [row('system_prompt', 1_000), row('system_tools', 2_000), row('mcp_tools', 3_000), row('memory_files', 4_000), row('skills', 5_000), row('custom_agents', 600), row('mcp_instructions', 700), row('messages', 9_000), row('mcp_tools_deferred', 8_000, 'deferred'), row('autocompact_buffer', 33_000, 'buffer'), row('free_space', 50_000, 'free')];
  const user = (text: string) => ({ role: 'user' as const, text, toolUses: [] });
  const WAKE = [user('f'.repeat(3_500)), { role: 'assistant' as const, text: 'a'.repeat(1_000), toolUses: [{ tool_use_id: 't1', tool: 'Read', input: { p: 'x'.repeat(1_492) } }] }, { role: 'user' as const, text: '', toolUses: [], toolResults: [{ tool_use_id: 't1', text: 'r'.repeat(1_000) }] }]; // 7,000 characters
  const START = [user('B'.repeat(700)), { role: 'assistant' as const, text: START_END, toolUses: [] }];
  it.each<[string, Parameters<typeof afterEstimate>[0], number | undefined]>([
    ["main mid-turn: the system prompt, tools and memory files, and the wake's characters at its ratio", { party: 'main', turnStart: false, breakdown: { categories: ROWS }, messages: WAKE, ratio: 3.5 }, 12_000],
    ["main at a turn's start: every used row but its messages, all the session's first request sent being sent again, never its first reading (a resumed conversation's)", { party: 'main', turnStart: true, first: 140_000, breakdown: { categories: ROWS }, messages: WAKE, ratio: 3.5 }, 18_300],
    ["main at a turn's start with no breakdown: unknown", { party: 'main', turnStart: true, first: 40_000, messages: WAKE, ratio: 3.5 }, undefined],
    ['a measured ratio converts the characters', { party: 'main', turnStart: false, breakdown: { categories: ROWS }, messages: WAKE, ratio: 2 }, 13_500],
    ['an unmeasured ratio converts at ESTIMATE_RATIO', { party: 'main', turnStart: false, breakdown: { categories: ROWS }, messages: WAKE }, 10_000 + Math.ceil(7_000 / ESTIMATE_RATIO)],
    ['main with no breakdown rows: unknown', { party: 'main', turnStart: false, breakdown: { autoCompactThreshold: 63_000 }, messages: WAKE, ratio: 3.5 }, undefined],
    ['main with no breakdown: unknown', { party: 'main', turnStart: false, messages: WAKE, ratio: 3.5 }, undefined],
    ["a sub-agent: its first reading, its kept start not counted again", { party: 'subagent', turnStart: false, first: 30_000, messages: [...START, ...WAKE], ratio: 3.5 }, 32_000],
    ['a sub-agent with no reading yet: unknown', { party: 'subagent', turnStart: false, messages: WAKE, ratio: 3.5 }, undefined],
  ])('%s', (_name, given, want) => {
    expect(afterEstimate(given)).toBe(want);
  });
});

describe('ignoredMarks: an ignored party held to the ignore ceiling', () => {
  const main = { ceiling: { percent: 60 }, nudgeStart: { percent: 15 }, nudgeEvery: { percent: 5 } };
  const sub = { ceiling: { percent: 80 }, nudgeStart: { tokens: 165_000 }, nudgeEvery: { tokens: 65_000 } };

  it('lowers the ceiling to the ignore ceiling on a 1M window, keeps the party\'s own lower percent ceiling on a small one, and keeps every other mark', () => {
    const cases: [string, ReturnType<typeof partyMarks>, Parameters<typeof ignoredMarks>[1], number | undefined][] = [
      ['main on 1M, 250k', partyMarks(main, 1_000_000, 63_000), { tokens: 250_000 }, 250_000],
      ['sub-agent on 1M, 250k', partyMarks(sub, 1_000_000, 63_000), { tokens: 250_000 }, 250_000],
      ['sub-agent on 200k, its 160k wins', partyMarks(sub, 200_000, 63_000), { tokens: 250_000 }, 160_000],
      ['main on 400k, equal 240k', partyMarks(main, 400_000, 63_000), { tokens: 240_000 }, 240_000],
      ['main on 1M, 30%', partyMarks(main, 1_000_000, 63_000), { percent: 30 }, 300_000],
      ['main window unknown', partyMarks(main, undefined, 63_000), { tokens: 250_000 }, undefined],
      ['not ignored keeps 600k', partyMarks(main, 1_000_000, 63_000), undefined, 600_000],
    ];
    for (const [name, m, size, ceiling] of cases) expect([name, ignoredMarks(m, size)?.ceiling]).toEqual([name, ceiling]);
    expect(ignoredMarks(partyMarks(main, 1_000_000, 63_000), { tokens: 250_000 })).toEqual({ maxContext: 1_000_000, askPoint: 63_000, ceiling: 250_000, start: 150_000, every: 50_000 });
  });
});

describe('partyMarks: a party sized against its max context', () => {
  const sub = { ceiling: { percent: 80 }, nudgeStart: { percent: 40 }, nudgeEvery: { percent: 10 } };

  it('sizes the ceiling, the nudge start and the step against the max context, a working room only when one is set, the ask point held at or below it (Ignored models example)', () => {
    expect(partyMarks(sub, 200_000, 63_000)).toEqual({ maxContext: 200_000, askPoint: 63_000, ceiling: 160_000, start: 80_000, every: 20_000 });
    expect(partyMarks({ ...sub, nudgeRoom: { percent: 30 } }, 200_000, 63_000)).toEqual({ maxContext: 200_000, askPoint: 63_000, ceiling: 160_000, start: 80_000, every: 20_000, room: 60_000 });
    expect(partyMarks(sub, 200_000, 963_000)).toMatchObject({ askPoint: 200_000 });
    expect(partyMarks(sub, 200_000, undefined)).toMatchObject({ askPoint: 200_000 });
  });

  it("sizes main's finish start too, a token count as it is and a percentage against the max context", () => {
    expect(partyMarks({ ...sub, finishStart: { tokens: 100_000 } }, 1_000_000, 63_000)).toEqual({ maxContext: 1_000_000, askPoint: 63_000, ceiling: 800_000, start: 400_000, every: 100_000, finish: 100_000 });
    expect(partyMarks({ ...sub, finishStart: { percent: 10 } }, 200_000, 63_000)).toMatchObject({ finish: 20_000 });
  });

  it("is undefined while main's max context is not known", () => {
    expect(partyMarks(sub, undefined, 63_000)).toBeUndefined();
  });
});

describe('startWarnings: what session.start names once, from the API numbers', () => {
  const sub = { maxContext: 200_000, askPoint: 63_000, ceiling: 160_000, start: 80_000, every: 20_000 };
  const main = { maxContext: 1_000_000, askPoint: 63_000, ceiling: 600_000, start: 150_000, every: 50_000 };

  it("names a compaction window past 100k by Claude Code's own rawMaxTokens, source and ask point", () => {
    const warnings = startWarnings({ rawMaxTokens: 1_000_000, autocompactSource: 'model-default', autoCompactThreshold: 967_000 }, { tokens: 967_000, source: 'autoCompactThreshold' }, main, { ...sub, askPoint: 200_000 });
    expect(warnings[0]).toEqual({
      key: 'compact-window',
      line: 'forward-compaction: Claude Code compacts against a 1M window (model-default) and asks to compact from about 967k, so a frontier installs no earlier. Set CLAUDE_CODE_AUTO_COMPACT_WINDOW to 100000 in your settings env.',
      row: { event: 'compact-window', key: 'compact-window', rawMaxTokens: 1_000_000, autocompactSource: 'model-default', askPoint: 967_000 },
    });
  });

  it('names a party whose ceiling is below its ask point, and nothing for a 100k compaction window', () => {
    const ok = { rawMaxTokens: 100_000, autocompactSource: 'env', autoCompactThreshold: 63_000 };
    expect(startWarnings(ok, { tokens: 63_000, source: 'autoCompactThreshold' }, main, sub)).toEqual([]);
    expect(startWarnings(ok, { tokens: 63_000, source: 'autoCompactThreshold' }, { ...main, ceiling: 50_000 }, { ...sub, ceiling: 40_000 }).map((w) => [w.key, w.line])).toEqual([
      ['ceiling-below-ask', "forward-compaction: the main ceiling 50k is below Claude Code's ask point 63k; a main with no frontier is compacted at its first ask, past its ceiling."],
      ['ceiling-below-ask:subagent', "forward-compaction: the sub-agent ceiling 40k is below Claude Code's ask point 63k; a sub-agent with no frontier is compacted at its first ask, past its ceiling."],
    ]);
  });

  it("names nothing it cannot read: no breakdown, no ask point, or main's marks not known", () => {
    expect(startWarnings(undefined, undefined, undefined, sub)).toEqual([]);
  });
});
