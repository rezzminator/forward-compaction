import { describe, expect, it } from 'vitest';
import { formatSize, OPTION_ENV, parseEnvFlag, parseSize, readOptionVarInto, resolveOptions, sizeTokens, subagentWindow } from '../plugins/forward-compaction/src/options.ts';
import { optionVars } from './option-env.ts';

describe('parseSize and sizeTokens', () => {
  it('reads a percentage against the window and a k value as tokens (R1)', () => {
    const ceiling = parseSize('60%');
    expect(ceiling).toEqual({ ok: true, value: { percent: 60 } });
    expect(sizeTokens((ceiling as { value: { percent: number } }).value, 200_000)).toBe(120_000);
    expect(parseSize('100k')).toEqual({ ok: true, value: { tokens: 100_000 } });
    expect(parseSize(' 0.6m ')).toEqual({ ok: true, value: { tokens: 600_000 } });
    expect(parseSize(70_000)).toEqual({ ok: true, value: { tokens: 70_000 } });
  });

  it('names a value it cannot read', () => {
    for (const bad of ['abc', '0', '0%', '101%', '-5', '', null, {}]) expect(parseSize(bad).ok, String(bad)).toBe(false);
    expect(parseSize('abc')).toEqual({ ok: false, error: 'not an integer, a k/m value or a percentage: "abc"' });
  });

  it('writes a size the way a user does', () => {
    expect(formatSize({ percent: 60 })).toBe('60%');
    expect(formatSize({ tokens: 50_000 })).toBe('50000');
  });
});

describe('subagentWindow (L5, S1, S5)', () => {
  const main = { model: 'claude-fable-5-2', window: 1_000_000 };
  const listed = { window: 1_000_000 };
  it.each<[string, Parameters<typeof subagentWindow>, ReturnType<typeof subagentWindow>]>([
    ['the set variable, for every model', [400_000, 'claude-opus-5-5[1m]', main, listed], { maxContext: 400_000, source: 'option' }],
    ['the set variable, for main\'s model', [400_000, 'claude-fable-5-2', main], { maxContext: 400_000, source: 'option' }],
    ['the set variable, before a step names the model', [400_000, undefined], { maxContext: 400_000, source: 'option' }],
    ['the [1m] marker of the model id', [undefined, 'claude-opus-5-5[1m]', main, { window: 200_000 }], { maxContext: 1_000_000, source: 'marker' }],
    ["main's reported window, on main's own model id", [undefined, 'claude-fable-5-2', { model: 'claude-fable-5-2', window: 200_000 }, listed], { maxContext: 200_000, source: 'main' }],
    ['the Models API figure of a 1M model under another main model', [undefined, 'claude-sonnet-5-5', main, listed], { maxContext: 1_000_000, source: 'models-api' }],
    ['the Models API figure of a 200k model', [undefined, 'claude-haiku-4-5-20251001', main, { window: 200_000 }], { maxContext: 200_000, source: 'models-api' }],
    ["the Models API figure on main's model id while main's window is not known", [undefined, 'claude-fable-5-2', { model: 'claude-fable-5-2' }, listed], { maxContext: 1_000_000, source: 'models-api' }],
    ['the fallback, for a model the lookup could not learn', [undefined, 'claude-no-such-model-9', main, { unknown: 'the Models API does not list this model (404 not_found_error)' }], { maxContext: 200_000, source: 'fallback', unknown: 'the Models API does not list this model (404 not_found_error)' }],
    ['the fallback, before its model was looked up', [undefined, 'claude-sonnet-5-5', main], { maxContext: 200_000, source: 'fallback', unknown: 'its model was not looked up yet' }],
    ['the fallback, before a step names its model', [undefined, undefined, main, listed], { maxContext: 200_000, source: 'fallback', unknown: 'no step has named its model yet' }],
  ])('measures a sub-agent against %s', (_name, args, want) => {
    expect(subagentWindow(...args)).toEqual(want);
  });
});

describe('parseEnvFlag', () => {
  it('reads 1, 0, true and false in any case', () => {
    for (const [raw, value] of [['1', true], ['TRUE', true], [' true ', true], ['0', false], ['False', false]] as const) expect(parseEnvFlag(raw)).toEqual({ ok: true, value });
    expect(parseEnvFlag('yes')).toEqual({ ok: false, error: 'not 1, 0, true or false: "yes"' });
  });
});

describe('resolveOptions', () => {
  it('holds the defaults with nothing set', () => {
    expect(resolveOptions()).toEqual({
      main: { ceiling: { percent: 60 }, nudgeStart: { percent: 15 }, nudgeEvery: { percent: 5 }, finishStart: { tokens: 100_000 } },
      subagent: { ceiling: { percent: 80 }, nudgeStart: { tokens: 165_000 }, nudgeEvery: { tokens: 65_000 } },
      ceilingNative: false, ignoreModels: ['haiku'], ignoreCeiling: { tokens: 250_000 }, keepSkills: [], subagentCallCompacts: [], frontierWarnChars: 12_000, doneMaxChars: 12_000, debug: true, mainFork: false, errors: [],
    });
  });

  it('keeps the variable name of each option, all under FORWARD_COMPACTION_', () => {
    expect(OPTION_ENV).toEqual({
      mainMaxContext: 'FORWARD_COMPACTION_MAIN_MAX_CONTEXT',
      mainCeiling: 'FORWARD_COMPACTION_MAIN_CEILING',
      mainNudgeRoom: 'FORWARD_COMPACTION_MAIN_NUDGE_ROOM',
      mainNudgeStart: 'FORWARD_COMPACTION_MAIN_NUDGE_START',
      mainNudgeEvery: 'FORWARD_COMPACTION_MAIN_NUDGE_EVERY',
      mainFinishStart: 'FORWARD_COMPACTION_MAIN_FINISH_START',
      subagentMaxContext: 'FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT',
      subagentCeiling: 'FORWARD_COMPACTION_SUBAGENT_CEILING',
      subagentNudgeRoom: 'FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM',
      subagentNudgeStart: 'FORWARD_COMPACTION_SUBAGENT_NUDGE_START',
      subagentNudgeEvery: 'FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY',
      ceilingNative: 'FORWARD_COMPACTION_CEILING_NATIVE',
      ignoreModels: 'FORWARD_COMPACTION_IGNORE_MODELS',
      ignoreCeiling: 'FORWARD_COMPACTION_IGNORE_CEILING',
      keepSkills: 'FORWARD_COMPACTION_KEEP_SKILLS',
      subagentCallCompacts: 'FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS',
      frontierWarnChars: 'FORWARD_COMPACTION_FRONTIER_WARN_CHARS',
      doneMaxChars: 'FORWARD_COMPACTION_DONE_MAX_CHARS',
      debug: 'FORWARD_COMPACTION_DEBUG',
      mainFork: 'FORWARD_COMPACTION_MAIN_FORK',
      mainForkEffort: 'FORWARD_COMPACTION_MAIN_FORK_EFFORT',
    });
  });

  it('reads the ignore list as comma-separated entries, lower-cased; unset is haiku, empty ignores no model (Ignored models)', () => {
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_IGNORE_MODELS: ' Haiku, gpt-6 ,,' } }).ignoreModels).toEqual(['haiku', 'gpt-6']);
    expect(resolveOptions({ vars: {} }).ignoreModels).toEqual(['haiku']);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_IGNORE_MODELS: '' } }).ignoreModels).toEqual([]);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_IGNORE_MODELS: ' , ' } }).ignoreModels).toEqual([]);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_KEEP_SKILLS: ' god-speed, deploy:Release ,,' } }).keepSkills).toEqual(['god-speed', 'deploy:Release']);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS: ' flights:lander, Explore ,,' } }).subagentCallCompacts).toEqual(['flights:lander', 'Explore']);
  });

  it('reads the main fork flag, off by default, and its effort, unset by default; names a bad value by its variable', () => {
    const fork = (vars: Record<string, string>) => { const o = resolveOptions({ vars }); return [o.mainFork, o.mainForkEffort, o.errors]; };
    expect(fork({})).toEqual([false, undefined, []]);
    expect(fork({ FORWARD_COMPACTION_MAIN_FORK: '1', FORWARD_COMPACTION_MAIN_FORK_EFFORT: ' Low ' })).toEqual([true, 'low', []]);
    expect(fork({ FORWARD_COMPACTION_MAIN_FORK: 'true', FORWARD_COMPACTION_MAIN_FORK_EFFORT: 'max' })).toEqual([true, 'max', []]);
    expect(fork({ FORWARD_COMPACTION_MAIN_FORK_EFFORT: '  ' })).toEqual([false, undefined, []]);
    expect(fork({ FORWARD_COMPACTION_MAIN_FORK: 'yes', FORWARD_COMPACTION_MAIN_FORK_EFFORT: 'turbo' })).toEqual([false, undefined, [
      'forward-compaction: env FORWARD_COMPACTION_MAIN_FORK is invalid (not 1, 0, true or false: "yes"); using the default false',
      'forward-compaction: env FORWARD_COMPACTION_MAIN_FORK_EFFORT is invalid (not one of low, medium, high, xhigh, max: "turbo"); using the default none: the session\'s level',
    ]]);
  });

  it('reads the debug flag, on by default, and names a bad value by its variable', () => {
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_DEBUG: '0' } }).debug).toBe(false);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_DEBUG: '  ' } }).debug).toBe(true);
    const bad = resolveOptions({ vars: { FORWARD_COMPACTION_DEBUG: 'loud' } });
    expect(bad.debug).toBe(true);
    expect(bad.errors).toEqual(['forward-compaction: env FORWARD_COMPACTION_DEBUG is invalid (not 1, 0, true or false: "loud"); using the default true']);
  });

  it('names a bad size by its variable and falls back to the default (R3)', () => {
    const resolved = resolveOptions({ vars: { FORWARD_COMPACTION_MAIN_CEILING: 'abc', FORWARD_COMPACTION_MAIN_FINISH_START: '-5', FORWARD_COMPACTION_SUBAGENT_CEILING: '0' } });
    expect(resolved.errors).toEqual([
      'forward-compaction: env FORWARD_COMPACTION_MAIN_CEILING is invalid (not an integer, a k/m value or a percentage: "abc"); using the default 60%',
      'forward-compaction: env FORWARD_COMPACTION_MAIN_FINISH_START is invalid (not an integer, a k/m value or a percentage: "-5"); using the default 100000',
      'forward-compaction: env FORWARD_COMPACTION_SUBAGENT_CEILING is invalid (not positive: "0"); using the default 80%',
    ]);
    expect(resolved.main.ceiling).toEqual({ percent: 60 });
    expect(resolved.main.finishStart).toEqual({ tokens: 100_000 });
    expect(resolved.subagent.ceiling).toEqual({ percent: 80 });
  });

  it('reads each max context as a token count, refusing a percentage, and leaves main\'s unset to the reported window', () => {
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_MAIN_MAX_CONTEXT: '400k', FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m' } })).toMatchObject({ main: { maxContext: 400_000 }, subagent: { maxContext: 1_000_000 }, errors: [] });
    expect(resolveOptions().main.maxContext).toBeUndefined();
    const bad = resolveOptions({ vars: { FORWARD_COMPACTION_MAIN_MAX_CONTEXT: '50%', FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT: 'big' } });
    expect(bad.main.maxContext).toBeUndefined();
    expect(bad.subagent.maxContext).toBeUndefined();
    expect(bad.errors).toEqual([
      'forward-compaction: env FORWARD_COMPACTION_MAIN_MAX_CONTEXT is invalid (a max context is a token count, not a percentage: "50%"); using the default main\'s window',
      'forward-compaction: env FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT is invalid (not an integer, a k/m value or a percentage: "big"); using the default each sub-agent\'s model\'s max context',
    ]);
  });

  it.each([
    ['frontierWarnChars', 'FORWARD_COMPACTION_FRONTIER_WARN_CHARS', '20000', 20_000, []],
    ['frontierWarnChars', 'FORWARD_COMPACTION_FRONTIER_WARN_CHARS', '15k', 15_000, []],
    ['frontierWarnChars', 'FORWARD_COMPACTION_FRONTIER_WARN_CHARS', '10%', 12_000, ['forward-compaction: env FORWARD_COMPACTION_FRONTIER_WARN_CHARS is invalid (a character count, not a percentage: "10%"); using the default 12000']],
    ['frontierWarnChars', 'FORWARD_COMPACTION_FRONTIER_WARN_CHARS', 'lots', 12_000, ['forward-compaction: env FORWARD_COMPACTION_FRONTIER_WARN_CHARS is invalid (not an integer, a k/m value or a percentage: "lots"); using the default 12000']],
    ['doneMaxChars', 'FORWARD_COMPACTION_DONE_MAX_CHARS', '8000', 8_000, []],
    ['doneMaxChars', 'FORWARD_COMPACTION_DONE_MAX_CHARS', '20k', 20_000, []],
    ['doneMaxChars', 'FORWARD_COMPACTION_DONE_MAX_CHARS', '10%', 12_000, ['forward-compaction: env FORWARD_COMPACTION_DONE_MAX_CHARS is invalid (a character count, not a percentage: "10%"); using the default 12000']],
    ['doneMaxChars', 'FORWARD_COMPACTION_DONE_MAX_CHARS', '-5', 12_000, ['forward-compaction: env FORWARD_COMPACTION_DONE_MAX_CHARS is invalid (not an integer, a k/m value or a percentage: "-5"); using the default 12000']],
  ] as const)('reads %s from %s %j as %j characters', (option, name, raw, want, errors) => {
    const options = resolveOptions({ vars: { [name]: raw } });
    expect([options[option], options.errors]).toEqual([want, errors]);
  });

  it('reads the ignore ceiling as a size, tokens or a percentage; unset or invalid is 250000 tokens (Ignored models)', () => {
    const cases: [string | undefined, unknown, string[]][] = [
      [undefined, { tokens: 250_000 }, []],
      ['300k', { tokens: 300_000 }, []],
      ['180000', { tokens: 180_000 }, []],
      ['30%', { percent: 30 }, []],
      ['abc', { tokens: 250_000 }, ['forward-compaction: env FORWARD_COMPACTION_IGNORE_CEILING is invalid (not an integer, a k/m value or a percentage: "abc"); using the default 250000']],
      ['0', { tokens: 250_000 }, ['forward-compaction: env FORWARD_COMPACTION_IGNORE_CEILING is invalid (not positive: "0"); using the default 250000']],
    ];
    for (const [raw, want, errors] of cases) {
      const options = resolveOptions({ vars: raw === undefined ? {} : { FORWARD_COMPACTION_IGNORE_CEILING: raw } });
      expect([raw, options.ignoreCeiling, options.errors]).toEqual([raw, want, errors]);
    }
  });

  it('reads the native flag, and treats a blank value as unset with no error (R4)', () => {
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_CEILING_NATIVE: '1' } }).ceilingNative).toBe(true);
    const blank = resolveOptions({ vars: { FORWARD_COMPACTION_CEILING_NATIVE: '  ' } });
    expect(blank.ceilingNative).toBe(false);
    expect(blank.errors).toEqual([]);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_CEILING_NATIVE: 'maybe' } }).errors).toEqual(['forward-compaction: env FORWARD_COMPACTION_CEILING_NATIVE is invalid (not 1, 0, true or false: "maybe"); using the default false']);
  });

  it('reads every size option through the test helper', () => {
    const resolved = resolveOptions({ vars: optionVars({ mainCeiling: '80k', mainNudgeRoom: '40k', mainNudgeStart: '30k', mainNudgeEvery: '5k', mainFinishStart: '10%', subagentCeiling: '50%', subagentNudgeRoom: '25%', subagentNudgeStart: '20k', subagentNudgeEvery: '2%', ceilingNative: true }) });
    expect(resolved).toMatchObject({
      main: { ceiling: { tokens: 80_000 }, nudgeRoom: { tokens: 40_000 }, nudgeStart: { tokens: 30_000 }, nudgeEvery: { tokens: 5_000 }, finishStart: { percent: 10 } },
      subagent: { ceiling: { percent: 50 }, nudgeRoom: { percent: 25 }, nudgeStart: { tokens: 20_000 }, nudgeEvery: { percent: 2 } },
      ceilingNative: true, errors: [],
    });
  });

  it('puts the decision log in the plugin log directory, and reads no variable that moves it', () => {
    expect(resolveOptions({ pluginLogDir: '/state' }).logFile).toBe('/state/forward-compaction/decisions/.jsonl');
    // State on disk: with no PLUGIN_LOG_DIR the decision log sits beside the level logs under HOME.
    expect(resolveOptions({ home: '/h' }).logFile).toBe('/h/.local/state/forward-compaction/logs/decisions/.jsonl');
    expect(resolveOptions().logFile).toBeUndefined();
    const moved = resolveOptions({ pluginLogDir: '/state', vars: { FORWARD_COMPACTION_LOG_FILE: '/logs/d.jsonl' } });
    expect([moved.logFile, moved.errors]).toEqual(['/state/forward-compaction/decisions/.jsonl', []]);
  });

  it('names a nudge start, set or the default, that is not below the ceiling in the same unit, and passes across units and with a working room set', () => {
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_MAIN_CEILING: '40k', FORWARD_COMPACTION_MAIN_NUDGE_START: '50k' } }).errors).toEqual(['forward-compaction: env FORWARD_COMPACTION_MAIN_NUDGE_START 50000 is not below FORWARD_COMPACTION_MAIN_CEILING 40000; no nudge goes out before the ceiling']);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_SUBAGENT_CEILING: '80k', FORWARD_COMPACTION_SUBAGENT_NUDGE_START: '80k' } }).errors).toEqual(['forward-compaction: env FORWARD_COMPACTION_SUBAGENT_NUDGE_START 80000 is not below FORWARD_COMPACTION_SUBAGENT_CEILING 80000; no nudge goes out before the ceiling']);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_SUBAGENT_CEILING: '80k' } }).errors).toEqual(['forward-compaction: env FORWARD_COMPACTION_SUBAGENT_NUDGE_START 165000 is not below FORWARD_COMPACTION_SUBAGENT_CEILING 80000; no nudge goes out before the ceiling']);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_SUBAGENT_CEILING: '80k', FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM: '20k' } }).errors).toEqual([]);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_MAIN_CEILING: '40k', FORWARD_COMPACTION_MAIN_NUDGE_START: '20k' } }).errors).toEqual([]);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_MAIN_CEILING: '30%' } }).errors).toEqual([]);
  });

  it('names an invalid nudge start and holds the default one, and names an invalid working room and leaves the party none', () => {
    const shipped = { ceiling: { percent: 80 }, nudgeStart: { tokens: 165_000 }, nudgeEvery: { tokens: 65_000 } };
    const bad = resolveOptions({ vars: { FORWARD_COMPACTION_SUBAGENT_NUDGE_START: 'soon' } });
    expect([bad.subagent, bad.errors]).toEqual([shipped, ['forward-compaction: env FORWARD_COMPACTION_SUBAGENT_NUDGE_START is invalid (not an integer, a k/m value or a percentage: "soon"); using the default 165000']]);
    const wide = resolveOptions({ vars: { FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM: 'wide' } });
    expect([wide.subagent, wide.errors]).toEqual([shipped, ['forward-compaction: env FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM is invalid (not an integer, a k/m value or a percentage: "wide"); using the default none: the nudge start decides']]);
    expect(resolveOptions({ vars: { FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM: '60k' } }).subagent).toEqual({ ...shipped, nudgeRoom: { tokens: 60_000 } });
  });

  it('reads one variable through its getter: a set one is kept, an unset one left out, and one whose read failed is named', async () => {
    const env = { vars: {} as Record<string, string>, readErrors: [] as string[] };
    await readOptionVarInto(env, 'A', async () => '60%');
    await readOptionVarInto(env, 'B', async () => undefined);
    await readOptionVarInto(env, 'C', async () => { throw new Error('boom'); });
    await readOptionVarInto(env, 'D', () => { throw new Error('not a literal name'); });
    expect(env).toEqual({ vars: { A: '60%' }, readErrors: ['forward-compaction: reading C failed: boom; using the default', 'forward-compaction: reading D failed: not a literal name; using the default'] });
  });

  it('carries the lines for variables the adapter could not read', () => {
    expect(resolveOptions({ readErrors: ['forward-compaction: reading X failed: boom; using the default'] }).errors).toEqual(['forward-compaction: reading X failed: boom; using the default']);
  });
});
