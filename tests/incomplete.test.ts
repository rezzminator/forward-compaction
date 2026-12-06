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

describe("a call with reply ends the turn: the plugin answers the party's next request with the reply", () => {
  const ENGINE = { type: 'engine', ref: 0 };
  const NOTHING = { type: 'Box', props: { display: 'none' } };
  const REPLY = 'reading on after the frontier';
  const FINAL = 'All three parsers ship.\n\nThe gate is green.';
  const MAIN_LINE = 'Your reply is delivered word for word as your final message to the user, and your turn ends with it: write nothing after this call.';
  const SUB_LINE = 'Your message is delivered word for word as your final message to your parent, and your run ends with it: write nothing after this call.';
  const RAISE = '[forward-compaction: a message arrived] A message above came during your last reply and is not acted on yet.';
  const replying = (f: Fake, args: Record<string, unknown> = { reply: FINAL }, agentId?: string) => f.dispatch('tool.call', { tool: FORWARD, tool_use_id: 'tu-h', ...(agentId ? { agentId } : {}), ...SECTIONS, ...args }, async () => ({ result: 'not ours' }));
  const ask = (f: Fake, trigger = 'auto', agentId?: string) => f.dispatch('session.compact', { trigger, messages: transcript().slice(0, 4), ...(agentId ? { agentId } : {}) }, async () => ({ skip: 'native ran' }));
  const ended = (f: Fake, agentId?: string, reason = 'answer') => f.dispatch('turn.complete', { reason, answer: FINAL, durationMs: 1, isAborted: reason === 'aborted', turnId: 't1', ...(agentId ? { agentId } : {}) }, async () => ({ text: FINAL }));
  const asks = async (f: Fake) => (await rows(f)).filter((row) => row.event === 'compact').map((row) => [row.party, row.decision, row.why]);
  const replyRows = async (f: Fake) => (await rows(f)).filter((row) => typeof row.event === 'string' && (row.event.startsWith('reply-') || row.event === 'raised')).map(({ ts: _ts, version: _v, session: _s, ...row }) => row);
  /** The party's next request: what the hook returned, and whether the model was asked. */
  const request = async (f: Fake, agentId?: string) => {
    let asked = false;
    const from = f.yielded.length;
    const result = await f.dispatch('turn.step', { turnId: 't1', index: 1, model: 'claude-sonnet-4-5', messageCount: 6, ...(agentId ? { agentId } : {}) }, async () => ((asked = true), { turnId: 't1', index: 1, answer: 'the model wrote this', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 1, cache_read_input_tokens: 30_000, cache_creation_input_tokens: 0, output_tokens: 9 } }));
    return { asked, result, chunks: f.yielded.slice(from) };
  };
  const delivered = (text = FINAL) => ({ asked: false, result: { turnId: 't1', index: 1, answer: text, toolUses: [], stopReason: 'end_turn', usage: null }, chunks: [{ kind: 'text', index: 0, text }, { kind: 'stop', stopReason: 'end_turn', usage: null }] });
  const NOTE = '<task-notification>shell b7 finished</task-notification>';
  const delivery = (f: Fake, agentId?: string) => f.dispatch('session.append', { door: 'delivery', origin: { kind: 'task-notification' }, uuid: 'u-note', ...(agentId ? { agentId } : {}), message: { type: 'user', role: 'user', content: [{ type: 'text', text: NOTE }] } }, async (e) => e);
  /** A task notification joining a party, as Claude Code runs it: main's is submitted (`prompt.submit`, origin task-notification), inside whose `next` it enters as a delivery; a sub-agent's is delivered. */
  const notify = (f: Fake, agentId?: string) => (agentId ? delivery(f, agentId) : f.dispatch('prompt.submit', { text: NOTE, origin: { kind: 'task-notification' } }, async () => (await delivery(f), { text: NOTE, origin: { kind: 'task-notification' } })));

  it("installs a main call past its ask point at the ask, then answers main's next request with the reply byte for byte, and the turn ends with nothing raised", async () => {
    const f = await begin();
    await step(f, 64_000);
    expect((await replying(f)).result.split('\n').slice(6, 8)).toEqual(["Frontier stored. It installs at Claude Code's compaction ask before your reply is delivered, or when the turn ends if no ask comes first. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried.", MAIN_LINE]);
    expect(fromFacts(await ask(f)).slice(2).map((m) => m.text)).toEqual([REPLY]);
    expect(await request(f)).toEqual(delivered());
    await ended(f);
    expect([f.compactCalls, f.submitCalls]).toEqual([[], []]);
    expect(await asks(f)).toEqual([['main', 'install', 'stored']]);
    expect(await replyRows(f)).toEqual([{ event: 'reply-delivered', party: 'main', chars: FINAL.length, joined: 0, raise: false }]);
  });

  it('delivers the reply when no ask came before the request, then the turn end installs with the reply kept, and its copy draws nothing', async () => {
    const draw = (requestId: string, text = FINAL) => f.dispatch('ui.render', { surface: 'terminal', component: 'AssistantMessage', requestId, props: { text, isFirstOfReply: true } }, async () => ENGINE);
    const f = await begin();
    await step(f, 64_000);
    await replying(f);
    expect(await request(f)).toEqual(delivered());
    expect(await draw('m-reply')).toBe(ENGINE);
    await ended(f);
    expect(f.compactCalls).toEqual([[]]);
    const wake = await f.dispatch('session.compact', { trigger: 'plugin', messages: [...transcript().slice(0, 4), { role: 'assistant', text: FINAL, toolUses: [], handle: 'h5' }] }, async () => ({ skip: 'native ran' }));
    expect(fromFacts(wake).slice(2).map((m) => m.text)).toEqual([REPLY, FINAL]);
    expect([await draw('m-copy'), await draw('m-copy'), await draw('m-reply'), await draw('m-other', 'another reply')]).toEqual([NOTHING, NOTHING, ENGINE, ENGINE]);
    expect(await asks(f)).toEqual([['main', 'install', 'stored']]);
  });

  it('delivers a reply call that compacts nothing, with no install', async () => {
    const f = await begin();
    await step(f, 20_000);
    expect((await replying(f)).result.split('\n').slice(6, 8)).toEqual(['Frontier updated. Nothing compacts: your context is still too small for a compaction to pay, and stays as it is.', MAIN_LINE]);
    expect(await request(f)).toEqual(delivered());
    await ended(f);
    expect(f.compactCalls).toEqual([]);
  });

  it("delivers main's reply when a message joined after the call, then raises it again once the turn completed, its row folded to one dim line, and the facts quoting the message draw nothing where its own row is drawn", async () => {
    const state = new Map<string, { value: unknown; version: number }>();
    const f = await begin({ state });
    await step(f, 64_000);
    await replying(f);
    await notify(f);
    const facts = (await ask(f)).messages[0].text;
    expect(facts.split('\n\n')[1]).toBe(`## Arrived after you wrote your frontier: you have not read these yet\n### 2026-10-23T12:00:00.000Z (task-notification)\n${NOTE}`);
    await f.dispatch('session.append', { door: 'note', origin: { kind: 'engine' }, uuid: 'u-facts', message: { type: 'user', role: 'user', content: [{ type: 'text', text: facts }] } }, async (e) => e);
    // Claude Code draws a user row quoting a task notification as that notification's line (seen live on 2.1.336): the facts row's drawing then carries the line, not the facts' opening.
    const line = (g: Fake, requestId: string, kind: string) => g.dispatch('ui.render', { surface: 'terminal', component: 'UserMessage', requestId, props: { text: 'shell b7 finished', origin: { kind }, isExpanded: false } }, async () => ENGINE);
    expect([await line(f, 'u-note', 'task-notification'), await line(f, 'u-facts', 'unclassified')]).toEqual([ENGINE, NOTHING]);
    const reloaded = await begin({ state }), resumed = await begin();
    expect([await line(reloaded, 'u-note', 'task-notification'), await line(reloaded, 'u-facts', 'unclassified'), await line(resumed, 'u-facts', 'unclassified')]).toEqual([ENGINE, NOTHING, ENGINE]);
    expect(await request(f)).toEqual(delivered());
    expect(f.submitCalls).toEqual([]);
    await ended(f);
    expect(f.submitCalls).toEqual([{ text: RAISE }]);
    // Claude Code draws a plugin's prompt under its own label, expanded when the body fits the label's cap (seen live on 2.1.336): the raise folds either way.
    const drawn = (kind: string, isExpanded = false) => f.dispatch('ui.render', { surface: 'terminal', component: 'UserMessage', requestId: 'u-raise', props: { text: RAISE, origin: { kind }, isExpanded } }, async () => ENGINE);
    const folded = { type: 'Box', props: { marginTop: 1 }, children: [{ type: 'Text', props: { dimColor: true }, children: ['forward-compaction raised a message that arrived while the reply was being written: answered next'] }] };
    expect([await drawn('plugin'), await drawn('plugin', true), await drawn('composer')]).toEqual([folded, folded, ENGINE]);
    expect(await replyRows(f)).toEqual([{ event: 'reply-delivered', party: 'main', chars: FINAL.length, joined: 1, raise: true }, { event: 'raised', party: 'main' }]);
  });

  it("answers a sub-agent's next request with its message, which ends its run", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 64_000, A1);
    expect((await replying(f, { reply: FINAL }, A1)).result.split('\n').slice(6, 8)).toEqual(["Frontier stored. It installs at Claude Code's compaction ask before your message is delivered, or at its next ask if a later message resumes you. The newest messages after this call that fit are kept verbatim behind it, the rest named as not carried.", SUB_LINE]);
    expect(fromFacts(await ask(f, 'auto', A1)).slice(2).map((m) => m.text)).toEqual([REPLY]);
    expect(await request(f, A1)).toEqual(delivered());
    await ended(f, A1);
    expect(await request(f, A1)).toMatchObject({ asked: true, chunks: [] });
    expect(await replyRows(f)).toEqual([{ event: 'reply-delivered', party: `agent:${A1}`, chars: FINAL.length, joined: 0, raise: false }]);
  });

  it("passes a sub-agent's request to its model when a message joined it after the call, and drops the reply", async () => {
    const f = await begin();
    await spawn(f);
    await step(f, 64_000, A1);
    await replying(f, { reply: FINAL }, A1);
    await notify(f, A1);
    expect(await request(f, A1)).toMatchObject({ asked: true, chunks: [] });
    expect(await request(f, A1)).toMatchObject({ asked: true, chunks: [] });
    expect(await replyRows(f)).toEqual([{ event: 'reply-passed', party: `agent:${A1}`, joined: 1 }]);
  });

  it('drops a reply its turn ended before delivering, so the next turn is never answered with it', async () => {
    const f = await begin();
    await step(f, 64_000);
    await replying(f);
    await ended(f, undefined, 'aborted');
    expect(await request(f)).toMatchObject({ asked: true, chunks: [] });
    expect(await replyRows(f)).toEqual([{ event: 'reply-dropped', party: 'main', reason: 'aborted' }]);
  });

  it.each([
    ['a blank reply', { reply: '  ' }],
    ['no reply', {}],
  ])('passes the next request to the model after a call with %s', async (_name, args) => {
    const f = await begin();
    await step(f, 64_000);
    await replying(f, args);
    expect(await request(f)).toMatchObject({ asked: true, chunks: [] });
  });

  it("installs a frontier an interrupted turn left stored at the next prompt's first ask, and the kept prompt's copy is no new message and draws nothing, the call's row and the copy drawn the same after a plugin reload", async () => {
    const NEXT = 'now ship the parser';
    const drawUser = (requestId: string, text = NEXT, g: Fake = f) => g.dispatch('ui.render', { surface: 'terminal', component: 'UserMessage', requestId, props: { text, origin: { kind: 'composer' }, isExpanded: false } }, async () => ENGINE);
    const drawCall = (g: Fake) => g.dispatch('ui.render', { surface: 'terminal', component: 'ToolUse', requestId: 'tu-2', props: { tool: FORWARD, input: SECTIONS, output: receipt, isErrored: false, isExpanded: false } }, async () => ENGINE);
    let receipt = '';
    const state = new Map<string, { value: unknown; version: number }>();
    const f = await begin({ state });
    await step(f, 64_000);
    await replying(f, {});
    await f.dispatch('turn.complete', { reason: 'aborted', answer: '', durationMs: 1, isAborted: true, turnId: 't1' }, async () => ({ text: '' }));
    expect(f.compactCalls).toEqual([]);
    await typePrompt(f, NEXT);
    expect(await drawUser('placeholder')).toBe(ENGINE); // a typed prompt draws under a placeholder id until its row is appended, and under its row's uuid after (recorded on Claude Code 2.1.325), which can come after the install
    const wake = await f.dispatch('session.compact', { trigger: 'auto', messages: [...transcript().slice(0, 4), { role: 'user', text: NEXT, toolUses: [], handle: 'h5' }] }, async () => ({ skip: 'native ran' }));
    expect(fromFacts(wake).slice(2).map((m) => m.text)).toEqual([REPLY, NEXT]);
    await f.dispatch('session.append', { door: 'prompt', origin: { kind: 'composer' }, uuid: 'u-copy', message: { type: 'user', role: 'user', content: [{ type: 'text', text: NEXT }] } }, async (e) => e);
    expect([await drawUser(`u-${NEXT}`), await drawUser('u-copy'), await drawUser('u-copy'), await drawUser('placeholder'), await drawUser('u-other', 'another prompt')]).toEqual([ENGINE, NOTHING, NOTHING, ENGINE, ENGINE]);
    for (const tokens of [20_000, 21_000, 64_000]) await step(f, tokens);
    receipt = (await store(f, undefined, 'tu-2')).result;
    const call = await drawCall(f);
    expect(JSON.stringify(call)).toContain('frontier stored');
    const reloaded = await begin({ state });
    expect([await drawUser('u-copy', NEXT, reloaded), await drawUser(`u-${NEXT}`, NEXT, reloaded), await drawCall(reloaded)]).toEqual([NOTHING, ENGINE, call]);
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
});
