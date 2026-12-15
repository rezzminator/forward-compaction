// A minimal `$` of Claude Code for driving the adapter's `register`. Answers are scripted per test;
// a `$` call nothing scripts is recorded in `unscripted` (and throws), so a test names the path it lacks.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setImmediate as macrotask } from 'node:timers/promises';
import { register } from '../../plugins/handoff-compaction/hooks/handoff-compaction.ts';

type Fn = (...args: any[]) => any;
export type ScreenCall = { text: string; opts?: unknown };
export type FileEntry = { content: string; kind?: 'file' | 'dir' | 'other'; mtimeMs?: number };

/** A `$.model.complete` request as the plugin sends it. */
type TrialRequest = { model: string; prompt: unknown; maxTokens?: number; timeoutMs?: number };

export type Script = {
  env?: Record<string, string>;
  /** Why `$.env.set` refuses a write (its `deny`), or an Error it throws; undefined sets the variable. */
  envSet?: (name: string, value: string | undefined) => string | Error | undefined;
  /** Awaited inside each `$.clock.now()` before it answers: a test holds one call's clock while another call runs. */
  beforeNow?: () => Promise<void> | undefined;
  /** Main's window `$.session.usage()` reports; a function is read at each call (a /model switch). */
  window?: number | (() => number);
  /** The `context.breakdown` `$.session.usage({ breakdown: 'summary' })` reports: by default a 100k compaction window asking at 63k; null reports none. */
  breakdown?: Record<string, unknown> | null;
  /** What `$.session.messages(args)` answers; an empty transcript by default. */
  messages?: (args?: { agentId?: string }) => unknown;
  /** `$.fs`'s files, which its writes join; pass one map, with one `home`, to two fakes to model a restart that finds them. */
  files?: Record<string, FileEntry>;
  /** `$.fs.write` rejects with this message for a path it answers for (a full disk, a read-only folder); undefined writes. */
  writeError?: (path: string) => string | undefined;
  /** The home directory; a fresh temporary one by default. */
  home?: string;
  agents?: () => unknown;
  compact?: (args?: unknown) => unknown;
  now?: number;
  /** Answers a `$.process.run` in place of running it (a promise that never settles: a run that never returns); `undefined` runs it for real. */
  run?: (argv: string[], init?: { stdin?: string; cwd?: string }) => { exitCode: number; stdout: string; stderr: string } | Promise<never> | undefined;
  /** `$` calls that never settle. */
  hang?: ('session.id' | 'tool.register')[];
  /** `$.tool.register` rejects with this message (a session run with `--tools ""`); a function is asked at each call, undefined letting it succeed. */
  registerError?: string | (() => string | undefined);
  /** The host's session state (`$.state`); pass one map to two fakes to model a plugin reload in one session. */
  state?: Map<string, { value: unknown; version: number; lasts?: string }>;
  /** Answers a `$.state.get` in place of the host's map (one that never settles, or rejects); undefined reads the map. */
  stateGet?: (ref: { key: string; id?: string }) => Promise<unknown> | undefined;
  /** Answers `$.session.cwd()` in place of the home folder: a test holds the read while it aborts the hook. */
  cwd?: () => Promise<string>;
  /** What the Models API answers per model id, read at each request: its `max_input_tokens` (a listed model), a whole `{ status, text }`, or an Error the request rejects with; an id not here gets the API's 404. MODELS by default. */
  models?: Record<string, number | { status: number; text: string } | Error | Promise<{ status: number; text: string }>>;
  /** What `$.session.authorize()` answers: null is a session with no first-party credential. A bearer handle by default. */
  credential?: { handle: string; kind: 'bearer' | 'api-key' } | null;
  /** What `$.model.fork` answers each request (a ModelForkResult), or throws; null, a Claude Code without `$.model.fork`; unscripted, a call fails the test. */
  fork?: ((request: { prompt: string; effort?: string }) => unknown) | null;
  /** What `$.model.complete` answers each request (a ModelCompleteResult), or throws, as Claude Code rejects a request it refuses to send; unscripted, a call fails the test. */
  complete?: (request: TrialRequest) => unknown;
  /** The `/config` rows `$.config.list()` answers (none by default); null, a Claude Code without `$.config`. */
  configRows?: Record<string, unknown>[] | null;
  /** What `$.config.set` answers (`{ value }` by default), or throws. */
  configSet?: (args: { key: string; value: unknown }) => unknown;
};

/** The Models API's `max_input_tokens` per model id as it answered live on 2026-11-12; `claude-sonnet-4-5`, the suite's stand-in model, is scripted at 200k. */
export const MODELS: Record<string, number> = { 'claude-fable-5-2': 1_000_000, 'claude-opus-5-5': 1_000_000, 'claude-sonnet-5-5': 1_000_000, 'claude-haiku-5-5': 1_000_000, 'claude-haiku-4-5': 200_000, 'claude-haiku-4-5-20251001': 200_000, 'claude-sonnet-4-5': 200_000 };
/** The Models API's error body, as recorded: a model it does not list (404), a request with no credential (401). */
const apiError = (type: string, message: string): string => JSON.stringify({ type: 'error', error: { type, message }, request_id: 'req_fake' });

/** The `on` a fake hands `register`. With a matcher the hook runs only for an event whose fields equal the matcher's, an array any of its values, as the engine narrows; any other event passes beneath. */
export function onInto(hooks: Map<string, Fn>): any {
  return (name: string, a: Fn | Record<string, unknown>, b?: Fn): void => {
    if (b === undefined) return void hooks.set(name, a as Fn);
    const matcher = Object.entries(a), beneath = hooks.get(name); // a second matched hook on one event leaves the first in place beneath it
    const hit = (value: unknown, want: unknown): boolean => (Array.isArray(want) ? want.includes(value) : value === want);
    hooks.set(name, ($: unknown, e: unknown, next: Fn) => (matcher.every(([key, want]) => hit((e as Record<string, unknown>)[key], want)) ? b($, e, next) : beneath !== undefined ? beneath($, e, next) : next(e)));
  };
}

/** The user typing a prompt into idle main, as Claude Code runs it: `prompt.submit`, inside whose `next` the prompt enters the conversation (`session.append` door `prompt`). */
export const typePrompt = (f: { dispatch: (event: string, e: unknown, impl?: Fn) => Promise<any> }, text: string): Promise<unknown> =>
  f.dispatch('prompt.submit', { text, origin: { kind: 'composer' } }, async () => (
    await f.dispatch('session.append', { door: 'prompt', origin: { kind: 'composer' }, uuid: `u-${text}`, message: { type: 'user', role: 'user', content: [{ type: 'text', text }] } }),
    { text, origin: { kind: 'composer' } }));

export function fakeEngine(script: Script = {}) {
  const home = script.home ?? mkdtempSync(join(tmpdir(), 'fc-engine-'));
  const vars: Record<string, string> = { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ...script.env };
  const screen: ScreenCall[] = [];
  const unscripted: string[] = [];
  const configSets: { key: string; value: unknown }[] = [];
  const invalidated: string[] = [];
  const compactCalls: unknown[][] = [];
  const forkCalls: { prompt: string; effort?: string }[] = [];
  const completeCalls: TrialRequest[] = [];
  const submitCalls: { text: string }[] = []; // `$.prompt.submit` calls, each answered as the engine answers a plugin's prompt
  const yielded: unknown[] = []; // every chunk a turn.step hook yielded, in order
  const fetches: { url: string; init?: unknown }[] = [];
  const credential = script.credential === undefined ? { handle: 'handle-1', kind: 'bearer' as const } : script.credential;
  const registerFailure = (): string | undefined => (typeof script.registerError === 'function' ? script.registerError() : script.registerError);
  const hooks = new Map<string, Fn>();
  let now = script.now ?? Date.UTC(2026, 9, 23, 12, 0, 0);
  const never = new Promise<never>(() => {});
  const hangs = (call: 'session.id' | 'tool.register') => script.hang?.includes(call) === true;
  const state = script.state ?? new Map<string, { value: unknown; version: number; lasts?: string }>();

  const enoent = (path: string) => new Error(`handoff-compaction: $.fs.read(${path}) failed: ENOENT`);
  let writes = Math.max(0, ...Object.values(script.files ?? {}).map((f) => f.mtimeMs ?? 0)); // each write a step of the files' own clock: `$.fs.stat`'s mtimeMs
  const base = {
    session: {
      id: () => (hangs('session.id') ? never : Promise.resolve('session-1')),
      cwd: async () => (script.cwd !== undefined ? script.cwd() : home),
      root: async () => home,
      usage: async () => ({
        context: {
          tokens: 0,
          window: (typeof script.window === 'function' ? script.window() : script.window) ?? 200_000,
          ...(script.breakdown === null ? {} : { breakdown: script.breakdown ?? { rawMaxTokens: 100_000, autocompactSource: 'env', autoCompactThreshold: 63_000, isAutoCompactEnabled: true, model: 'claude-sonnet-4-5' } }),
        },
      }),
      messages: async (args?: { agentId?: string }) => (script.messages ? script.messages(args) : []),
      compact: async (...args: unknown[]) => {
        compactCalls.push(args);
        return script.compact ? script.compact(...args) : { messages: [] };
      },
      authorize: async () => credential,
    },
    http: {
      /** The Models API alone: one model by its id, answered only to a request that spends the session's handle, as the real one answers. */
      fetch: async (url: string, init?: { headers?: Record<string, string>; auth?: string }) => {
        fetches.push(init === undefined ? { url } : { url, init });
        const id = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
        const scripted = await (script.models ?? MODELS)[id]; // a promise is an answer still out
        if (scripted instanceof Error) throw scripted;
        const answer = !url.startsWith('https://api.anthropic.com/v1/models/') ? { status: 404, text: apiError('not_found_error', 'Not found') }
          : credential === null || init?.auth !== credential.handle ? { status: 401, text: apiError('authentication_error', 'x-api-key header is required') }
          : scripted === undefined ? { status: 404, text: apiError('not_found_error', `model: ${id}`) }
          : typeof scripted === 'number' ? { status: 200, text: JSON.stringify({ type: 'model', id, display_name: id, max_input_tokens: scripted, max_tokens: 128_000, lifecycle: 'active' }) }
          : scripted;
        return { ...answer, ok: answer.status >= 200 && answer.status < 300, headers: {} };
      },
    },
    env: {
      get: async (name: string) => vars[name],
      set: async (name: string, value: string | undefined) => {
        const refused = script.envSet?.(name, value);
        if (refused instanceof Error) throw refused;
        if (refused !== undefined) return { deny: refused };
        if (value === undefined) delete vars[name];
        else vars[name] = value;
        return {};
      },
    },
    fs: {
      stat: async (path: string) => {
        const file = script.files?.[path];
        if (!file) throw enoent(path);
        return { kind: file.kind ?? 'file', size: Buffer.byteLength(file.content), mtimeMs: file.mtimeMs ?? 0, isLink: false };
      },
      read: async (path: string) => {
        const file = script.files?.[path];
        if (!file) throw enoent(path);
        return file.content;
      },
      /** Writes into `script.files`, so two fakes sharing that map model a restart that finds the files. */
      write: async (path: string, text: string) => {
        const error = script.writeError?.(path);
        if (error !== undefined) throw new Error(error);
        (script.files ??= {})[path] = { content: text, mtimeMs: (writes += 1) };
      },
      exists: async (path: string) => script.files?.[path] !== undefined,
      rename: async (from: string, to: string) => {
        const file = script.files?.[from];
        if (!file) throw enoent(from);
        const error = script.writeError?.(to);
        if (error !== undefined) throw new Error(error);
        script.files![to] = file;
        delete script.files![from];
      },
      remove: async (path: string) => {
        if (!script.files?.[path]) throw enoent(path);
        delete script.files[path];
      },
    },
    process: {
      run: async (argv: string[], init?: { stdin?: string; cwd?: string }) => {
        const scripted = script.run?.(argv, init);
        if (scripted !== undefined) return scripted;
        const out = spawnSync(argv[0]!, argv.slice(1), { input: init?.stdin, cwd: init?.cwd, encoding: 'utf8' });
        return { exitCode: out.status ?? -1, stdout: out.stdout, stderr: out.stderr };
      },
    },
    clock: { now: async () => (await script.beforeNow?.(), now), after: (ms: number, fn: () => void) => { const t = setTimeout(fn, ms); return { cancel: () => clearTimeout(t) }; } },
    ui: { log: (text: string, opts?: unknown) => void screen.push(opts === undefined ? { text } : { text, opts }), invalidate: (event: string, loop?: { agentId?: string }) => void invalidated.push(loop?.agentId === undefined ? event : `${event} ${loop.agentId}`) },
    agent: { list: async () => (script.agents ? script.agents() : []) },
    prompt: { submit: async (request: { text: string }) => (submitCalls.push(request), { text: request.text, origin: { kind: 'plugin', name: 'handoff-compaction' } }) },
    state: {
      get: async (ref: { key: string; id?: string }) => (await script.stateGet?.(ref)) ?? state.get(JSON.stringify(ref)) ?? { value: undefined, version: 0 },
      set: async (ref: unknown, value: unknown, options?: { lasts?: string }) => { // `lasts` as written: a test resumes with only the values kept with the conversation
        const version = (state.get(JSON.stringify(ref))?.version ?? 0) + 1;
        state.set(JSON.stringify(ref), { value: JSON.parse(JSON.stringify(value)), version, ...(options?.lasts !== undefined ? { lasts: options.lasts } : {}) });
        return { isSet: true, version };
      },
    },
    config: script.configRows === null ? undefined : { list: async () => script.configRows ?? [], set: async (args: { key: string; value: unknown }) => (configSets.push(args), script.configSet?.(args) ?? { value: args.value }) },
    model: {
      fork: script.fork === null ? undefined : async (request: { prompt: string; effort?: string }) => { // a member set to undefined is one this Claude Code lacks
        forkCalls.push(request);
        if (script.fork == null) { unscripted.push('model.fork'); throw new Error('unscripted $ call model.fork'); }
        return script.fork(request);
      },
      complete: async (request: TrialRequest) => {
        completeCalls.push(request);
        if (script.complete === undefined) { unscripted.push('model.complete'); throw new Error('unscripted $ call model.complete'); }
        return script.complete(request);
      },
    },
    tool: { register: (spec: { name: string }) => (hangs('tool.register') ? never : registerFailure() !== undefined ? Promise.reject(new Error(registerFailure())) : Promise.resolve({ tool: `mcp__handoff-compaction__${spec.name}` })) },
  };

  const proxy = (target: Record<string, unknown>, path: string): any =>
    new Proxy(target, {
      get(obj, prop) {
        if (typeof prop === 'symbol' || prop === 'then') return (obj as any)[prop];
        const at = path ? `${path}.${prop}` : prop;
        const value = (obj as any)[prop];
        if (value === undefined && !(prop in obj)) return (...args: unknown[]) => { unscripted.push(at); throw new Error(`unscripted $ call ${at}`); };
        return value !== null && typeof value === 'object' ? proxy(value, at) : value;
      },
    });
  const $ = proxy(base, '');

  register(onInto(hooks), {} as any);

  /** Runs one hook with `impl` as everything beneath it; a hook the plugin does not register passes straight to `impl`. `signal` is the dispatch's abort. */
  async function dispatch(event: string, e: unknown, impl: Fn = async (x) => x, signal: AbortSignal = new AbortController().signal): Promise<any> {
    try {
      return await invoke(event, e, impl, signal);
    } finally {
      // Hand the event loop a turn: a file of dispatches is otherwise one microtask chain, and vitest's worker reads its
      // RPC replies only on a turn, so a file past 60 s failed with `Timeout calling "onTaskUpdate"`.
      await macrotask();
    }
  }

  async function invoke(event: string, e: unknown, impl: Fn, signal: AbortSignal): Promise<any> {
    const hook = hooks.get(event);
    if (event === 'turn.step') {
      const next = Object.assign(async function* (x: unknown) { return await impl(x); }, { signal });
      if (!hook) return impl(e);
      const it = hook($, e, next);
      let step = await it.next();
      while (!step.done) (yielded.push(step.value), (step = await it.next()));
      return step.value;
    }
    const next = Object.assign(async (x: unknown) => impl(x), { signal });
    return hook ? hook($, e, next) : impl(e);
  }

  return {
    $, home, vars, screen, configSets, unscripted, invalidated, compactCalls, forkCalls, completeCalls, submitCalls, yielded, fetches, hooks, dispatch,
    advance: (ms: number) => void (now += ms),
    texts: () => screen.map((c) => c.text),
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

/** A turn.step whose response was answered over `input` tokens and wrote `output` (left out when absent). */
export const usage = (input: number, output?: number) => ({ usage: { input_tokens: input, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...(output !== undefined ? { output_tokens: output } : {}) } });

/** A nudge's call words for a fake's main party while it holds no frontier: its storage folder under the fake's `home`, the session `session-1` in the session root `home`. */
export const nudgeArgs = (f: { home: string }): string => `with objective, next and what the rest of the work needs added to orders, decisions, done, remaining and findings; what only a later step reads goes in storage, and so does every brief you sent an agent, whole, and any command recipe or result table you may need again word for word (write it as a .md file in ${join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'storage')}/, then storage.add its name and description); load_files only what the next step reads, a long file by its line range`;
