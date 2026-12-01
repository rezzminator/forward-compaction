// A frontier without its objective or next, and a call a broken field may have ended early, are stored, never refused: the install waits one request for the rest, then the frontier installs as it is, its wake naming what it lacks.
import { afterEach, describe, expect, it } from 'vitest';
import { begin, cleanup, fromFacts, rows, spawn, step, store, transcript, A1, FORWARD, SECTIONS, type Fake } from './fakes/session.ts';
import { typePrompt } from './fakes/engine.ts';

afterEach(cleanup);

describe('an unfinished call is stored, and its install waits one request for the rest', () => {
  const HELD = "forward-compaction: holding Claude Code's compaction for main for one request: its forward_compaction call arrived broken or without its objective or next, and its next request can send the rest";
  const INSIDE = 'inside this turn: what you have read is gone then, and the rest of the turn, your reply to the user included, is written from the frontier. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried.';
  const cutOff = (f: Fake, id = 'tu-h') => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: id, objective: 'Ship U5, cut off mid-wo' }, async () => ({ result: 'not ours' }));
  const answer = (f: Fake, turnId: string) => f.dispatch('turn.complete', { reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId }, async () => ({ text: 'done' }));
  const ask = (f: Fake, id = 'tu-h') => f.dispatch('session.compact', { trigger: 'auto', messages: transcript(id) }, async () => ({ skip: 'native ran' }));
  const asks = async (f: Fake) => (await rows(f)).filter((row) => row.event === 'compact').map((row) => [row.decision, row.why, row.incomplete ?? null]);

  it('answers with what is missing, holds one ask, then installs with a wake naming it, and warns', async () => {
    const f = await begin();
    await step(f, 64_000);
    const r = await cutOff(f);
    expect(r.result.split('\n').slice(0, 4)).toEqual([
      'objective set',
      'Frontier: 23 characters in 0 items',
      'Storage: none',
      `Frontier stored, without next: send it before it installs, or the wake names it missing. It installs after your next request, ${INSIDE}`,
    ]);
    expect(await ask(f)).toEqual({ skip: HELD });
    await step(f, 64_500);
    const wake = await ask(f);
    expect(wake.messages[1].text.split('\n\n').slice(1, 3)).toEqual(['=== frontier ===\n## Objective\nShip U5, cut off mid-wo\n=== end of frontier ===', "Your frontier has no next: re-establish it from the user's messages and the messages below, and send it in your next forward_compaction call."]);
    const r2 = await rows(f);
    expect(r2.filter((row) => row.event === 'stored').map((row) => [row.waits ?? null, row.incomplete ?? null])).toEqual([[true, ['next']]]);
    expect(await asks(f)).toEqual([['skip', 'unfinished', null], ['install', 'stored', ['next']]]);
    expect(r2.filter((row) => row.event === 'said').map((row) => row.line)).toContain("main's frontier installed without next: its wake asks the model to re-establish it.");
  });

  it('holds one ask for a call whose list arrived broken, and the call that sends the rest installs at the next ask, complete', async () => {
    const f = await begin();
    await step(f, 64_000);
    const cut = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', objective: 'Ship U5.', orders: '\n<parameter name="add">["No git writes."]' }, async () => ({ result: 'not ours' }));
    expect(cut.result.split('\n').slice(0, 6)).toEqual([
      'objective set',
      'Added to orders: [1]',
      "orders arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed.",
      'Frontier: 22 characters in 1 items (orders 1)',
      'Storage: none',
      `Frontier stored, without next: send it before it installs, or the wake names it missing. A broken field can end a call early: if the lines above lack something you meant to send, send it before it installs. It installs after your next request, ${INSIDE}`,
    ]);
    expect(await ask(f)).toEqual({ skip: HELD });
    await step(f, 64_500);
    const rest = await store(f, undefined, 'tu-h2');
    expect(rest.result.split('\n').slice(0, 4)).toEqual(['objective unchanged', 'Added to done: [1]', 'Added to remaining: [1]', 'next set']);
    expect(rest.result.split('\n')[6]).toBe(`Frontier stored. It installs before your next request, ${INSIDE} This call applied on top of your earlier one since the last wake.`);
    const wake = await ask(f, 'tu-h2');
    expect(wake.messages[1].text).toContain('## Next\nWire session.compact.');
    expect(wake.messages[1].text).not.toContain('Your frontier has no');
    const r2 = await rows(f);
    expect(r2.filter((row) => row.event === 'stored').map((row) => [row.waits ?? null, row.incomplete ?? null])).toEqual([[true, ['next']], [null, null]]);
    expect(await asks(f)).toEqual([['skip', 'unfinished', null], ['install', 'stored', null]]);
  });

  const UNPARSED = '{"objective": "Ship U5.", "next": "Write the report.", "done": {"add":["Parser merged."], "findings": {"add":["Plan in plan.md."]}}'; // one closer short of JSON: done never closes
  it.each([
    ['whose broken field had an argument after it', { objective: 'Ship U5.', done: '{"add":["Parser merged."]', next: 'Write the report.' }, [
      'objective set',
      'Added to done: [1]',
      'next set',
      "done arrived as text whose JSON was broken: repaired and read, this result's lines show what it changed.",
      'Frontier: 39 characters in 1 items (done 1)',
    ]],
    ['whose whole input Claude Code could not parse, one closer short before its last argument', { __unparsedToolInput: { raw: UNPARSED, len: UNPARSED.length } }, [
      'objective set',
      'Added to done: [1]',
      'Added to findings: [1]',
      'next set',
      "This call's arguments arrived as JSON that did not parse: repaired and read, this result's lines show what they changed.",
      'findings arrived inside done, beside its operations: taken out as its own field.',
      'Frontier: 55 characters in 2 items (done 1, findings 1)',
    ]],
  ])('installs at the very next ask a call %s, so the turn end keeps no reply behind a second install', async (_name, args, lines) => {
    const f = await begin();
    await step(f, 64_000);
    const whole = await f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', ...args }, async () => ({ result: 'not ours' }));
    expect(whole.result.split('\n').slice(0, lines.length + 2)).toEqual([...lines, 'Storage: none', `Frontier stored. It installs before your next request, ${INSIDE}`]);
    const wake = await ask(f);
    expect(wake.messages[1].text).toContain('## Next\nWrite the report.');
    await step(f, 30_000);
    await answer(f, 't1');
    expect(f.compactCalls).toEqual([]);
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.waits ?? null, row.incomplete ?? null])).toEqual([[null, null]]);
    expect(await asks(f)).toEqual([['install', 'stored', null]]);
  });

  it("installs at main's turn end like a complete one, and a later call that sends next completes it", async () => {
    const f = await begin();
    await step(f, 64_000);
    await cutOff(f);
    expect((await store(f, undefined, 'tu-h2')).result.split('\n').slice(0, 4)).toEqual(['objective replaced', 'Added to done: [1]', 'Added to remaining: [1]', 'next set']);
    await answer(f, 't1');
    expect(f.compactCalls).toEqual([[]]);
    const f2 = await begin();
    await step(f2, 64_000);
    await cutOff(f2);
    await answer(f2, 't1');
    expect(f2.compactCalls).toEqual([[]]);
  });
});

describe('a call that sets reply_next holds one ask for the reply, and installs at the turn end or at the next ask', () => {
  const HELD = "forward-compaction: holding Claude Code's compaction for main for one request: its forward_compaction call set reply_next, so its reply to the user is written on its whole context and its frontier installs when the turn ends";
  const RECEIPT = 'Frontier stored. It installs when the turn ends: your next message, your reply to the user, is written on everything you have read. A tool call before that reply lets it install before a later request instead, and what you have read is gone then. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried.';
  const ENGINE = { type: 'engine', ref: 0 };
  const NOTHING = { type: 'Box', props: { display: 'none' } };
  const REPLY = 'reading on after the frontier';
  const replying = (f: Fake, args: Record<string, unknown> = { reply_next: true }, agentId?: string) => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', ...(agentId ? { agentId } : {}), ...SECTIONS, ...args }, async () => ({ result: 'not ours' }));
  const ask = (f: Fake, trigger = 'auto', agentId?: string) => f.dispatch('session.compact', { trigger, messages: transcript().slice(0, 4), ...(agentId ? { agentId } : {}) }, async () => ({ skip: 'native ran' }));
  const answer = (f: Fake) => f.dispatch('turn.complete', { reason: 'answer', answer: REPLY, durationMs: 1, isAborted: false, turnId: 't1' }, async () => ({ text: REPLY }));
  const asks = async (f: Fake) => (await rows(f)).filter((row) => row.event === 'compact').map((row) => [row.party, row.decision, row.why]);
  const SUB_HELD = "forward-compaction: holding Claude Code's compaction for general-purpose a1b2c3 for one request: its forward_compaction call set reply_next, so its report to its parent is written on its whole context and its frontier installs before its next run, if a later message resumes it";
  const REPORTED = 'Frontier stored. It installs before your next run, if a later message resumes you: your next message, your report to your parent, is written on everything you have read. A tool call before that report lets it install before a later request instead, and what you have read is gone then. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried.';
  const RESUME = 'Which file named the port?';
  const ended = (f: Fake) => f.dispatch('turn.complete', { reason: 'answer', answer: REPLY, durationMs: 1, isAborted: false, turnId: 't1', agentId: A1 }, async () => ({ text: REPLY }));
  const resumed = async (f: Fake) => {
    await f.dispatch('agent.spawn', { tool_use_id: 'tu-resume', prompt: RESUME, description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' }, resume: { agentId: A1 } }, async () => ({ model: 'sonnet', agentId: A1 }));
    await f.dispatch('turn.start', { text: RESUME, turnId: 't2', agentId: A1 }, async () => ({})); // the resumed run begins with the same message
  };
  const resumeAsk = (f: Fake) => f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: [...transcript().slice(0, 4), { role: 'user', text: RESUME, toolUses: [], handle: 'h4' }] }, async () => ({ skip: 'native ran' }));
  const draw = (f: Fake, requestId: string, text = REPLY) => f.dispatch('ui.render', { surface: 'terminal', component: 'AssistantMessage', requestId, props: { text, isFirstOfReply: true } }, async () => ENGINE);

  it("holds the ask before the reply, the turn end installs with the reply kept, and the reply's copy draws nothing", async () => {
    const f = await begin();
    await step(f, 64_000);
    expect((await replying(f)).result.split('\n')[6]).toBe(RECEIPT);
    expect(await ask(f)).toEqual({ skip: HELD });
    await step(f, 66_000);
    expect(await draw(f, 'm-reply')).toBe(ENGINE);
    await answer(f);
    expect(f.compactCalls).toEqual([[]]);
    const wake = await ask(f, 'plugin');
    expect(fromFacts(wake).slice(2).map((m) => m.text)).toEqual([REPLY]);
    expect([await draw(f, 'm-copy'), await draw(f, 'm-copy'), await draw(f, 'm-reply'), await draw(f, 'm-later'), await draw(f, 'm-other', 'another reply')]).toEqual([NOTHING, NOTHING, ENGINE, ENGINE, ENGINE]);
    expect(await asks(f)).toEqual([['main', 'skip', 'reply-next'], ['main', 'install', 'stored']]);
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.replyNext ?? null, row.waits ?? null])).toEqual([[true, null]]);
  });

  it('installs at the turn end a reply_next call made after an install earlier in the same turn, the reply kept', async () => {
    const f = await begin();
    await step(f, 64_000);
    await store(f, undefined, 'tu-1');
    await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-1') }, async () => ({ skip: 'native ran' }));
    for (const tokens of [20_000, 21_000, 64_000]) await step(f, tokens);
    await replying(f);
    expect(await ask(f)).toEqual({ skip: HELD });
    await step(f, 66_000);
    await answer(f);
    expect(f.compactCalls).toEqual([[]]);
    expect(fromFacts(await ask(f, 'plugin')).slice(2).map((m) => m.text)).toEqual([REPLY]);
    expect(await asks(f)).toEqual([['main', 'install', 'stored'], ['main', 'skip', 'reply-next'], ['main', 'install', 'stored']]);
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.replyNext ?? null, row.compacts])).toEqual([[null, true], [true, true]]);
  });

  it("installs a frontier an interrupted turn left stored at the next prompt's first ask, and the kept prompt's copy is no new message and draws nothing", async () => {
    const NEXT = 'now ship the parser';
    const drawUser = (requestId: string, text = NEXT) => f.dispatch('ui.render', { surface: 'terminal', component: 'UserMessage', requestId, props: { text, origin: { kind: 'composer' }, isExpanded: false } }, async () => ENGINE);
    const f = await begin();
    await step(f, 64_000);
    await replying(f);
    expect(await ask(f)).toEqual({ skip: HELD });
    await step(f, 66_000);
    await f.dispatch('turn.complete', { reason: 'aborted', answer: '', durationMs: 1, isAborted: true, turnId: 't1' }, async () => ({ text: '' }));
    expect(f.compactCalls).toEqual([]);
    await typePrompt(f, NEXT);
    expect(await drawUser('placeholder')).toBe(ENGINE); // a typed prompt draws under a placeholder id until its row is appended, and under its row's uuid after (recorded on Claude Code 2.1.325), which can come after the install
    const wake = await f.dispatch('session.compact', { trigger: 'auto', messages: [...transcript().slice(0, 4), { role: 'user', text: NEXT, toolUses: [], handle: 'h5' }] }, async () => ({ skip: 'native ran' }));
    expect(fromFacts(wake).slice(2).map((m) => m.text)).toEqual([REPLY, NEXT]);
    await f.dispatch('session.append', { door: 'prompt', origin: { kind: 'composer' }, uuid: 'u-copy', message: { type: 'user', role: 'user', content: [{ type: 'text', text: NEXT }] } }, async (e) => e);
    expect([await drawUser(`u-${NEXT}`), await drawUser('u-copy'), await drawUser('u-copy'), await drawUser('placeholder'), await drawUser('u-other', 'another prompt')]).toEqual([ENGINE, NOTHING, NOTHING, ENGINE, ENGINE]);
    for (const tokens of [20_000, 21_000, 64_000]) await step(f, tokens);
    await store(f, undefined, 'tu-2');
    const next = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-2') }, async () => ({ skip: 'native ran' }));
    expect(fromFacts(next)[0]!.text.split(NEXT).length - 1).toBe(1);
  });

  it("keeps a prompt a mechanical wake kept verbatim as one message: its copy is no new message and draws nothing", async () => {
    const NEXT = 'now ship the parser';
    const drawUser = (requestId: string) => f.dispatch('ui.render', { surface: 'terminal', component: 'UserMessage', requestId, props: { text: NEXT, origin: { kind: 'composer' }, isExpanded: false } }, async () => ENGINE);
    let live = 12_000; // main's live window in characters (`$.session.messages({ as: 'api' })`), so the wake measures a ratio and keeps a tail
    const f = await begin({ messages: () => [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(live) }] }] });
    await step(f, 64_000);
    await typePrompt(f, NEXT);
    live = 300_000;
    await step(f, 125_000);
    const wake = await f.dispatch('session.compact', { trigger: 'auto', messages: [...transcript().slice(0, 4), { role: 'user', text: NEXT, toolUses: [], handle: 'h5' }] }, async () => ({ skip: 'native ran' }));
    expect([wake.messages[1].text.startsWith('[forward-compaction: no frontier written by the model]'), wake.messages.at(-1).text]).toEqual([true, NEXT]);
    await f.dispatch('session.append', { door: 'prompt', origin: { kind: 'composer' }, uuid: 'u-copy', message: { type: 'user', role: 'user', content: [{ type: 'text', text: NEXT }] } }, async (e) => e);
    expect([await drawUser(`u-${NEXT}`), await drawUser('u-copy')]).toEqual([ENGINE, NOTHING]);
    for (const tokens of [20_000, 21_000, 64_000]) await step(f, tokens);
    await store(f, undefined, 'tu-2');
    const next = await f.dispatch('session.compact', { trigger: 'auto', messages: transcript('tu-2') }, async () => ({ skip: 'native ran' }));
    expect(fromFacts(next)[0]!.text.split(NEXT).length - 1).toBe(1);
  });

  it('draws a kept reply this process never drew before the install, as a resumed or reloaded chat draws it', async () => {
    const f = await begin();
    await step(f, 64_000);
    await replying(f);
    await ask(f);
    await answer(f);
    await ask(f, 'plugin');
    expect(await draw(f, 'm-copy')).toBe(ENGINE);
  });

  it('installs at the next ask when the held request makes a tool call instead of the reply', async () => {
    const f = await begin();
    await step(f, 64_000);
    await replying(f);
    expect(await ask(f)).toEqual({ skip: HELD });
    await step(f, 66_000);
    expect(fromFacts(await ask(f)).slice(2).map((m) => m.text)).toEqual([REPLY]);
    await answer(f);
    expect(f.compactCalls).toEqual([]);
    expect(await asks(f)).toEqual([['main', 'skip', 'reply-next'], ['main', 'install', 'stored']]);
  });

  it("holds a sub-agent's ask before its report, keeps the frontier stored through its run's end, and installs it at the first ask of the run a later message resumes, the report kept and the message delivered", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 64_000, A1);
    expect((await replying(f, { reply_next: true }, A1)).result.split('\n')[6]).toBe(REPORTED);
    expect(await ask(f, 'auto', A1)).toEqual({ skip: SUB_HELD });
    await step(f, 66_000, A1);
    await ended(f);
    expect(f.compactCalls).toEqual([]);
    await resumed(f);
    expect(fromFacts(await resumeAsk(f)).slice(2).map((m) => m.text)).toEqual([REPLY, RESUME]);
    expect(await asks(f)).toEqual([[`agent:${A1}`, 'skip', 'reply-next'], [`agent:${A1}`, 'install', 'stored']]);
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.party, row.replyNext ?? null])).toEqual([[`agent:${A1}`, true]]);
  });

  it("installs a sub-agent's frontier at its next ask when the held request makes a tool call instead of the report", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 64_000, A1);
    await replying(f, { reply_next: true }, A1);
    expect(await ask(f, 'auto', A1)).toEqual({ skip: SUB_HELD });
    await step(f, 66_000, A1);
    expect(fromFacts(await ask(f, 'auto', A1)).slice(2).map((m) => m.text)).toEqual([REPLY]);
    expect(await asks(f)).toEqual([[`agent:${A1}`, 'skip', 'reply-next'], [`agent:${A1}`, 'install', 'stored']]);
  });

  it("ends a sub-agent's reply_next hold when its run ends before any ask came, so the first ask of the run a later message resumes installs", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 50_000, A1);
    await replying(f, { reply_next: true }, A1);
    await step(f, 52_000, A1);
    await ended(f);
    await resumed(f);
    await step(f, 64_000, A1);
    expect(fromFacts(await resumeAsk(f)).slice(2).map((m) => m.text)).toEqual([REPLY, RESUME]);
    expect(await asks(f)).toEqual([[`agent:${A1}`, 'install', 'stored']]);
  });

  it("holds nothing for a sub-agent's call below its ask point, so the first ask once its run grows past that point installs", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 50_000, A1);
    await replying(f, { reply_next: true }, A1);
    await step(f, 64_000, A1);
    expect(fromFacts(await ask(f, 'auto', A1)).slice(2).map((m) => m.text)).toEqual([REPLY]);
    expect(await asks(f)).toEqual([[`agent:${A1}`, 'install', 'stored']]);
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.party, row.replyNext ?? null])).toEqual([[`agent:${A1}`, null]]);
  });

  it.each([
    ['reply_next false', { reply_next: false }, undefined],
    ['no reply_next', {}, undefined],
    ["a sub-agent's call without reply_next", {}, A1],
  ])('installs at the very next ask with %s, as a call without it does', async (_name, args, agentId) => {
    const f = await begin();
    if (agentId !== undefined) await spawn(f, agentId);
    await step(f, 64_000, agentId);
    await replying(f, args, agentId);
    expect(fromFacts(await ask(f, 'auto', agentId)).slice(2).map((m) => m.text)).toEqual([REPLY]);
    expect(await asks(f)).toEqual([[agentId === undefined ? 'main' : `agent:${agentId}`, 'install', 'stored']]);
    expect((await rows(f)).filter((row) => row.event === 'stored').map((row) => row.replyNext ?? null)).toEqual([null]);
  });
});
