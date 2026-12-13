// Main's prompt-cache length (cache-ttl.ts): what a call's cache_1h asks, when main's compaction sets it, and the line said once set.
import { describe, expect, it } from 'vitest';
import { cacheAsk, cacheCompacts, cacheForced, cachePassed, cacheSetLine, type CacheCall, type CacheTtl } from '../plugins/forward-compaction/src/cache-ttl.ts';

const row = (party: string, phase: string, detail: Record<string, unknown>) => ({ event: 'cache-ttl', party, phase, ...detail });

describe('cacheAsk: what a call carrying cache_1h does', () => {
  it.each<[string, CacheTtl | undefined, CacheCall, CacheTtl | undefined, string, Record<string, unknown>]>([
    ["main's true makes the call compact, the length set at that compaction", undefined, { party: 'main', asked: true }, '1h', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on.", row('main', 'pending', { ttl: '1h', replaced: null })],
    ["main's false after the plugin set 1 hour", undefined, { party: 'main', asked: false, set: '1h' }, '5m', "cache_1h false: main's prompt cache lasts 5 minutes from this compaction on.", row('main', 'pending', { ttl: '5m', replaced: null })],
    ['a later call replacing a pending length', '1h', { party: 'main', asked: false }, '5m', "cache_1h false: main's prompt cache lasts 5 minutes from this compaction on.", row('main', 'pending', { ttl: '5m', replaced: '1h' })],
    ['the length the plugin last set changes nothing and compacts nothing', undefined, { party: 'main', asked: true, set: '1h' }, undefined, "cache_1h true: main's prompt cache already lasts 1 hour; nothing changes.", row('main', 'already', { ttl: '1h', dropped: null })],
    ['the length last set drops another still waiting', '5m', { party: 'main', asked: true, set: '1h' }, undefined, "cache_1h true: main's prompt cache already lasts 1 hour; nothing changes.", row('main', 'already', { ttl: '1h', dropped: '5m' })],
    ["a sub-agent's, a length pending for main kept", '1h', { party: 'subagent', asked: true }, '1h', 'cache_1h: the prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent; a sub-agent cannot set its own, so nothing changes.', row('subagent', 'ignored', { why: 'subagent' })],
    ["main's true while FORCE_PROMPT_CACHING_5M=1 holds the cache at 5 minutes, a length pending kept", '5m', { party: 'main', asked: true, forced5m: true }, '5m', "cache_1h true: FORCE_PROMPT_CACHING_5M=1 keeps main's prompt cache at 5 minutes, so this call changes nothing.", row('main', 'ignored', { why: 'force-5m' })],
    ["main's false while FORCE_PROMPT_CACHING_5M=1, a 5-minute length that holds", undefined, { party: 'main', asked: false, forced5m: true }, '5m', "cache_1h false: main's prompt cache lasts 5 minutes from this compaction on.", row('main', 'pending', { ttl: '5m', replaced: null })],
    ["main's true with FORCE_PROMPT_CACHING_5M unread, taken as unforced and the read's error kept", undefined, { party: 'main', asked: true, forced5m: false, forceReadError: 'env unreadable' }, '1h', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on.", row('main', 'pending', { ttl: '1h', replaced: null, forceReadError: 'env unreadable' })],
  ])('%s', (_name, pending, call, after, result, decided) => {
    expect(cacheAsk(pending, call)).toEqual({ pending: after, result, row: decided });
  });
});

describe("cacheCompacts: main's call compacts at any size while a length waits, whichever call asked for it", () => {
  it.each<[string, CacheTtl | undefined, string | undefined]>([
    ['1 hour waiting: named in the asking call\'s words', '1h', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on."],
    ['5 minutes waiting', '5m', "cache_1h false: main's prompt cache lasts 5 minutes from this compaction on."],
    ['nothing waiting: no forced compaction', undefined, undefined],
  ])('%s', (_name, pending, line) => {
    expect(cacheCompacts(pending)).toEqual(line);
  });
});

describe("cachePassed: a length waiting is set once main's compaction stood", () => {
  it.each<[string, CacheTtl | undefined, { messages?: unknown }, boolean, ReturnType<typeof cachePassed>]>([
    ['a compaction handed back with its messages', '1h', { messages: [] }, false, { set: '1h', rows: [row('main', 'due', { ttl: '1h' })] }],
    ['a skip, which compacted nothing', '1h', {}, false, { pending: '1h', rows: [row('main', 'passed', { ttl: '1h', why: 'skipped' })] }],
    ['an aborted hook, whose dispatch went on without it', '5m', { messages: [] }, true, { pending: '5m', rows: [row('main', 'passed', { ttl: '5m', why: 'aborted' })] }],
    ['nothing waiting', undefined, { messages: [] }, false, { rows: [] }],
  ])('%s', (_name, pending, result, aborted, out) => {
    expect(cachePassed(pending, result, aborted)).toEqual(out);
  });
});

describe('cacheSetLine: the line once Claude Code answered the set', () => {
  it.each<[string, CacheTtl, string | undefined, ReturnType<typeof cacheSetLine>]>([
    ['1 hour set', '1h', undefined, { text: "main's prompt cache now lasts 1 hour (CLAUDE_CODE_PROMPT_CACHE_TTL=1h), from this compaction on.", level: 'info', row: row('main', 'set', { ttl: '1h' }) }],
    ['5 minutes refused', '5m', 'name not allowed', { text: "setting main's prompt cache to 5 minutes failed (name not allowed); its cache length may be unchanged.", level: 'error', row: row('main', 'set-failed', { ttl: '5m', error: 'name not allowed' }) }],
  ])('%s', (_name, ttl, failure, line) => {
    expect(cacheSetLine(ttl, failure)).toEqual(line);
  });
});

describe('cacheForced: FORCE_PROMPT_CACHING_5M as read', () => {
  it.each<[string, () => Promise<string | undefined>, Awaited<ReturnType<typeof cacheForced>>]>([
    ['set to 1', async () => '1', { forced5m: true }],
    ['set to 0', async () => '0', { forced5m: false }],
    ['unset', async () => undefined, { forced5m: false }],
    ['a read that failed', async () => { throw new Error('env unreadable'); }, { forced5m: false, forceReadError: 'env unreadable' }],
  ])('%s', async (_name, get, read) => {
    expect(await cacheForced(get)).toEqual(read);
  });
});
