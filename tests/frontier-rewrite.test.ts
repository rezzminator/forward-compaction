import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine, usage, type FileEntry, type Script } from './fakes/engine.ts';
import { rows } from './fakes/session.ts';
import { parseCall } from '../plugins/handoff-compaction/src/frontier.ts';
import { oversized, replacedSave, replacedText, mentionsReplaced, rewriteApply, rewriteReceipt, rewriteWake } from '../plugins/handoff-compaction/src/frontier-rewrite.ts';
import { attentionBlock, ATTENTION_HEAD } from '../plugins/handoff-compaction/src/frontier-rewrite-text.ts';
import { emptyHeld, type Held } from '../plugins/handoff-compaction/src/lists.ts';
import type { Fs } from '../plugins/handoff-compaction/src/disk.ts';

/** A frontier of 77 characters, 39 tokens at 2 a token: two orders, a done and a remaining item, objective and next, two rounds passed. */
const held = (): Held => ({
  ...emptyHeld(),
  objective: 'Ship U5.',
  next: 'Wire session.compact.',
  rounds: 2,
  lists: { ...emptyHeld().lists, orders: { next_id: 3, items: [{ id: 1, text: 'Never push.', round: 1 }, { id: 2, text: 'Tests in tests/.' }] }, done: { next_id: 2, items: [{ id: 1, text: 'The fake.' }] }, remaining: { next_id: 3, items: [{ id: 2, text: 'The adapter.' }] } },
});
const NOW = Date.UTC(2026, 11, 18), ADDED = '2026-12-18T00:00:00.000Z';

describe('oversized: the stored frontier against HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS', () => {
  const sized = (chars: number): Held => ({ ...emptyHeld(), objective: 'o'.repeat(chars) });
  it('is over only past the limit, a token being 2 characters rounded up, at the limit and one token either side; a limit of 0 or no frontier is never over', () => {
    expect([18, 20, 21, 22].map((chars) => oversized(sized(chars), 10))).toEqual([false, false, true, true]);
    expect([oversized(sized(100_000), 0), oversized(undefined, 10)]).toEqual([false, false]);
  });
});

describe('rewriteApply: a frontier_rewrite call replaces the whole frontier', () => {
  it('replaces every list by the texts sent, a copied item number cut from a text, numbers going on, empties a list left out, drops an objective left out, and notes each entry read another way', () => {
    const applied = rewriteApply(held(), parseCall({ orders: ['[1] Never push.'], done: { add: ['The fake, merged.'] }, findings: ['x', 7], next: 'Run it.', keep_skills: [] }), NOW);
    const fresh = (id: number, text: string) => ({ id, text, round: 2, added: ADDED });
    expect(applied.held).toEqual({
      next: 'Run it.', rounds: 2, storage: [],
      lists: { orders: { next_id: 4, items: [fresh(3, 'Never push.')] }, decisions: { next_id: 1, items: [] }, done: { next_id: 3, items: [fresh(2, 'The fake, merged.')] }, remaining: { next_id: 3, items: [] }, blocked: { next_id: 1, items: [] }, findings: { next_id: 2, items: [fresh(1, 'x')] } },
    });
    expect(applied.notes).toEqual(['done was sent as changes: its add texts are the whole list now.', 'findings: 1 entry that is no text skipped.']);
    expect(applied.changed.map((c) => [c.key, c.left.length])).toEqual([['orders', 2], ['done', 1], ['remaining', 1], ['findings', 0], ['objective', 1], ['next', 1]]);
    expect(applied.missing).toEqual(['objective']);
  });

  it('keeps a list sent as changes that edit or remove as it was, and a call that arrived cut off keeps every list and text it never reached', () => {
    const changes = rewriteApply(held(), parseCall({ orders: { remove: [1] }, done: { add: ['The fake, merged.'], edit: [{ id: 1, text: 'x' }] }, remaining: ['The adapter.'], objective: 'Ship U5.', next: 'Run it.' }), NOW);
    expect([changes.held.lists.orders, changes.held.lists.done]).toEqual([held().lists.orders, held().lists.done]);
    expect(changes.notes).toEqual(['orders must be an array of texts: it is kept as it was.', 'done must be an array of texts: it is kept as it was.']);
    const cut = rewriteApply(held(), { ...parseCall({ orders: ['Never push.'] }), endedBroken: true }, NOW);
    expect([cut.held.lists.orders.items.map((i) => [i.id, i.text]), cut.held.lists.done, cut.held.lists.remaining, cut.held.objective, cut.held.next]).toEqual([[[3, 'Never push.']], held().lists.done, held().lists.remaining, 'Ship U5.', 'Wire session.compact.']);
  });

  it('receipts the whole frontier and each list old → new in tokens, and says when the rewrite is still over the limit, not at it', () => {
    const after = rewriteApply(held(), parseCall({ orders: ['Never push.'], done: ['The fake, merged.'], findings: ['x'], next: 'Run it.' }), NOW).held;
    const lines = ['Frontier rewritten: 4 → 3 items, 39 → 18 tokens', 'orders: 2 → 1 items, 14 → 6 tokens', 'done: 1 → 1 items, 5 → 9 tokens', 'remaining: 1 → 0 items, 6 → 0 tokens', 'findings: 0 → 1 items, 0 → 1 tokens'];
    expect(rewriteReceipt(held(), after, 18)).toEqual(lines);
    expect(rewriteReceipt(held(), after, 17)).toEqual([...lines, 'Still over-sized: 18 tokens, over the 17 limit. It is stored as sent; your next compaction call is frontier_rewrite again.']);
  });
});

describe('mentionsReplaced: the emptied done-earlier file named as the saved replaced frontier', () => {
  const DE = '/s/p/done-earlier.md', SAVED = '/s/p/frontier-replaced.md';
  const sent = (): Held => ({ ...held(), objective: `See ${DE}.`, next: 'Nothing.', lists: { ...held().lists, done: { next_id: 3, items: [{ id: 1, text: `Items [1]-[9] are whole in ${DE} and done-earlier.md.` }, { id: 2, text: 'The fake.' }] } } });
  it('replaces the absolute path and the bare name in objective, next and every item, counts each, leaves a text without one as it was', () => {
    const out = mentionsReplaced(sent(), DE, SAVED);
    expect([out.count, out.held.objective, out.held.next, out.held.lists.done.items.map((i) => i.text), out.held.lists.orders]).toEqual([3, `See ${SAVED}.`, 'Nothing.', [`Items [1]-[9] are whole in ${SAVED} and ${SAVED}.`, 'The fake.'], held().lists.orders]);
    expect(mentionsReplaced(held(), DE, SAVED)).toEqual({ held: held(), count: 0 });
    const other = { ...held(), next: 'Read /s/agents/a1/done-earlier.md and ../done-earlier.md.' };
    expect(mentionsReplaced(other, DE, SAVED)).toEqual({ held: other, count: 0 });
  });
});

describe('rewriteWake: what a wake shows of the over-sized state', () => {
  it('shows the limit and names frontier_rewrite only while over-sized with that tool registered; without it the wake names handoff_compaction and shows no limit', () => {
    const tools = { handoff_compaction: 'mcp__hc__handoff_compaction', frontier_rewrite: 'mcp__hc__frontier_rewrite' };
    expect(rewriteWake({ oversized: true, replaced: '/s/p/frontier-replaced.md' }, 25_000, tools)).toEqual({ oversized: 25_000, replaced: '/s/p/frontier-replaced.md', tool: 'mcp__hc__frontier_rewrite' });
    expect(rewriteWake({ oversized: true }, 25_000, { handoff_compaction: tools.handoff_compaction })).toEqual({ tool: 'mcp__hc__handoff_compaction' });
    expect(rewriteWake({ oversized: false }, 25_000, tools)).toEqual({ tool: 'mcp__hc__handoff_compaction' });
  });
});

describe('the replaced frontier saved whole', () => {
  const REPLACED = '## Orders\n[1] Never push.\n[2] Tests in tests/.\n\n## Objective\nShip U5.\n\n## Done\n[1] The fake.\n\n## Remaining\n[2] The adapter.\n\n## Next\nWire session.compact.\n';
  it('holds orders and every section, each list numbered as it was, no rounds tag; an empty frontier says so', () => {
    expect(replacedText(held())).toBe(REPLACED);
    expect(replacedText(emptyHeld())).toBe('The replaced frontier held nothing.\n');
  });
  it('writes each rewrite its own file, never over an earlier one', async () => {
    const disk = new Map<string, string>();
    const fs = { exists: async (p: string) => disk.has(p), write: async (p: string, t: string) => void disk.set(p, t), read: async (p: string) => disk.get(p)!, rename: async (from: string, to: string) => void (disk.set(to, disk.get(from)!), disk.delete(from)), remove: async () => {}, mtime: async () => 0 } as Fs;
    expect([await replacedSave(fs, '/s', held()), await replacedSave(fs, '/s', emptyHeld())]).toEqual(['/s/frontier-replaced.md', '/s/frontier-replaced.2.md']);
    expect([...disk.entries()]).toEqual([['/s/frontier-replaced.md', REPLACED], ['/s/frontier-replaced.2.md', 'The replaced frontier held nothing.\n']]);
  });
});

// The flow through the adapter: the same door as a handoff_compaction call, its state on disk.
const FORWARD = 'mcp__handoff-compaction__handoff_compaction', REWRITE = 'mcp__handoff-compaction__frontier_rewrite', A1 = 'a1b2c3d4e5';
const SECTIONS = { objective: 'Ship U5.', next: 'Wire session.compact.', done: { add: ['The fake.'] }, remaining: { add: ['The adapter.'] } }; // 50 characters: 25 tokens
const FRONTIER = '## Objective\nShip U5.\n\n## Done\n[1] The fake.\n\n## Remaining\n[1] The adapter.\n\n## Next\nWire session.compact.';
type Fake = ReturnType<typeof fakeEngine>;
const fakes: Fake[] = [], disks = new Map<Fake, Record<string, FileEntry>>();
afterEach(() => {
  for (const f of fakes.splice(0)) (expect(f.unscripted, 'every $ call the plugin made was scripted').toEqual([]), f.cleanup());
});
async function begin(limit: string, script: Script = {}): Promise<Fake> {
  const sizes = (party: string) => ({ [`HANDOFF_COMPACTION_${party}_CEILING`]: '120000', [`HANDOFF_COMPACTION_${party}_NUDGE_START`]: '30000', [`HANDOFF_COMPACTION_${party}_NUDGE_EVERY`]: '10000' });
  const files: Record<string, FileEntry> = {}, f = fakeEngine({ window: 1_000_000, files, ...script, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '100000', HANDOFF_COMPACTION_SUBAGENT_MAX_CONTEXT: '1m', HANDOFF_COMPACTION_FRONTIER_MAX_TOKENS: limit, ...sizes('MAIN'), ...sizes('SUBAGENT') } });
  fakes.push(f), disks.set(f, files);
  await f.dispatch('session.start', { reason: 'startup' }, async () => ({}));
  await f.dispatch('agent.spawn', { tool_use_id: 'tu-spawn', prompt: 'Brief for agent one', description: 'one', subagentType: 'general-purpose', provider: { kind: 'local' } }, async () => ({ model: 'sonnet', agentId: A1 }));
  return f;
}
const step = (f: Fake, tokens: number, model = 'claude-sonnet-4-5') =>
  f.dispatch('turn.step', { turnId: 't1', index: 0, model, messageCount: 4, agentId: A1 }, async () => ({ turnId: 't1', index: 0, answer: '', toolUses: [], stopReason: 'tool_use', ...usage(tokens) }));
const call = (f: Fake, tool: string, id: string, input: Record<string, unknown>) => f.dispatch('tool.call', { tool, tool_use_id: id, agentId: A1, ...input }, async () => ({ result: 'not ours' }));
const transcript = (id: string) => [
  { role: 'user', text: 'Brief for agent one', toolUses: [], handle: 'h0' },
  { role: 'assistant', text: 'storing', toolUses: [{ tool_use_id: id, tool: FORWARD, input: SECTIONS }], handle: 'h1' },
  { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: id, text: 'Frontier stored' }], handle: 'h2' },
];
const install = async (f: Fake, id: string): Promise<string> => ((await f.dispatch('session.compact', { trigger: 'auto', agentId: A1, messages: transcript(id) }, async () => ({ skip: 'native ran' }))).messages as { text: string }[]).map((m) => m.text).find((t) => t.includes('=== frontier ==='))!;
const stored = async (f: Fake) => (await rows(f)).filter((row) => row.event === 'stored').map((row) => [row.rewrite ?? false, row.oversized]);
const fileText = (f: Fake, name: string): string | undefined => disks.get(f)![join(root(f), name)]?.content;
const root = (f: Fake) => join(f.home, '.local/state/handoff-compaction', basename(f.home), 'session-1', 'agents', A1);

describe('the over-sized frontier through the adapter', () => {
  it('sets the state past the limit, at one token under the frontier\'s size, not at it or above; a handoff_compaction call then still stores and compacts, its result and wake naming frontier_rewrite', async () => {
    const lines: string[][] = [], wakes: string[] = [];
    for (const limit of ['24', '25', '26']) {
      const f = await begin(limit);
      await step(f, 64_000);
      lines.push(((await call(f, FORWARD, 'tu-h', { ...SECTIONS, keep_skills: [] })).result as string).split('\n'));
      wakes.push(await install(f, 'tu-h'));
      expect(await stored(f), `limit ${limit}`).toEqual([[false, limit === '24']]);
    }
    const line = 'Your frontier is 25 tokens, over the 24 limit: your next compaction call is frontier_rewrite, which rewrites the whole frontier from scratch.';
    expect(lines.map((l) => [l.includes(line), l.some((t) => t.startsWith('Frontier stored'))])).toEqual([[true, true], [false, true], [false, true]]);
    expect(wakes[0]).toContain(`${ATTENTION_HEAD}\n\n${attentionBlock('0k')}\n\n=== frontier ===\n${FRONTIER}\n=== end of frontier ===`);
    expect([wakes[1]!.includes(`=== frontier ===\n${FRONTIER}`), wakes[1]!.includes('ATTENTION')]).toEqual([true, false]);
  });

  it('a frontier_rewrite call replaces every list, saves each replaced frontier to its own file, stays over-sized above the limit and clears at or under it', async () => {
    const f = await begin('20');
    await step(f, 64_000);
    await call(f, FORWARD, 'tu-h', { ...SECTIONS, keep_skills: [] });
    await install(f, 'tu-h');
    await step(f, 30_000);
    const first = ((await call(f, REWRITE, 'tu-r1', { objective: 'Ship U5.', next: 'Wire session.compact.', done: ['The fake.'], remaining: ['The adapter.'], findings: ['xxxxxxxxxx'], keep_skills: [] })).result as string).split('\n');
    expect(first.slice(0, 6)).toEqual(['Frontier rewritten: 2 → 3 items, 25 → 30 tokens', 'done: 1 → 1 items, 5 → 5 tokens', 'remaining: 1 → 1 items, 6 → 6 tokens', 'findings: 0 → 1 items, 0 → 5 tokens', 'Still over-sized: 30 tokens, over the 20 limit. It is stored as sent; your next compaction call is frontier_rewrite again.', `The frontier you replaced is saved whole in ${root(f)}/frontier-replaced.md.`]);
    const second = ((await call(f, REWRITE, 'tu-r2', { objective: 'Ship.', next: 'Go.', done: ['The fake.'], keep_skills: [] })).result as string).split('\n');
    expect(second.slice(0, 5)).toEqual(['Frontier rewritten: 3 → 1 items, 30 → 9 tokens', 'done: 1 → 1 items, 5 → 5 tokens', 'remaining: 1 → 0 items, 6 → 0 tokens', 'findings: 1 → 0 items, 5 → 0 tokens', `The frontier you replaced is saved whole in ${root(f)}/frontier-replaced.2.md.`]);
    expect(fileText(f, 'frontier-replaced.md')).toBe(`${FRONTIER}\n`);
    expect(fileText(f, 'frontier-replaced.2.md')).toBe('## Objective\nShip U5.\n\n## Done\n[2] The fake.\n\n## Remaining\n[2] The adapter.\n\n## Next\nWire session.compact.\n\n## Findings\n[1] xxxxxxxxxx\n');
    expect(await stored(f)).toEqual([[false, true], [true, true], [true, false]]);
    await step(f, 130_000);
    const wake = await install(f, 'tu-r2');
    expect(wake).toContain(`=== frontier ===\n## Objective\nShip.\n\n## Done\n[3] The fake.\n\n## Next\nGo.\n=== end of frontier ===\n\nThe frontier your frontier_rewrite call replaced is saved whole, every list numbered as it was, in ${root(f)}/frontier-replaced.2.md; the frontier each earlier rewrite replaced is beside it, as frontier-replaced*.md.`);
    expect(wake.includes('ATTENTION')).toBe(false);
    await step(f, 30_000);
    const third = ((await call(f, REWRITE, 'tu-r3', { objective: 'Ship.', next: `Read ${root(f)}/done-earlier.md.`, done: ['Items [1]-[3] are whole in done-earlier.md.'], keep_skills: [] })).result as string).split('\n');
    expect(third.filter((l) => l.startsWith('done-earlier'))).toEqual([`done-earlier.md is emptied by this rewrite: the 2 mentions of it in your frontier now name ${root(f)}/frontier-replaced.3.md.`]);
    expect(await stored(f)).toEqual([[false, true], [true, true], [true, false], [true, true]]);
  });

  it('a limit of 0 turns the flow off: no state however large the frontier, and frontier_rewrite is never registered', async () => {
    const f = await begin('0');
    await step(f, 64_000);
    await call(f, FORWARD, 'tu-h', { ...SECTIONS, findings: { add: ['x'.repeat(200_000)] }, keep_skills: [] });
    expect(await stored(f)).toEqual([[false, false]]);
    expect((await rows(f)).filter((row) => row.event === 'tool-registered').map((row) => row.tool)).toEqual([FORWARD, 'mcp__handoff-compaction__look_back']);
  });

  it('offers frontier_rewrite to a managed model and never to an ignored one', async () => {
    const f = await begin('25000');
    const offered = async () => (await f.dispatch('tool.offer', { for: 'list', tool: REWRITE, agentId: A1 }, async () => ({ isOffered: true }))).isOffered;
    await step(f, 10_000);
    const managed = await offered();
    await step(f, 10_000, 'claude-haiku-4-5-20251001');
    expect([managed, await offered()]).toEqual([true, false]);
    expect((await rows(f)).filter((row) => row.event === 'tool-registered').map((row) => row.tool)).toEqual([FORWARD, 'mcp__handoff-compaction__look_back', REWRITE]);
  });
});
