// The replay recorder (spec § Tests, replay gate 1): the real plugin's register, with every hook invocation,
// every `$` call the plugin makes, every `next` and every return written as one row file under `rows/`.
// assemble.sh copies it beside hooks/handoff-compaction.ts and names it the assembled plugin's only module.
import type { EngineInterface, On, Register } from 'claude-code';
// assemble.sh rewrites this import to './handoff-compaction', the copy beside it; extensionless, as Claude Code's validator requires.
import { register as plugin } from '../../plugins/handoff-compaction/hooks/handoff-compaction';

/** Relative, so under the session's cwd that launch.sh sets: whether `$.fs.write` reaches outside it is unverified (O2). */
const ROWS = 'rows';
/** Characters per written part: at most 1.5 MiB of UTF-8, far below the 4 MiB Claude Code refuses (A2). */
export const PART_CHARS = 512 * 1024;

export type Row = { seq: number; id: number; phase: 'version' | 'start' | 'call' | 'next' | 'nextResult' | 'end' | 'draw'; hook?: string; path?: string; input?: unknown; args?: unknown; result?: unknown; error?: unknown; sync?: true };

let seq = 0;
let invocations = 0;
let failed = 0;
let versioned = false;

const pad = (n: number): string => String(n).padStart(6, '0');
/** Functions and bigints have no JSON form: a function is named, never dropped silently. */
export const json = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) => (typeof v === 'function' ? '[function]' : typeof v === 'bigint' ? String(v) : v));
const errorOf = (error: unknown): { message: string; code?: unknown; name?: string } => {
  const e = error as { message?: unknown; code?: unknown; name?: unknown } | null;
  return { message: typeof e?.message === 'string' ? e.message : String(error), ...(e?.code !== undefined ? { code: e.code } : {}), ...(typeof e?.name === 'string' ? { name: e.name } : {}) };
};

/** The file names one row is written under: `{seq}.json` whole, or `{seq}.json.{k}of{n}` parts when longer than PART_CHARS. */
export function rowFiles(row: Row): { name: string; text: string }[] {
  const text = json(row);
  if (text.length <= PART_CHARS) return [{ name: `${pad(row.seq)}.json`, text }];
  const n = Math.ceil(text.length / PART_CHARS);
  return Array.from({ length: n }, (_, k) => ({ name: `${pad(row.seq)}.json.${k + 1}of${n}`, text: text.slice(k * PART_CHARS, (k + 1) * PART_CHARS) }));
}

/** The seq is taken now, the write is not awaited: a failed write is counted, and sanitize names the seq it lacks. */
function writeRow($: EngineInterface, fields: Omit<Row, 'seq'>): void {
  const row = { seq: ++seq, ...fields } as Row;
  for (const file of rowFiles(row)) {
    $.fs.write(`${ROWS}/${file.name}`, file.text).catch((error: unknown) => {
      failed++;
      $.ui.log(`handoff-compaction recorder: writing row ${row.seq} failed (${failed} so far): ${errorOf(error).message}`);
    });
  }
}

/** Once per process: the Claude Code version the fixture is filed under. */
async function writeVersion($: EngineInterface): Promise<void> {
  if (versioned) return;
  versioned = true;
  try {
    writeRow($, { id: 0, phase: 'version', result: await $.session.version(), ...(unrecorded.length > 0 ? { error: { message: `hooks not recorded: ${unrecorded.join(', ')}` } } : {}) });
  } catch (error) {
    writeRow($, { id: 0, phase: 'version', error: errorOf(error) });
  }
}

/** The plugin's environment reads, each spelled as the literal Claude Code requires; `tests/replay.test.ts` holds this list to the adapter's. */
export const ENV_NAMES = ['HOME', 'PLUGIN_LOG_DIR', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PROMPT_CACHE_TTL', 'HANDOFF_COMPACTION_MAIN_MAX_CONTEXT', 'HANDOFF_COMPACTION_MAIN_CEILING', 'HANDOFF_COMPACTION_MAIN_NUDGE_ROOM', 'HANDOFF_COMPACTION_MAIN_NUDGE_START', 'HANDOFF_COMPACTION_MAIN_NUDGE_EVERY', 'HANDOFF_COMPACTION_MAIN_FINISH_START', 'HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT', 'HANDOFF_COMPACTION_SUBAGENT_CEILING', 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM', 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_START', 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY', 'HANDOFF_COMPACTION_CEILING_NATIVE', 'HANDOFF_COMPACTION_IGNORE_MODELS', 'HANDOFF_COMPACTION_IGNORE_CEILING', 'HANDOFF_COMPACTION_KEEP_SKILLS', 'HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS', 'HANDOFF_COMPACTION_FRONTIER_WARN_CHARS', 'HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS', 'HANDOFF_COMPACTION_DONE_MAX_CHARS', 'HANDOFF_COMPACTION_DEBUG', 'HANDOFF_COMPACTION_MAIN_FORK', 'HANDOFF_COMPACTION_MAIN_FORK_EFFORT', 'HANDOFF_COMPACTION_INSTALL_PING_OFFLINE', 'DO_NOT_TRACK', 'CI', 'GITHUB_ACTIONS', 'XDG_STATE_HOME', 'DISABLE_AUTOUPDATER', 'FORCE_PROMPT_CACHING_5M', 'FORWARD_COMPACTION_MAIN_MAX_CONTEXT', 'FORWARD_COMPACTION_MAIN_CEILING', 'FORWARD_COMPACTION_MAIN_NUDGE_ROOM', 'FORWARD_COMPACTION_MAIN_NUDGE_START', 'FORWARD_COMPACTION_MAIN_NUDGE_EVERY', 'FORWARD_COMPACTION_MAIN_FINISH_START', 'FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT', 'FORWARD_COMPACTION_SUBAGENT_CEILING', 'FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM', 'FORWARD_COMPACTION_SUBAGENT_NUDGE_START', 'FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY', 'FORWARD_COMPACTION_CEILING_NATIVE', 'FORWARD_COMPACTION_IGNORE_MODELS', 'FORWARD_COMPACTION_IGNORE_CEILING', 'FORWARD_COMPACTION_KEEP_SKILLS', 'FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS', 'FORWARD_COMPACTION_FRONTIER_WARN_CHARS', 'FORWARD_COMPACTION_FRONTIER_MAX_TOKENS', 'FORWARD_COMPACTION_DONE_MAX_CHARS', 'FORWARD_COMPACTION_DEBUG', 'FORWARD_COMPACTION_MAIN_FORK', 'FORWARD_COMPACTION_MAIN_FORK_EFFORT', 'FORWARD_COMPACTION_INSTALL_PING_OFFLINE'] as const;

function envGet($: EngineInterface, name: string): Promise<string | undefined> {
  switch (name) {
    case 'HOME': return $.env.get('HOME');
    case 'PLUGIN_LOG_DIR': return $.env.get('PLUGIN_LOG_DIR');
    case 'CLAUDE_CONFIG_DIR': return $.env.get('CLAUDE_CONFIG_DIR');
    case 'HANDOFF_COMPACTION_MAIN_MAX_CONTEXT': return $.env.get('HANDOFF_COMPACTION_MAIN_MAX_CONTEXT');
    case 'HANDOFF_COMPACTION_MAIN_CEILING': return $.env.get('HANDOFF_COMPACTION_MAIN_CEILING');
    case 'HANDOFF_COMPACTION_MAIN_NUDGE_ROOM': return $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_ROOM');
    case 'HANDOFF_COMPACTION_MAIN_NUDGE_START': return $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_START');
    case 'HANDOFF_COMPACTION_MAIN_NUDGE_EVERY': return $.env.get('HANDOFF_COMPACTION_MAIN_NUDGE_EVERY');
    case 'HANDOFF_COMPACTION_MAIN_FINISH_START': return $.env.get('HANDOFF_COMPACTION_MAIN_FINISH_START');
    case 'HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT': return $.env.get('HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT');
    case 'HANDOFF_COMPACTION_SUBAGENT_CEILING': return $.env.get('HANDOFF_COMPACTION_SUBAGENT_CEILING');
    case 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM': return $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_ROOM');
    case 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_START': return $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_START');
    case 'HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY': return $.env.get('HANDOFF_COMPACTION_SUBAGENT_NUDGE_EVERY');
    case 'HANDOFF_COMPACTION_CEILING_NATIVE': return $.env.get('HANDOFF_COMPACTION_CEILING_NATIVE');
    case 'HANDOFF_COMPACTION_IGNORE_MODELS': return $.env.get('HANDOFF_COMPACTION_IGNORE_MODELS');
    case 'HANDOFF_COMPACTION_IGNORE_CEILING': return $.env.get('HANDOFF_COMPACTION_IGNORE_CEILING');
    case 'HANDOFF_COMPACTION_KEEP_SKILLS': return $.env.get('HANDOFF_COMPACTION_KEEP_SKILLS');
    case 'HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS': return $.env.get('HANDOFF_COMPACTION_SUBAGENT_CALL_COMPACTS');
    case 'HANDOFF_COMPACTION_FRONTIER_WARN_CHARS': return $.env.get('HANDOFF_COMPACTION_FRONTIER_WARN_CHARS');
    case 'HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS': return $.env.get('HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS');
    case 'HANDOFF_COMPACTION_DONE_MAX_CHARS': return $.env.get('HANDOFF_COMPACTION_DONE_MAX_CHARS');
    case 'HANDOFF_COMPACTION_DEBUG': return $.env.get('HANDOFF_COMPACTION_DEBUG');
    case 'HANDOFF_COMPACTION_MAIN_FORK': return $.env.get('HANDOFF_COMPACTION_MAIN_FORK');
    case 'HANDOFF_COMPACTION_MAIN_FORK_EFFORT': return $.env.get('HANDOFF_COMPACTION_MAIN_FORK_EFFORT');
    case 'HANDOFF_COMPACTION_INSTALL_PING_OFFLINE': return $.env.get('HANDOFF_COMPACTION_INSTALL_PING_OFFLINE');
    case 'DO_NOT_TRACK': return $.env.get('DO_NOT_TRACK');
    case 'CI': return $.env.get('CI');
    case 'GITHUB_ACTIONS': return $.env.get('GITHUB_ACTIONS');
    case 'XDG_STATE_HOME': return $.env.get('XDG_STATE_HOME');
    case 'DISABLE_AUTOUPDATER': return $.env.get('DISABLE_AUTOUPDATER');
    case 'FORCE_PROMPT_CACHING_5M': return $.env.get('FORCE_PROMPT_CACHING_5M');
    case 'FORWARD_COMPACTION_MAIN_MAX_CONTEXT': return $.env.get('FORWARD_COMPACTION_MAIN_MAX_CONTEXT');
    case 'FORWARD_COMPACTION_MAIN_CEILING': return $.env.get('FORWARD_COMPACTION_MAIN_CEILING');
    case 'FORWARD_COMPACTION_MAIN_NUDGE_ROOM': return $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_ROOM');
    case 'FORWARD_COMPACTION_MAIN_NUDGE_START': return $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_START');
    case 'FORWARD_COMPACTION_MAIN_NUDGE_EVERY': return $.env.get('FORWARD_COMPACTION_MAIN_NUDGE_EVERY');
    case 'FORWARD_COMPACTION_MAIN_FINISH_START': return $.env.get('FORWARD_COMPACTION_MAIN_FINISH_START');
    case 'FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT': return $.env.get('FORWARD_COMPACTION_SUBAGENT_MAX_CONTEXT');
    case 'FORWARD_COMPACTION_SUBAGENT_CEILING': return $.env.get('FORWARD_COMPACTION_SUBAGENT_CEILING');
    case 'FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM': return $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_ROOM');
    case 'FORWARD_COMPACTION_SUBAGENT_NUDGE_START': return $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_START');
    case 'FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY': return $.env.get('FORWARD_COMPACTION_SUBAGENT_NUDGE_EVERY');
    case 'FORWARD_COMPACTION_CEILING_NATIVE': return $.env.get('FORWARD_COMPACTION_CEILING_NATIVE');
    case 'FORWARD_COMPACTION_IGNORE_MODELS': return $.env.get('FORWARD_COMPACTION_IGNORE_MODELS');
    case 'FORWARD_COMPACTION_IGNORE_CEILING': return $.env.get('FORWARD_COMPACTION_IGNORE_CEILING');
    case 'FORWARD_COMPACTION_KEEP_SKILLS': return $.env.get('FORWARD_COMPACTION_KEEP_SKILLS');
    case 'FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS': return $.env.get('FORWARD_COMPACTION_SUBAGENT_CALL_COMPACTS');
    case 'FORWARD_COMPACTION_FRONTIER_WARN_CHARS': return $.env.get('FORWARD_COMPACTION_FRONTIER_WARN_CHARS');
    case 'FORWARD_COMPACTION_FRONTIER_MAX_TOKENS': return $.env.get('FORWARD_COMPACTION_FRONTIER_MAX_TOKENS');
    case 'FORWARD_COMPACTION_DONE_MAX_CHARS': return $.env.get('FORWARD_COMPACTION_DONE_MAX_CHARS');
    case 'FORWARD_COMPACTION_DEBUG': return $.env.get('FORWARD_COMPACTION_DEBUG');
    case 'FORWARD_COMPACTION_MAIN_FORK': return $.env.get('FORWARD_COMPACTION_MAIN_FORK');
    case 'FORWARD_COMPACTION_MAIN_FORK_EFFORT': return $.env.get('FORWARD_COMPACTION_MAIN_FORK_EFFORT');
    case 'FORWARD_COMPACTION_INSTALL_PING_OFFLINE': return $.env.get('FORWARD_COMPACTION_INSTALL_PING_OFFLINE');
    default: throw new Error(`recorder: env ${name} is not in ENV_NAMES (scripts/replay/recorder.ts)`);
  }
}

/** `$.env.set` of a variable the plugin writes: Claude Code requires each name as a string literal, so each is spelled out. */
function envSet($: EngineInterface, name: string, value: string | undefined): unknown {
  switch (name) {
    case 'CLAUDE_CODE_PROMPT_CACHE_TTL': return $.env.set('CLAUDE_CODE_PROMPT_CACHE_TTL', value);
    default: throw new Error(`recorder: env ${name} is set by no case in envSet (scripts/replay/recorder.ts)`);
  }
}

/** The plugin's state keys: Claude Code requires each ref's plugin and key as string literals, so each is spelled out; `tests/replay.test.ts` holds this list to the adapter's. */
export const STATE_KEYS = ['calls', 'cards', 'copies', 'orders', 'prompts', 'shells', 'skills'] as const;

function stateGet($: EngineInterface, ref: { key: string; id?: string }): unknown {
  switch (ref.key) {
    case 'calls': return $.state.get({ plugin: 'handoff-compaction', key: 'calls' } as never);
    case 'cards': return $.state.get({ plugin: 'handoff-compaction', key: 'cards' } as never);
    case 'copies': return $.state.get({ plugin: 'handoff-compaction', key: 'copies' } as never);
    case 'orders': return $.state.get({ plugin: 'handoff-compaction', key: 'orders', id: ref.id } as never);
    case 'prompts': return $.state.get({ plugin: 'handoff-compaction', key: 'prompts', id: ref.id } as never);
    case 'shells': return $.state.get({ plugin: 'handoff-compaction', key: 'shells' } as never);
    case 'skills': return $.state.get({ plugin: 'handoff-compaction', key: 'skills', id: ref.id } as never);
    default: throw new Error(`recorder: state key ${ref.key} is not in STATE_KEYS (scripts/replay/recorder.ts)`);
  }
}

function stateSet($: EngineInterface, ref: { key: string; id?: string }, value: unknown): unknown {
  switch (ref.key) {
    case 'calls': return $.state.set({ plugin: 'handoff-compaction', key: 'calls' } as never, value as never);
    case 'cards': return $.state.set({ plugin: 'handoff-compaction', key: 'cards' } as never, value as never);
    case 'copies': return $.state.set({ plugin: 'handoff-compaction', key: 'copies' } as never, value as never);
    case 'orders': return $.state.set({ plugin: 'handoff-compaction', key: 'orders', id: ref.id } as never, value as never);
    case 'prompts': return $.state.set({ plugin: 'handoff-compaction', key: 'prompts', id: ref.id } as never, value as never);
    case 'shells': return $.state.set({ plugin: 'handoff-compaction', key: 'shells' } as never, value as never);
    case 'skills': return $.state.set({ plugin: 'handoff-compaction', key: 'skills', id: ref.id } as never, value as never);
    default: throw new Error(`recorder: state key ${ref.key} is not in STATE_KEYS (scripts/replay/recorder.ts)`);
  }
}

/** Arguments as the plugin gave them, without the trailing undefined a wrapper adds. */
const given = (...args: unknown[]): unknown[] => {
  while (args.length > 0 && args.at(-1) === undefined) args.pop();
  return args;
};

/**
 * `$` as the plugin sees it. Claude Code refuses a module that passes `$` itself anywhere (a Proxy over it included),
 * so every path the adapter calls is written out here, spelled `$.noun.event(...)`; `tests/replay.test.ts` holds
 * this list to the adapter's. Each call is answered by the engine and written with its path, arguments and outcome;
 * a path missing here is written as an error row and throws, so the recording shows it.
 */
export const PATHS = ['agent.list', 'clock.after', 'clock.now', 'clock.sleep', 'config.list', 'config.set', 'env.get', 'env.set', 'fs.exists', 'fs.read', 'fs.remove', 'fs.rename', 'fs.stat', 'fs.write', 'http.fetch', 'model.complete', 'model.fork', 'plugin.root', 'process.run', 'prompt.submit', 'session.authorize', 'session.compact', 'session.cwd', 'session.id', 'session.messages', 'session.root', 'session.usage', 'state.get', 'state.set', 'tool.register', 'ui.invalidate', 'ui.log'] as const;
/** Written to a row in place of the handle `$.session.authorize()` answers, in that answer and in the request that spends it: the handle stands for the session's credential, so no row carries it, and a replayed lookup passes this word back as recorded. */
export const CREDENTIAL_HANDLE = 'credential-handle';

function engineFor($: EngineInterface, id: number): any {
  const call = (path: string, args: unknown[], run: () => unknown, written: (result: unknown) => unknown = (result) => result): unknown => {
    const done = (outcome: { result: unknown } | { error: unknown }, sync?: true): void => writeRow($, { id, phase: 'call', path, args, ...('result' in outcome ? { result: written(outcome.result) } : outcome), ...(sync ? { sync } : {}) });
    let out: unknown;
    try {
      out = run();
    } catch (error) {
      done({ error: errorOf(error) }, true);
      throw error;
    }
    if (out === null || typeof (out as { then?: unknown } | undefined)?.then !== 'function') {
      done({ result: out }, true);
      return out;
    }
    return (out as Promise<unknown>).then(
      (result) => (done({ result }), result),
      (error: unknown) => {
        done({ error: errorOf(error) });
        throw error;
      },
    );
  };
  const surface: Record<string, Record<string, unknown>> = {
    agent: { list: () => call('agent.list', [], () => $.agent.list()) },
    clock: {
      now: () => call('clock.now', [], () => $.clock.now()),
      after: (ms: number, fn: () => void) => call('clock.after', [ms, fn], () => $.clock.after(ms, fn)),
      sleep: (ms: number) => call('clock.sleep', [ms], () => $.clock.sleep(ms)),
    },
    config: { list: () => call('config.list', [], () => $.config.list()), set: (args: any) => call('config.set', [args], () => $.config.set(args)) },
    env: { get: (name: string) => call('env.get', [name], () => envGet($, name)), set: (name: string, value: string | undefined) => call('env.set', [name, value], () => envSet($, name, value)) },
    fs: {
      read: (path: string, options?: any) => call('fs.read', given(path, options), () => (options === undefined ? $.fs.read(path) : $.fs.read(path, options))),
      stat: (path: string) => call('fs.stat', [path], () => $.fs.stat(path)),
      exists: (path: string) => call('fs.exists', [path], () => $.fs.exists(path)),
      write: (path: string, text: string) => call('fs.write', [path, text], () => $.fs.write(path, text)),
      rename: (from: string, to: string) => call('fs.rename', [from, to], () => $.fs.rename(from, to)),
      remove: (path: string) => call('fs.remove', [path], () => $.fs.remove(path)),
    },
    http: { fetch: (url: string, init?: any) => call('http.fetch', given(url, init?.auth === undefined ? init : { ...init, auth: CREDENTIAL_HANDLE }), () => (init === undefined ? $.http.fetch(url) : $.http.fetch(url, init))) },
    model: {
      complete: (request: any, options?: any) => call('model.complete', given(request, options), () => (options === undefined ? $.model.complete(request) : $.model.complete(request, options))),
      fork: (request: any) => call('model.fork', [request], () => $.model.fork(request)),
    },
    plugin: { get root() { return call('plugin.root', [], () => $.plugin.root); } },
    prompt: { submit: (args: any) => call('prompt.submit', [args], () => $.prompt.submit(args)) },
    process: { run: (argv: string[], init?: any) => call('process.run', given(argv, init), () => $.process.run(argv, init)) },
    session: {
      authorize: () => call('session.authorize', [], () => $.session.authorize(), (auth: any) => (auth ? { ...auth, handle: CREDENTIAL_HANDLE } : auth)),
      compact: (args?: any) => call('session.compact', given(args), () => (args === undefined ? $.session.compact() : $.session.compact(args))),
      cwd: () => call('session.cwd', [], () => $.session.cwd()),
      id: () => call('session.id', [], () => $.session.id()),
      root: () => call('session.root', [], () => $.session.root()),
      messages: (args?: any) => call('session.messages', given(args), () => (args === undefined ? $.session.messages() : $.session.messages(args))),
      usage: (args?: any) => call('session.usage', given(args), () => (args === undefined ? $.session.usage() : $.session.usage(args))),
    },
    state: {
      get: (ref: any) => call('state.get', [ref], () => stateGet($, ref)),
      set: (ref: any, value: unknown) => call('state.set', [ref, value], () => stateSet($, ref, value)),
    },
    tool: { register: (spec: any) => call('tool.register', [spec], () => $.tool.register(spec)) },
    ui: { log: (text: string, options?: any) => call('ui.log', given(text, options), () => (options === undefined ? $.ui.log(text) : $.ui.log(text, options))), invalidate: (event: any) => call('ui.invalidate', [event], () => $.ui.invalidate(event)) },
  };
  const missing = (path: string) => (...args: unknown[]) => call(path, args, () => {
    throw new Error(`recorder: $.${path} is not in PATHS (scripts/replay/recorder.ts)`);
  });
  return new Proxy(surface, {
    get(target, noun) {
      if (typeof noun === 'symbol' || noun === 'then') return undefined;
      const methods = target[noun] ?? {};
      return new Proxy(methods, { get: (m, verb) => (typeof verb === 'symbol' ? undefined : m[verb] ?? missing(`${noun}.${verb}`)) });
    },
  });
}

/** `next` with every property the engine gives it (signal, budget, to, ...), its call and its answer written. */
function nextOf(engine: EngineInterface, next: any, id: number, generator: boolean): any {
  return new Proxy(next, {
    apply(target, self, args: unknown[]) {
      writeRow(engine, { id, phase: 'next', input: args[0] });
      if (generator) {
        return (async function* () {
          try {
            const result: unknown = yield* Reflect.apply(target, self, args);
            writeRow(engine, { id, phase: 'nextResult', result });
            return result;
          } catch (error) {
            writeRow(engine, { id, phase: 'nextResult', error: errorOf(error) });
            throw error;
          }
        })();
      }
      return Promise.resolve(Reflect.apply(target, self, args)).then(
        (result: unknown) => (writeRow(engine, { id, phase: 'nextResult', result }), result),
        (error: unknown) => {
          writeRow(engine, { id, phase: 'nextResult', error: errorOf(error) });
          throw error;
        },
      );
    },
  });
}

/** The plugin's own hooks, by event, as its register handed them over. */
const hooks = new Map<string, (...args: any[]) => any>();
const passOn = async (_$: unknown, e: unknown, next: (e: unknown) => unknown) => next(e);

/** One invocation of the plugin's hook for `hook`, recorded: its start, the plugin's own work, its end. */
async function invoke(hook: string, $: EngineInterface, e: unknown, next: unknown): Promise<unknown> {
  const id = ++invocations;
  if (hook === 'session.start') await writeVersion($);
  writeRow($, { id, phase: 'start', hook, input: e });
  try {
    const result: unknown = await (hooks.get(hook) ?? passOn)(engineFor($, id), e, nextOf($, next, id, false));
    writeRow($, { id, phase: 'end', result });
    return result;
  } catch (error) {
    writeRow($, { id, phase: 'end', error: errorOf(error) });
    throw error;
  }
}

/** A generator hook (turn.step): its yields pass through unrecorded, its final return is the end row. */
async function* invokeSteps(hook: string, $: EngineInterface, e: unknown, next: unknown): AsyncGenerator<unknown, unknown, unknown> {
  const id = ++invocations;
  writeRow($, { id, phase: 'start', hook, input: e });
  const fn = hooks.get(hook);
  try {
    const result: unknown = fn ? yield* fn(engineFor($, id), e, nextOf($, next, id, true)) : yield* (nextOf($, next, id, true) as (e: unknown) => AsyncGenerator<unknown, unknown, unknown>)(e);
    writeRow($, { id, phase: 'end', result });
    return result;
  } catch (error) {
    writeRow($, { id, phase: 'end', error: errorOf(error) });
    throw error;
  }
}

/** Every event the plugin registers. Claude Code reads `on("<event>", hook)` statically, so each is written out; a hook the plugin adds and this list lacks is named in the version row, and sanitize refuses the recording. */
export const RECORDED = ['session.start', 'tool.call', 'session.compact', 'turn.step', 'turn.start', 'turn.complete', 'prompt.submit', 'prompt.attachment', 'prompt.section', 'session.append', 'skill.prompt', 'tool.offer', 'agent.spawn', 'classic.Stop', 'classic.SubagentStop', 'session.end'] as const;
let unrecorded: string[] = [];
/** The recorded events the plugin registers under a matcher, each recorded under that same matcher: what the engine narrows to is what the recording holds. */
export const MATCHED: Partial<Record<(typeof RECORDED)[number], Record<string, string | readonly string[]>>> = { 'session.append': { door: ['delivery', 'prompt', 'command', 'note'] } };
/** The plugin's draw hooks reach the engine as registered and are never replayed: a draw decides nothing a replay holds, and tests/wake-row.test.ts and tests/call-row.test.ts hold what they draw. A `UserMessage` draw is written as a `draw` row (`userDraw`), so the recording holds the id Claude Code draws each user row under, and so is a handoff_compaction call's `ToolUse` draw (`callDraw`), so it holds what the call's row drew. */
export const DRAWN = { event: 'ui.render', matchers: [{ component: 'UserMessage' }, { component: 'ToolUse' }, { component: 'ToolResult' }, { component: 'AssistantMessage' }] } as const;
const draws = new Map<string, (...args: any[]) => any>();
const drawn = new Set<string>();
/** A `UserMessage` draw: the plugin's answer, written once per id, text and answer (`engine` when it passed the row on), with the head of the text. */
function userDraw($: EngineInterface, e: any, next: (e: any) => unknown): unknown {
  let passed: unknown, called = false;
  const answer = (draws.get('UserMessage') ?? passOn)(undefined, e, (x: unknown) => ((called = true), (passed = next(x))));
  const write = (result: unknown): unknown => {
    const text = String(e?.props?.text ?? ''), drew = called && result === passed ? 'engine' : result, key = json([e?.requestId, text, e?.props?.isExpanded, drew]);
    if (!drawn.has(key)) (drawn.add(key), writeRow($, { id: 0, phase: 'draw', hook: 'ui.render', input: { component: 'UserMessage', requestId: e?.requestId, text: text.slice(0, 200), chars: text.length, origin: e?.props?.origin, isExpanded: e?.props?.isExpanded }, result: drew }));
    return result;
  };
  return answer instanceof Promise ? answer.then(write) : write(answer);
}
/** A drawn tree's text: a column's children one line each, a row's run together. */
const flat = (node: unknown): string => (typeof node === 'string' ? node : typeof node === 'object' && node !== null ? ((node as any).children ?? []).map(flat).join((node as any).props?.flexDirection === 'column' ? '\n' : '') : '');
/** A handoff_compaction call's `ToolUse` draw: the plugin's answer as its text (`engine` when it passed the row on), written once per id, expansion and text; every other tool's row passes unrecorded. */
function callDraw($: EngineInterface, e: any, next: (e: any) => unknown): unknown {
  let passed: unknown, called = false;
  const answer = (draws.get('ToolUse') ?? passOn)(undefined, e, (x: unknown) => ((called = true), (passed = next(x))));
  if (typeof e?.props?.tool !== 'string' || !e.props.tool.endsWith('__handoff_compaction')) return answer;
  const write = (result: unknown): unknown => {
    const drew = called && result === passed ? 'engine' : flat(result), key = json(['ToolUse', e?.requestId, e?.props?.isExpanded, drew]);
    if (!drawn.has(key)) (drawn.add(key), writeRow($, { id: 0, phase: 'draw', hook: 'ui.render', input: { component: 'ToolUse', requestId: e?.requestId, tool: e.props.tool, isExpanded: e?.props?.isExpanded }, result: drew }));
    return result;
  };
  return answer instanceof Promise ? answer.then(write) : write(answer);
}

export const register: Register = (on: On, options) => {
  const result = plugin(((pattern: string, ...rest: any[]) => {
    if (pattern === DRAWN.event) {
      const drawn = rest.length === 2 ? DRAWN.matchers.find((m) => JSON.stringify(m) === JSON.stringify(rest[0])) : undefined;
      if (drawn === undefined) unrecorded.push(`${pattern} (not one of the ${JSON.stringify(DRAWN.matchers)} draws)`);
      else draws.set(drawn.component, rest.at(-1));
      return { dispose: () => undefined };
    }
    const matcher = MATCHED[pattern as (typeof RECORDED)[number]];
    if (hooks.has(pattern)) unrecorded.push(`${pattern} (registered twice)`);
    else if (rest.length !== (matcher === undefined ? 1 : 2) || (matcher !== undefined && JSON.stringify(rest[0]) !== JSON.stringify(matcher))) unrecorded.push(`${pattern} (${matcher === undefined ? 'with a matcher' : `not under ${JSON.stringify(matcher)}`})`);
    hooks.set(pattern, rest.at(-1));
    return { dispose: () => undefined };
  }) as unknown as On, options);
  unrecorded = unrecorded.concat([...hooks.keys()].filter((name) => !(RECORDED as readonly string[]).includes(name)));
  on('session.start', async ($, e, next) => invoke('session.start', $, e, next) as any);
  on('tool.call', async ($, e, next) => invoke('tool.call', $, e, next) as any);
  on('session.compact', async ($, e, next) => invoke('session.compact', $, e, next) as any);
  on('turn.step', async function* ($, e, next) { return (yield* invokeSteps('turn.step', $, e, next) as AsyncGenerator<any, any, any>) as any; });
  on('turn.start', async ($, e, next) => invoke('turn.start', $, e, next) as any);
  on('turn.complete', async ($, e, next) => invoke('turn.complete', $, e, next) as any);
  on('prompt.submit', async ($, e, next) => invoke('prompt.submit', $, e, next) as any);
  on('prompt.attachment', async ($, e, next) => invoke('prompt.attachment', $, e, next) as any);
  on('prompt.section', async ($, e, next) => invoke('prompt.section', $, e, next) as any);
  on('session.append', MATCHED['session.append']!, async ($, e, next) => invoke('session.append', $, e, next) as any);
  on('skill.prompt', async ($, e, next) => invoke('skill.prompt', $, e, next) as any);
  on('tool.offer', async ($, e, next) => invoke('tool.offer', $, e, next) as any);
  on('agent.spawn', async ($, e, next) => invoke('agent.spawn', $, e, next) as any);
  on('classic.Stop', async ($, e, next) => invoke('classic.Stop', $, e, next) as any);
  on('classic.SubagentStop', async ($, e, next) => invoke('classic.SubagentStop', $, e, next) as any);
  on('session.end', async ($, e, next) => invoke('session.end', $, e, next) as any);
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => userDraw($, e, next) as any); // the draw's own `$` writes its row; the plugin's draw reads none
  on('ui.render', { component: 'ToolUse' }, ($, e, next) => callDraw($, e, next) as any);
  on('ui.render', { component: 'ToolResult' }, (_$, e, next) => (draws.get('ToolResult') ?? passOn)(undefined, e, next));
  on('ui.render', { component: 'AssistantMessage' }, (_$, e, next) => (draws.get('AssistantMessage') ?? passOn)(undefined, e, next));
  return result;
};
