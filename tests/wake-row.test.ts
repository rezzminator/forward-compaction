import { afterEach, describe, expect, it } from 'vitest';
import { fakeEngine } from './fakes/engine.ts';
import { frontierBlock, wakeHead, wakeHeld, wakeRow, type RowNode, type RowProps, type WakeCard } from '../plugins/forward-compaction/src/wake-row.ts';

const FACTS = '[forward-compaction: facts] Your context was compacted by forward-compaction 2.2.5.\n\n## Files you touched\n/work/a.ts';
const FRONTIER = '[forward-compaction: frontier] Below is the frontier you wrote with forward_compaction: continue from its ## Next.\n\n=== frontier ===\n## Next\nship\n=== end of frontier ===';
const MECHANICAL = '[forward-compaction: no frontier written by the model] Your context reached 120k tokens, past the 100k ceiling, and you had not called forward_compaction';

const line = (text: string): RowNode => ({ type: 'Box', props: { marginTop: 1 }, children: [{ type: 'Text', props: { dimColor: true }, children: [text] }] });
const FRONTIER_LINE = line('forward-compaction installed the frontier: the transcript view (ctrl+o) shows it and the recorded facts in full');
const MECHANICAL_LINE = line('forward-compaction compacted mechanically, no frontier was written: the transcript view (ctrl+o) shows its note and the recorded facts in full');
const NOTHING: RowNode = { type: 'Box', props: { display: 'none' } };

const row = (text: string, over: Partial<RowProps> = {}): RowProps => ({ text, origin: { kind: 'unclassified' }, isExpanded: false, ...over });

describe('wakeRow: what a user-role transcript row draws', () => {
  it.each<[string, RowProps, RowNode | undefined, WakeCard?]>([
    ['the facts draw nothing', row(FACTS), NOTHING],
    ['the frontier draws one dim line', row(FRONTIER), FRONTIER_LINE],
    ['the note of a mechanical wake draws one dim line', row(MECHANICAL), MECHANICAL_LINE],
    ['a sub-agent view draws its facts as nothing', row(FACTS, { origin: { kind: 'coordinator' } }), NOTHING],
    ['a sub-agent view draws its frontier as one dim line', row(FRONTIER, { origin: { kind: 'coordinator' } }), FRONTIER_LINE],
    ['a sub-agent view keeps its facts whole when expanded', row(FACTS, { origin: { kind: 'coordinator' }, isExpanded: true }), undefined],
    ['the expanded view keeps the facts whole', row(FACTS, { isExpanded: true }), undefined],
    ['the expanded view keeps the frontier whole', row(FRONTIER, { isExpanded: true }), undefined],
    ['the expanded view keeps the mechanical note whole', row(MECHANICAL, { isExpanded: true }), undefined],
    ['the same text typed by the user stays whole', row(FRONTIER, { origin: { kind: 'composer' } }), undefined],
    ['the same text from a task notification stays whole', row(FACTS, { origin: { kind: 'task-notification' } }), undefined],
    ['an opening that is not at the start is no wake message', row(`see ${FRONTIER}`), undefined],
    ['any other message the engine left unclassified stays whole', row('[forward-compaction: nudge] context 173k and increasing.'), undefined],
    ['an empty row stays whole', row(''), undefined],
  ])('%s', (_name, props, drawn, card) => {
    expect(wakeRow(props, card)).toEqual(drawn);
  });
});

describe("wakeRow: a wake's card, at most four rows of at most 80 columns", () => {
  const T = (value: string, props: RowNode['props'] = {}): RowNode => ({ type: 'Text', props, children: [value] });
  const DIM = { dimColor: true };
  const card = (...rows: RowNode[]): RowNode => ({ type: 'Box', props: { flexDirection: 'column', marginTop: 1 }, children: rows });
  const rowOf = (...cells: RowNode[]): RowNode => ({ type: 'Text', props: {}, children: cells });
  const bar = (kept: number, freed: number, rest: number, label: string): RowNode => rowOf(T('  '), T('█'.repeat(kept), { color: 'success' }), T('█'.repeat(freed), DIM), T('·'.repeat(rest), DIM), T(label));
  const FULL: WakeCard = { before: 312_000, after: 41_000, window: 1_000_000, items: 22, chars: 6_358, facts: 14, storage: 1, skills: ['law:prompt', 'pfm'] };
  const SKILLS = Array.from({ length: 12 }, (_, i) => `plugin-${i}:skill-${i}`);
  it.each<[string, RowProps, WakeCard, RowNode]>([
    ['a frontier measured after its install: the bar scaled to the window, the frontier, the facts, storage and the skills carried', row(FRONTIER), FULL, card(
      rowOf(T('forward-compaction installed the frontier', { color: 'success' }), T(' · ctrl+o shows it in full', DIM)),
      bar(1, 8, 21, ' 312k → 41k of 1M context'),
      rowOf(T('  frontier 22 items · 6,358 chars · 14 facts · 1 storage file', DIM)),
      rowOf(T('  skills carried: law:prompt, pfm', DIM)),
    )],
    ['a frontier not measured yet, with no skills or storage and an unknown window: the bar filled to its estimate, scaled to the reading before', row(FRONTIER, { origin: { kind: 'coordinator' } }), { before: 90_000, estimate: 31_000, items: 1, chars: 40, facts: 3, storage: 0, skills: [] }, card(
      rowOf(T('forward-compaction installed the frontier', { color: 'success' }), T(' · ctrl+o shows it in full', DIM)),
      bar(10, 20, 0, ' 90k → ≈31k context'),
      rowOf(T('  frontier 1 item · 40 chars · 3 facts', DIM)),
    )],
    ['a frontier neither measured nor estimated: its size after unknown', row(FRONTIER), { before: 90_000, window: 1_000_000, items: 1, chars: 40, facts: 3, storage: 0, skills: [] }, card(
      rowOf(T('forward-compaction installed the frontier', { color: 'success' }), T(' · ctrl+o shows it in full', DIM)),
      bar(0, 3, 27, ' 90k → unknown of 1M context'),
      rowOf(T('  frontier 1 item · 40 chars · 3 facts', DIM)),
    )],
    ['a measured size replaces the estimate', row(FRONTIER), { ...FULL, estimate: 60_000, skills: [] }, card(
      rowOf(T('forward-compaction installed the frontier', { color: 'success' }), T(' · ctrl+o shows it in full', DIM)),
      bar(1, 8, 21, ' 312k → 41k of 1M context'),
      rowOf(T('  frontier 22 items · 6,358 chars · 14 facts · 1 storage file', DIM)),
    )],
    ['a mechanical wake not measured yet: its estimate', row(MECHANICAL), { before: 125_000, estimate: 38_000, window: 200_000, facts: 5, storage: 0, skills: [] }, card(
      rowOf(T('forward-compaction compacted mechanically', { color: 'warning' }), T(' · ctrl+o shows its note in full', DIM)),
      bar(6, 13, 11, ' 125k → ≈38k of 200k context'),
      rowOf(T('  no frontier was written · 5 facts', DIM)),
    )],
    ['a mechanical wake: no frontier, its note named', row(MECHANICAL), { before: 125_000, after: 38_000, window: 200_000, facts: 5, storage: 0, skills: [] }, card(
      rowOf(T('forward-compaction compacted mechanically', { color: 'warning' }), T(' · ctrl+o shows its note in full', DIM)),
      bar(6, 13, 11, ' 125k → 38k of 200k context'),
      rowOf(T('  no frontier was written · 5 facts', DIM)),
    )],
    ['a mechanical wake over a frontier no call compacted: the frontier as last held', row(MECHANICAL), { before: 125_000, after: 38_000, window: 200_000, items: 4, chars: 1_210, facts: 5, storage: 0, skills: [] }, card(
      rowOf(T('forward-compaction compacted mechanically', { color: 'warning' }), T(' · ctrl+o shows its note in full', DIM)),
      bar(6, 13, 11, ' 125k → 38k of 200k context'),
      rowOf(T('  frontier 4 items · 1,210 chars as last held · 5 facts', DIM)),
    )],
    ['skills past one row: the rest counted', row(FRONTIER), { ...FULL, skills: SKILLS }, card(
      rowOf(T('forward-compaction installed the frontier', { color: 'success' }), T(' · ctrl+o shows it in full', DIM)),
      bar(1, 8, 21, ' 312k → 41k of 1M context'),
      rowOf(T('  frontier 22 items · 6,358 chars · 14 facts · 1 storage file', DIM)),
      rowOf(T('  skills carried: plugin-0:skill-0, plugin-1:skill-1, plugin-2:skill-2, +9 more', DIM)),
    )],
    ['a context past its window fills the bar and never overflows it', row(FRONTIER), { ...FULL, before: 1_200_000, after: 300_000, skills: [] }, card(
      rowOf(T('forward-compaction installed the frontier', { color: 'success' }), T(' · ctrl+o shows it in full', DIM)),
      bar(9, 21, 0, ' 1.2M → 300k of 1M context'),
      rowOf(T('  frontier 22 items · 6,358 chars · 14 facts · 1 storage file', DIM)),
    )],
  ])('%s', (_name, props, given, drawn) => {
    const shown = wakeRow(props, given);
    expect(shown).toEqual(drawn);
    const widths = (shown?.children ?? []).map((r) => JSON.stringify(r).match(/"children":\["([^"]*)"\]/g)!.map((c) => c.slice(13, -2)).join('').length);
    expect(widths.filter((w) => w > 80)).toEqual([]);
  });

  it('keeps the whole wake in the expanded view and folds the facts to nothing, a card known or not', () => {
    expect([wakeRow(row(FRONTIER, { isExpanded: true }), FULL), wakeRow(row(FACTS), FULL)]).toEqual([undefined, NOTHING]);
  });
});

describe("wakeHead: the message a wake's folded line stands for", () => {
  it.each<[string, unknown[], string | undefined]>([
    ['the frontier message of a chosen frontier', [{ text: 'the kept start' }, { text: FACTS }, { text: FRONTIER }, { text: 'the kept tail' }], FRONTIER],
    ['the note of a mechanical wake', [{ text: FACTS }, { text: MECHANICAL }], MECHANICAL],
    ['nothing when the wake holds neither', [{ text: FACTS }, { text: 'the kept tail' }], undefined],
    ['nothing from messages that carry no text', ['a string', null, { text: 7 }, {}], undefined],
  ])('%s', (_name, messages, head) => {
    expect(wakeHead(messages)).toBe(head);
  });
});

describe('wakeHeld: whether a transcript holds a wake rendered with a frontier', () => {
  const DONE = '## Done\n[1] round 1', OF_FRONTIER = '[forward-compaction: frontier]', OF_MECHANICAL = '[forward-compaction: no frontier written by the model]';
  const opens = (opening: string, frontier: string) => `${opening} and its note\n\n${frontierBlock(frontier)}\n\nwhat follows it`;
  it('writes the frontier between its two marker lines', () => {
    expect(frontierBlock(DONE)).toBe('=== frontier ===\n## Done\n[1] round 1\n=== end of frontier ===');
  });
  it.each<[string, unknown[], string, boolean]>([
    ['a frontier wake carrying it whole', [{ text: FACTS }, { text: opens(OF_FRONTIER, DONE) }, { text: 'the kept tail' }], DONE, true],
    ['a mechanical wake carrying it whole', [{ text: opens(OF_MECHANICAL, DONE) }], DONE, true],
    ['no wake at all', [{ text: 'the kept tail' }], DONE, false],
    ['a wake carrying a longer frontier this one only starts', [{ text: opens(OF_FRONTIER, `${DONE}\n[2] round 2`) }], DONE, false],
    ['a wake carrying a longer frontier this one only ends', [{ text: opens(OF_FRONTIER, `## Objective\nship\n\n${DONE}`) }], DONE, false],
    ['a message that quotes the frontier without opening as a wake', [{ text: `the model wrote: ${frontierBlock(DONE)}` }], DONE, false],
    ['an empty frontier, which no wake holds', [{ text: opens(OF_MECHANICAL, '') }], '', false],
    ['messages that carry no text', ['a string', null, { text: 7 }, {}], DONE, false],
  ])('%s', (_name, messages, frontier, held) => {
    expect(wakeHeld(messages, frontier)).toBe(held);
  });
});

describe('the adapter draws a wake message folded', () => {
  let f: ReturnType<typeof fakeEngine> | undefined;
  afterEach(() => { f?.cleanup(); f = undefined; });

  const ENGINE = { type: 'engine', ref: 0 };
  const draw = (component: string, props: RowProps): Promise<unknown> => f!.dispatch('ui.render', { surface: 'terminal', component, requestId: 'm1', props }, async () => ENGINE);

  it('folds a user-role row of the wake and leaves the expanded view, and every other component, to the engine', async () => {
    f = fakeEngine({ window: 200_000 });
    expect(await draw('UserMessage', row(FACTS))).toEqual(NOTHING);
    expect(await draw('UserMessage', row(FRONTIER))).toEqual(FRONTIER_LINE);
    expect(await draw('UserMessage', row(FRONTIER, { isExpanded: true }))).toBe(ENGINE);
    expect(await draw('UserMessage', row('hello'))).toBe(ENGINE);
    expect(await draw('AssistantMessage', row(FRONTIER))).toBe(ENGINE);
    expect(f.unscripted).toEqual([]);
  });
});
