// A party's model switch, main's or a sub-agent's own (each kept in its own folder, its rows and lines naming it): the model a `handoff_compaction` call names in `model`, given to each of that party's requests by the
// adapter's `turn.step` hook in place of the one Claude Code names; what follows says main's, and a sub-agent's own runs the same on its own compactions. Claude Code's own model and the user's saved default
// never change, so a switch holds only while Claude Code keeps naming the model it named when the switch was asked or
// began (`from`), and ends the moment the user picks a model with /model (`switchPicked`), even the one it began from. A name is set only once Claude Code answered one trial request naming it (`SWITCH_TRIAL`); one that
// passes it and still answers as `from` (an alias of `from`) ends the switch. A switch costs only the system-and-tools
// prefix written once on the new model (a cache belongs to one model): it begins only at main's first request after a compaction of main the plugin knew of before that request left, and a
// fork of main spawned while it is active follows it, as the fork shares main's cached prefix. Pure: the adapter holds
// and writes what each function returns, writes its rows as debug rows and says its line.

import type { Bounded } from './bounded';

/** Main's switch as the plugin holds it and keeps it in `state.json`'s `modelSwitch` (disk.ts). `pending`: asked, not begun, waiting for main's next compaction; `armed` once one was known before main's next request, which begins it. `active`: begun, each main request given `model` while Claude Code names `from`; `took` once one was answered by a model other than `from`; `answered`, the id that answered main's newest request since it took; `was`, the model answering the party when this switch began in place of an earlier one that took (that one's `answered`, else its `model`), kept until the first answer settles the switch. `forks`: each fork that follows a switch, by agent id, kept while the conversation lives (a finished fork can be resumed), past the switch's end too. */
export type ModelSwitch = { pending?: { model: string; from?: string; armed?: true }; active?: { model: string; from: string; took?: true; answered?: string; was?: string }; forks?: Record<string, SwitchFollow> };

type Row = Record<string, unknown>;

/** What a function decided: the switch after it (`changed` when it moved), its debug rows, and the one screen line a switch's begin or end gets, with its row. */
export type SwitchOutcome = { modelSwitch?: ModelSwitch; changed: boolean; rows: Row[]; line?: { text: string; level: 'info' | 'warning'; row: Row } };

const kind = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
/** No part left is no switch: forks holding no follow are none. */
const tidy = (s: ModelSwitch): ModelSwitch | undefined => {
  const { forks, ...parts } = s, kept: ModelSwitch = forks !== undefined && Object.keys(forks).length > 0 ? { ...parts, forks } : parts;
  return kept.pending === undefined && kept.active === undefined && kept.forks === undefined ? undefined : kept;
};
/** A switch rebuilt from some of its parts: `held`'s forks carried unchanged. */
const keeping = (held: ModelSwitch | undefined, parts: Omit<ModelSwitch, 'forks'>): ModelSwitch | undefined => tidy({ ...parts, ...(held?.forks !== undefined ? { forks: held.forks } : {}) });
/** A party: `main` or `agent:{id}`. */
type Party = string;
const row = (phase: string, detail: Row, party: Party = 'main'): Row => ({ event: 'model-switch', party, phase, ...detail });
/** A begun active switch to `model` over `from`, replacing `replaced` if any: when that one took, `was` is the model that was answering the party. */
const begun = (replaced: ModelSwitch['active'], model: string, from: string): NonNullable<ModelSwitch['active']> => ({ model, from, ...(replaced?.took === true ? { was: replaced.answered ?? replaced.model } : {}) });

const ended = (asked: string, from: string | undefined, given: string, reason: string, party: Party = 'main'): Row => row('ended', { reason, asked, from: from ?? null, given }, party);
/** The party as its screen lines name it: `main`, or `agent {id}`. */
const who = (party: Party): string => (party === 'main' ? 'main' : `agent ${party.replace(/^agent:/, '')}`);

/** A model id as the API reports it: the `[1m]` context marker Claude Code's own id may carry and a `-YYYYMMDD` snapshot date dropped. shortcut: two id shapes, never an alias (`opus`); upgrade if an answering id differs from its request's in another way. */
const sameModel = (a: string, b: string): boolean => {
  const base = (id: string): string => id.replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
  return base(a) === base(b);
};

/** Main's trial request before a switch is set, sent by the adapter through `$.model.complete`: a one-word reply under a 4-token cap, so a trial costs about 20 tokens. */
export const SWITCH_TRIAL = {
  prompt: 'Reply with the single word OK.',
  maxTokens: 4,
  /** Live, a served name answered in under a second and an unknown one in 0.2 s; past 30 s main's call goes on unswitched rather than hold its tool call longer. */
  timeoutMs: 30_000,
} as const;

/** How long a request (main's, or a sub-agent's, whose follow main's switch holds) waits for the restore of what main kept (its switch among it) when the plugin was (re)started: a restore reads a few small files and `$.state` keys, so past 2 s it is stuck, and the request goes out as Claude Code named it. The adapter waits so at most once: after a request ran past the bound, later ones go out as named without waiting. */
export const SWITCH_RESTORE_WAIT_MS = 2_000;

/** Main's trial request as the adapter got it back, with its milliseconds: `$.model.complete`'s result (read here by the fields that say why it was not answered), or the message it rejected with. */
export type SwitchTrial = { ms: number } & ({ result: { isAnswered: boolean; reason?: string; status?: number | null; error?: string } } | { rejected: string });

/** A `handoff_compaction` call's `model` as `switchAsk` reads it: `party`, `main` or `agent:{id}`, whose own switch it moves; `on`, the model a sub-agent's requests go out on with no switch of its own active (a fork's follow of main's), `given` when absent. */
export type SwitchCall = { party: Party; asked: unknown; given?: string; on?: string; tried?: SwitchTrial };

/** A trial's rejection as said: a format cap, so the call's reply and the screen line stay one short line. */
const TRIAL_WHY_MAX_CHARS = 160;

/** Why a trial request was not answered, in Claude Code's words (a rejection's message from its `$.model.complete:` on, on one line); undefined when it was. */
const unanswered = (t: SwitchTrial): string | undefined => {
  if ('rejected' in t) return t.rejected.replace(/^.*\$\.model\.complete: /s, '').replace(/\s+/g, ' ').trim().slice(0, TRIAL_WHY_MAX_CHARS) || 'no message given';
  const r = t.result;
  if (r.isAnswered) return undefined;
  if (r.reason === 'aborted') return `no answer within ${SWITCH_TRIAL.timeoutMs / 1000} s`;
  return r.reason === 'api-error' ? `${r.error ?? 'api-error'}${typeof r.status === 'number' ? `, status ${r.status}` : ''}` : r.reason ?? 'no reason given';
};

/**
 * A call's `model` (`asked`, as sent): the result's one line and the switch after it. `given`: the model Claude Code
 * named main's last request, unknown before main's first in this process. A name taken waits for the compaction the
 * call feeds, which the call, or main's next call written by the model while it waits, makes at any size (`switchCompacts`): a request before it would miss the cache its
 * context holds on the model main is on. A sub-agent's moves its own switch but begins it at once (a plugin cannot force its compaction): `active`, its next request renamed, its result saying so; with no `given` yet it waits as `pending`. One that is no name changes nothing; one
 * naming the model main is on drops any switch still pending. A name main's requests would newly carry is decided only
 * with its trial's outcome (`tried`): without one it comes back as `trial`, nothing changed; a trial not answered
 * changes nothing and says why. Claude Code's own model, asked back during a switch, needs no trial.
 */
export function switchAsk(held: ModelSwitch | undefined, call: SwitchCall & { tried: SwitchTrial }): SwitchOutcome & { result: string };
export function switchAsk(held: ModelSwitch | undefined, call: SwitchCall): (SwitchOutcome & { result: string }) | { trial: string };
export function switchAsk(held: ModelSwitch | undefined, call: SwitchCall): (SwitchOutcome & { result: string }) | { trial: string } {
  const same = { modelSwitch: held, changed: false }, p = call.party, row = (phase: string, detail: Row): Row => ({ event: 'model-switch', party: p, phase, ...detail });
  if (typeof call.asked !== 'string' || call.asked.trim() === '') return { ...same, rows: [row('ignored', { why: 'no-name', sent: kind(call.asked) })], result: `model must be a model name; got ${typeof call.asked === 'string' ? 'a blank text' : kind(call.asked)}: ignored.` };
  const asked = call.asked.trim(), on = held?.active?.model ?? call.on ?? call.given;
  if (asked === on) {
    const modelSwitch = keeping(held, held?.active === undefined ? {} : { active: held.active });
    return { modelSwitch, changed: held?.pending !== undefined, rows: [row('already-on', { asked, dropped: held?.pending?.model ?? null })], result: `model ${asked}: you are already on it; nothing changes.` };
  }
  if (call.tried === undefined && asked !== call.given) return { trial: asked };
  const why = call.tried === undefined ? undefined : unanswered(call.tried);
  if (why !== undefined) {
    const tried = row('tried', { asked, outcome: 'rejected' in call.tried! ? 'rejected' : call.tried!.result.reason ?? null, why, ms: call.tried!.ms });
    return { ...same, rows: [], result: `model ${asked}: not taken (${why}); you stay on ${on ?? 'your model'}.`, line: { text: `${who(p)} stays on ${on ?? 'its model'}: a trial request naming ${asked} was not answered (${why}).`, level: 'warning', row: tried } };
  }
  const tried = call.tried !== undefined ? [row('tried', { asked, outcome: 'answered', ms: call.tried.ms })] : [];
  if (p !== 'main' && call.given !== undefined) { // a plugin cannot force a sub-agent's compaction, so its switch begins at once: its next turn.step request is renamed
    const { pending: _dropped, ...rest } = held ?? {};
    const active = begun(held?.active, asked, call.given);
    return { modelSwitch: { ...rest, active }, changed: true, rows: [...tried, row('begin', { asked, from: call.given, was: active.was ?? null })], result: `model ${asked}: you continue on it from your next request.` };
  }
  const pending = { model: asked, ...(call.given !== undefined ? { from: call.given } : {}) };
  const result = continues(asked);
  return { modelSwitch: { ...held, pending }, changed: true, rows: [...tried, row('pending', { asked, from: call.given ?? null })], result };
}

/** The receipt line of a call whose compaction begins a switch waiting on `model`. */
const continues = (model: string): string => `model ${model}: you continue on it from the first request after this compaction.`;

/** Whether main's call written by the model compacts at any size for main's switch (`held`, after the call's own `model`): it does while a switch waits unarmed, whichever call asked for it, as a switch begins only at a compaction of main and a call held for its missing objective or next (`callWaits`) passes that compaction to the next call. Its receipt line, the one that call's `switchAsk` result gave; undefined when nothing waits. */
export const switchCompacts = (held: ModelSwitch | undefined): string | undefined => (held?.pending !== undefined && held.pending.armed !== true ? continues(held.pending.model) : undefined);

/**
 * Main compacted. Known `before` its next request leaves (the plugin's wake, or Claude Code's own summary once it
 * stands), a waiting switch is armed and begins at that request. Seen `late`, by the fall of the request after it
 * (`unseen-compaction`), it starts nothing: that request already went out on the model main is on and cached the new
 * context there, and a rewind falls the same with its old cache alive. The switch waits for a later compaction.
 */
export function switchCompacted(held: ModelSwitch | undefined, seen: 'before' | 'late', party: Party = 'main'): SwitchOutcome {
  const pending = held?.pending, same = { modelSwitch: held, changed: false };
  if (pending === undefined) return { ...same, rows: [] };
  if (seen === 'late') return { ...same, rows: [row('passed', { asked: pending.model, why: 'seen-late' }, party)] };
  if (pending.armed) return { ...same, rows: [] };
  return { modelSwitch: { ...held, pending: { ...pending, armed: true } }, changed: true, rows: [row('armed', { asked: pending.model }, party)] };
}

/** Whether a compaction `session.compact` handed back replaced main's context: its `messages` stand and its hook was not aborted, as an aborted dispatch went on without the hook's result. */
export const compactionStood = (result: { messages?: unknown }, aborted: boolean): boolean => result.messages !== undefined && !aborted;

/** A compaction as `session.compact` hands it back, Claude Code's own summary (`next(e)`'s answer) or the plugin's wake: only one that stands (its `messages`), its hook not aborted, replaced main's context, as an aborted dispatch went on without the hook's result; a skip or an abort compacted nothing, said in a row when a switch waits. */
export function switchPassed(held: ModelSwitch | undefined, result: { messages?: unknown }, aborted: boolean, party: Party = 'main'): SwitchOutcome {
  if (compactionStood(result, aborted)) return switchCompacted(held, 'before', party);
  const pending = held?.pending;
  return { modelSwitch: held, changed: false, rows: pending === undefined ? [] : [row('passed', { asked: pending.model, why: aborted ? 'aborted' : 'skipped' }, party)] };
}

/** A party's request (`party`: `main` or `agent:{id}`) after waiting for the restore of what main kept (`waited`, bounded by SWITCH_RESTORE_WAIT_MS): undefined once the restore settled, so the held switch applies, after a failed restore too, which still loaded main's files, so this request and every later one are given the same model; else the restore is still running and the request goes out as Claude Code named it (`given`), with one warning unless its hook was aborted. */
export function switchUnrestored(party: string, given: string, waited: Bounded<unknown>): { line?: { text: string; level: 'warning'; row: Row } } | undefined {
  if (!waited.timedOut) return undefined;
  if (waited.aborted) return {};
  const whose = party === 'main' ? "main's request" : `agent ${party.replace(/^agent:/, '')}'s request`;
  return { line: { text: `${whose} goes out on ${given}, unswitched: restoring what ${party === 'main' ? 'main' : `main and ${who(party)}`} kept did not finish within ${SWITCH_RESTORE_WAIT_MS / 1000} s.`, level: 'warning', row: { ...row('unrestored', { given, why: 'timed-out', waitMs: SWITCH_RESTORE_WAIT_MS }), party } } };
}

/** Undefined, or `pending` no longer armed. */
const disarmed = (pending: ModelSwitch['pending']): ModelSwitch['pending'] => (pending === undefined ? undefined : { model: pending.model, ...(pending.from !== undefined ? { from: pending.from } : {}) });

/**
 * Each party (`main` or `agent:{id}`) whose request went out as Claude Code named it past the restore's bound
 * (`switchUnrestored`), once the restore landed: that request wrote the party's context to that model's cache, so the
 * party stays on it. `held` is the switch of `whose` (main's by default, or a sub-agent's own): its arm is spent (that
 * request was the first after the compaction); its active switch waits again for that party's next compaction, said once
 * (a newer ask still waiting takes its place). In main's, a fork's follow ends for good. Any other party changes nothing.
 */
export function switchMissed(held: ModelSwitch | undefined, parties: readonly string[], whose: Party = 'main'): SwitchOutcome {
  const rows: Row[] = [], out: ModelSwitch = { ...held, ...(held?.forks !== undefined ? { forks: { ...held.forks } } : {}) };
  let line: SwitchOutcome['line'];
  for (const party of parties) {
    const id = party.replace(/^agent:/, '');
    if (party !== whose) {
      if (out.forks?.[id] === undefined) continue;
      rows.push({ event: 'model-switch', party, phase: 'unfollow', asked: out.forks[id].model, from: out.forks[id].from, why: 'unrestored' }), delete out.forks[id];
      continue;
    }
    const { pending, active } = out;
    if (pending?.armed === true) (out.pending = disarmed(pending)), rows.push(row('passed', { asked: pending.model, why: 'unrestored' }, whose));
    if (active === undefined) continue;
    delete out.active, (out.pending ??= { model: active.model, from: active.from });
    const suspended = row('suspended', { asked: out.pending.model, from: active.from, why: 'unrestored' }, whose);
    line = { text: `the switch to ${out.pending.model} waits for ${who(whose)}'s next compaction: a request went out on ${active.from} while restoring what ${who(whose)} kept ran past ${SWITCH_RESTORE_WAIT_MS / 1000} s.`, level: 'warning', row: suspended };
  }
  const changed = rows.length > 0 || line !== undefined;
  return { modelSwitch: changed ? tidy(out) : held, changed, rows, ...(line !== undefined ? { line } : {}) };
}

/** A fork that follows main's switch: each of its requests Claude Code names `from` is given `model`. */
export type SwitchFollow = { model: string; from: string };

/**
 * An agent about to start (`agent.spawn`): the switch it follows for its whole life, if any. Only a fork shares its
 * parent's cached context: one of main's spawned while main's switch is active follows it; one of a fork that follows
 * (its `parentAgentId` in `held.forks`) follows the same. A fork spawned while the switch only waits, or with none, had
 * its context cached on the model main is on and follows nothing, also once main switches later; so does any agent that
 * is no fork. A resumed one starts no follow: one it had is still in `held.forks`.
 */
export function switchFollow(held: ModelSwitch | undefined, spawn: { fork: boolean; parentAgentId?: string; resume?: unknown }): SwitchFollow | undefined {
  if (!spawn.fork || spawn.resume !== undefined) return undefined;
  if (spawn.parentAgentId !== undefined) return held?.forks?.[spawn.parentAgentId];
  return held?.active === undefined ? undefined : { model: held.active.model, from: held.active.from };
}

/** A spawned fork (`agentId`) follows `follow` (`switchFollow`): kept in the switch's `forks`, with its row. */
export function switchFollowed(held: ModelSwitch | undefined, agentId: string, follow: SwitchFollow, parentAgentId: string | undefined): SwitchOutcome {
  return { modelSwitch: { ...held, forks: { ...held?.forks, [agentId]: follow } }, changed: true, rows: [{ event: 'model-switch', party: `agent:${agentId}`, phase: 'follow', asked: follow.model, from: follow.from, parent: parentAgentId ?? 'main' }] };
}

/** A sub-agent's request named `given`: the model it is given, the followed switch's while `given` is its `from`. */
export const switchForkModel = (follow: SwitchFollow | undefined, given: string): string => (follow !== undefined && given === follow.from ? follow.model : given);

/**
 * A request, about to go out with the model Claude Code named (`given`): the model it is given (`model`). A sub-agent's
 * (`agentId`) with a switch of its own (`own`, pending or active) runs that switch as main runs main's, the outcome its
 * own's, its follow's model until its own begins; else it gets its follow's (`switchForkModel`, `held` main's), nothing moved. Main's: a part whose `from` is not `given` ends for
 * good (/model, a relaunch, or Claude Code's own fallback); a pending one armed by a compaction begins, recording `given`
 * as its `from`, or, naming `given` itself, ends the active one (asked back).
 */
export function switchStep(held: ModelSwitch | undefined, given: string, agentId?: string, own?: ModelSwitch): SwitchOutcome & { model: string } {
  if (agentId === undefined) return partyStep(held, given, 'main', given);
  const followed = switchForkModel(held?.forks?.[agentId], given);
  return own?.pending === undefined && own?.active === undefined ? { modelSwitch: held, changed: false, rows: [], model: followed } : partyStep(own, given, `agent:${agentId}`, followed);
}

/** `switchStep` for a party's own switch (`held`): `otherwise`, the model its request goes out on while no switch of its own is active. */
function partyStep(held: ModelSwitch | undefined, given: string, party: Party, otherwise: string): SwitchOutcome & { model: string } {
  const row = (phase: string, detail: Row): Row => ({ event: 'model-switch', party, phase, ...detail }), ended = (asked: string, from: string | undefined, reason: string): Row => row('ended', { reason, asked, from: from ?? null, given });
  const rows: Row[] = [], out: ModelSwitch = held?.forks !== undefined ? { forks: held.forks } : {};
  let line: SwitchOutcome['line'];
  const { pending, active } = held ?? {};
  const moved = (part: { model: string; from?: string } | undefined): boolean => {
    if (part === undefined || part.from === undefined || part.from === given) return false;
    const end = ended(part.model, part.from, 'model-changed');
    if (line === undefined) line = { text: `the switch to ${part.model} ended: Claude Code now gives ${who(party)} ${given}.`, level: 'info', row: end };
    else rows.push(end);
    return true;
  };
  if (!moved(active) && active !== undefined) out.active = active;
  if (pending !== undefined && !moved(pending)) {
    if (!pending.armed) out.pending = pending;
    else if (pending.model !== otherwise) (out.active = begun(out.active, pending.model, given)), rows.push(row('begin', { asked: pending.model, from: given, was: out.active.was ?? null })); // a fork asking Claude Code's own model over its follow begins a switch to it
    else if (out.active === undefined) rows.push(row('already-on', { asked: pending.model, given }));
    else (line = { text: `${who(party)} is back on ${otherwise}: the switch to ${out.active.model} ended.`, level: 'info', row: ended(out.active.model, out.active.from, 'asked-back') }), delete out.active;
  }
  const modelSwitch = tidy(out), changed = rows.length > 0 || line !== undefined; // every row here is a part begun or ended
  return { modelSwitch, changed, rows, ...(line !== undefined ? { line } : {}), model: modelSwitch?.active?.model ?? otherwise };
}

/** The model a party's own switch (`held`) has its request named `given` go out on, the answering id once one answered: what a sub-agent's ignore judgement and window read. */
export const switchOn = (held: ModelSwitch | undefined, given: string): string => (held?.active !== undefined && held.active.from === given ? held.active.answered ?? held.active.model : given);

/** The user's /model pick in main ends the switch, pending and active, whatever model it names: Claude Code's id may be the very `from` the switch began on, which `switchStep` cannot see change. Forks that follow are kept. */
export function switchPicked(held: ModelSwitch | undefined): SwitchOutcome {
  const parts = [held?.active, held?.pending].filter((p): p is { model: string; from?: string } => p !== undefined);
  if (parts.length === 0) return { modelSwitch: held, changed: false, rows: [] };
  const [first, ...rest] = parts.map((p) => ended(p.model, p.from, p.from ?? '', 'user-picked'));
  return { modelSwitch: keeping(held, {}), changed: true, rows: rest, line: { text: `the switch to ${parts[0]!.model} ended: the user picked a model with /model.`, level: 'info', row: first! } };
}

/**
 * Main's rewritten request answered: its row, with the model Claude Code named (`given`), the one it was given and the
 * one that answered (`answered`, the response's `usage.model`; undefined with no usage). The first answer settles the
 * switch: by a model other than `from` it took; by `from` itself the name was not taken (or names `from` by an alias)
 * and the switch ends, unless the switch names `from` itself.
 */
export function switchAnswered(held: ModelSwitch | undefined, given: string, answered: string | undefined, party: Party = 'main'): SwitchOutcome {
  const active = held?.active, row = (phase: string, detail: Row): Row => ({ event: 'model-switch', party, phase, ...detail });
  if (active === undefined) return { modelSwitch: held, changed: false, rows: [] };
  const step = row('step', { given, sent: active.model, answered: answered ?? null });
  if (answered === undefined || sameModel(active.model, active.from) || (active.took && active.answered !== undefined && sameModel(answered, active.answered))) return { modelSwitch: held, changed: false, rows: [step] }; // one naming `from` itself (a fork's ask-back over its follow) has no name to confirm
  if (active.took) return { modelSwitch: { ...held, active: { ...active, answered } }, changed: true, rows: [step, row('answered', { asked: active.model, answered, was: active.answered ?? null })] };
  const { was, ...settled } = active;
  if (sameModel(answered, active.from)) {
    if (was !== undefined) return { modelSwitch: keeping(held, held?.pending === undefined ? {} : { pending: held.pending }), changed: true, rows: [step], line: { text: `${who(party)} is back on ${answered}: the switch to ${was} ended.`, level: 'info', row: ended(active.model, active.from, given, 'asked-back', party) } };
    return { modelSwitch: keeping(held, held?.pending === undefined ? {} : { pending: held.pending }), changed: true, rows: [step], line: { text: `${who(party)} stays on ${answered}: its request named ${active.model} and was answered by ${answered}; the switch ended.`, level: 'warning', row: ended(active.model, active.from, given, 'not-taken', party) } };
  }
  return { modelSwitch: { ...held, active: { ...settled, took: true, answered } }, changed: true, rows: [step], line: { text: `${who(party)} continues on ${answered} (asked ${active.model}); Claude Code's header and /model still show ${active.from}.`, level: 'info', row: row('took', { asked: active.model, from: active.from, answered }) } };
}

/** `state.json`'s `modelSwitch` (or the old layout's `model-switch.json`) as read: the switch it holds (none for `{}`), or undefined when it holds no switch (a bad `pending`, `active` or `forks` entry). An arm is kept: main's next request, in this process or after a restart, is still the first after that compaction, as any request since would have begun the switch. An earlier file's `at` (`request`, `compaction`) says no such thing and reads as waiting for a compaction. */
export function switchRead(value: unknown): { modelSwitch?: ModelSwitch } | undefined {
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const name = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
  if (!isObject(value)) return undefined;
  const { pending, active, forks } = value, out: ModelSwitch = {};
  if (pending !== undefined) {
    if (!isObject(pending) || !name(pending.model) || (pending.at !== undefined && pending.at !== 'request' && pending.at !== 'compaction') || (pending.armed !== undefined && pending.armed !== true) || (pending.from !== undefined && !name(pending.from))) return undefined;
    out.pending = { model: pending.model, ...(pending.from !== undefined ? { from: pending.from as string } : {}), ...(pending.armed === true ? { armed: true as const } : {}) };
  }
  if (active !== undefined) {
    if (!isObject(active) || !name(active.model) || !name(active.from) || (active.took !== undefined && active.took !== true) || (active.answered !== undefined && !name(active.answered)) || (active.was !== undefined && !name(active.was))) return undefined;
    out.active = { model: active.model, from: active.from, ...(active.took === true ? { took: true as const } : {}), ...(active.answered !== undefined ? { answered: active.answered as string } : {}), ...(active.was !== undefined ? { was: active.was as string } : {}) };
  }
  if (forks !== undefined) {
    if (!isObject(forks) || !Object.values(forks).every((f) => isObject(f) && name(f.model) && name(f.from))) return undefined;
    out.forks = Object.fromEntries(Object.entries(forks).map(([id, f]) => [id, { model: (f as SwitchFollow).model, from: (f as SwitchFollow).from }]));
  }
  const modelSwitch = tidy(out);
  return modelSwitch === undefined ? {} : { modelSwitch };
}

/** The model a party's switch (`held`) has its next request go out on, as the compaction that installs a wake leaves it: an armed pending one begins at that request (`switchStep`), its asked name not yet confirmed (`armed`); else an active switch's `answered` id (`confirmed`), else its asked name. None when that is `from` itself (an ask-back, Claude Code's fallback), a pending one is unarmed, or there is no switch. */
function switchAnswering(held: ModelSwitch | undefined): { model: string; from?: string; armed?: true; confirmed?: true } | undefined {
  const armed = held?.pending?.armed === true ? held.pending : undefined, active = held?.active;
  const on = armed !== undefined ? { model: armed.model, ...(armed.from !== undefined ? { from: armed.from } : {}), armed: true as const } : active === undefined ? undefined : { model: active.answered ?? active.model, from: active.from, ...(active.answered !== undefined ? { confirmed: true as const } : {}) };
  return on === undefined || (on.from !== undefined && sameModel(on.model, on.from)) ? undefined : on;
}

/** Main's wake fact naming the model its requests go out on, given main's switch as the compaction that wake installs leaves it (`switchCompacted(held, 'before')`), as `switchAnswering` names it. Claude Code's own header and /model keep naming `from`. No switch, a pending one unarmed, or only forks: undefined. */
export function switchWakeLine(held: ModelSwitch | undefined): string | undefined {
  const said = (on: string, from: string | undefined): string => `Your requests go out on ${on}. Claude Code's header, /model and any of its text ${from !== undefined ? `still naming ${from} name` : 'naming another model name'} the session's setting, not the model answering you.`;
  const on = switchAnswering(held);
  return on === undefined ? undefined : said(on.armed ? `${on.model} from your next request on, not yet confirmed by an answer` : on.model, on.from);
}

/** Claude Code's sentences naming the session's model and its knowledge cutoff, as its environment section and the `model` attachment it injects after a compaction carry them (recorded live). shortcut: Claude Code's wording, matched literally; upgrade if a build words it otherwise (the text is then left as it is). */
const IDENTITY = /You are powered by the model named [^\n]*?\. The exact model ID is (\S+)\.(?=\s|$)/;
const CUTOFF = /\s*Assistant knowledge cutoff is [^\n]*?\.(?=\s|$)/;

/**
 * Claude Code's own text naming the party's model (`text`), rewritten to name the model the party's requests go out on:
 * main's switch (`held`), or for a sub-agent (`agentId`) its own switch (`own`), else the follow of main's it holds as a
 * fork (`switchStep`'s party). Named by its answering id once one answered, else by its asked name, unconfirmed; no
 * model-name or cutoff table, so the cutoff sentence, the old model's, is dropped. Everything else stays verbatim.
 * Undefined, the text left as it is: no switch applies, the text holds no identity sentence, or it names a model other
 * than the switch's `from` (an agent on a model of its own).
 */
export function switchIdentity(held: ModelSwitch | undefined, text: string, agentId?: string, own?: ModelSwitch): string | undefined {
  const found = IDENTITY.exec(text);
  if (found === null) return undefined;
  const follow = agentId === undefined || own?.pending !== undefined || own?.active !== undefined ? undefined : held?.forks?.[agentId];
  const on = follow !== undefined ? (sameModel(follow.model, follow.from) ? undefined : { model: follow.model, from: follow.from }) : agentId === undefined ? switchAnswering(held) : switchAnswering(own);
  if (on === undefined || (on.from !== undefined && !sameModel(found[1] ?? '', on.from))) return undefined;
  const said = 'confirmed' in on && on.confirmed === true ? `You are powered by the model with the exact model ID ${on.model}.` : `You are powered by the model named ${on.model}, as requested; its exact model ID is not confirmed yet.`;
  return text.replace(IDENTITY, () => said).replace(CUTOFF, '');
}
