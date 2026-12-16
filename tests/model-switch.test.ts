// Main's model switch (model-switch.ts): each decision as a table row, then the adapter's turn.step hook giving main's
// requests the asked model, never a sub-agent's but a fork of main's switch, only once a trial request naming it was
// answered, only from the first request after a compaction of main known before it, across a plugin restart, and until
// Claude Code names another.
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { switchAnswered, switchAsk, switchCompacted, switchCompacts, switchFollow, switchFollowed, switchForkModel, switchMissed, switchOn, switchPassed, switchPicked, switchRead, switchStep, switchUnrestored, switchWakeLine, switchIdentity, type ModelSwitch, type SwitchCall, type SwitchFollow } from '../plugins/handoff-compaction/src/model-switch.ts';
import { IGNORED_CALL } from '../plugins/handoff-compaction/src/decide.ts';
import { fakeEngine, type Script } from './fakes/engine.ts';
import { level, rows, transcript } from './fakes/session.ts';

const SONNET = 'claude-sonnet-5-5';
const OPUS = 'claude-opus-5-5';
const row = (phase: string, detail: Record<string, unknown>) => ({ event: 'model-switch', party: 'main', phase, ...detail });
const agentRow = (phase: string, detail: Record<string, unknown>, id = 'a1') => ({ event: 'model-switch', party: `agent:${id}`, phase, ...detail });
const active: ModelSwitch = { active: { model: 'opus', from: SONNET } };
/** What `$.model.complete` answered a trial request live (Claude Code 2.1.331): a name it serves; one it does not, with no model allowlist set; a reply with no text; the call cut at its time limit. With an allowlist set it rejected with REFUSED instead. */
const NONE = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const ANSWERED = { isAnswered: true, text: 'OK', usage: { ...NONE, input_tokens: 18, output_tokens: 4 } } as const;
const NOT_FOUND = { isAnswered: false, reason: 'api-error', status: 404, error: 'model_not_found', usage: NONE } as const;
const EMPTY = { isAnswered: false, reason: 'empty-reply', usage: NONE } as const;
const TIMED_OUT = { isAnswered: false, reason: 'aborted', usage: NONE } as const;
const REFUSED = (model: string) => `handoff-compaction: $.model.complete: model "${model}" is not in this organization's allowlist`;

describe('switchAsk: what a call carrying model does', () => {
  const answered = { ms: 640, result: ANSWERED };
  it.each<[string, ModelSwitch | undefined, SwitchCall, ModelSwitch | undefined, boolean, string, unknown[], unknown]>([
    ['a sub-agent\'s name its trial answered is active at once, its rows naming it', undefined, { party: 'agent:a1', asked: 'opus', given: SONNET, tried: answered }, { active: { model: 'opus', from: SONNET } }, true, 'model opus: you continue on it from your next request.', [agentRow('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), agentRow('begin', { asked: 'opus', from: SONNET, was: null })], undefined],
    ['a sub-agent\'s name begun over its own switch that took records the model answering it as was', { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } }, { party: 'agent:a1', asked: 'fable', given: SONNET, tried: answered }, { active: { model: 'fable', from: SONNET, was: OPUS } }, true, 'model fable: you continue on it from your next request.', [agentRow('tried', { asked: 'fable', outcome: 'answered', ms: 640 }), agentRow('begin', { asked: 'fable', from: SONNET, was: OPUS })], undefined],
    ['a sub-agent\'s name begun over a switch that took with no answered records its asked model as was', { active: { model: 'opus', from: SONNET, took: true } }, { party: 'agent:a1', asked: 'fable', given: SONNET, tried: answered }, { active: { model: 'fable', from: SONNET, was: 'opus' } }, true, 'model fable: you continue on it from your next request.', [agentRow('tried', { asked: 'fable', outcome: 'answered', ms: 640 }), agentRow('begin', { asked: 'fable', from: SONNET, was: 'opus' })], undefined],
    ['a sub-agent\'s name begun over a switch that never took records no was', active, { party: 'agent:a1', asked: 'fable', given: SONNET, tried: answered }, { active: { model: 'fable', from: SONNET } }, true, 'model fable: you continue on it from your next request.', [agentRow('tried', { asked: 'fable', outcome: 'answered', ms: 640 }), agentRow('begin', { asked: 'fable', from: SONNET, was: null })], undefined],
    ['a sub-agent\'s name replaces its own pending switch and keeps its forks', { pending: { model: 'haiku', from: SONNET }, forks: { f1: { model: 'opus', from: SONNET } } }, { party: 'agent:a1', asked: 'opus', given: SONNET, tried: answered }, { active: { model: 'opus', from: SONNET }, forks: { f1: { model: 'opus', from: SONNET } } }, true, 'model opus: you continue on it from your next request.', [agentRow('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), agentRow('begin', { asked: 'opus', from: SONNET, was: null })], undefined],
    ['a sub-agent before any request is read waits for its compaction', undefined, { party: 'agent:a1', asked: 'opus', tried: answered }, { pending: { model: 'opus' } }, true, 'model opus: you continue on it from the first request after this compaction.', [agentRow('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), agentRow('pending', { asked: 'opus', from: null })], undefined],
    ['a sub-agent naming the model it is on changes nothing', undefined, { party: 'agent:a1', asked: SONNET, given: SONNET }, undefined, false, `model ${SONNET}: you are already on it; nothing changes.`, [agentRow('already-on', { asked: SONNET, dropped: null })], undefined],
    ['a sub-agent\'s name its trial got an API error for is said with the agent named', undefined, { party: 'agent:a1', asked: 'no-such-model-zz', given: SONNET, tried: { ms: 190, result: NOT_FOUND } }, undefined, false, `model no-such-model-zz: not taken (model_not_found, status 404); you stay on ${SONNET}.`, [], { text: `agent a1 stays on ${SONNET}: a trial request naming no-such-model-zz was not answered (model_not_found, status 404).`, level: 'warning', row: agentRow('tried', { asked: 'no-such-model-zz', outcome: 'api-error', why: 'model_not_found, status 404', ms: 190 }) }],
    ['a fork naming the model its follow of main\'s puts it on is already on it, no trial', undefined, { party: 'agent:f1', asked: 'opus', given: SONNET, on: 'opus' }, undefined, false, 'model opus: you are already on it; nothing changes.', [agentRow('already-on', { asked: 'opus', dropped: null }, 'f1')], undefined],
    ['a fork naming Claude Code\'s own model over its follow is active at once, no trial', undefined, { party: 'agent:f1', asked: SONNET, given: SONNET, on: 'opus' }, { active: { model: SONNET, from: SONNET } }, true, `model ${SONNET}: you continue on it from your next request.`, [agentRow('begin', { asked: SONNET, from: SONNET, was: null }, 'f1')], undefined],
    ['a number is no name', undefined, { party: 'main', asked: 4, given: SONNET }, undefined, false, 'model must be a model name; got number: ignored.', [row('ignored', { why: 'no-name', sent: 'number' })], undefined],
    ['a blank text is no name', active, { party: 'main', asked: '  ', given: SONNET }, active, false, 'model must be a model name; got a blank text: ignored.', [row('ignored', { why: 'no-name', sent: 'string' })], undefined],
    ['below its notice point a name its trial answered waits for main\'s next compaction', undefined, { party: 'main', asked: ' opus ', given: SONNET, tried: answered }, { pending: { model: 'opus', from: SONNET } }, true, `model opus: you continue on it from the first request after this compaction.`, [row('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), row('pending', { asked: 'opus', from: SONNET })], undefined],
    ['a call that compacts begins after the compaction', undefined, { party: 'main', asked: 'opus', given: SONNET, tried: answered }, { pending: { model: 'opus', from: SONNET } }, true, 'model opus: you continue on it from the first request after this compaction.', [row('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), row('pending', { asked: 'opus', from: SONNET })], undefined],
    ['before any request is read, from is left to the begin', undefined, { party: 'main', asked: 'opus', tried: answered }, { pending: { model: 'opus' } }, true, 'model opus: you continue on it from the first request after this compaction.', [row('tried', { asked: 'opus', outcome: 'answered', ms: 640 }), row('pending', { asked: 'opus', from: null })], undefined],
    ['the model main is on is a no-op', undefined, { party: 'main', asked: SONNET, given: SONNET }, undefined, false, `model ${SONNET}: you are already on it; nothing changes.`, [row('already-on', { asked: SONNET, dropped: null })], undefined],
    ['the switched-to model is a no-op that drops a later ask still pending', { ...active, pending: { model: 'haiku', from: SONNET } }, { party: 'main', asked: 'opus', given: SONNET }, active, true, 'model opus: you are already on it; nothing changes.', [row('already-on', { asked: 'opus', dropped: 'haiku' })], undefined],
    ['the model main is on drops a pending switch, the forks that follow kept', { pending: { model: 'haiku', from: SONNET }, forks: { f1: { model: 'opus', from: SONNET } } }, { party: 'main', asked: SONNET, given: SONNET }, { forks: { f1: { model: 'opus', from: SONNET } } }, true, `model ${SONNET}: you are already on it; nothing changes.`, [row('already-on', { asked: SONNET, dropped: 'haiku' })], undefined],
    ['the model Claude Code names while switched asks main back, untried, from the first request after the next compaction', active, { party: 'main', asked: SONNET, given: SONNET }, { ...active, pending: { model: SONNET, from: SONNET } }, true, `model ${SONNET}: you continue on it from the first request after this compaction.`, [row('pending', { asked: SONNET, from: SONNET })], undefined],
    ['a name its trial got an API error for switches nothing', undefined, { party: 'main', asked: 'no-such-model-zz', given: SONNET, tried: { ms: 190, result: NOT_FOUND } }, undefined, false, `model no-such-model-zz: not taken (model_not_found, status 404); you stay on ${SONNET}.`, [], { text: `main stays on ${SONNET}: a trial request naming no-such-model-zz was not answered (model_not_found, status 404).`, level: 'warning', row: row('tried', { asked: 'no-such-model-zz', outcome: 'api-error', why: 'model_not_found, status 404', ms: 190 }) }],
    ['a name Claude Code refused to try leaves a pending switch as it was', { pending: { model: 'haiku', from: SONNET } }, { party: 'main', asked: 'no-such-model-zz', given: SONNET, tried: { ms: 2, rejected: REFUSED('no-such-model-zz') } }, { pending: { model: 'haiku', from: SONNET } }, false, `model no-such-model-zz: not taken (model "no-such-model-zz" is not in this organization's allowlist); you stay on ${SONNET}.`, [], { text: `main stays on ${SONNET}: a trial request naming no-such-model-zz was not answered (model "no-such-model-zz" is not in this organization's allowlist).`, level: 'warning', row: row('tried', { asked: 'no-such-model-zz', outcome: 'rejected', why: 'model "no-such-model-zz" is not in this organization\'s allowlist', ms: 2 }) }],
    ['a trial with no answer within its limit leaves main on its switch', active, { party: 'main', asked: 'haiku', given: SONNET, tried: { ms: 30_000, result: TIMED_OUT } }, active, false, 'model haiku: not taken (no answer within 30 s); you stay on opus.', [], { text: 'main stays on opus: a trial request naming haiku was not answered (no answer within 30 s).', level: 'warning', row: row('tried', { asked: 'haiku', outcome: 'aborted', why: 'no answer within 30 s', ms: 30_000 }) }],
    ['a rejection over several lines is said on one', undefined, { party: 'main', asked: 'opus', given: SONNET, tried: { ms: 3, rejected: 'handoff-compaction: $.model.complete: model "opus"\n  is refused ' } }, undefined, false, `model opus: not taken (model "opus" is refused); you stay on ${SONNET}.`, [], { text: `main stays on ${SONNET}: a trial request naming opus was not answered (model "opus" is refused).`, level: 'warning', row: row('tried', { asked: 'opus', outcome: 'rejected', why: 'model "opus" is refused', ms: 3 }) }],
    ['a rejection with no message says so', undefined, { party: 'main', asked: 'opus', given: SONNET, tried: { ms: 3, rejected: ' ' } }, undefined, false, `model opus: not taken (no message given); you stay on ${SONNET}.`, [], { text: `main stays on ${SONNET}: a trial request naming opus was not answered (no message given).`, level: 'warning', row: row('tried', { asked: 'opus', outcome: 'rejected', why: 'no message given', ms: 3 }) }],
    ['a reply with no text before any request is read is no answer either', undefined, { party: 'main', asked: 'opus', tried: { ms: 700, result: EMPTY } }, undefined, false, 'model opus: not taken (empty-reply); you stay on your model.', [], { text: 'main stays on its model: a trial request naming opus was not answered (empty-reply).', level: 'warning', row: row('tried', { asked: 'opus', outcome: 'empty-reply', why: 'empty-reply', ms: 700 }) }],
  ])('%s', (_, held, call, modelSwitch, changed, result, logged, line) => {
    expect(switchAsk(held, call)).toEqual({ modelSwitch, changed, rows: logged, result, ...(line !== undefined ? { line } : {}) });
  });

  it('hands back a name main is not on, trimmed, to be tried before anything changes', () => {
    expect([switchAsk(undefined, { party: 'main', asked: ' opus ', given: SONNET }), switchAsk(active, { party: 'main', asked: 'haiku' })]).toEqual([{ trial: 'opus' }, { trial: 'haiku' }]);
  });
});

describe('switchCompacted: a compaction of main arms a waiting switch only when known before main\'s next request', () => {
  const waiting: ModelSwitch = { pending: { model: 'opus', from: SONNET } }, armed: ModelSwitch = { pending: { model: 'opus', from: SONNET, armed: true } };
  it.each<[string, ModelSwitch | undefined, 'before' | 'late', ModelSwitch | undefined, boolean, unknown[]]>([
    ['known before the request, a waiting switch is armed', waiting, 'before', armed, true, [row('armed', { asked: 'opus' })]],
    ['an armed one stays armed', armed, 'before', armed, false, []],
    ['seen late, by its fall, it starts nothing and says why', waiting, 'late', waiting, false, [row('passed', { asked: 'opus', why: 'seen-late' })]],
    ['an active switch alone is left as it is', active, 'before', active, false, []],
    ['no switch, nothing moves', undefined, 'late', undefined, false, []],
  ])('%s', (_, held, seen, modelSwitch, changed, rows) => {
    expect(switchCompacted(held, seen)).toEqual({ modelSwitch, changed, rows });
  });

  it("arms a sub-agent's own waiting switch at its compaction, the row naming it", () => {
    expect(switchCompacted(waiting, 'before', 'agent:a1')).toEqual({ modelSwitch: armed, changed: true, rows: [agentRow('armed', { asked: 'opus' })] });
  });
});

describe("switchMissed: each party whose request went out unswitched past the restore's bound stays on that model", () => {
  const follow: SwitchFollow = { model: 'opus', from: SONNET };
  const suspended = (asked: string) => ({ text: `the switch to ${asked} waits for main's next compaction: a request went out on ${SONNET} while restoring what main kept ran past 2 s.`, level: 'warning', row: row('suspended', { asked, from: SONNET, why: 'unrestored' }) });
  const unfollow = (id: string) => ({ event: 'model-switch', party: `agent:${id}`, phase: 'unfollow', asked: 'opus', from: SONNET, why: 'unrestored' });
  it.each<[string, ModelSwitch | undefined, string[], ModelSwitch | undefined, unknown[], unknown]>([
    ["main's armed switch waits for the next compaction again", { pending: { model: 'haiku', from: SONNET, armed: true } }, ['main'], { pending: { model: 'haiku', from: SONNET } }, [row('passed', { asked: 'haiku', why: 'unrestored' })], undefined],
    ["main's active switch waits again for main's next compaction, took dropped, said once", { active: { model: 'opus', from: SONNET, took: true } }, ['main'], { pending: { model: 'opus', from: SONNET } }, [], suspended('opus')],
    ['a newer ask still waiting takes the suspended switch\'s place, its arm spent', { ...active, pending: { model: 'haiku', from: SONNET, armed: true } }, ['main'], { pending: { model: 'haiku', from: SONNET } }, [row('passed', { asked: 'haiku', why: 'unrestored' })], suspended('haiku')],
    ['a waiting one stays waiting', { pending: { model: 'opus' } }, ['main'], { pending: { model: 'opus' } }, [], undefined],
    ['a followed fork stops following for good; main\'s other forks keep theirs', { ...active, forks: { f1: follow, f2: follow } }, ['agent:f1'], { ...active, forks: { f2: follow } }, [unfollow('f1')], undefined],
    ['an agent that follows nothing changes nothing', { ...active, forks: { f1: follow } }, ['agent:f9'], { ...active, forks: { f1: follow } }, [], undefined],
    ['several parties at once: main suspended, its last follow dropped', { ...active, forks: { f1: follow } }, ['agent:f1', 'main', 'agent:f9'], { pending: { model: 'opus', from: SONNET } }, [unfollow('f1')], suspended('opus')],
    ['no switch, nothing moves', undefined, ['main', 'agent:f1'], undefined, [], undefined],
  ])('%s', (_, held, parties, modelSwitch, rows, line) => {
    expect(switchMissed(held, parties)).toEqual({ modelSwitch, changed: rows.length > 0 || line !== undefined, rows, ...(line !== undefined ? { line } : {}) });
  });
});

describe("switchMissed: a sub-agent's own switch, missed by its request past the bound, as main's", () => {
  it.each<[string, ModelSwitch, ModelSwitch, unknown[], unknown]>([
    ['its armed switch waits for its next compaction again', { pending: { model: 'haiku', from: SONNET, armed: true } }, { pending: { model: 'haiku', from: SONNET } }, [agentRow('passed', { asked: 'haiku', why: 'unrestored' })], undefined],
    ['its active switch waits again for its next compaction, said once naming it', { active: { model: 'opus', from: SONNET, took: true } }, { pending: { model: 'opus', from: SONNET } }, [], { text: `the switch to opus waits for agent a1's next compaction: a request went out on ${SONNET} while restoring what agent a1 kept ran past 2 s.`, level: 'warning', row: agentRow('suspended', { asked: 'opus', from: SONNET, why: 'unrestored' }) }],
  ])('%s', (_, held, modelSwitch, rows, line) => {
    expect(switchMissed(held, ['agent:a1'], 'agent:a1')).toEqual({ modelSwitch, changed: true, rows, ...(line !== undefined ? { line } : {}) });
  });
});

describe("switchPassed: Claude Code's own summary arms a waiting switch only once it replaced main's context", () => {
  const waiting: ModelSwitch = { pending: { model: 'opus', from: SONNET } };
  it.each<[string, ModelSwitch | undefined, { messages?: unknown; skip?: string }, boolean, ModelSwitch | undefined, boolean, unknown[]]>([
    ['a summary that stands arms it', waiting, { messages: [] }, false, { pending: { model: 'opus', from: SONNET, armed: true } }, true, [row('armed', { asked: 'opus' })]],
    ['a skipped summary compacted nothing', waiting, { skip: 'cancelled' }, false, waiting, false, [row('passed', { asked: 'opus', why: 'skipped' })]],
    ['an aborted one is no proof', waiting, { messages: [] }, true, waiting, false, [row('passed', { asked: 'opus', why: 'aborted' })]],
    ['no switch waiting, nothing to say', active, { skip: 'cancelled' }, false, active, false, []],
  ])('%s', (_, held, result, aborted, modelSwitch, changed, rows) => {
    expect(switchPassed(held, result, aborted)).toEqual({ modelSwitch, changed, rows });
  });
});

describe("switchStep: the model main's request is given", () => {
  const changedLine = (asked: string) => ({ text: `the switch to ${asked} ended: Claude Code now gives main claude-haiku-5-5.`, level: 'info', row: row('ended', { reason: 'model-changed', asked, from: SONNET, given: 'claude-haiku-5-5' }) });
  it.each<[string, ModelSwitch | undefined, string, string, ModelSwitch | undefined, unknown[], unknown]>([
    ['no switch: the model Claude Code named', undefined, SONNET, SONNET, undefined, [], undefined],
    ['a switch armed by a compaction begins, from the model named', { pending: { model: 'opus', from: SONNET, armed: true } }, SONNET, 'opus', active, [row('begin', { asked: 'opus', from: SONNET, was: null })], undefined],
    ['one asked before any request was read begins the same', { pending: { model: 'opus', armed: true } }, SONNET, 'opus', active, [row('begin', { asked: 'opus', from: SONNET, was: null })], undefined],
    ['a switch still waiting for a compaction leaves the request as named', { pending: { model: 'opus', from: SONNET } }, SONNET, SONNET, { pending: { model: 'opus', from: SONNET } }, [], undefined],
    ['an active switch holds while Claude Code names its from', active, SONNET, 'opus', active, [], undefined],
    ['a switch waiting for a compaction leaves the active one in force', { ...active, pending: { model: 'haiku', from: SONNET } }, SONNET, 'opus', { ...active, pending: { model: 'haiku', from: SONNET } }, [], undefined],
    ['another model named (/model, a relaunch, a fallback) ends an active switch for good', active, 'claude-haiku-5-5', 'claude-haiku-5-5', undefined, [], changedLine('opus')],
    ['another model named ends a pending switch too, said once', { ...active, pending: { model: 'fable', from: SONNET } }, 'claude-haiku-5-5', 'claude-haiku-5-5', undefined, [row('ended', { reason: 'model-changed', asked: 'fable', from: SONNET, given: 'claude-haiku-5-5' })], changedLine('opus')],
    ['an armed switch naming the model named takes main back', { ...active, pending: { model: SONNET, from: SONNET, armed: true } }, SONNET, SONNET, undefined, [], { text: `main is back on ${SONNET}: the switch to opus ended.`, level: 'info', row: row('ended', { reason: 'asked-back', asked: 'opus', from: SONNET, given: SONNET }) }],
    ['an armed switch naming the model named, none active, is dropped', { pending: { model: SONNET, armed: true } }, SONNET, SONNET, undefined, [row('already-on', { asked: SONNET, given: SONNET })], undefined],
    ['the forks that follow outlive the switch\'s end', { ...active, forks: { f1: { model: 'opus', from: SONNET } } }, 'claude-haiku-5-5', 'claude-haiku-5-5', { forks: { f1: { model: 'opus', from: SONNET } } }, [], changedLine('opus')],
    ['a switch armed over an active one that took begins with the model answering main as was', { active: { model: 'opus', from: SONNET, took: true, answered: OPUS }, pending: { model: 'fable', from: SONNET, armed: true } }, SONNET, 'fable', { active: { model: 'fable', from: SONNET, was: OPUS } }, [row('begin', { asked: 'fable', from: SONNET, was: OPUS })], undefined],
    ['a switch armed over an active one that never took begins with no was', { ...active, pending: { model: 'fable', from: SONNET, armed: true } }, SONNET, 'fable', { active: { model: 'fable', from: SONNET } }, [row('begin', { asked: 'fable', from: SONNET, was: null })], undefined],
    ['a switch armed over an active one that took, while Claude Code names another model, ends the old and begins with no was', { active: { model: 'opus', from: SONNET, took: true, answered: OPUS }, pending: { model: 'fable', from: 'claude-haiku-5-5', armed: true } }, 'claude-haiku-5-5', 'fable', { active: { model: 'fable', from: 'claude-haiku-5-5' } }, [row('begin', { asked: 'fable', from: 'claude-haiku-5-5', was: null })], changedLine('opus')],
    ['a begin carries the forks that follow', { pending: { model: 'opus', armed: true }, forks: { f1: { model: 'fable', from: SONNET } } }, SONNET, 'opus', { ...active, forks: { f1: { model: 'fable', from: SONNET } } }, [row('begin', { asked: 'opus', from: SONNET, was: null })], undefined],
  ])('%s', (_, held, given, model, modelSwitch, rows, line) => {
    const out = switchStep(held, given);
    expect(out).toEqual({ modelSwitch, changed: rows.length > 0 || line !== undefined, rows, model, ...(line !== undefined ? { line } : {}) });
  });
});

describe("switchPicked: the user's /model pick ends the switch, whatever model it names", () => {
  const forks = { f1: { model: 'opus', from: SONNET } };
  const pickedLine = (asked: string, from: string) => ({ text: `the switch to ${asked} ended: the user picked a model with /model.`, level: 'info', row: row('ended', { reason: 'user-picked', asked, from, given: from }) });
  it.each<[string, ModelSwitch | undefined, ModelSwitch | undefined, boolean, unknown[], unknown]>([
    ['an active switch ends with its line', active, undefined, true, [], pickedLine('opus', SONNET)],
    ['a pending switch ends too', { pending: { model: 'fable', from: SONNET } }, undefined, true, [], pickedLine('fable', SONNET)],
    ['a pending switch asked before any request was read has no from', { pending: { model: 'fable' } }, undefined, true, [], { ...pickedLine('fable', ''), row: row('ended', { reason: 'user-picked', asked: 'fable', from: null, given: '' }) }],
    ['both end: the active one is said, the pending one a row', { ...active, pending: { model: 'fable', from: SONNET } }, undefined, true, [row('ended', { reason: 'user-picked', asked: 'fable', from: SONNET, given: SONNET })], pickedLine('opus', SONNET)],
    ['the forks that follow outlive it', { ...active, forks }, { forks }, true, [], pickedLine('opus', SONNET)],
    ['forks alone change nothing', { forks }, { forks }, false, [], undefined],
    ['no switch changes nothing', undefined, undefined, false, [], undefined],
  ])('%s', (_, held, modelSwitch, changed, rows, line) => {
    expect(switchPicked(held)).toEqual({ modelSwitch: changed ? modelSwitch : held, changed, rows, ...(line !== undefined ? { line } : {}) });
  });
});

describe("switchStep: a sub-agent's request is given its follow's model, read from main's switch", () => {
  const held: ModelSwitch = { pending: { model: 'haiku', from: SONNET }, forks: { f1: { model: 'opus', from: SONNET } } };
  it.each<[string, ModelSwitch | undefined, string, string, string]>([
    ['a followed fork named its from is given the switched model', held, 'f1', SONNET, 'opus'],
    ['a followed fork named another model keeps it', held, 'f1', 'claude-haiku-5-5', 'claude-haiku-5-5'],
    ['an agent that follows nothing keeps its model', held, 'f9', SONNET, SONNET],
    ['no switch: as named', undefined, 'f1', SONNET, SONNET],
  ])('%s', (_, h, agentId, given, model) => {
    expect(switchStep(h, given, agentId)).toEqual({ modelSwitch: h, changed: false, rows: [], model });
  });
});

describe("switchStep: a sub-agent's own switch, taken over any follow of main's", () => {
  const follow: ModelSwitch = { forks: { f1: { model: 'opus', from: SONNET } } };
  it.each<[string, ModelSwitch | undefined, string, string, ModelSwitch | undefined, unknown[], unknown]>([
    ['its own switch armed by its compaction begins, over the follow', { pending: { model: 'fable', from: SONNET, armed: true } }, SONNET, 'fable', { active: { model: 'fable', from: SONNET } }, [agentRow('begin', { asked: 'fable', from: SONNET, was: null }, 'f1')], undefined],
    ['its own active switch holds while Claude Code names its from', { active: { model: 'fable', from: SONNET } }, SONNET, 'fable', { active: { model: 'fable', from: SONNET } }, [], undefined],
    ['its own switch still waiting leaves it on the follow', { pending: { model: 'fable', from: SONNET } }, SONNET, 'opus', { pending: { model: 'fable', from: SONNET } }, [], undefined],
    ['another model named ends its own switch, the agent named', { active: { model: 'fable', from: SONNET } }, 'claude-haiku-5-5', 'claude-haiku-5-5', undefined, [], { text: 'the switch to fable ended: Claude Code now gives agent f1 claude-haiku-5-5.', level: 'info', row: agentRow('ended', { reason: 'model-changed', asked: 'fable', from: SONNET, given: 'claude-haiku-5-5' }, 'f1') }],
    ['Claude Code\'s own model asked over the follow begins a switch to it', { pending: { model: SONNET, from: SONNET, armed: true } }, SONNET, SONNET, { active: { model: SONNET, from: SONNET } }, [agentRow('begin', { asked: SONNET, from: SONNET, was: null }, 'f1')], undefined],
    ['the followed model asked back ends its own switch, back on the follow', { active: { model: 'fable', from: SONNET }, pending: { model: 'opus', from: SONNET, armed: true } }, SONNET, 'opus', undefined, [], { text: 'agent f1 is back on opus: the switch to fable ended.', level: 'info', row: agentRow('ended', { reason: 'asked-back', asked: 'fable', from: SONNET, given: SONNET }, 'f1') }],
    ['none of its own: the follow, main\'s switch handed back unmoved', undefined, SONNET, 'opus', follow, [], undefined],
  ])('%s', (_, own, given, model, modelSwitch, rows, line) => {
    expect(switchStep(follow, given, 'f1', own)).toEqual({ modelSwitch, changed: rows.length > 0 || line !== undefined, rows, model, ...(line !== undefined ? { line } : {}) });
  });

  it('a step of its own switch leaves main\'s untouched, and main\'s step ignores every agent\'s', () => {
    expect(switchStep(active, SONNET, 'a1', { pending: { model: 'fable', from: SONNET, armed: true } }).model).toBe('fable');
    expect(switchStep(active, SONNET).model).toBe('opus');
  });
});

describe("switchOn: the model a sub-agent's requests go out on by its own switch, what its ignore judgement reads", () => {
  it.each<[string, ModelSwitch | undefined, string, string]>([
    ['no switch: as named', undefined, SONNET, SONNET],
    ['a waiting switch: as named', { pending: { model: 'claude-haiku-5-5', from: SONNET } }, SONNET, SONNET],
    ['an active one not yet answered: its asked name', { active: { model: 'claude-haiku-5-5', from: SONNET } }, SONNET, 'claude-haiku-5-5'],
    ['one answered: the answering id', { active: { model: 'haiku', from: SONNET, took: true, answered: 'claude-haiku-5-5' } }, SONNET, 'claude-haiku-5-5'],
    ['another model named: as named', { active: { model: 'haiku', from: SONNET } }, OPUS, OPUS],
  ])('%s', (_, held, given, on) => {
    expect(switchOn(held, given)).toBe(on);
  });
});

describe("switchAnswered: the first answer settles whether the name was taken, and each later one by another model is kept as answered", () => {
  const step = (answered: string | null, given = SONNET) => row('step', { given, sent: 'opus', answered });
  const took = { model: 'opus', from: SONNET, took: true as const };
  it.each<[string, ModelSwitch | undefined, string | undefined, ModelSwitch | undefined, boolean, unknown[], unknown]>([
    ['answered by another model: it took, its id kept as answered, said once', active, OPUS, { active: { ...took, answered: OPUS } }, true, [step(OPUS)], { text: `main continues on ${OPUS} (asked opus); Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: row('took', { asked: 'opus', from: SONNET, answered: OPUS }) }],
    ['answered by from: not taken, the switch ends with a warning', { ...active, pending: { model: 'haiku', from: SONNET } }, SONNET, { pending: { model: 'haiku', from: SONNET } }, true, [step(SONNET)], { text: `main stays on ${SONNET}: its request named opus and was answered by ${SONNET}; the switch ended.`, level: 'warning', row: row('ended', { reason: 'not-taken', asked: 'opus', from: SONNET, given: SONNET }) }],
    ['from with its [1m] marker and a dated answer are one model', { active: { model: 'opus', from: `${SONNET}[1m]` } }, `${SONNET}-20261001`, undefined, true, [step(`${SONNET}-20261001`, `${SONNET}[1m]`)], { text: `main stays on ${SONNET}-20261001: its request named opus and was answered by ${SONNET}-20261001; the switch ended.`, level: 'warning', row: row('ended', { reason: 'not-taken', asked: 'opus', from: `${SONNET}[1m]`, given: `${SONNET}[1m]` }) }],
    ['once taken, a later answer by another model replaces answered, the switch kept', { active: { ...took, answered: OPUS } }, SONNET, { active: { ...took, answered: SONNET } }, true, [step(SONNET), row('answered', { asked: 'opus', answered: SONNET, was: OPUS })], undefined],
    ['once taken, the same model answering, dated, changes nothing', { active: { ...took, answered: OPUS } }, `${OPUS}-20261001`, { active: { ...took, answered: OPUS } }, false, [step(`${OPUS}-20261001`)], undefined],
    ['a switch that took, read from a file without answered, gains it at the next answer', { active: took }, OPUS, { active: { ...took, answered: OPUS } }, true, [step(OPUS), row('answered', { asked: 'opus', answered: OPUS, was: null })], undefined],
    ['a switch begun over one that took, answered by another model: it took, was dropped', { active: { model: 'opus', from: SONNET, was: OPUS } }, 'claude-haiku-5-5', { active: { ...took, answered: 'claude-haiku-5-5' } }, true, [step('claude-haiku-5-5')], { text: `main continues on claude-haiku-5-5 (asked opus); Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: row('took', { asked: 'opus', from: SONNET, answered: 'claude-haiku-5-5' }) }],
    ['a switch begun over one that took, answered by from itself: main is back, said at info as asked back', { active: { model: 'opus', from: SONNET, was: OPUS }, pending: { model: 'haiku', from: SONNET } }, SONNET, { pending: { model: 'haiku', from: SONNET } }, true, [step(SONNET)], { text: `main is back on ${SONNET}: the switch to ${OPUS} ended.`, level: 'info', row: row('ended', { reason: 'asked-back', asked: 'opus', from: SONNET, given: SONNET }) }],
    ['no usage settles nothing', active, undefined, active, false, [step(null)], undefined],
    ['a fork that asked back Claude Code\'s own model over its follow stays on it when that model answers', { active: { model: SONNET, from: SONNET } }, SONNET, { active: { model: SONNET, from: SONNET } }, false, [row('step', { given: SONNET, sent: SONNET, answered: SONNET })], undefined],
    ['no switch, no row', undefined, OPUS, undefined, false, [], undefined],
    ['not taken, the forks that follow are kept', { ...active, forks: { f1: { model: 'opus', from: SONNET } } }, SONNET, { forks: { f1: { model: 'opus', from: SONNET } } }, true, [step(SONNET)], { text: `main stays on ${SONNET}: its request named opus and was answered by ${SONNET}; the switch ended.`, level: 'warning', row: row('ended', { reason: 'not-taken', asked: 'opus', from: SONNET, given: SONNET }) }],
  ])('%s', (_, held, answered, modelSwitch, changed, rows, line) => {
    const given = held?.active?.from ?? SONNET;
    expect(switchAnswered(held, given, answered)).toEqual({ modelSwitch, changed, rows, ...(line !== undefined ? { line } : {}) });
  });

  it("names the sub-agent whose own switch took", () => {
    expect(switchAnswered(active, SONNET, OPUS, 'agent:a1')).toEqual({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } }, changed: true, rows: [agentRow('step', { given: SONNET, sent: 'opus', answered: OPUS })], line: { text: `agent a1 continues on ${OPUS} (asked opus); Claude Code's header and /model still show ${SONNET}.`, level: 'info', row: agentRow('took', { asked: 'opus', from: SONNET, answered: OPUS }) } });
  });
});

describe("switchCompacts: main's call compacts at any size while a switch waits unarmed, whichever call asked for it", () => {
  it.each<[string, ModelSwitch | undefined, string | undefined]>([
    ['pending, not armed: compacts, named in the asking call\'s words', { pending: { model: 'opus', from: SONNET } }, 'model opus: you continue on it from the first request after this compaction.'],
    ['pending with no from', { pending: { model: 'opus' } }, 'model opus: you continue on it from the first request after this compaction.'],
    ['armed: the compaction it waits for is known, nothing forced', { pending: { model: 'opus', from: SONNET, armed: true } }, undefined],
    ['active alone: nothing forced', active, undefined],
    ['no switch: nothing forced', undefined, undefined],
  ])('%s', (_, held, line) => {
    expect(switchCompacts(held)).toEqual(line);
  });
});

describe("switchWakeLine: main's wake names the model its requests go out on", () => {
  it.each<[string, ModelSwitch | undefined, string | undefined]>([
    ['active and answered: the id that answered', { active: { model: 'sonnet', from: OPUS, took: true, answered: SONNET } }, `Your requests go out on ${SONNET}. Claude Code's header, /model and any of its text still naming ${OPUS} name the session's setting, not the model answering you.`],
    ['active, no answer yet: the asked name', { active: { model: 'sonnet', from: OPUS } }, `Your requests go out on sonnet. Claude Code's header, /model and any of its text still naming ${OPUS} name the session's setting, not the model answering you.`],
    ['pending and armed: from the next request, not yet confirmed', { pending: { model: 'sonnet', from: OPUS, armed: true } }, `Your requests go out on sonnet from your next request on, not yet confirmed by an answer. Claude Code's header, /model and any of its text still naming ${OPUS} name the session's setting, not the model answering you.`],
    ['pending and armed with no from', { pending: { model: 'sonnet', armed: true } }, "Your requests go out on sonnet from your next request on, not yet confirmed by an answer. Claude Code's header, /model and any of its text naming another model name the session's setting, not the model answering you."],
    ['pending, not armed: no line', { pending: { model: 'sonnet', from: OPUS } }, undefined],
    ['active, answered by from itself (a fallback): Claude Code\'s text is right, no line', { active: { model: 'sonnet', from: OPUS, took: true, answered: `${OPUS}-20261001` } }, undefined],
    ['a second switch armed while one is active: the armed one, which begins at the next request', { active: { model: 'sonnet', from: OPUS, took: true, answered: SONNET }, pending: { model: 'haiku', from: OPUS, armed: true } }, `Your requests go out on haiku from your next request on, not yet confirmed by an answer. Claude Code's header, /model and any of its text still naming ${OPUS} name the session's setting, not the model answering you.`],
    ['from asked back and armed while a switch is active: the switch ends at the next request, no line', { active: { model: 'sonnet', from: OPUS, took: true, answered: SONNET }, pending: { model: OPUS, from: OPUS, armed: true } }, undefined],
    ['forks alone, the switch ended: no line', { forks: { f1: { model: 'sonnet', from: OPUS } } }, undefined],
    ['no switch: no line', undefined, undefined],
  ])('%s', (_, held, line) => {
    expect(switchWakeLine(held)).toEqual(line);
  });
});

/** Claude Code's identity text as recorded live: its environment section (one line in a sub-agent's prompt, its own paragraph in main's) and the `model` attachment it injects after a compaction. */
const SAID = `You are powered by the model named Opus 5.5. The exact model ID is ${OPUS}.`, ENV_LINE = `Platform: darwin\n\n${SAID} Assistant knowledge cutoff is June 2026.\n\nToday's date is 2026-12-16.`, ENV_PARAGRAPHS = `<env>\nPlatform: darwin\n</env>\n${SAID}\n\nAssistant knowledge cutoff is June 2026.\n\n<claude_background_info>\nThe most recent frontier Claude model is Opus 5.5.\n</claude_background_info>`, ATTACHMENT = `${SAID} Assistant knowledge cutoff is June 2026.`;
const FABLE = 'claude-fable-5-2', CONFIRMED = `You are powered by the model with the exact model ID ${FABLE}.`, ASKED = (name: string) => `You are powered by the model named ${name}, as requested; its exact model ID is not confirmed yet.`;

describe("switchIdentity: Claude Code's own text names the model answering, not the session's setting", () => {
  it.each<[string, ModelSwitch | undefined, string, string | undefined, ModelSwitch | undefined, string | undefined]>([
    ['no switch: left as it is', undefined, ATTACHMENT, undefined, undefined, undefined],
    ['pending, not armed: left as it is', { pending: { model: 'fable', from: OPUS } }, ATTACHMENT, undefined, undefined, undefined],
    ['armed, not begun: the name main\'s next request goes out on, unconfirmed, the cutoff dropped', { pending: { model: 'fable', from: OPUS, armed: true } }, ATTACHMENT, undefined, undefined, ASKED('fable')],
    ['active and took: the id that answered, the cutoff dropped', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, ATTACHMENT, undefined, undefined, CONFIRMED],
    ['active, answered by from itself (a fallback): left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: `${OPUS}-20261001` } }, ATTACHMENT, undefined, undefined, undefined],
    ['active on an alias, no answer yet: the alias, unconfirmed', { active: { model: 'fable', from: OPUS } }, ATTACHMENT, undefined, undefined, ASKED('fable')],
    ['from asked back and armed over an active switch: left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE }, pending: { model: OPUS, from: OPUS, armed: true } }, ATTACHMENT, undefined, undefined, undefined],
    ['the environment line: only the two sentences change', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, ENV_LINE, undefined, undefined, `Platform: darwin\n\n${CONFIRMED}\n\nToday's date is 2026-12-16.`],
    ['the environment paragraphs: the cutoff paragraph goes, the rest verbatim', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, ENV_PARAGRAPHS, undefined, undefined, `<env>\nPlatform: darwin\n</env>\n${CONFIRMED}\n\n<claude_background_info>\nThe most recent frontier Claude model is Opus 5.5.\n</claude_background_info>`],
    ['a text without the identity sentence: left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, 'Assistant knowledge cutoff is June 2026.', undefined, undefined, undefined],
    ['a text naming a model other than from (an agent on its own model): left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, `You are powered by the model named Sonnet 5.5. The exact model ID is ${SONNET}.`, undefined, undefined, undefined],
    ['a fork following main\'s switch: the followed name, unconfirmed', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE }, forks: { f1: { model: 'fable', from: OPUS } } }, ATTACHMENT, 'f1', undefined, ASKED('fable')],
    ['an agent following nothing, main switched: left as it is', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, ATTACHMENT, 'a1', undefined, undefined],
    ['an agent\'s own switch that took: its answered id', undefined, ATTACHMENT, 'a1', { active: { model: 'fable', from: OPUS, took: true, answered: FABLE } }, CONFIRMED],
  ])('%s', (_, held, text, agentId, own, out) => {
    expect(switchIdentity(held, text, agentId, own)).toEqual(out);
  });
});

describe('switchRead: model-switch.json as kept', () => {
  it.each<[string, unknown, ReturnType<typeof switchRead>]>([
    ['a switch both pending and active', { pending: { model: 'haiku', from: SONNET }, active: { model: 'opus', from: SONNET, took: true } }, { modelSwitch: { pending: { model: 'haiku', from: SONNET }, active: { model: 'opus', from: SONNET, took: true } } }],
    ['an empty object is no switch', {}, {}],
    ['a pending one with no from', { pending: { model: 'opus' } }, { modelSwitch: { pending: { model: 'opus' } } }],
    ["an arm is kept: main's next request after a restart is still the first after that compaction", { pending: { model: 'opus', from: SONNET, armed: true } }, { modelSwitch: { pending: { model: 'opus', from: SONNET, armed: true } } }],
    ['an earlier file due at the next request waits for a compaction', { pending: { model: 'opus', at: 'request', from: SONNET } }, { modelSwitch: { pending: { model: 'opus', from: SONNET } } }],
    ['an earlier file waiting for a compaction still waits', { pending: { model: 'opus', at: 'compaction' } }, { modelSwitch: { pending: { model: 'opus' } } }],
    ['an unknown at holds no switch', { pending: { model: 'opus', at: 'later' } }, undefined],
    ['an arm that is not true holds no switch', { pending: { model: 'opus', armed: 'yes' } }, undefined],
    ['an active one with no from holds no switch', { active: { model: 'opus' } }, undefined],
    ['null holds no switch', null, undefined],
    ['an active one that took keeps the id that answered', { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } }, { modelSwitch: { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } } }],
    ['an answered that is no text holds no switch', { active: { model: 'opus', from: SONNET, took: true, answered: 7 } }, undefined],
    ['an active one begun over one that took keeps the model that was answering', { active: { model: 'fable', from: SONNET, was: OPUS } }, { modelSwitch: { active: { model: 'fable', from: SONNET, was: OPUS } } }],
    ['a was that is no text holds no switch', { active: { model: 'fable', from: SONNET, was: 7 } }, undefined],
    ['a blank was holds no switch', { active: { model: 'fable', from: SONNET, was: ' ' } }, undefined],
    ['the forks that follow, alone', { forks: { f1: { model: 'opus', from: SONNET } } }, { modelSwitch: { forks: { f1: { model: 'opus', from: SONNET } } } }],
    ['no fork follows in an empty forks', { forks: {} }, {}],
    ['a follow with no from holds no switch', { active: { model: 'opus', from: SONNET }, forks: { f1: { model: 'opus' } } }, undefined],
    ['forks that are a list hold no switch', { forks: [{ model: 'opus', from: SONNET }] }, undefined],
  ])('%s', (_, value, read) => {
    expect(switchRead(value)).toEqual(read);
  });
});

describe("switchUnrestored: main's request when the restore of main's kept switch did not settle in time", () => {
  it.each<[string, string, Parameters<typeof switchUnrestored>[2], ReturnType<typeof switchUnrestored>]>([
    ['settled, restored or failed: the request is switched as held', 'main', { timedOut: false, value: undefined }, undefined],
    ['past its bound: out as named, one warning', 'main', { timedOut: true }, { line: { text: `main's request goes out on ${SONNET}, unswitched: restoring what main kept did not finish within 2 s.`, level: 'warning', row: row('unrestored', { given: SONNET, why: 'timed-out', waitMs: 2_000 }) } }],
    ["a sub-agent's past its bound names it", 'agent:f1', { timedOut: true }, { line: { text: `agent f1's request goes out on ${SONNET}, unswitched: restoring what main and agent f1 kept did not finish within 2 s.`, level: 'warning', row: { ...row('unrestored', { given: SONNET, why: 'timed-out', waitMs: 2_000 }), party: 'agent:f1' } } }],
    ['aborted: out as named, nothing said', 'main', { timedOut: true, aborted: true }, {}],
  ])('%s', (_, party, waited, out) => {
    expect(switchUnrestored(party, SONNET, waited)).toEqual(out);
  });
});

describe("switchFollow: a fork of main's switched context follows its model", () => {
  const follow: SwitchFollow = { model: 'opus', from: SONNET };
  const forks = { f1: follow };
  it.each<[string, ModelSwitch | undefined, { fork: boolean; parentAgentId?: string; resume?: string }, SwitchFollow | undefined]>([
    ["main's fork while its switch is active follows it", { ...active, pending: { model: 'haiku', from: SONNET } }, { fork: true }, follow],
    ["main's fork while its switch only waits keeps its model", { pending: { model: 'opus', from: SONNET, armed: true } }, { fork: true }, undefined],
    ["main's fork with no switch keeps its model", undefined, { fork: true }, undefined],
    ['an agent that is no fork keeps its model', active, { fork: false }, undefined],
    ['a fork of a followed fork follows its parent, past the switch\'s end', { forks }, { fork: true, parentAgentId: 'f1' }, follow],
    ['a fork of a fork that does not follow keeps its model', { ...active, forks }, { fork: true, parentAgentId: 'f9' }, undefined],
    ['a resumed fork starts no follow: one it had is still in forks', { ...active, forks }, { fork: true, resume: 'f2' }, undefined],
  ])('%s', (_, held, spawn, out) => {
    expect(switchFollow(held, spawn)).toEqual(out);
  });

  it.each<[string, ModelSwitch | undefined, string | undefined, ModelSwitch]>([
    ["main's fork is kept in the switch's forks", active, undefined, { ...active, forks: { f2: follow } }],
    ["a fork's fork joins the forks already kept", { forks }, 'f1', { forks: { f1: follow, f2: follow } }],
  ])('switchFollowed: %s', (_, held, parent, modelSwitch) => {
    expect(switchFollowed(held, 'f2', follow, parent)).toEqual({ modelSwitch, changed: true, rows: [{ event: 'model-switch', party: 'agent:f2', phase: 'follow', asked: 'opus', from: SONNET, parent: parent ?? 'main' }] });
  });

  it.each<[string, SwitchFollow | undefined, string, string]>([
    ['a followed fork named from is given the switched model', follow, SONNET, 'opus'],
    ['a followed fork named another model keeps it', follow, 'claude-haiku-5-5', 'claude-haiku-5-5'],
    ['an agent that follows nothing keeps its model', undefined, SONNET, SONNET],
  ])('%s', (_, f, given, model) => {
    expect(switchForkModel(f, given)).toBe(model);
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

describe("the turn.step hook gives main's requests the asked model", () => {
  const FORWARD = 'mcp__handoff-compaction__handoff_compaction';
  const A1 = 'a1b2c3d4e5';
  /** The one trial request the switch makes, as `$.model.complete` received it. */
  const TRIAL = { model: 'opus', prompt: 'Reply with the single word OK.', maxTokens: 4, timeoutMs: 30_000 };
  /** A plugin started with the session, or (`started` false) reloaded within it, so main's next request is the first hook it sees. */
  async function begin(script: Script = {}, started = true): Promise<Fake> {
    const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', HANDOFF_COMPACTION_MAIN_CEILING: '120000', HANDOFF_COMPACTION_MAIN_NUDGE_START: '30000', HANDOFF_COMPACTION_MAIN_NUDGE_EVERY: '10000' };
    const f = fakeEngine({ window: 1_000_000, ...script, env: { ...env, ...script.env } });
    fakes.push(f);
    if (started) await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
    return f;
  }
  /** One request of main's, or of agent `agentId`, named `given` by Claude Code, read at `tokens` and answered by `answered`: what the hook handed beneath it joins `sent`. */
  const step = (f: Fake, sent: string[], given: string, answered: string, agentId?: string, tokens = 20_000) =>
    f.dispatch('turn.step', { turnId: 't1', index: 0, model: given, messageCount: 4, ...(agentId ? { agentId } : {}) }, async (x: { model: string }) => (sent.push(x.model), { turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', usage: { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: answered } }));
  /** Main's handoff_compaction call asking for opus: the lines of its result about the model. */
  const askOpus = async (f: Fake): Promise<string[]> => String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-m', objective: 'Ship it.', next: 'Run the gate.', model: 'opus' }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => line.startsWith('model opus:'));

  /** A /compact typed in main: Claude Code's own summary, answered by `answer`. */
  const typedCompact = (f: Fake, answer: unknown) => f.dispatch('session.compact', { trigger: 'manual', messages: transcript() }, async () => answer);
  /** An ask past main's ceiling whose wake and mechanical wake both throw: Claude Code's own summary, answered by `answer`. */
  const failedCompact = async (f: Fake, sent: string[], answer: unknown) => {
    await step(f, sent, SONNET, SONNET, undefined, 125_000);
    await f.dispatch('session.compact', { trigger: 'auto', messages: [{ role: 'user', get text(): string { throw new Error('unreadable message'); }, toolUses: [] }] }, async () => answer);
  };
  const switchRows = async (f: Fake) => (await level(f, 'debug')).filter((r) => r.event === 'model-switch').map((r) => r.detail as Record<string, unknown>);
  const spawnAgent = (f: Fake, agentId: string, fork: boolean, parentAgentId?: string) => f.dispatch('agent.spawn', { tool_use_id: `tu-${agentId}`, prompt: 'Brief', description: 'one', subagentType: fork ? 'fork' : 'general-purpose', provider: { kind: 'local' }, parentModel: SONNET, background: false, fork, ...(parentAgentId !== undefined ? { parentAgentId } : {}) }, async () => ({ model: SONNET, agentId }));

  it.each<[string, string, string]>([
    ['a /model pick ends the switch, even of the model it started from', 'Set model to \u001b[1mFable 5.2\u001b[22m and saved as your default for new sessions', SONNET],
    ['a /model the user cancelled changes nothing', 'Kept model as Fable 5.2', 'opus'],
  ])('%s', async (_name, stdout, next) => {
    const sent: string[] = [], f = await begin({ complete: async () => ANSWERED });
    await askOpus(f); await typedCompact(f, { messages: transcript() });
    await step(f, sent, SONNET, OPUS);
    await f.dispatch('session.append', { door: 'command', origin: { kind: 'composer' }, uuid: 'u-model', message: { type: 'user', role: 'user', content: [{ type: 'text', text: `<local-command-stdout>${stdout}</local-command-stdout>` }] } }, async (e: unknown) => e);
    await step(f, sent, SONNET, SONNET);
    expect(sent).toEqual(['opus', next]);
  });

  it("waits for main's next compaction known before its request, gives a sub-agent its own, keeps the switch across a plugin reload, restored before main's first request, and ends it when Claude Code names another", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const f = await begin({ files, complete: async () => ANSWERED });
    await step(f, sent, SONNET, SONNET);
    expect(await askOpus(f)).toEqual([`model opus: you continue on it from the first request after this compaction.`]);
    expect(f.completeCalls).toEqual([TRIAL]);
    await step(f, sent, SONNET, SONNET); // before the compaction the call makes, main stays on the model its cache holds
    expect(await typedCompact(f, { messages: transcript() })).toEqual({ messages: transcript() });
    await spawnAgent(f, A1, false);
    await step(f, sent, SONNET, OPUS);
    await step(f, sent, SONNET, SONNET, A1);
    expect(sent).toEqual([SONNET, SONNET, 'opus', SONNET]);
    expect(f.texts()).toEqual(["/compact ran Claude Code's own summary; main's stored frontier was dropped.", `main continues on ${OPUS} (asked opus); Claude Code's header and /model still show ${SONNET}.`]);
    expect(JSON.parse(files[join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'state.json')]!.content).modelSwitch).toEqual({ active: { model: 'opus', from: SONNET, took: true, answered: OPUS } });
    const after = await begin({ files, home: f.home }, false), again: string[] = [];
    await step(after, again, SONNET, OPUS); // waits for the kept switch's restore: never the header's model in between
    await step(after, again, SONNET, OPUS);
    await step(after, again, 'claude-haiku-5-5', 'claude-haiku-5-5');
    await step(after, again, 'claude-haiku-5-5', 'claude-haiku-5-5');
    expect(again).toEqual(['opus', 'opus', 'claude-haiku-5-5', 'claude-haiku-5-5']);
    expect(after.texts()).toEqual(['the switch to opus ended: Claude Code now gives main claude-haiku-5-5.']);
  });

  it("records the model answering main when a switch begins over one that took, and says main is back, not that it stays, when Claude Code's own model answers the new one", async () => {
    const sent: string[] = [], files: NonNullable<Script['files']> = {};
    const f = await begin({ files, complete: async () => ANSWERED });
    await askOpus(f); await typedCompact(f, { messages: transcript() });
    await step(f, sent, SONNET, OPUS);
    const fable = String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-f', objective: 'Ship it.', next: 'Run the gate.', model: 'fable' }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => line.startsWith('model fable:'));
    expect(fable).toEqual(['model fable: you continue on it from the first request after this compaction.']);
    await typedCompact(f, { messages: transcript() });
    await step(f, sent, SONNET, SONNET);
    expect(sent).toEqual(['opus', 'fable']);
    expect(f.texts().slice(-1)).toEqual([`main is back on ${SONNET}: the switch to ${OPUS} ended.`]);
    expect((await switchRows(f)).filter((d) => d.phase === 'ended' || d.phase === 'begin').slice(1).map(({ ts: _ts, version: _v, event: _e, party: _p, where: _w, ...d }) => d)).toEqual([{ phase: 'begin', asked: 'fable', from: SONNET, was: OPUS }, { phase: 'ended', reason: 'asked-back', asked: 'fable', from: SONNET, given: SONNET }]);
  });

  it.each<[string, string, (f: Fake, sent: string[]) => Promise<unknown>, number, Record<string, unknown>]>([
    ['a /compact whose summary stands', 'opus', (f) => typedCompact(f, { messages: transcript() }), 20_000, { phase: 'armed', asked: 'opus', where: 'compactAsk' }],
    ['a /compact whose summary was skipped', SONNET, (f) => typedCompact(f, { skip: 'cancelled' }), 20_000, { phase: 'passed', asked: 'opus', why: 'skipped', where: 'compactAsk' }],
    ["Claude Code's summary after both wakes failed, standing", 'opus', (f, sent) => failedCompact(f, sent, { messages: transcript() }), 20_000, { phase: 'armed', asked: 'opus', where: 'compactFailed' }],
    ["Claude Code's summary after both wakes failed, skipped", SONNET, (f, sent) => failedCompact(f, sent, { skip: 'cancelled' }), 125_000, { phase: 'passed', asked: 'opus', why: 'skipped', where: 'compactFailed' }],
    ['a fall seen only at the request after it', SONNET, async (f, sent) => (await step(f, sent, SONNET, SONNET, undefined, 90_000), step(f, sent, SONNET, SONNET, undefined, 20_000)), 20_000, { phase: 'passed', asked: 'opus', why: 'seen-late', where: 'readStep' }],
  ])("a waiting switch at %s: main's next request goes out on %s", async (_, model, compaction, reading, logged) => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    await step(f, sent, SONNET, SONNET);
    await askOpus(f);
    await compaction(f, sent);
    sent.length = 0;
    await step(f, sent, SONNET, model === 'opus' ? OPUS : SONNET, undefined, reading);
    expect(sent).toEqual([model]);
    expect((await switchRows(f)).filter((d) => d.phase === logged.phase).map(({ ts: _ts, version: _v, event: _e, party: _p, ...d }) => d)).toEqual([logged]);
  });

  it.each<[string, Script['stateGet'], string[], string, string, string, Record<string, unknown>]>([
    ['fails to read its facts goes out on the switch its files still restored, as every later one does, the failure said once', (ref) => (ref.key === 'prompts' ? Promise.reject(new Error('state store gone')) : undefined), ['opus', 'opus'], 'errors', 'facts-read-failed', 'reading the facts recorded for main failed: state store gone; its wake carries what this process records', { party: 'main', error: 'state store gone' }],
  ])("main's first request after a reload whose restore %s", async (_, stateGet, models, file, event, msg, detail) => {
    const files: NonNullable<Script['files']> = {}, after = await begin({ files, stateGet }, false), sent: string[] = [];
    files[join(after.home, '.local/state/handoff-compaction', basename(after.home), 'session-1', 'state.json')] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true } } }) };
    for (const model of models) await step(after, sent, SONNET, model === 'opus' ? OPUS : SONNET);
    expect(sent).toEqual(models);
    expect((await level(after, file)).filter((r) => r.event === event).map((r) => [r.msg, r.detail])).toEqual([[msg, detail]]);
  }, 10_000);

  it("spends a kept arm once main's first request after a reload went out unswitched past the restore's bound: the request after the restore lands stays on Claude Code's model", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const after = await begin({ files, stateGet: (ref) => (ref.key === 'prompts' ? new Promise((resolve) => setTimeout(resolve, 2_500)) : undefined) }, false);
    const kept = join(after.home, '.local/state/handoff-compaction', basename(after.home), 'session-1', 'state.json');
    files[kept] = { content: JSON.stringify({ modelSwitch: { pending: { model: 'opus', from: SONNET, armed: true } } }) };
    await step(after, sent, SONNET, SONNET);
    for (let i = 0; i < 100 && files[kept]!.content.includes('armed'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    await step(after, sent, SONNET, SONNET);
    expect(sent).toEqual([SONNET, SONNET]);
    expect(JSON.parse(files[kept]!.content).modelSwitch, kept).toEqual({ pending: { model: 'opus', from: SONNET } });
  }, 10_000);

  /** The restore of what main kept, as a reloaded plugin reads it back: main's `$.state` prompts take `ms`; a sub-agent's own restore is not slowed. */
  const slowRestore = (ms: number): Script['stateGet'] => (ref) => (ref.key === 'prompts' && ref.id?.endsWith('/main') === true ? new Promise((resolve) => setTimeout(resolve, ms)) : undefined);
  const keptAt = (f: Fake) => join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'state.json');

  it("keeps main on Claude Code's model once its first request after a reload went out unswitched past the restore's bound: an active switch waits again for main's next compaction, said once", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const after = await begin({ files, stateGet: slowRestore(2_500), complete: async () => ANSWERED }, false), kept = keptAt(after);
    files[kept] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true } } }) };
    await step(after, sent, SONNET, SONNET);
    for (let i = 0; i < 100 && files[kept]!.content.includes('active'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    await step(after, sent, SONNET, SONNET);
    expect(JSON.parse(files[kept]!.content).modelSwitch, kept).toEqual({ pending: { model: 'opus', from: SONNET } });
    expect((await level(after, 'warnings')).filter((r) => r.event === 'model-switch').map((r) => r.msg)).toEqual([
      `main's request goes out on ${SONNET}, unswitched: restoring what main kept did not finish within 2 s.`,
      `the switch to opus waits for main's next compaction: a request went out on ${SONNET} while restoring what main kept ran past 2 s.`,
    ]);
    await typedCompact(after, { messages: transcript() });
    await step(after, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, SONNET, 'opus']);
  }, 10_000);

  it("waits for a restore still running past its bound once: later requests, main's and a fork's, go out as named at once, said by the first alone, and the fork's follow ends once it lands", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const after = await begin({ files, stateGet: slowRestore(4_000) }, false), kept = keptAt(after);
    files[kept] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true }, forks: { f1: { model: 'opus', from: SONNET }, f2: { model: 'opus', from: SONNET } } } }) };
    const until = async (n: number, ms: number): Promise<number> => { const t0 = Date.now(); while (sent.length < n && Date.now() - t0 < ms) await new Promise((resolve) => setTimeout(resolve, 10)); return sent.length; };
    const first = step(after, sent, SONNET, SONNET); // its hook awaits main's restore after the request too, so the next ones start while it runs
    expect(await until(1, 3_000)).toBe(1);
    const second = step(after, sent, SONNET, SONNET, 'f1');
    expect(await until(2, 1_000)).toBe(2);
    const third = step(after, sent, SONNET, SONNET);
    expect(await until(3, 1_000)).toBe(3);
    await Promise.all([first, second, third]);
    for (let i = 0; i < 100 && files[kept]!.content.includes('active'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    await step(after, sent, SONNET, OPUS, 'f2');
    expect(sent).toEqual([SONNET, SONNET, SONNET, 'opus']);
    expect(JSON.parse(files[kept]!.content).modelSwitch, kept).toEqual({ pending: { model: 'opus', from: SONNET }, forks: { f2: { model: 'opus', from: SONNET } } });
    expect((await level(after, 'warnings')).filter((r) => r.event === 'model-switch').map((r) => r.msg)).toEqual([
      `main's request goes out on ${SONNET}, unswitched: restoring what main kept did not finish within 2 s.`,
      `the switch to opus waits for main's next compaction: a request went out on ${SONNET} while restoring what main kept ran past 2 s.`,
    ]);
    expect((await switchRows(after)).filter((d) => d.phase === 'unfollow').map(({ ts: _ts, version: _v, ...d }) => d)).toEqual([{ event: 'model-switch', party: 'agent:f1', phase: 'unfollow', asked: 'opus', from: SONNET, why: 'unrestored', where: 'turn.step' }]);
  }, 15_000);

  it("arms nothing at the plugin's own install whose hook was aborted before it handed the wake back: main's next request stays on Claude Code's model", async () => {
    const sent: string[] = [], stop = new AbortController(), written: string[] = [];
    let installing = false; // state.json is written at every hook: the abort lands at the install's own write of it
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' }, writeError: (path) => void (installing && !stop.signal.aborted && (written.push(path), path.includes('/state.json') && stop.abort())) });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-m', objective: 'Ship it.', next: 'Run the gate.', remaining: { add: ['Tag it.'] }, model: 'opus' }, async () => ({ result: 'not ours' })); // a list item, so the install writes state.json (its rounds), where the abort lands
    installing = true;
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }), stop.signal);
    await step(f, sent, SONNET, SONNET);
    expect([stop.signal.aborted, written.map((path) => path.replace(/\/state\.json\.tmp-.*$/, '/state.json.tmp-'))], written.join('\n')).toEqual([true, [join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'state.json.tmp-')]]);
    expect(sent).toEqual([SONNET, SONNET]);
    expect((await switchRows(f)).filter((d) => d.phase === 'armed' || d.phase === 'passed').map(({ ts: _ts, version: _v, event: _e, party: _p, ...d }) => d)).toEqual([{ phase: 'passed', asked: 'opus', why: 'aborted', where: 'compactAsk' }]);
  });

  it("gives a fork of main spawned while its switch is active the switched model for its whole life, and its forks too; a fork spawned while the switch waits, and any other agent, keep theirs", async () => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    await askOpus(f);
    await spawnAgent(f, 'p1', true); // the switch only waits: its context is cached on Claude Code's model
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    await step(f, sent, SONNET, OPUS);
    await spawnAgent(f, 'f1', true);
    await spawnAgent(f, A1, false);
    await step(f, sent, SONNET, SONNET, 'f1'); // a fork's answer by from never ends main's switch
    await spawnAgent(f, 'f2', true, 'f1');
    await step(f, sent, SONNET, OPUS, 'f2');
    await step(f, sent, SONNET, SONNET, A1);
    await step(f, sent, SONNET, SONNET, 'p1');
    await step(f, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, 'opus', 'opus', 'opus', SONNET, SONNET, 'opus']);
    expect((await switchRows(f)).filter((d) => d.phase === 'follow' || d.phase === 'ended').map(({ ts: _ts, version: _v, ...d }) => d)).toEqual([
      { event: 'model-switch', party: 'agent:f1', phase: 'follow', asked: 'opus', from: SONNET, parent: 'main', where: 'agent.spawn' },
      { event: 'model-switch', party: 'agent:f2', phase: 'follow', asked: 'opus', from: SONNET, parent: 'f1', where: 'agent.spawn' },
    ]);
  });

  it.each<[string, boolean]>([
    ['a plugin reload while it still runs', false],
    ['a restart, then a resume of the fork', true],
  ])("keeps a followed fork on the switched model across %s, read from main's kept switch once main's restore settled", async (_, restart) => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const f = await begin({ files, complete: async () => ANSWERED });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    await askOpus(f);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    await step(f, sent, SONNET, OPUS);
    await spawnAgent(f, 'f1', true);
    await step(f, sent, SONNET, OPUS, 'f1');
    for (let i = 0; i < 100 && !files[keptAt(f)]?.content.includes('f1'); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    const after = await begin({ files, home: f.home }, false), again: string[] = [];
    if (restart) {
      await after.dispatch('session.start', { reason: 'resume' }, async () => ({}));
      await after.dispatch('agent.spawn', { tool_use_id: 'tu-r', prompt: 'Go on', description: 'one', subagentType: 'fork', provider: { kind: 'local' }, parentModel: SONNET, background: false, fork: true, resume: { agentId: 'f1' } }, async () => ({ model: SONNET, agentId: 'f1' }));
    }
    await step(after, again, SONNET, OPUS, 'f1');
    expect([sent, again]).toEqual([[SONNET, 'opus', 'opus'], ['opus']]);
  });

  const FOLLOWED: ModelSwitch = { active: { model: 'opus', from: SONNET, took: true, answered: OPUS }, forks: { f1: { model: 'opus', from: SONNET } } };
  it.each<[string, Script['stateGet'], boolean, string[], ModelSwitch]>([
    ['not begun', undefined, false, ['opus', 'opus'], FOLLOWED],
    ["still running at the fork's first request", slowRestore(300), false, ['opus', 'opus'], FOLLOWED],
    ["past its bound, main's own request gone out unswitched: the fork follows nothing", slowRestore(4_000), true, [SONNET, SONNET, SONNET], { pending: { model: 'opus', from: SONNET } }],
  ])("takes the follow of a fork spawned after a plugin reload as the restore of main's kept switch lands, that restore %s", async (_, stateGet, mainFirst, expected, keptAfter) => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [], pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const after = await begin({ files, ...(stateGet !== undefined ? { stateGet } : {}) }, false), kept = keptAt(after);
    files[kept] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true } } }) };
    const first = mainFirst ? step(after, sent, SONNET, SONNET) : undefined; // past the bound it goes out as named, its hook still awaiting main's restore
    for (let i = 0; mainFirst && i < 300 && sent.length < 1; i++) await pause(10);
    await spawnAgent(after, 'f1', true); // a spawn can be the first hook after a reload: main's kept switch is not restored yet
    await first;
    for (let i = 0; mainFirst && i < 100 && files[kept]!.content.includes('active'); i++) await pause(50);
    await step(after, sent, SONNET, mainFirst ? SONNET : OPUS, 'f1');
    await step(after, sent, SONNET, mainFirst ? SONNET : OPUS);
    for (let i = 0; !mainFirst && i < 100 && !files[kept]!.content.includes('f1'); i++) await pause(20);
    expect([sent, JSON.parse(files[kept]!.content).modelSwitch], kept).toEqual([expected, keptAfter]);
  }, 15_000);

  it.each<[string, () => Promise<unknown>, string, string]>([
    ['an API error', async () => NOT_FOUND, 'model_not_found, status 404', 'api-error'],
    ['a refusal', async () => { throw new Error(REFUSED('opus')); }, 'model "opus" is not in this organization\'s allowlist', 'rejected'],
    ['no answer within its limit', async () => TIMED_OUT, 'no answer within 30 s', 'aborted'],
  ])("a name whose trial got %s switches nothing: main's next request goes out as Claude Code named it", async (_, answer, why, outcome) => {
    const sent: string[] = [];
    const f: Fake = await begin({ complete: async () => (f.advance(190), answer()) });
    await step(f, sent, SONNET, SONNET);
    expect(await askOpus(f)).toEqual([`model opus: not taken (${why}); you stay on ${SONNET}.`]);
    await step(f, sent, SONNET, SONNET);
    expect([sent, f.completeCalls, f.texts()]).toEqual([[SONNET, SONNET], [TRIAL], [`main stays on ${SONNET}: a trial request naming opus was not answered (${why}).`]]);
    expect((await rows(f)).filter((r) => r.event === 'model-switch').map(({ ts: _ts, version: _v, ...r }) => r)).toEqual([{ ...row('tried', { asked: 'opus', outcome, why, ms: 190 }), where: 'applyForward' }]);
  });

  it("gives main the asked model from its first request after the plugin's own install when the call compacts, and not before", async () => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    expect(await askOpus(f)).toEqual(['model opus: you continue on it from the first request after this compaction.']);
    await step(f, sent, SONNET, SONNET, undefined, 66_000);
    const said = `You are powered by the model named Sonnet 5.5. The exact model ID is ${SONNET}.`, cutoff = ' Assistant knowledge cutoff is June 2026.', identity = async (agentId?: string) => [(await f.dispatch('prompt.section', { name: 'env_info_simple', text: `Platform: darwin\n\n${said}${cutoff}` }, async (e: { text: string }) => ({ text: e.text }))).text, (await f.dispatch('prompt.attachment', { type: 'model', text: `${said}${cutoff}`, origin: { kind: 'engine' }, ...(agentId ? { agentId } : {}) }, async (e: { text: string }) => ({ text: e.text }))).text];
    expect(await identity()).toEqual([`Platform: darwin\n\n${said}${cutoff}`, `${said}${cutoff}`]);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    expect(f.invalidated).toContain('prompt.section'); expect(await identity()).toEqual(['Platform: darwin\n\nYou are powered by the model named opus, as requested; its exact model ID is not confirmed yet.', 'You are powered by the model named opus, as requested; its exact model ID is not confirmed yet.']);
    await step(f, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, SONNET, 'opus']);
    expect(await identity()).toEqual([`Platform: darwin\n\nYou are powered by the model with the exact model ID ${OPUS}.`, `You are powered by the model with the exact model ID ${OPUS}.`]);
    expect((await identity('a9'))[1]).toEqual(`${said}${cutoff}`);
    const phases = (await level(f, 'debug')).filter((r) => r.event === 'model-switch').map((r) => r.detail as Record<string, unknown>).map((d) => `${String(d.phase)}@${String(d.where)}`);
    expect(phases).toEqual(['tried@applyForward', 'pending@applyForward', 'armed@compactAsk', 'begin@turn.step', 'step@turn.step', 'took@turn.step']);
  });

  /** Main's call with `args` and `id`: its result's door line, cut to whether it compacts, then its model and cache_1h lines. */
  const callLines = async (f: Fake, id: string, args: Record<string, unknown>): Promise<string[]> => String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, ...args }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => /^(Frontier (stored|updated)|Nothing compacts|cache_1h |model )/.test(line)).map((line) => line.replace(/^(Frontier (?:stored|updated)).*$/, '$1'));
  const FULL = { objective: 'Ship it.', orders: { add: ['No push.'] }, done: { add: ['Parser fixed.'] }, next: 'Run the gate.' };

  it("compacts at the call after one held for its missing objective that asked for the model, below every notice point, and begins the switch at main's next request", async () => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED, env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    await step(f, sent, SONNET, SONNET); // 20k, below main's first notice point at 30k
    expect(await callLines(f, 'tu-1', { next: 'Run the gate.', model: 'opus' })).toEqual(['Frontier stored', 'model opus: you continue on it from the first request after this compaction.']);
    expect(await callLines(f, 'tu-2', FULL)).toEqual(['Frontier stored', 'model opus: you continue on it from the first request after this compaction.']);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-2') }, async () => ({ skip: 'native ran' }));
    await step(f, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, 'opus']);
    expect((await rows(f)).filter((r) => r.event === 'stored').map((r) => [r.compacts, r.forced ?? false])).toEqual([[true, true], [true, true]]);
    expect((await switchRows(f)).map((d) => `${String(d.phase)}@${String(d.where)}`)).toEqual(['tried@applyForward', 'pending@applyForward', 'armed@compactAsk', 'begin@turn.step', 'step@turn.step', 'took@turn.step']);
  });

  it("compacts at the call after one held for its missing objective that asked for a cache length, and sets it at that compaction", async () => {
    const f = await begin();
    await step(f, [], SONNET, SONNET);
    expect(await callLines(f, 'tu-1', { next: 'Run the gate.', cache_1h: true })).toEqual(['Frontier stored', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on."]);
    expect(await callLines(f, 'tu-2', FULL)).toEqual(['Frontier stored', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on."]);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-2') }, async () => ({ skip: 'native ran' }));
    expect(f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL).toBe('1h');
  });

  /** Main's handoff_compaction call sending cache_1h true at 64k, then the compaction it feeds: its result's cache_1h lines, the variable before and after the compaction. */
  const cacheOneHour = async (f: Fake): Promise<{ result: string[]; before: string | undefined; after: string | undefined }> => {
    await step(f, [], SONNET, SONNET, undefined, 64_000);
    const result = String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-m', objective: 'Ship it.', next: 'Run the gate.', cache_1h: true }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => line.startsWith('cache_1h'));
    await step(f, [], SONNET, SONNET, undefined, 66_000);
    const before = f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL;
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    return { result, before, after: f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL };
  };

  it("sets main's prompt cache to 1 hour once the compaction its call feeds is handed back, not before, and says it in an info row", async () => {
    const f = await begin({ env: { HANDOFF_COMPACTION_DEBUG: '1' } });
    expect(await cacheOneHour(f)).toEqual({ result: ["cache_1h true: main's prompt cache lasts 1 hour from this compaction on."], before: undefined, after: '1h' });
    expect((await level(f, 'info')).filter((r) => r.event === 'cache-ttl').map((r) => [r.msg, r.where])).toEqual([["main's prompt cache now lasts 1 hour (CLAUDE_CODE_PROMPT_CACHE_TTL=1h), from this compaction on.", 'hooks/handoff-compaction.ts#compactAsk']]);
  });

  it('compacts below its notice point for a call that changes the cache length or the model, and not for one asking the length already set', async () => {
    const f = await begin({ complete: async () => ANSWERED });
    /** Main's call with `args`: its result's door line, cut to whether it compacts, then its model and cache_1h lines. */
    const call = async (id: string, args: Record<string, unknown>): Promise<string[]> => String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, objective: 'Ship it.', next: 'Run the gate.', ...args }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => /^(Frontier (stored|updated)|cache_1h |model )/.test(line)).map((line) => line.replace(/^(Frontier (?:stored|updated)).*$/, '$1'));
    await step(f, [], SONNET, SONNET); // 20k, below main's first notice point at 30k
    expect(await call('tu-1', {})).toEqual(['Frontier updated']);
    expect(await call('tu-2', { cache_1h: true })).toEqual(['Frontier stored', "cache_1h true: main's prompt cache lasts 1 hour from this compaction on."]);
    await f.dispatch('session.compact', { trigger: 'plugin', messages: transcript('tu-2') }, async () => ({ skip: 'native ran' })); // main's turn end installs it
    expect(f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL).toBe('1h');
    await step(f, [], SONNET, SONNET);
    expect(await call('tu-3', { cache_1h: true })).toEqual(['Frontier updated', "cache_1h true: main's prompt cache already lasts 1 hour; nothing changes."]);
    expect(await call('tu-4', { model: 'opus' })).toEqual(['Frontier stored', 'model opus: you continue on it from the first request after this compaction.']);
    expect(await call('tu-5', { model: 7 })).toEqual(['Frontier stored', 'model must be a model name; got number: ignored.', 'model opus: you continue on it from the first request after this compaction.']); // refused while opus still waits: the refusal, then the waiting switch's line
    expect((await rows(f)).filter((r) => r.event === 'stored').map((r) => [r.compacts, r.forced ?? false])).toEqual([[false, false], [true, true], [false, false], [true, true], [true, true]]);
  });

  it('leaves the variable unset and claims no hour when FORCE_PROMPT_CACHING_5M=1 keeps the cache at 5 minutes', async () => {
    const f = await begin({ env: { FORCE_PROMPT_CACHING_5M: '1' } });
    expect(await cacheOneHour(f)).toEqual({ result: ["cache_1h true: FORCE_PROMPT_CACHING_5M=1 keeps main's prompt cache at 5 minutes, so this call changes nothing."], before: undefined, after: undefined });
  });

  it.each([
    ['refuses it', () => 'not allowed', 'not allowed'],
    ['throws', () => new Error('env is read-only'), 'env is read-only'],
  ])("says one error line and claims no length when Claude Code %s, and the compaction still stands", async (_name, envSet, why) => {
    const f = await begin({ envSet });
    expect(await cacheOneHour(f)).toEqual({ result: ["cache_1h true: main's prompt cache lasts 1 hour from this compaction on."], before: undefined, after: undefined });
    expect(f.texts().filter((t) => t.includes('prompt cache'))).toEqual([`setting main's prompt cache to 1 hour failed (${why}); its cache length may be unchanged.`]);
  });

  /** Agent `agentId`'s handoff_compaction call with `args`: its result's door line, cut to whether it compacts, then its model and cache_1h lines. */
  const agentLines = async (f: Fake, agentId: string, id: string, args: Record<string, unknown>): Promise<string[]> => String((await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, agentId, objective: 'Ship it.', next: 'Run the gate.', ...args }, async () => ({ result: 'not ours' }))).result).split('\n').filter((line) => /^(Frontier (stored|updated)|Nothing compacts|Nothing stored|cache_1h|model )/.test(line)).map((line) => line.replace(/^(Frontier (?:stored|updated)).*$/, '$1'));
  /** Agent `agentId`'s compaction asked by Claude Code, the call `id` its stored frontier. */
  const agentCompact = (f: Fake, agentId: string, id: string) => f.dispatch('session.compact', { trigger: 'auto', agentId, messages: transcript(id) }, async () => ({ skip: 'native ran' }));
  const A2 = 'b2c3d4e5f6';
  const agentKept = (f: Fake, agentId: string) => join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'agents', agentId, 'state.json');

  it("switches a sub-agent's own requests from its next request after its call, leaves main and a sibling on theirs, keeps it across a plugin reload, and ends it when Claude Code names that agent another", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const f = await begin({ files, complete: async () => ANSWERED });
    await spawnAgent(f, A1, false); await spawnAgent(f, A2, false);
    await step(f, sent, SONNET, SONNET, A1);
    expect(await agentLines(f, A1, 'tu-a', { model: 'opus' })).toEqual(['Frontier stored', 'model opus: you continue on it from your next request.']);
    expect(f.completeCalls).toEqual([TRIAL]);
    await step(f, sent, SONNET, OPUS, A1); // its very next request, no compaction between
    await agentCompact(f, A1, 'tu-a');
    await step(f, sent, SONNET, OPUS, A1);
    await step(f, sent, SONNET, SONNET);
    await step(f, sent, SONNET, SONNET, A2);
    expect(sent).toEqual([SONNET, 'opus', 'opus', SONNET, SONNET]);
    expect(f.texts()).toEqual([`agent ${A1} continues on ${OPUS} (asked opus); Claude Code's header and /model still show ${SONNET}.`]);
    expect(JSON.parse(files[agentKept(f, A1)]!.content).modelSwitch).toEqual({ active: { model: 'opus', from: SONNET, took: true, answered: OPUS } });
    const after = await begin({ files, home: f.home }, false), again: string[] = [];
    await step(after, again, SONNET, OPUS, A1);
    await step(after, again, SONNET, SONNET);
    await step(after, again, 'claude-haiku-5-5', 'claude-haiku-5-5', A1);
    await step(after, again, SONNET, SONNET, A1);
    expect(again).toEqual(['opus', SONNET, 'claude-haiku-5-5', SONNET]);
    expect(after.texts()).toEqual([`the switch to opus ended: Claude Code now gives agent ${A1} claude-haiku-5-5.`]);
  });

  it("answers a sub-agent naming the model it is on: already on it, no trial, nothing compacts for it", async () => {
    const f = await begin({ complete: async () => ANSWERED });
    await spawnAgent(f, A1, false);
    await step(f, [], SONNET, SONNET, A1);
    expect(await agentLines(f, A1, 'tu-a', { model: SONNET })).toEqual(['Frontier updated', `model ${SONNET}: you are already on it; nothing changes.`]);
    expect(f.completeCalls).toEqual([]);
  });

  it("gives a fork of main that set its own switch its own model, not main's it followed", async () => {
    const sent: string[] = [];
    const f = await begin({ complete: async () => ANSWERED });
    await step(f, sent, SONNET, SONNET, undefined, 64_000);
    await askOpus(f);
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-m') }, async () => ({ skip: 'native ran' }));
    await step(f, sent, SONNET, OPUS);
    await spawnAgent(f, 'f1', true);
    await step(f, sent, SONNET, OPUS, 'f1');
    expect(await agentLines(f, 'f1', 'tu-o', { model: 'opus' })).toEqual(['Frontier updated', 'model opus: you are already on it; nothing changes.']); // the model its follow puts it on: no trial
    expect(f.completeCalls).toEqual([TRIAL]);
    expect(await agentLines(f, 'f1', 'tu-f', { model: 'fable' })).toEqual(['Frontier stored', 'model fable: you continue on it from your next request.']);
    await step(f, sent, SONNET, 'fable-1', 'f1');
    await agentCompact(f, 'f1', 'tu-f');
    await step(f, sent, SONNET, 'fable-1', 'f1');
    await step(f, sent, SONNET, OPUS);
    expect(sent).toEqual([SONNET, 'opus', 'opus', 'fable', 'fable', 'opus']);
  });

  it('withholds handoff_compaction from a sub-agent once its own switch put it on an ignored model, and declines its next call', async () => {
    const f = await begin({ complete: async () => ANSWERED });
    await spawnAgent(f, A1, false);
    await step(f, [], SONNET, SONNET, A1);
    const offered = async () => (await f.dispatch('tool.offer', { for: 'list', tool: FORWARD, agentId: A1 }, async () => ({ isOffered: true }))).isOffered;
    expect(await offered()).toBe(true);
    await agentLines(f, A1, 'tu-a', { model: 'claude-haiku-5-5' });
    await agentCompact(f, A1, 'tu-a');
    await step(f, [], SONNET, 'claude-haiku-5-5', A1);
    expect(await offered()).toBe(false);
    expect(await agentLines(f, A1, 'tu-b', {})).toEqual([IGNORED_CALL]);
  });

  it("keeps a sub-agent on Claude Code's model once its first request after a reload went out unswitched past the bound of its own restore: its active switch waits again for its next compaction, said once", async () => {
    const files: NonNullable<Script['files']> = {}, sent: string[] = [];
    const after = await begin({ files, stateGet: (ref) => (ref.key === 'prompts' && ref.id?.endsWith(`/agent:${A1}`) === true ? new Promise((resolve) => setTimeout(resolve, 2_500)) : undefined) }, false), kept = agentKept(after, A1);
    files[kept] = { content: JSON.stringify({ modelSwitch: { active: { model: 'opus', from: SONNET, took: true, answered: OPUS } } }) };
    await step(after, sent, SONNET, SONNET, A1);
    for (let i = 0; i < 100 && files[kept]!.content.includes('active'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    await step(after, sent, SONNET, SONNET, A1);
    expect(sent).toEqual([SONNET, SONNET]);
    expect(JSON.parse(files[kept]!.content).modelSwitch, kept).toEqual({ pending: { model: 'opus', from: SONNET } });
    expect((await level(after, 'warnings')).filter((r) => r.event === 'model-switch').map((r) => r.msg)).toEqual([
      `agent ${A1}'s request goes out on ${SONNET}, unswitched: restoring what main and agent ${A1} kept did not finish within 2 s.`,
      `the switch to opus waits for agent ${A1}'s next compaction: a request went out on ${SONNET} while restoring what agent ${A1} kept ran past 2 s.`,
    ]);
    await after.dispatch('session.start', { reason: 'resume' }, async () => ({}));
    expect(await agentLines(after, A1, 'tu-w', {})).toEqual(['Frontier stored', 'model opus: you continue on it from the first request after this compaction.']); // the waiting switch makes its next call compact at any size
  }, 10_000);

  it("answers a sub-agent's cache_1h with the truth and sets nothing at its compaction", async () => {
    const f = await begin();
    await spawnAgent(f, A1, false);
    await step(f, [], SONNET, SONNET, A1);
    expect(await agentLines(f, A1, 'tu-a', { cache_1h: true })).toEqual(['Frontier updated', 'cache_1h: the prompt-cache length is one per Claude Code process, set by the main chat and shared by every sub-agent; a sub-agent cannot set its own, so nothing changes.']);
    await agentCompact(f, A1, 'tu-a');
    expect(f.vars.CLAUDE_CODE_PROMPT_CACHE_TTL).toBeUndefined();
  });
});
