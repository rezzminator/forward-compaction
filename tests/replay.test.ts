// The replay gate (spec § Tests, replay gate 5-7; D19): every fixture under tests/fixtures/replay/*/ replayed
// through the real register, and the invariants I1-I13 run on its recorded outputs (the live system) and on the
// replayed outputs (current code). Each failure names the invariant, the hook, its invocation number and the party.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { notificationText } from '../plugins/handoff-compaction/src/notification.ts';
import { ANSWERS, SYNTHETIC_HANDLE, SYNTHETIC_MODEL, loadFixture, invocations, replay, recordSynthetic, type Invocation } from './fakes/replay-engine.ts';
import { DRAWN, ENV_NAMES, PATHS, PART_CHARS, RECORDED, STATE_KEYS, register as recorder, rowFiles, type Row } from '../scripts/replay/recorder.ts';
import { contextTokens } from '../plugins/handoff-compaction/src/decide.ts';
import { applyCall, parseCall, toolInput } from '../plugins/handoff-compaction/src/frontier.ts';
import { emptyHeld, renderFrontier, roundPassed } from '../plugins/handoff-compaction/src/lists.ts';
import { WAKE_OPENING, type WakeCard } from '../plugins/handoff-compaction/src/wake-row.ts';
import { resolveOptions, subagentWindow } from '../plugins/handoff-compaction/src/options.ts';
import { askPointOf, partyMarks } from '../plugins/handoff-compaction/src/window.ts';
import { modelWindowRequest, parseModelWindow } from '../plugins/handoff-compaction/src/model-window.ts';

const ROOT = join(import.meta.dirname, '..');
const FIXTURES = join(ROOT, 'tests/fixtures/replay');
const SANITIZE = join(ROOT, 'scripts/replay/sanitize.mjs');

const ALL = ['I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'I8', 'I9', 'I10', 'I11', 'I12', 'I13'] as const;
type Name = (typeof ALL)[number];
type Verdict = { subjects: number; failures: string[] };
type View = readonly Invocation[];

const party = (input: any): string => (typeof input?.agentId === 'string' && input.agentId !== '' ? `agent:${input.agentId}` : 'main');
const at = (inv: Invocation): string => `${inv.hook} #${inv.id} ${party(inv.input)}`;
const isForward = (tool: unknown): boolean => typeof tool === 'string' && tool.endsWith('__handoff_compaction');
/** A wake this plugin built: the messages a session.compact returned without calling next (a native summary passed through next is Claude Code's, not an install). */
const wakeOf = (inv: Invocation): any[] | undefined => (inv.hook === 'session.compact' && inv.next === undefined && Array.isArray(inv.end?.result?.messages) ? inv.end!.result.messages : undefined);
const texts = (messages: readonly any[]): string => messages.map((m) => [m.text ?? '', ...(m.toolResults ?? []).map((r: any) => r.text ?? '')].join('\n')).join('\n');
/** Whether a wake lists a skill under `## Skills not carried` by its name: the wake carries a skill's text only when it is pinned or kept, and lists every other one. */
const listsSkill = (wake: string, skill: string): boolean => wake.includes('## Skills not carried\n') && wake.slice(wake.indexOf('## Skills not carried\n')).includes(`\n- ${skill} (`);
const nextWake = (view: View, key: string, after: number): Invocation | undefined => view.find((c) => c.seq > after && party(c.input) === key && wakeOf(c) !== undefined);
/**
 * The frontier the wake after `call` installs. The plugin holds it as lists that every call of the party changes, so it
 * is each such call up to this one applied in order, a round passing at each wake between them.
 */
const frontierOf = (view: View, call: Invocation): string => {
  return renderFrontier(view
    .filter((t) => t.seq <= call.seq && party(t.input) === party(call.input) && ((t.hook === 'tool.call' && isForward(t.input?.tool)) || wakeOf(t) !== undefined))
    .reduce((held, t) => (t.hook === 'tool.call' ? applyCall(held, parseCall(toolInput(t.input))).held : roundPassed(held)), emptyHeld()));
};
/** What a delivery reaching a sub-agent mid-turn (`session.append` door `delivery`) says: its row's text blocks. */
const delivered = (inv: Invocation): string => (inv.input?.message?.content ?? []).filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n');
const isDelivery = (inv: Invocation): boolean => inv.hook === 'session.append' && inv.input?.door === 'delivery' && party(inv.input) !== 'main';
const count = (hay: string, needle: string): number => (needle === '' ? 0 : hay.split(needle).length - 1);
const knownAgents = (view: View): Set<string> => new Set(view.filter((i) => i.hook === 'agent.spawn').map((i) => i.nextResult?.result?.agentId).filter((id): id is string => typeof id === 'string'));

/** The ask point of a party, from what the plugin read through the API: session.start's `$.session.usage` breakdown, held at the party's max context from the recorded options and its model's recorded Models API answer. */
function askPointAt(view: View, key: string): number {
  const usage = view.find((i) => i.hook === 'session.start')?.calls.find((c) => c.path === 'session.usage')?.result?.context;
  const vars = Object.fromEntries(view.flatMap((i) => i.calls).filter((c) => c.path === 'env.get' && typeof c.result === 'string').map((c) => [c.args[0] as string, c.result as string]));
  const config = resolveOptions({ vars });
  const api = askPointOf(usage?.breakdown, usage?.window)?.tokens;
  const model: string | undefined = view.find((i) => i.hook === 'turn.step' && party(i.input) === key)?.input?.model;
  const fetched = model === undefined ? undefined : view.flatMap((i) => i.calls).find((c) => c.path === 'http.fetch' && c.args[0] === modelWindowRequest(model).url)?.result; // the plugin's Models API lookup, as recorded
  const m = key === 'main' ? partyMarks(config.main, config.main.maxContext ?? usage?.window, api) : partyMarks(config.subagent, subagentWindow(config.subagent.maxContext, model, {}, fetched === undefined ? undefined : parseModelWindow(fetched.status, fetched.text)).maxContext, api);
  return m?.askPoint ?? Number.POSITIVE_INFINITY;
}
/** The party's reading the plugin held at `seq`: the last of its steps that had ended by then (a step still open, its tools running, is not read yet). */
function readingAt(view: View, key: string, seq: number): number | undefined {
  const last = [...view].reverse().find((i) => i.hook === 'turn.step' && i.endSeq < seq && party(i.input) === key);
  return last ? contextTokens(last.end?.result?.usage) : undefined;
}

/**
 * The I3 tail rule: the frontier verbatim in the last hook-built message, then only handle-carrying messages, a suffix of
 * the ask's messages after the anchor's results — every user message right after the anchor's response (its run of
 * assistant messages) whose results answer that response's calls, as Claude Code may return each call's result apart.
 */
function tailAfterAnchor(messages: readonly any[], id: string): string[] | undefined {
  const anchor = messages.findIndex((m) => m.toolUses?.some((u: any) => u.tool_use_id === id));
  if (anchor < 0) return undefined;
  let first = anchor;
  while (first > 0 && messages[first - 1].role === 'assistant') first--;
  let next = anchor;
  while (next + 1 < messages.length && messages[next + 1].role === 'assistant') next++;
  const calls = new Set(messages.slice(first, next + 1).flatMap((m) => (m.toolUses ?? []).map((u: any) => u.tool_use_id)));
  const start = ++next;
  while (next < messages.length && messages[next].role === 'user' && (messages[next].toolResults?.length ?? 0) > 0 && messages[next].toolResults.every((r: any) => calls.has(r.tool_use_id))) next++;
  return messages.slice(start, next).some((m) => m.toolResults.some((r: any) => r.tool_use_id === id)) ? messages.slice(next).map((m) => m.handle) : undefined;
}

const payload = (m: any): string => JSON.stringify({ text: m.text, toolUses: (m.toolUses ?? []).map((u: any) => [u.tool_use_id, u.tool, u.input]), toolResults: (m.toolResults ?? []).map((r: any) => [r.tool_use_id, r.text]) });
const toolIds = (m: any): string[] => [...(m.toolUses ?? []).map((u: any) => u.tool_use_id), ...(m.toolResults ?? []).map((r: any) => `r:${r.tool_use_id}`)];

export const INVARIANTS: Record<Name, (view: View, recorded: boolean) => Verdict> = {
  I1(view) {
    const subjects = view.filter((i) => i.hook === 'session.compact' && i.input?.trigger === 'manual');
    return { subjects: subjects.length, failures: subjects.filter((i) => JSON.stringify(i.next?.input) !== JSON.stringify(i.input) || JSON.stringify(i.end?.result) !== JSON.stringify(i.nextResult?.result)).map((i) => `I1 ${at(i)}: a manual compaction was not passed to next unchanged with its result returned`) };
  },
  I2(view) {
    const subjects = view.filter((i) => i.hook === 'session.compact' && i.input?.trigger === 'precompute');
    return { subjects: subjects.length, failures: subjects.filter((i) => typeof i.end?.result?.skip !== 'string').map((i) => `I2 ${at(i)}: a precompute was not skipped`) };
  },
  I3(view) {
    const failures: string[] = [];
    let subjects = 0;
    for (const c of view) {
      const wake = wakeOf(c);
      if (!wake || !wake.some((m) => typeof m.text === 'string' && m.text.startsWith(WAKE_OPENING.frontier))) continue;
      subjects++;
      const ask: any[] = c.input?.messages ?? [];
      const call = [...view].reverse().find((t) => t.seq < c.seq && t.hook === 'tool.call' && isForward(t.input?.tool) && party(t.input) === party(c.input) && tailAfterAnchor(ask, t.input.tool_use_id) !== undefined);
      if (!call) { failures.push(`I3 ${at(c)}: no handoff_compaction call of this party is in the ask's messages`); continue; }
      const h = wake.findLastIndex((m) => m.handle === undefined);
      if (h < 0 || !String(wake[h].text).includes(`=== frontier ===\n${frontierOf(view, call)}\n=== end of frontier ===`)) failures.push(`I3 ${at(c)}: the last hook-built message lacks the frontier of tool.call #${call.id} verbatim`);
      const tail = wake.slice(h + 1).map((m) => m.handle);
      const after = tailAfterAnchor(ask, call.input.tool_use_id)!;
      if (tail.some((x) => typeof x !== 'string')) failures.push(`I3 ${at(c)}: a tail message carries no handle`);
      else if (JSON.stringify(tail) !== JSON.stringify(after.slice(after.length - tail.length)) || (after.length > 0 && tail.length === 0)) failures.push(`I3 ${at(c)}: tail handles ${JSON.stringify(tail)} are not the ask's messages after the anchor's results ${JSON.stringify(after)}`);
    }
    return { subjects, failures };
  },
  I4(view) {
    const known = knownAgents(view);
    const subjects = view.filter((i) => i.hook === 'session.compact' && i.input?.trigger === 'auto' && (party(i.input) === 'main' || known.has(i.input.agentId)));
    return { subjects: subjects.length, failures: subjects.filter((i) => i.next !== undefined).map((i) => `I4 ${at(i)}: an automatic ask for a party of ours went to next`) };
  },
  I5(view) {
    const failures: string[] = [];
    let subjects = 0;
    for (const s of view.filter((i) => i.hook === 'skill.prompt')) {
      const around = view.filter((t) => t.hook === 'tool.call' && t.input?.tool === 'Skill' && t.seq < s.seq && s.seq < t.endSeq);
      if (around.length !== 1) continue;
      const key = party(around[0]!.input);
      const wake = nextWake(view, key, s.seq);
      if (!wake) continue;
      subjects++;
      const text = texts(wakeOf(wake)!);
      if (!text.includes(s.input.text) && !listsSkill(text, s.input.skill)) failures.push(`I5 ${at(wake)}: the wake neither carries nor lists skill.prompt #${s.id} (${s.input.skill}), loaded inside ${key}'s Skill call tool.call #${around[0]!.id}`);
    }
    return { subjects, failures };
  },
  I6(view) {
    const failures: string[] = [];
    let subjects = 0;
    for (const spawn of view.filter((i) => i.hook === 'agent.spawn' && typeof i.nextResult?.result?.agentId === 'string')) {
      // A resume (a message sent to an agent that had ended) is no brief: its text reaches the party's next wake as a message it received.
      if (spawn.input?.resume !== undefined) {
        const resumed = nextWake(view, `agent:${spawn.nextResult!.result.agentId}`, spawn.seq);
        if (!resumed) continue;
        subjects++;
        if (!texts(wakeOf(resumed)!).includes(spawn.input.prompt)) failures.push(`I6 ${at(resumed)}: the wake lacks the text agent.spawn #${spawn.id} resumed the party with`);
        continue;
      }
      for (const c of view.filter((i) => party(i.input) === `agent:${spawn.nextResult!.result.agentId}` && wakeOf(i) !== undefined)) {
        subjects++;
        // The brief reaches a woken sub-agent whole: in its kept start, its own first messages handed back by handle before the facts, or under
        // `## Your brief` when no kept message holds it (every wake of the recording's build).
        const wake = wakeOf(c)!;
        const start = wake.slice(0, Math.max(0, wake.findIndex((m) => typeof m.text === 'string' && m.text.startsWith(WAKE_OPENING.facts))));
        const kept = start.some((m) => m.role === 'user' && typeof m.handle === 'string' && String(m.text).includes(spawn.input.prompt));
        if (!kept && !texts(wake).includes(`## Your brief\n${spawn.input.prompt}`)) failures.push(`I6 ${at(c)}: the wake neither keeps agent.spawn #${spawn.id}'s prompt in its start nor carries it under "## Your brief"`);
      }
    }
    return { subjects, failures };
  },
  I7(view) {
    const failures: string[] = [];
    let subjects = 0;
    for (const r of view.filter(isDelivery)) {
      const wake = nextWake(view, party(r.input), r.seq);
      if (!wake) continue;
      subjects++;
      if (!texts(wakeOf(wake)!).includes(delivered(r))) failures.push(`I7 ${at(wake)}: the wake lacks the text of the delivery session.append #${r.id}`);
    }
    return { subjects, failures };
  },
  I8(view) {
    const failures: string[] = [];
    let subjects = 0;
    for (const c of view.filter((i) => wakeOf(i) !== undefined)) {
      const stop = [...view].reverse().find((i) => i.seq < c.seq && (i.hook === 'classic.Stop' || i.hook === 'classic.SubagentStop'));
      if (!stop) continue;
      subjects++;
      const wake = texts(wakeOf(c)!), agent: string | undefined = c.input?.agentId;
      // the woken sub-agent is not its own background task: its wake leaves it out (CHANGELOG 1.0.0-dev.2)
      // a SubagentStop lists its own sub-agent running though it stopped: the wake leaves it out
      const tasks = (stop.input?.background_tasks ?? []).filter((t: any) => t.id !== agent && !(stop.hook === 'classic.SubagentStop' && t.id === stop.input?.agent_id));
      // main's wake lists every task; a sub-agent's only those tied to it (a shell whose command one of its Bash calls sent, an agent its own loop spawned), the rest counted and never named
      const tied = (t: any): boolean => agent === undefined || view.some((i) => i.seq < c.seq && ((i.hook === 'tool.call' && i.input?.tool === 'Bash' && i.input?.agentId === agent && i.input?.command === t.command) || (i.hook === 'agent.spawn' && i.input?.parentAgentId === agent && i.nextResult?.result?.agentId === t.id)));
      for (const t of tasks) {
        if (tied(t) && (!wake.includes(String(t.id)) || (typeof t.command === 'string' && !wake.includes(t.command)))) failures.push(`I8 ${at(c)}: shell ${t.id} of ${stop.hook} #${stop.id} is not in the wake`);
        if (!tied(t) && wake.includes(`- ${t.type} ${t.id} `)) failures.push(`I8 ${at(c)}: shell ${t.id} of ${stop.hook} #${stop.id}, another party's, is listed in the wake`);
      }
      const others = agent === undefined ? 0 : tasks.filter((t: any) => !tied(t)).length + (stop.input?.session_crons ?? []).length;
      if (others > 0 && !wake.includes(`(not listed: ${others} other background task${others === 1 ? '' : 's'} or cron${others === 1 ? '' : 's'} of this session, not recorded as yours)`)) failures.push(`I8 ${at(c)}: the ${others} other tasks and crons of ${stop.hook} #${stop.id} are not counted in the wake`);
    }
    return { subjects, failures };
  },
  I9(view, recorded) {
    if (!recorded) return { subjects: 0, failures: [] };
    const failures: string[] = [];
    let subjects = 0;
    for (const c of view.filter((i) => wakeOf(i) !== undefined)) {
      const step = view.find((i) => i.hook === 'turn.step' && i.seq > c.seq && party(i.input) === party(c.input));
      const after = step ? contextTokens(step.end?.result?.usage) : undefined;
      if (!step || after === undefined) continue;
      subjects++;
      // shortcut: "the messages added since" are not recorded, so the step's count is held at or above the wake's length; tighten when the recorder writes them.
      if (step.input.messageCount < wakeOf(c)!.length) failures.push(`I9 ${at(c)}: turn.step #${step.id} has ${step.input.messageCount} messages, fewer than the wake's ${wakeOf(c)!.length}`);
      if (!(after < c.end!.result.tokensBefore)) failures.push(`I9 ${at(c)}: turn.step #${step.id} read ${after}, not below the ${c.end!.result.tokensBefore} before the install`);
    }
    return { subjects, failures };
  },
  I10(view) {
    // The landed line is measured: written at the party's first reading after the install (its next turn.step that went to the model, never one the plugin answered with a held reply, which reads nothing), or at its end.
    const subjects = view.filter((i) => wakeOf(i) !== undefined);
    const said = (wake: Invocation): boolean => {
      const label = party(wake.input) === 'main' ? 'main' : String(wake.input.agentId).slice(0, 6);
      const step = view.find((i) => i.hook === 'turn.step' && i.seq > wake.seq && party(i.input) === party(wake.input) && contextTokens(i.end?.result?.usage) !== undefined);
      // Logged in a row the plugin writes through process.run, or said on screen in recordings of older builds (a mechanical wake; a frontier too before 1.0.0-dev.3).
      const landed = /frontier landed — |mechanical wake (was )?installed/;
      const told = (c: { path: string; args: unknown[] }): boolean => c.path === 'ui.log' ? landed.test(String(c.args[0])) && String(c.args[0]).includes(label) && (c.args[1] as any)?.to !== 'debug' : c.path === 'process.run' && landed.test(JSON.stringify(c.args)) && JSON.stringify(c.args).includes(label);
      return view.some((i) => i.seq >= wake.seq && i.seq <= (step?.endSeq ?? Infinity) && i.calls.some(told));
    };
    return { subjects: subjects.length, failures: subjects.filter((i) => !said(i)).map((i) => `I10 ${at(i)}: the install's landed line was neither logged nor said by the party's first reading after it`) };
  },
  I11(view) {
    const failures: string[] = [];
    let subjects = 0;
    const installs = view.filter((i) => wakeOf(i)?.some((m) => String(m.text).includes('=== frontier ===')));
    for (const [n, second] of installs.entries()) {
      const first = installs.slice(0, n).reverse().find((i) => party(i.input) === party(second.input));
      if (!first) continue;
      const tail = (inv: Invocation) => wakeOf(inv)!.filter((m) => m.handle !== undefined);
      const before = new Map(tail(first).flatMap((m) => toolIds(m).map((id) => [id, payload(m)] as const)));
      for (const m of tail(second)) for (const id of toolIds(m)) if (before.has(id)) {
        subjects++;
        if (before.get(id) !== payload(m)) failures.push(`I11 ${at(second)}: the message of ${id} kept since ${at(first)} changed its payload`);
      }
    }
    return { subjects, failures };
  },
  I12(view) {
    const failures: string[] = [];
    let subjects = 0;
    for (const n of view.filter((i) => (i.hook === 'prompt.submit' || isDelivery(i)) && /task|notification/i.test(String(i.input?.origin?.kind)))) {
      const wake = nextWake(view, party(n.input), n.seq);
      if (!wake) continue;
      subjects++;
      const said = n.hook === 'session.append' ? delivered(n) : n.input.text, carried = notificationText(said); // the kept tail holds the whole text, the wake's own section the report alone (notification.ts)
      const times = count(texts(wakeOf(wake)!), said) + (carried === said ? 0 : count(texts(wakeOf(wake)!), carried));
      if (times !== 1) failures.push(`I12 ${at(wake)}: the notification of ${n.hook} #${n.id} appears ${times} times`);
    }
    return { subjects, failures };
  },
  // The call reads its party's reading on the line that words the receipt, and the calling request's own turn.step can land
  // while the call runs: the receipt is held to the readings the call could see, the one before its start and the one before its end.
  I13(view) {
    const failures: string[] = [];
    let subjects = 0;
    for (const t of view.filter((i) => i.hook === 'tool.call' && isForward(i.input?.tool) && party(i.input) !== 'main')) {
      const result = String(t.end?.result?.result);
      const seen = [readingAt(view, party(t.input), t.seq), readingAt(view, party(t.input), t.endSeq)].filter((r): r is number => r !== undefined);
      if (seen.length === 0 || !/Frontier stored/.test(result)) continue;
      subjects++;
      const ask = askPointAt(view, party(t.input)), below = result.includes('from about');
      if (below ? !seen.some((r) => r < ask) : !seen.some((r) => r >= ask)) failures.push(`I13 ${at(t)}: a sub-agent's receipt says it is ${below ? 'below' : 'at or past'} its ask point ${ask}, and its readings around the call are ${seen.join(', ')}`);
    }
    return { subjects, failures };
  },
};

/** Both views through every invariant; `exercised` must each have run on at least one subject in both. */
async function gate(rows: readonly Row[], exercised: readonly Name[]): Promise<string[]> {
  const { replayed, unrecorded } = await replay(rows);
  const views = { recorded: invocations(rows), replayed } as const;
  const out = [...unrecorded];
  for (const [label, view] of Object.entries(views)) {
    for (const name of ALL) {
      const v = INVARIANTS[name](view, label === 'recorded');
      out.push(...v.failures.map((f) => `${label}: ${f}`));
      if (exercised.includes(name) && v.subjects === 0 && !(name === 'I9' && label === 'replayed')) out.push(`${label}: ${name} not exercised: no subject in this fixture`);
    }
  }
  return out;
}

const VERSION = /^\/\/ Written by Claude Code ([0-9][0-9.]*)\.$/.exec(readFileSync(join(ROOT, 'types/claude-code.d.ts'), 'utf8').split('\n')[0]!)?.[1];
/** The version pin (gate 7): the fixture directory of the version the types are written by must exist. */
function pinned(version: string | undefined, dirs: readonly string[]): void {
  if (version === undefined) throw new Error('types/claude-code.d.ts line 1 names no Claude Code version');
  if (!dirs.includes(version)) throw new Error(`no replay fixture for Claude Code ${version}: run npm run replay:record`);
}
const fixtureDirs = (): string[] => (existsSync(FIXTURES) ? readdirSync(FIXTURES).filter((d) => existsSync(join(FIXTURES, d, 'session.jsonl.gz')) || existsSync(join(FIXTURES, d, 'session.jsonl'))) : []);
const fixtureOf = (dir: string): string => (existsSync(join(FIXTURES, dir, 'session.jsonl.gz')) ? join(FIXTURES, dir, 'session.jsonl.gz') : join(FIXTURES, dir, 'session.jsonl'));

/** What the live recording on 2.1.336 cannot give a subject, and why; every other invariant must run on one. */
export const LIVE_NOT_EXERCISED: Partial<Record<Name, string>> = {
  I2: 'Claude Code 2.1.336 sent no precompute ask in the recorded session (O3: its frequency is unproven)',
  I11: "a chained install's anchor is a new handoff_compaction call made after every message the install before it kept, so the two tails share no message",
};
const LIVE_EXERCISES: readonly Name[] = ALL.filter((name) => LIVE_NOT_EXERCISED[name] === undefined);
const LIVE = (): Row[] => loadFixture(fixtureOf('2.1.336'));
/** How far a card's estimate may fall from the size measured after it, as a share of the measurement: the recording's 14 installs fall within 11%. */
const ESTIMATE_BOUND = 0.15;
/** A skill.prompt loaded inside a Skill call, with the next wake of the party that made the call: an I5 subject. */
function skillSubject(view: View): { skill: Invocation; call: Invocation; wake: Invocation } {
  for (const skill of view.filter((i) => i.hook === 'skill.prompt')) {
    const call = view.find((t) => t.id === skill.parent && t.input?.tool === 'Skill');
    const wake = call && nextWake(view, party(call.input), skill.seq);
    if (call && wake) return { skill, call, wake };
  }
  throw new Error('no skill.prompt inside a Skill call is followed by a wake of its party');
}

/** Main's prompts in each write of its facts journal (ledger-journal.ts) made in `view` from `from` on, as written. */
function journaled(view: View, from: number): string[][] {
  return view.filter((i) => party(i.input) === 'main' && i.seq >= from).flatMap((i) => i.calls.filter((c) => c.path === 'fs.write' && /\/facts\/\d{4}\.jsonl\.tmp-/.test(String(c.args[0])) && !String(c.args[0]).includes('/agents/')))
    .map((c) => String(c.args[1]).split('\n').filter(Boolean).map((line) => JSON.parse(line) as { kind: string; text?: string }).flatMap((f) => (f.kind === 'user' && f.text !== undefined ? [f.text] : [])));
}

// Each replay really runs the plugin's log appends, so a fixture replay takes seconds.
describe('replay gate (D19)', { timeout: 120_000 }, () => {
  it.each(fixtureDirs())('fixture %s passes every invariant on its recorded and replayed outputs', async (dir) => {
    expect(await gate(loadFixture(fixtureOf(dir)), LIVE_EXERCISES)).toEqual([]);
  });

  it('the live fixture holds the R40 scenario: session.start, a Skill call with skill.prompt nested, handoff_compaction with a load file carried, an automatic ask (I3, I5)', () => {
    const view = invocations(LIVE());
    expect(view[0]?.hook).toBe('session.start');
    expect(skillSubject(view).call.input.tool).toBe('Skill');
    expect(view.some((i) => i.hook === 'tool.call' && isForward(i.input?.tool))).toBe(true);
    // the six-argument tool: a call with load_files, its file read, and its lines carried in a wake
    const loads = (i: Invocation): unknown => i.input?.load_files ?? i.input?.input?.load_files;
    expect(view.some((i) => i.hook === 'tool.call' && isForward(i.input?.tool) && Array.isArray(loads(i)) && (loads(i) as unknown[]).length > 0)).toBe(true);
    expect(view.some((i) => i.calls.some((c) => c.path === 'fs.read'))).toBe(true);
    expect(view.some((i) => wakeOf(i) !== undefined && texts(wakeOf(i)!).includes('filler file 1: synthetic text'))).toBe(true);
    expect(view.some((i) => i.hook === 'session.compact' && i.input?.trigger === 'auto')).toBe(true);
    expect(INVARIANTS.I3(view, true).subjects).toBeGreaterThan(0);
    expect(INVARIANTS.I5(view, true).subjects).toBeGreaterThan(0);
  });

  it("records the user's prompts typed over a running turn only once they entered: one pulled back never, an edited one and one delivered once, one queued over main's turn end at its entry, which takes the turn before main's turn-end install can, so the frontier installs at that prompt's own turn end (S7-S12)", async () => {
    const rows = LIVE();
    const B = 'queued BRAVO pulled back, edited: reply with the word BRAVO', E = 'queued ECHO delivered: reply with the word ECHO', H = 'queued HOTEL waited across the install: reply with the word HOTEL';
    // The queued prompts a main wake carries as the user's messages, oldest first.
    const said = (wake: readonly any[]): string[] => {
      const t = texts(wake), from = t.indexOf("## The user's messages"), end = t.indexOf('\n## ', from + 1);
      return from < 0 ? [] : t.slice(from, end < 0 ? undefined : end).split('\n### ').slice(1).map((e) => e.slice(e.indexOf('\n') + 1).trimEnd()).filter((text) => text.startsWith('queued '));
    };
    for (const [label, view] of [['recorded', invocations(rows)], ['replayed', (await replay(rows)).replayed]] as const) {
      const main = view.filter((i) => party(i.input) === 'main');
      const submitted = (text: string): number => main.find((i) => i.hook === 'prompt.submit' && i.input.text === text)?.seq ?? -1;
      const pulled = submitted('queued DELTA pulled back and never sent'), hotel = submitted(H);
      const entry = main.find((i) => i.hook === 'session.append' && i.input.door === 'prompt' && delivered(i) === H)?.seq ?? -1;
      expect([label, pulled > 0, submitted('queued BRAVO pulled back') > pulled, hotel > 0, entry > hotel]).toEqual([label, true, true, true, true]);
      const wakes = main.filter((i) => i.seq > pulled && wakeOf(i) !== undefined);
      // Claude Code (2.1.336) enters HOTEL as the next turn's before main's turn end compacts, so that install is refused (a turn is in flight) and no
      // wake comes between HOTEL's Enter and its entry; the frontier stays stored and installs at HOTEL's turn end, HOTEL kept verbatim behind the call.
      expect([label, wakes.filter((w) => w.seq > hotel).slice(0, 1).map((w) => [w.seq > entry, w.input.trigger, said(wakeOf(w)!)])]).toEqual([label, [[true, 'plugin', [B, E]]]]);
      expect([label, wakes.map((w) => said(wakeOf(w)!))]).toEqual([label, [[B, E], ...Array<string[]>(6).fill([B, E, H])]]);
      expect([label, wakes.map((w) => count(texts(wakeOf(w)!), 'queued DELTA') + count(texts(wakeOf(w)!), 'queued BRAVO pulled back\n'))]).toEqual([label, Array<number>(7).fill(0)]);
      // What main keeps at each save from the pull-back on, the recording's build in $.state, this one in its facts journal: the prompts that entered, each once, with their true text.
      const saves = label === 'recorded'
        ? main.flatMap((i) => i.calls.filter((c) => c.path === 'state.set' && (c.args[0] as any)?.key === 'prompts' && String((c.args[0] as any)?.id).endsWith('/main') && i.seq > pulled).map((c) => (c.args[1] as { text: string }[]).map((p) => p.text).filter((text) => text.startsWith('queued '))))
        : journaled(view, pulled + 1).map((texts) => texts.filter((text) => text.startsWith('queued '))).filter((texts, n, all) => n === 0 || JSON.stringify(texts) !== JSON.stringify(all[n - 1])); // the journal is written at every fact: each change once
      expect([label, saves]).toEqual(label === 'recorded' ? [label, [[B], [B, E], [B, E], ...Array<string[]>(7).fill([B, E, H])]] : [label, [[], [B], [B, E], [B, E, H]]]);
    }
  });

  it("draws a typed prompt under a placeholder id until its row is appended, then under the row's uuid, and the copy an install kept appended again under the copy's uuid as nothing, recorded once (S15-S16)", async () => {
    const rows = LIVE(), K = 'reply with the word KILO';
    const appends = invocations(rows).filter((i) => i.hook === 'session.append' && party(i.input) === 'main' && delivered(i) === K);
    expect(appends.length).toBe(2);
    const draws = rows.filter((r) => r.phase === 'draw' && (r.input as any).text === K && (r.input as any).isExpanded === false).map((r) => [(r.input as any).requestId, r.seq > appends[0]!.endSeq, r.result]);
    expect(draws).toEqual([['placeholder', false, { type: 'engine', ref: 1 }], [appends[0]!.input.uuid, true, { type: 'engine', ref: 1 }], [appends[1]!.input.uuid, true, { type: 'Box', props: { display: 'none' } }]]);
    // Main's prompts at each save from the first entry on, recorded and replayed: KILO once, its copy never.
    for (const [label, view] of [['recorded', invocations(rows)], ['replayed', (await replay(rows)).replayed]] as const) {
      const saves = label === 'recorded'
        ? view.filter((i) => party(i.input) === 'main' && i.seq >= appends[0]!.seq).flatMap((i) => i.calls.filter((c) => c.path === 'state.set' && (c.args[0] as any)?.key === 'prompts' && String((c.args[0] as any)?.id).endsWith('/main')).map((c) => count((c.args[1] as { text: string }[]).map((p) => p.text).join('\n'), K)))
        : journaled(view, appends[0]!.seq).map((texts) => count(texts.join('\n'), K));
      expect([label, label === 'recorded' ? saves : [...new Set(saves)], saves.length > 0]).toEqual([label, label === 'recorded' ? [1, 1, 1] : [1], true]); // the journal is written at every fact: KILO once in each
    }
  });

  it("carries a skill each call's keep_skills names whole in that call's wake, the reply call's installed at the end of a turn that installed once already, and the call rows name it (S14)", async () => {
    const rows = LIVE(), S = 'handoff-compaction:replay-rules';
    const skills = (wake: readonly any[]): string[] => texts(wake).split('\n').filter((line) => line.startsWith(`### ${S} (`) || line.startsWith(`- ${S} (`)).map((line) => (line.startsWith('###') ? `carried ${/, ([^,)]+)\)$/.exec(line)?.[1]}` : 'listed'));
    for (const [label, view] of [['recorded', invocations(rows)], ['replayed', (await replay(rows)).replayed]] as const) {
      const main = view.filter((i) => party(i.input) === 'main');
      const from = main.find((i) => i.hook === 'prompt.submit' && String(i.input.text).startsWith('Call the Skill tool for handoff-compaction:replay-rules.'))!.seq;
      const to = main.find((i) => i.hook === 'prompt.submit' && i.seq > from)!.seq;
      const calls = main.filter((i) => i.seq > from && i.seq < to && i.hook === 'tool.call' && isForward(i.input?.tool)).map((i) => i.input.keep_skills ?? null);
      // The model named the skill in the reply call too, so its wake carries it again (the recording's choice; a call that drops it is call-row.test.ts's).
      expect([label, calls]).toEqual([label, [[S], [S]]]);
      // The S14 turn's two installs: the keep call's at Claude Code's ask; the reply call's, below Claude Code's ask point so no ask came before the
      // request the plugin answers with its reply, at that turn's end, after the reply.
      const end = main.find((i) => i.seq > from && i.hook === 'turn.complete')!.seq;
      const wakes = main.filter((i) => i.seq > from && i.seq < to && wakeOf(i) !== undefined).map((w) => [w.input.trigger, w.seq > end, skills(wakeOf(w)!)]);
      expect([label, wakes]).toEqual([label, [['auto', false, ['carried named in your keep_skills']], ['plugin', true, ['carried named in your keep_skills']]]]);
    }
    // The recorded call rows: each call's carries the skill, marked, while it compacts.
    const S14 = rows.find((r) => r.phase === 'start' && r.hook === 'prompt.submit' && String((r.input as any)?.text).startsWith('Call the Skill tool for handoff-compaction:replay-rules.'))!.seq;
    const lines = rows.filter((r) => r.phase === 'draw' && (r.input as any).component === 'ToolUse' && r.seq > S14 && typeof r.result === 'string' && (r.result as string).includes('compacts')).map((r) => (r.result as string).split('\n').find((line) => line.trimStart().startsWith('skills'))?.trim()).slice(0, 2);
    expect(lines).toEqual([`skills     carries 1: ${S} (keep_skills)`, `skills     carries 1: ${S} (keep_skills)`]);
  });

  it("draws each install's estimated size until its first request measures it, within ESTIMATE_BOUND of that measurement", async () => {
    // The estimate a card is saved with before its after is measured, and the after measured later, by card, as the replayed plugin saved them.
    const estimated = new Map<string, number>(), measured = new Map<string, number>();
    for (const call of (await replay(LIVE())).replayed.flatMap((i) => i.calls).filter((c) => c.path === 'state.set' && (c.args[0] as any)?.key === 'cards')) {
      for (const [key, card] of Object.entries(call.args[1] as Record<string, WakeCard>)) {
        if (card.after === undefined && card.estimate !== undefined && !estimated.has(key)) estimated.set(key, card.estimate);
        if (card.after !== undefined) measured.set(key, card.after);
      }
    }
    const off = [...measured].map(([key, after]) => ({ key, after, estimate: estimated.get(key), off: estimated.has(key) ? Math.abs(estimated.get(key)! - after) / after : Infinity }));
    expect(off.length).toBe(14);
    expect(off.filter((o) => o.off > ESTIMATE_BOUND).map((o) => `card ${o.key}: estimate ${o.estimate ?? 'none'}, measured ${o.after}, off ${(o.off * 100).toFixed(1)}%`)).toEqual([]);
  });

  it('removing every skill.prompt fails the run naming I5', async () => {
    const rows = LIVE();
    const skills = new Set(invocations(rows).filter((i) => i.hook === 'skill.prompt').map((i) => i.id));
    const failures = await gate(rows.filter((r) => !skills.has(r.id)), LIVE_EXERCISES);
    expect(failures).toContain('recorded: I5 not exercised: no subject in this fixture');
    expect(failures).toContain('replayed: I5 not exercised: no subject in this fixture');
  });

  it('a recorded wake that neither carries nor lists the skill fails I5 naming the hook, its number and the party', async () => {
    const rows = LIVE();
    const { skill, call, wake } = skillSubject(invocations(rows));
    const key = party(call.input);
    // The wake holds the skill as its whole text when pinned, else as a line under `## Skills not carried`: both leave.
    const strip = (json: string, part: string): string => json.split(JSON.stringify(part).slice(1, -1)).join('(gone)');
    const edited = rows.map((r) => (r.id === wake.id && r.phase === 'end' ? JSON.parse(strip(strip(JSON.stringify(r), skill.input.text), `\n- ${skill.input.skill} (`)) : r));
    expect(await gate(edited, LIVE_EXERCISES)).toContain(`recorded: I5 session.compact #${wake.id} ${key}: the wake neither carries nor lists skill.prompt #${skill.id} (${skill.input.skill}), loaded inside ${key}'s Skill call tool.call #${call.id}`);
  });

  it('a format-bearing $ path the recording never holds fails as unrecorded (R41)', async () => {
    const rows = LIVE();
    const install = invocations(rows).find((i) => wakeOf(i) !== undefined && i.calls.some((c) => c.path === 'agent.list'))!;
    const failures = await gate(rows.filter((r) => !(r.phase === 'call' && r.path === 'agent.list')), LIVE_EXERCISES);
    expect(failures).toContain(`unrecorded $ call agent.list in session.compact #${install.id}`);
  });

  it('an env.get of a variable the recording never read fails as unrecorded, never answered by another variable', async () => {
    const rows = LIVE();
    const env = rows.find((r) => r.phase === 'call' && r.path === 'env.get' && (r.args as unknown[] | undefined)?.[0] === 'HANDOFF_COMPACTION_MAIN_CEILING')!;
    const failures = await gate(rows.map((r) => (r === env ? { ...r, args: ['SOME_OTHER_VARIABLE'] } : r)), LIVE_EXERCISES);
    expect(failures).toContain(`unrecorded $ call env.get in session.start #${env.id}`);
  });

  it('a recorded query whose arguments no longer match is answered by the latest recorded answer of its path, the world state then', async () => {
    const rows = LIVE();
    const list = rows.filter((r) => r.phase === 'call' && r.path === 'agent.list');
    expect(list.length).toBeGreaterThan(0);
    const changed = new Set(list);
    expect(await gate(rows.map((r) => (changed.has(r) ? { ...r, args: ['an argument the plugin never passes'] } : r)), LIVE_EXERCISES)).toEqual([]);
  });

  it("the plugin's own utility and effect calls are not pinned: the fixture passes with every recorded process.run and all but one clock.now gone", async () => {
    const rows = LIVE();
    const firstNow = rows.find((r) => r.phase === 'call' && r.path === 'clock.now');
    const stripped = rows.filter((r) => !(r.phase === 'call' && (r.path === 'process.run' || (r.path === 'clock.now' && r !== firstNow))));
    // The recorded landed line lives in the process.run rows stripped here; I10 holds on both sides in the full-fixture gate above.
    expect((await gate(stripped, LIVE_EXERCISES)).filter((f) => !f.startsWith('recorded: I10 '))).toEqual([]);
  });

  it('process.run really runs the log appends in the sandbox, under the recorded home', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fc-sandbox-'));
    try {
      const rows = LIVE();
      const { replayed, unrecorded } = await replay(rows, dir);
      expect(unrecorded).toEqual([]);
      const runs = replayed.flatMap((i) => i.calls.filter((c) => c.path === 'process.run' && (c.args[0] as string[])[3] === 'plugin-log'));
      expect(runs.length).toBeGreaterThan(0);
      // the plugin's log dir as it built the argv, which the recorded home maps under the sandbox
      const info = join(dir, (runs[0]!.args[0] as string[])[4]!, 'info.jsonl');
      expect(existsSync(info)).toBe(true);
      expect(readFileSync(info, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).length).toBeGreaterThan(0);
      expect(runs.every((c) => c.result?.exitCode === 0)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a process.run path outside the recorded home is refused as a failure', async () => {
    const rows = LIVE();
    const failures = await gate(rows.map((r) => (r.phase === 'call' && r.path === 'env.get' && (r.args as unknown[])[0] === 'PLUGIN_LOG_DIR' ? { ...r, result: '/elsewhere/logs' } : r)), LIVE_EXERCISES);
    expect(failures.some((f) => f.startsWith('process.run outside the replay sandbox: /elsewhere/logs'))).toBe(true);
  });

  it('a hook event whose next the recording never answers fails, never passes silently', async () => {
    const rows = LIVE();
    const step = invocations(rows).find((i) => i.hook === 'turn.step' && i.nextResult !== undefined)!;
    const failures = await gate(rows.filter((r) => !(r.id === step.id && (r.phase === 'nextResult' || r.phase === 'end'))), LIVE_EXERCISES);
    expect(failures).toContain(`unrecorded next in turn.step #${step.id}`);
  });

  it('classifies every $ path the adapter calls, and the utility paths are the harness\'s', () => {
    expect(new Set(Object.keys(ANSWERS))).toEqual(new Set(PATHS));
    expect(Object.entries(ANSWERS).filter(([, how]) => how.from === 'harness').map(([path]) => path).sort()).toEqual(['clock.after', 'clock.now', 'clock.sleep', 'config.list', 'config.set', 'fs.exists', 'fs.remove', 'fs.rename', 'fs.write', 'plugin.root', 'process.run', 'prompt.submit', 'session.id', 'session.root', 'state.get', 'state.set', 'tool.register', 'ui.invalidate', 'ui.log']);
  });

  it('replays concurrent parties on the recorded timeline: a step that starts inside another party\'s open step runs after the steps recorded before it', async () => {
    // Party X's step 1 (30k) is open while party Y's step runs; X's step 2 (200k) starts inside Y's window, after X's step 1 ended.
    // The model carries the [1m] marker, so each party's 1M window is known without a Models API lookup the recording never made.
    const live = LIVE();
    const start = live.filter((r) => r.id === invocations(live).find((i) => i.hook === 'session.start')!.id || r.phase === 'version');
    const base = Math.max(...start.map((r) => r.seq));
    const usage = (tokens: number) => ({ input_tokens: 2, output_tokens: 10, cache_read_input_tokens: tokens - 2, cache_creation_input_tokens: 0 });
    const step = (id: number, agentId: string, index: number, at: [number, number, number, number], tokens: number): Row[] => {
      const input = { turnId: `t-${agentId}`, index, model: 'claude-sonnet-4-5[1m]', messageCount: 10 + index, agentId };
      const result = { turnId: input.turnId, index, answer: '', toolUses: [], stopReason: 'tool_use', usage: usage(tokens) };
      return [
        { seq: base + at[0], id, phase: 'start', hook: 'turn.step', input },
        { seq: base + at[1], id, phase: 'next', input },
        { seq: base + at[2], id, phase: 'nextResult', result },
        { seq: base + at[2] + 0.5, id, phase: 'call', path: 'session.messages', args: [{ as: 'api', agentId }], result: [] }, // the party's ratio base, taken at its first reading
        { seq: base + at[3], id, phase: 'end', result },
      ];
    };
    const rows = [...start, ...step(901, 'xxxxxxxxxx', 0, [1, 2, 9, 10], 30_000), ...step(902, 'yyyyyyyyyy', 0, [3, 4, 12, 13], 30_000), ...step(903, 'xxxxxxxxxx', 1, [11, 14, 15, 16], 200_000)].sort((a, b) => a.seq - b.seq);
    const { replayed, unrecorded } = await replay(rows);
    expect(unrecorded).toEqual([]);
    expect(replayed.find((i) => i.id === 901)?.calls.filter((c) => c.path === 'ui.log')).toEqual([]);
  });

  it('zero invocations fails "replayed 0 invocations", never passes (R42)', async () => {
    await expect(replay([])).rejects.toThrow('replayed 0 invocations');
    await expect(replay([{ seq: 1, id: 0, phase: 'version', result: { version: '2.1.309' } }])).rejects.toThrow('replayed 0 invocations');
  });

  it('a fixture directory missing for the types version fails naming it (R42)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fc-pin-'));
    try {
      mkdirSync(join(dir, 'synthetic'));
      expect(() => pinned('2.1.309', readdirSync(dir))).toThrow('no replay fixture for Claude Code 2.1.309: run npm run replay:record');
      mkdirSync(join(dir, '2.1.309'));
      expect(() => pinned('2.1.309', readdirSync(dir))).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a fixture exists for the Claude Code version the types are written by (gate 7)', () => pinned(VERSION, fixtureDirs()));
});

describe('the recorder', () => {
  it('records the synthetic session as rows with no gap, under the 4 MiB write limit', async () => {
    vi.resetModules();
    const dir = mkdtempSync(join(tmpdir(), 'fc-record-'));
    try {
      const rows = await recordSynthetic(dir);
      const names = readdirSync(rows);
      const seqs = names.map((n) => Number(n.slice(0, 6))).sort((a, b) => a - b);
      expect(seqs).toEqual(seqs.map((_, i) => i + 1));
      expect(names.every((n) => readFileSync(join(rows, n)).length < 4_194_304 / 2)).toBe(true);
      const recorded = invocations(names.sort().map((n) => JSON.parse(readFileSync(join(rows, n), 'utf8'))));
      expect(recorded.find((i) => i.hook === 'skill.prompt')?.parent).toBe(recorded.find((i) => i.input?.tool === 'Skill')?.id);
      expect(recorded.find((i) => i.hook === 'session.compact')?.calls.map((c) => c.path)).toContain('agent.list');
      // the sub-agent's first step looks its model's window up: both calls are rows, the credential handle in neither
      const lookup = recorded.find((i) => i.hook === 'turn.step')!.calls.filter((c) => c.path === 'session.authorize' || c.path === 'http.fetch');
      expect(lookup.map(({ path, args, result }) => ({ path, args, result }))).toEqual([
        { path: 'session.authorize', args: [], result: { handle: 'credential-handle', kind: 'bearer' } },
        { path: 'http.fetch', args: ['https://api.anthropic.com/v1/models/claude-sonnet-4-5', { headers: { 'anthropic-version': '2023-06-01' }, auth: 'credential-handle' }], result: SYNTHETIC_MODEL },
      ]);
      expect(names.filter((n) => readFileSync(join(rows, n), 'utf8').includes(SYNTHETIC_HANDLE)), 'rows that carry the credential handle').toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('splits a row longer than its part size into parts, each far below 4 MiB', () => {
    const parts = rowFiles({ seq: 7, id: 1, phase: 'start', hook: 'session.compact', input: { text: 'é'.repeat(PART_CHARS * 2 + 5) } });
    expect(parts.map((p) => p.name)).toEqual(['000007.json.1of3', '000007.json.2of3', '000007.json.3of3']);
    expect(parts.every((p) => Buffer.byteLength(p.text) <= 1.5 * 1024 * 1024)).toBe(true);
    expect(JSON.parse(parts.map((p) => p.text).join('')).input.text.length).toBe(PART_CHARS * 2 + 5);
  });

  it('records a matched hook under the plugin\'s own matcher, and hands the draw hooks to the engine, writing a user row\'s draw once per id, text and answer and a handoff_compaction call\'s once per id and text', async () => {
    const registered: { pattern: string; matcher?: unknown; hook: (...args: any[]) => any }[] = [];
    recorder(((pattern: string, ...rest: any[]) => void registered.push({ pattern, ...(rest.length === 2 ? { matcher: rest[0] } : {}), hook: rest.at(-1) })) as any, {} as any);
    expect(registered.map((r) => r.pattern)).toEqual([...RECORDED, 'ui.render', 'ui.render', 'ui.render', 'ui.render']);
    expect(registered.filter((r) => r.matcher !== undefined).map((r) => [r.pattern, r.matcher])).toEqual([['session.append', { door: ['delivery', 'prompt', 'command', 'note'] }], ['ui.render', { component: 'UserMessage' }], ['ui.render', { component: 'ToolUse' }], ['ui.render', { component: 'ToolResult' }], ['ui.render', { component: 'AssistantMessage' }]]);
    const draw = registered.at(-4)!, result = registered.at(-2)!, reply = registered.at(-1)!;
    expect(await result.hook({}, { surface: 'terminal', component: 'ToolResult', requestId: 't1', props: { tool: 'mcp__handoff-compaction__handoff_compaction', output: 'Frontier updated. Nothing compacts', isErrored: false } }, async () => 'engine')).toEqual({ type: 'Box', props: { display: 'none' } });
    const row = (isExpanded: boolean) => ({ surface: 'terminal', component: 'UserMessage', requestId: 'm1', props: { text: '[handoff-compaction: facts] Your context was compacted', origin: { kind: 'unclassified' }, isExpanded } });
    const written: string[] = [], $ = { fs: { write: async (_path: string, text: string) => void written.push(text) } };
    expect([await draw.hook($, row(false), async () => 'engine'), await draw.hook($, row(false), async () => 'engine'), await draw.hook($, row(true), async () => 'engine')]).toEqual([{ type: 'Box', props: { display: 'none' } }, { type: 'Box', props: { display: 'none' } }, 'engine']);
    const input = (isExpanded: boolean) => ({ component: 'UserMessage', requestId: 'm1', text: '[handoff-compaction: facts] Your context was compacted', chars: 54, origin: { kind: 'unclassified' }, isExpanded });
    expect(written.map((t) => JSON.parse(t)).map(({ seq: _seq, ...r }) => r)).toEqual([{ id: 0, phase: 'draw', hook: 'ui.render', input: input(false), result: { type: 'Box', props: { display: 'none' } } }, { id: 0, phase: 'draw', hook: 'ui.render', input: input(true), result: 'engine' }]);
    expect(await reply.hook({}, { surface: 'terminal', component: 'AssistantMessage', requestId: 'a1', props: { text: 'The report.', isFirstOfReply: true } }, async () => 'engine')).toBe('engine');
    written.length = 0;
    const use = registered.at(-3)!, called = (tool: string) => ({ surface: 'terminal', component: 'ToolUse', requestId: 'tu-1', props: { tool, input: { next: 'go' }, isErrored: false, isExpanded: false } });
    expect([await use.hook($, called('mcp__handoff-compaction__handoff_compaction'), async () => 'engine'), await use.hook($, called('mcp__handoff-compaction__handoff_compaction'), async () => 'engine'), await use.hook($, called('Read'), async () => 'engine')]).toEqual([expect.objectContaining({ type: 'Box' }), expect.objectContaining({ type: 'Box' }), 'engine']);
    expect(written.map((t) => JSON.parse(t)).map(({ seq: _seq, ...r }) => r)).toEqual([{ id: 0, phase: 'draw', hook: 'ui.render', input: { component: 'ToolUse', requestId: 'tu-1', tool: 'mcp__handoff-compaction__handoff_compaction', isExpanded: false }, result: '● handoff_compaction  writing the frontier' }]);
  });

  it('wraps every event and $ path the adapter uses, every variable it reads and every state key it uses, spelled as Claude Code requires', () => {
    const adapter = readFileSync(join(ROOT, 'plugins/handoff-compaction/hooks/handoff-compaction.ts'), 'utf8');
    expect(new Set(adapter.match(/(?<=\bon\(')[^']+/g))).toEqual(new Set([...RECORDED, DRAWN.event]));
    expect(new Set(adapter.match(/(?<=\$\.)[a-z]+\.[a-zA-Z]+/g))).toEqual(new Set(PATHS));
    expect(new Set(adapter.match(/(?<=\$\.env\.get\(')[^']+/g))).toEqual(new Set(ENV_NAMES));
    expect(new Set(adapter.match(/(?<=\$\.state\.(?:get|set)\(\{ plugin: 'handoff-compaction', key: ')[^']+/g))).toEqual(new Set(STATE_KEYS));
  });
});

describe('sanitize.mjs (R43)', () => {
  const run = (rows: readonly (object | string)[], home: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'fc-sanitize-'));
    for (const row of rows) writeFileSync(join(dir, `${String((typeof row === 'string' ? JSON.parse(row) : row).seq).padStart(6, '0')}.json`), typeof row === 'string' ? row : JSON.stringify(row));
    const out = join(dir, 'out.jsonl');
    const r = spawnSync(process.execPath, [SANITIZE, dir, '--out', out, '--home', home], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
    const text = existsSync(out) ? readFileSync(out, 'utf8') : '';
    rmSync(dir, { recursive: true, force: true });
    return { code: r.status, stderr: r.stderr, text };
  };
  // An invented account: the repo is public, so no real name is written here.
  const home = '/srv/casey';
  const base = [
    { seq: 1, id: 0, phase: 'version', result: { version: '2.1.309' } },
    { seq: 2, id: 1, phase: 'call', path: 'env.get', args: ['HOME'], result: home },
    { seq: 3, id: 1, phase: 'call', path: 'session.id', args: [], result: '6f1c2d3e-0000-4000-8000-123456789abc' },
  ];

  it('replaces the home, the account name, the session id and an email, and exits 0', () => {
    const r = run([...base, { seq: 4, id: 1, phase: 'start', hook: 'tool.call', input: { path: `${home}/x`, who: 'casey', by: 'Casey', mail: 'casey.k@corp.example', session: '6f1c2d3e-0000-4000-8000-123456789abc' } }], home);
    expect(r.stderr).toBe('');
    expect(r.code).toBe(0);
    expect(r.text).toContain('/HOME/x');
    expect(r.text).toContain('"who":"user"');
    expect(r.text).toContain('"by":"user"'); // the account name in any case
    expect(r.text).toContain('"mail":"user@example.invalid"');
    expect(r.text).toContain('"session":"00000000-0000-0000-0000-000000000000"');
    expect(r.text).not.toMatch(/casey|corp\.example|6f1c2d3e/i);
  });

  it('exits 1 naming the row when an email the replacer missed survives', () => {
    const r = run([...base, { seq: 4, id: 1, phase: 'start', hook: 'prompt.submit', input: { text: 'write to zoë@corp.example' } }], home);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('sanitize: row 4: an email address survives sanitizing');
    expect(r.text).toBe('');
  });

  it('exits 1 naming a missing row', () => {
    const r = run([base[0]!, { seq: 3, id: 1, phase: 'start', hook: 'x' }], home);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('sanitize: row 2 missing');
  });
});

describe('the replay sanitizer\'s leak check', () => {
  it('names a home under any common prefix, not only /home and /Users', async () => {
    // @ts-expect-error sanitize.mjs is an untyped dev script
    const { leaks } = await import('../scripts/replay/sanitize.mjs');
    for (const path of ['/root/x', '/var/home/someone/x', '/home/someone/x', '/Users/someone/x']) expect(leaks({ v: path }, { names: [] }), path).not.toEqual([]);
  });
});
