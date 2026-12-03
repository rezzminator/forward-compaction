import { describe, expect, it } from 'vitest';
import { bounded, chainsSettled, HookAborted, hookAborted, unlessAborted, untilAborted } from '../plugins/forward-compaction/src/bounded.ts';

// The hooks' environment has no setTimeout: the wait is `$.clock.after`, passed in.
function clock() {
  const timers: { ms: number; fn: () => void; cancelled: boolean }[] = [];
  const after = (ms: number, fn: () => void) => {
    const timer = { ms, fn, cancelled: false };
    timers.push(timer);
    return { cancel: () => void (timer.cancelled = true) };
  };
  return { timers, after };
}

describe('bounded', () => {
  it('gives the value of a promise that settles in time, and cancels its timer', async () => {
    const { timers, after } = clock();
    await expect(bounded(Promise.resolve('registered'), 5_000, after)).resolves.toEqual({ timedOut: false, value: 'registered' });
    expect(timers.map((t) => [t.ms, t.cancelled])).toEqual([[5_000, true]]);
  });

  it('reports a timeout, never a value, for a promise that does not settle before its timer fires', async () => {
    const { timers, after } = clock();
    let outcome: unknown;
    void bounded(new Promise<string>(() => {}), 5_000, after).then((o) => (outcome = o));
    await Promise.resolve();
    expect(outcome).toBeUndefined();
    timers[0]!.fn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(outcome).toEqual({ timedOut: true });
  });

  it('passes on the rejection of a promise that fails in time, and cancels its timer', async () => {
    const { timers, after } = clock();
    await expect(bounded(Promise.reject(new Error('session not bound')), 5_000, after)).rejects.toThrow('session not bound');
    expect(timers.every((t) => t.cancelled)).toBe(true);
  });
});

describe('bounded with a signal', () => {
  it('ends the wait at once when the signal aborts, though the promise never settles and the timer never fires', async () => {
    const { timers, after } = clock();
    const controller = new AbortController();
    const hung = Symbol('hung');
    const waiting = bounded(new Promise<string>(() => {}), 5_000, after, controller.signal);
    controller.abort();
    const out = await Promise.race([waiting, new Promise((resolve) => setTimeout(() => resolve(hung), 50))]);
    expect(out).toEqual({ timedOut: true, aborted: true });
    expect(timers.every((t) => t.cancelled)).toBe(true);
  });

  it('sets no timer for a signal that has already aborted', async () => {
    const { timers, after } = clock();
    await expect(bounded(new Promise<string>(() => {}), 5_000, after, AbortSignal.abort())).resolves.toEqual({ timedOut: true, aborted: true });
    expect(timers).toEqual([]);
  });
});

describe('unlessAborted', () => {
  it('gives the value of a promise that settles first, and passes a rejection on', async () => {
    const controller = new AbortController();
    await expect(unlessAborted(Promise.resolve('read'), controller.signal)).resolves.toEqual({ value: 'read' });
    await expect(unlessAborted(Promise.reject(new Error('no')), controller.signal)).rejects.toThrow('no');
  });

  it('gives undefined once the signal aborts, though the promise never settles', async () => {
    const controller = new AbortController();
    const hung = Symbol('hung');
    const waiting = unlessAborted(new Promise<string>(() => {}), controller.signal);
    controller.abort();
    expect(await Promise.race([waiting, new Promise((resolve) => setTimeout(() => resolve(hung), 50))])).toBeUndefined();
  });
});

describe('untilAborted', () => {
  it('gives the value or the rejection of a promise that settles first, and waits on unbounded with no signal', async () => {
    const controller = new AbortController();
    await expect(untilAborted(Promise.resolve('read'), controller.signal, 'reading')).resolves.toBe('read');
    await expect(untilAborted(Promise.reject(new Error('no')), controller.signal, 'reading')).rejects.toThrow('no');
    await expect(untilAborted(Promise.resolve('read'), undefined, 'reading')).resolves.toBe('read');
  });

  it('rejects with a hook abort naming the wait once the signal aborts, though the promise never settles', async () => {
    const controller = new AbortController();
    const waiting = untilAborted(new Promise<string>(() => {}), controller.signal, "restoring what agent:a1 kept");
    controller.abort();
    const error = await waiting.then(() => undefined, (e: unknown) => e);
    expect(hookAborted(error)).toBe(true);
    expect((error as Error).message).toBe("restoring what agent:a1 kept: the hook's dispatch was aborted while it waited");
    expect(hookAborted(new Error("restoring what agent:a1 kept: the hook's dispatch was aborted while it waited"))).toBe(false);
  });

  it('never starts work handed as a function once the signal has aborted, and starts it while the signal stands', async () => {
    const started: string[] = [];
    const error = await untilAborted(() => void started.push('aborted'), AbortSignal.abort(), 'tool.call work').then(() => undefined, (e: unknown) => e);
    expect(hookAborted(error)).toBe(true);
    await expect(untilAborted(() => (started.push('standing'), 'noted'), new AbortController().signal, 'tool.call work')).resolves.toBe('noted');
    expect(started).toEqual(['standing']);
  });

  it('hands a failure of the work the abort left running to late, once, and never a later hook abort', async () => {
    const lateErrors: unknown[] = [];
    let fail: (error: Error) => void = () => {};
    for (const thrown of [new Error('the state write failed'), new HookAborted('reading the session id')]) {
      const controller = new AbortController();
      const waiting = untilAborted(() => new Promise<never>((_, reject) => (fail = reject)), controller.signal, 'tool.call work', (e) => lateErrors.push(e));
      await new Promise((resolve) => setTimeout(resolve, 0));
      controller.abort();
      expect(hookAborted(await waiting.then(() => undefined, (e: unknown) => e))).toBe(true);
      fail(thrown);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(lateErrors.map((e) => (e as Error).message)).toEqual(['the state write failed']);
  });
});

describe('bounded with no finite bound', () => {
  it('sets no timer: only the value or the abort ends the wait', async () => {
    const { timers, after } = clock();
    await expect(bounded(Promise.resolve('flushed'), Infinity, after)).resolves.toEqual({ timedOut: false, value: 'flushed' });
    const controller = new AbortController();
    const waiting = bounded(new Promise<string>(() => {}), Infinity, after, controller.signal);
    controller.abort();
    await expect(waiting).resolves.toEqual({ timedOut: true, aborted: true });
    expect(timers).toEqual([]);
  });
});

describe('chainsSettled', () => {
  it('waits for a write queued on a chain while it waited, and settles once no chain was replaced', async () => {
    let release: () => void = () => {}, queued: () => void = () => {};
    const chains = { writing: new Promise<void>((resolve) => (release = resolve)) as Promise<unknown>, logging: Promise.resolve() as Promise<unknown> };
    let settled = false;
    const waiting = chainsSettled(() => [chains.writing, chains.logging]).then(() => void (settled = true));
    chains.writing = chains.writing.then(() => new Promise<void>((resolve) => (queued = resolve)));
    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(settled, 'settled before the queued write').toBe(false);
    queued();
    await waiting;
    expect(settled).toBe(true);
  });
});
