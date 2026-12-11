import { describe, expect, it, vi } from 'vitest';
import { DONE_EARLIER_FILE, DONE_EARLIER_RECORD, FRONTIER_FILE, LEGACY_DIR, loadParty, notSaved, PartyFiles, partyRoot, projectName, STATE_FILE, unreadMeans } from '../plugins/forward-compaction/src/disk.ts';
import { memFs } from './fakes/fs.ts';
import { emptyHeld, listApply, type Held } from '../plugins/forward-compaction/src/lists.ts';

const R = '/h/.local/state/forward-compaction/proj/s1';
const EMPTY = { next_id: 1, items: [] };
/** A party's `frontier.json` and `state.json` as parsed, `{}` for one not written. */
const frontierOf = (fs: { files: Record<string, string> }): Record<string, unknown> => JSON.parse(fs.files[`${R}/${FRONTIER_FILE}`] ?? '{}');
const stateOf = (fs: { files: Record<string, string> }): Record<string, unknown> => JSON.parse(fs.files[`${R}/${STATE_FILE}`] ?? '{}');

describe('where a party\'s files live', () => {
  it.each([
    ['/work/proj', 'main', R],
    ['/work/.professor/', 'main', '/h/.local/state/forward-compaction/professor/s1'],
    ['/work/proj', 'agent:a1b2', `${R}/agents/a1b2`],
  ])('%s, %s → %s', (dir, party, root) => {
    expect(partyRoot('/h/', dir, 's1', party)).toBe(root);
  });
  it('names the project by the last name of the directory, without a leading dot', () => {
    expect([projectName('/a/.hidden'), projectName('/a/b c'), projectName('/')]).toEqual(['hidden', 'b-c', 'unknown']);
  });
});

describe('PartyFiles: write, history and load', () => {
  it('writes each changed list and text and appends what left to its history, then loads it all back with every number', async () => {
    const fs = memFs();
    const files = new PartyFiles(R);
    const held = emptyHeld();
    held.lists.decisions = listApply('decisions', held.lists.decisions, { add: ['a', 'b', 'c'] }).list;
    held.objective = 'goal';
    files.changed('decisions'), files.changed('objective');
    expect(await files.flush(fs, held)).toEqual([]);
    const second = listApply('decisions', held.lists.decisions, { remove: [2], edit: [{ id: 3, text: 'C' }] });
    held.lists.decisions = second.list;
    held.objective = 'goal 2';
    files.changed('decisions', second.left), files.changed('objective', ['goal']);
    expect(await files.flush(fs, held)).toEqual([]);
    expect(fs.files[`${R}/${FRONTIER_FILE}`]).toBe(`${JSON.stringify({ orders: EMPTY, decisions: { next_id: 4, items: [{ id: 1, text: 'a' }, { id: 3, text: 'C' }] }, done: EMPTY, remaining: EMPTY, blocked: EMPTY, findings: EMPTY, objective: 'goal 2', next: null }, null, 2)}\n`);
    expect(fs.files[`${R}/history/decisions.jsonl`]).toBe('{"id":3,"text":"c","left":"edited"}\n{"id":2,"text":"b","left":"removed"}\n');
    expect(fs.files[`${R}/history/objective.jsonl`]).toBe('{"text":"goal"}\n');
    expect([files.dirty.size, files.history.size]).toEqual([0, 0]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.lists.decisions, loaded.held.objective, loaded.problems]).toEqual([{ next_id: 4, items: [{ id: 1, text: 'a' }, { id: 3, text: 'C' }] }, 'goal 2', []]);
  });

  it('keeps the round count and each item\'s round, never loads a count behind an item\'s own, and names a count it cannot read', async () => {
    const fs = memFs();
    const files = new PartyFiles(R);
    const held = { ...emptyHeld(), rounds: 2 };
    held.lists.done = listApply('done', held.lists.done, { add: ['a'] }, 2).list;
    files.changed('done'), files.changed('rounds');
    expect(await files.flush(fs, held)).toEqual([]);
    expect([stateOf(fs), frontierOf(fs).done]).toEqual([{ floor: null, settled: true, rounds: 2, modelSwitch: {}, kept: {} }, { next_id: 2, items: [{ id: 1, text: 'a', round: 2 }] }]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.rounds, loaded.held.lists.done.items, loaded.problems]).toEqual([2, [{ id: 1, text: 'a', round: 2 }], []]);
    const behind = await new PartyFiles(R).load(memFs({ ...fs.files, [`${R}/${STATE_FILE}`]: '{"rounds": 1}' }));
    expect([behind.held.rounds, behind.problems]).toEqual([2, []]);
    const unread = await new PartyFiles(R).load(memFs({ ...fs.files, [`${R}/${STATE_FILE}`]: '{"rounds": "x"}' }));
    expect([unread.held.rounds, unread.problems]).toEqual([2, [{ file: STATE_FILE, error: 'rounds is not a round count' }]]);
  });
  it('keeps the party\'s floor in state.json with whether it has settled, loads a settled one back, and names a file that holds none', async () => {
    const fs = memFs(), files = new PartyFiles(R);
    files.changed('floor');
    expect(await files.flush(fs, { ...emptyHeld(), floor: 42_000 })).toEqual([]);
    expect([stateOf(fs), files.dirty.size]).toEqual([{ floor: 42_000, settled: true, rounds: 0, modelSwitch: {}, kept: {} }, 0]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.floor, loaded.problems]).toEqual([42_000, []]);
    files.changed('floor');
    expect(await files.flush(fs, { ...emptyHeld(), floor: 58_000, settling: true })).toEqual([]);
    expect([stateOf(fs).floor, stateOf(fs).settled]).toEqual([58_000, false]);
    // a floor not settled, an install's first reading alone and every floor an earlier version kept, is not loaded: the party's next reading is its floor
    const unsettled = await Promise.all([[STATE_FILE, fs.files[`${R}/${STATE_FILE}`]!], ['floor.json', '{"floor": 58000}']].map(([file, text]) => new PartyFiles(R).load(memFs({ [`${R}/${file}`]: text! }))));
    expect(unsettled.map((u) => [u.held.floor, u.problems])).toEqual([[undefined, []], [undefined, []]]);
    const unread = await new PartyFiles(R).load(memFs({ [`${R}/${STATE_FILE}`]: '{"floor": "x", "settled": true}' }));
    expect([unread.held.floor, unread.problems]).toEqual([undefined, [{ file: STATE_FILE, error: 'floor is not a floor' }]]);
  });
  it("keeps main's model switch in state.json, loads it back, writes {} once it ends, and names a file that holds none", async () => {
    const fs = memFs(), files = new PartyFiles(R), modelSwitch = { active: { model: 'opus', from: 'claude-sonnet-5-5', took: true as const } };
    files.changed('modelSwitch');
    expect(await files.flush(fs, { ...emptyHeld(), modelSwitch })).toEqual([]);
    expect([stateOf(fs).modelSwitch, files.dirty.size]).toEqual([modelSwitch, 0]);
    const loaded = await new PartyFiles(R).load(fs);
    expect([loaded.held.modelSwitch, loaded.problems]).toEqual([modelSwitch, []]);
    files.changed('modelSwitch');
    expect(await files.flush(fs, emptyHeld())).toEqual([]);
    expect(stateOf(fs).modelSwitch).toEqual({});
    const ended = await new PartyFiles(R).load(fs);
    expect([ended.held.modelSwitch, ended.problems]).toEqual([undefined, []]);
    const unread = await new PartyFiles(R).load(memFs({ [`${R}/${STATE_FILE}`]: '{"modelSwitch": {"active": {"model": "opus"}}}' }));
    expect([unread.held.modelSwitch, unread.problems]).toEqual([undefined, [{ file: STATE_FILE, error: 'modelSwitch is not a model switch' }]]);
  });

  it('writes state.json for two flushes at once one after the other, the later value standing and a change made meanwhile written', async () => {
    const fs = memFs(), files = new PartyFiles(R), modelSwitch = { active: { model: 'opus', from: 'claude-sonnet-5-5', took: true as const } };
    let release = (): void => undefined, holding = false;
    const slow = { ...fs, rename: async (from: string, to: string) => { if (to === `${R}/${STATE_FILE}` && !holding) (holding = true), await new Promise<void>((resolve) => { release = resolve; }); return fs.rename(from, to); } };
    files.changed('floor');
    const first = files.flush(slow, { ...emptyHeld(), floor: 1 }, undefined, STATE_FILE);
    await vi.waitFor(() => expect(holding, 'the first flush reached its rename').toBe(true));
    files.changed('modelSwitch');
    const second = files.flush(slow, { ...emptyHeld(), floor: 1, modelSwitch }, undefined, STATE_FILE);
    release();
    expect([await first, await second, stateOf(fs).floor, stateOf(fs).modelSwitch, files.dirty.size]).toEqual([[], [], 1, modelSwitch, 0]);
  });

  it('keeps each item\'s added time in its file and its history line, loads it back, loads an item stored without one as before, and drops one that is no ISO time', async () => {
    const fs = memFs(), files = new PartyFiles(R), held = emptyHeld(), at = '2026-10-27T14:53:00.000Z';
    held.lists.findings = listApply('findings', held.lists.findings, { add: ['a', 'b'] }, 0, at).list;
    files.changed('findings');
    expect(await files.flush(fs, held)).toEqual([]);
    const out = listApply('findings', held.lists.findings, { remove: [1] }, 0, '2026-10-28T00:00:00.000Z');
    held.lists.findings = out.list, files.changed('findings', out.left);
    expect(await files.flush(fs, held)).toEqual([]);
    expect([frontierOf(fs).findings, fs.files[`${R}/history/findings.jsonl`]]).toEqual([{ next_id: 3, items: [{ id: 2, text: 'b', added: at }] }, '{"id":1,"text":"a","left":"removed","added":"2026-10-27T14:53:00.000Z"}\n']);
    const done = { next_id: 4, items: [{ id: 1, text: 'old' }, { id: 2, text: 'x', added: 'yesterday' }, { id: 3, text: 'y', added: '2026-10-27T14:53:00Z' }] };
    const loaded = await new PartyFiles(R).load(memFs({ ...fs.files, [`${R}/${FRONTIER_FILE}`]: JSON.stringify({ ...frontierOf(fs), done }) }));
    expect([loaded.held.lists.findings.items, loaded.held.lists.done.items, loaded.problems]).toEqual([[{ id: 2, text: 'b', added: at }], [{ id: 1, text: 'old' }, { id: 2, text: 'x' }, { id: 3, text: 'y', added: '2026-10-27T14:53:00Z' }], []]);
  });

  it('keeps a change it could not write due, and writes it at the next flush', async () => {
    const fs = memFs({}, { write: { [`${R}/${FRONTIER_FILE}`]: 'EACCES: permission denied' } });
    const files = new PartyFiles(R);
    const held = emptyHeld();
    held.lists.orders = listApply('orders', held.lists.orders, { add: ['never push'] }).list;
    files.changed('orders');
    expect(await files.flush(fs, held)).toEqual([{ file: FRONTIER_FILE, error: 'EACCES: permission denied' }]);
    expect([...files.dirty]).toEqual(['orders']);
    const ok = memFs(fs.files);
    expect(await files.flush(ok, held)).toEqual([]);
    expect(frontierOf(ok).orders).toEqual({ next_id: 2, items: [{ id: 1, text: 'never push' }] });
  });

  it('keeps history lines it could not append, never losing the file\'s own lines', async () => {
    const fs = memFs({ [`${R}/history/done.jsonl`]: '{"id":1,"text":"x","left":"removed"}' }, { read: { [`${R}/history/done.jsonl`]: 'EIO: i/o error' } });
    const files = new PartyFiles(R);
    files.changed('done', [{ id: 2, text: 'y', left: 'removed' }]);
    expect(await files.flush(fs, emptyHeld())).toEqual([{ file: 'history/done.jsonl', error: 'EIO: i/o error' }]);
    expect(await files.flush(memFs(fs.files), emptyHeld())).toEqual([]);
    expect(fs.files[`${R}/history/done.jsonl`]).toBe('{"id":1,"text":"x","left":"removed"}\n{"id":2,"text":"y","left":"removed"}\n');
  });

  it('loads an unreadable file as empty, names it, leaves it until a change, then copies its text to history/unreadable first; done-earlier.md of an unreadable done list is left and copied with it', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: '{broken', [`${R}/history/done.jsonl`]: '{"id":7,"text":"x","left":"removed"}\n', [`${R}/${DONE_EARLIER_FILE}`]: '[1] the first round\n' });
    const files = new PartyFiles(R);
    const { held, problems } = await files.load(fs);
    expect(problems.map((p) => p.file)).toEqual([FRONTIER_FILE]);
    expect([held.lists.done, held.next, [...files.unreadable]]).toEqual([{ next_id: 8, items: [] }, undefined, ['orders', 'decisions', 'done', 'remaining', 'blocked', 'findings', 'objective', 'next']]);
    expect(await files.flush(fs, held, 100)).toEqual([]);
    expect([fs.files[`${R}/${FRONTIER_FILE}`], fs.files[`${R}/${DONE_EARLIER_FILE}`]]).toEqual(['{broken', '[1] the first round\n']);
    held.lists.done = listApply('done', held.lists.done, { add: ['z'] }).list;
    files.changed('done');
    expect(await files.flush(fs, held, 100)).toEqual([]);
    expect([fs.files[`${R}/history/unreadable/${FRONTIER_FILE}`], frontierOf(fs).done]).toEqual(['{broken', { next_id: 9, items: [{ id: 8, text: 'z' }] }]);
    expect([fs.files[`${R}/history/unreadable/${DONE_EARLIER_FILE}`], fs.files[`${R}/${DONE_EARLIER_FILE}`]]).toEqual(['[1] the first round\n', 'No earlier done items: every live done item is in the wake.\n']);
  });

  it('writes a list or text of frontier.json that is none back as it was read when a call changes another, until a call changes it', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: JSON.stringify({ done: 'not a list', objective: 'ship it' }) }), files = new PartyFiles(R);
    const { held, problems } = await files.load(fs);
    expect(problems).toEqual([{ file: FRONTIER_FILE, error: 'done is not a list of {next_id, items}' }]);
    held.objective = 'ship it today';
    files.changed('objective');
    expect(await files.flush(fs, held)).toEqual([]);
    expect([frontierOf(fs).done, frontierOf(fs).objective]).toEqual(['not a list', 'ship it today']);
    held.lists.done = listApply('done', held.lists.done, { add: ['z'] }).list;
    files.changed('done');
    expect(await files.flush(fs, held)).toEqual([]);
    expect(frontierOf(fs).done).toEqual({ next_id: 2, items: [{ id: 1, text: 'z' }] });
  });

  it('starts every list past the numbers its history holds, and past those an unparsable live file still names', async () => {
    const fs = memFs({
      [`${R}/history/done.jsonl`]: '{"id":4,"text":"x","left":"removed"}\n',
      [`${R}/data/remaining.json`]: '{"next_id": 7, "items": [{"id": 5, "text": "a"}, {"id": 6,', [`${R}/history/remaining.jsonl`]: '{"id":3,"text":"x","left":"removed"}\n',
      [`${R}/data/blocked.json`]: '{"next_id":2,"items":[{"id":1,"text":"b"}]}', [`${R}/history/blocked.jsonl`]: '{"id":9,"text":"x","left":"edited"}\n',
    });
    const { held } = await new PartyFiles(R).load(fs);
    expect([held.lists.done, held.lists.remaining, held.lists.blocked, held.lists.findings]).toEqual([{ next_id: 5, items: [] }, { next_id: 7, items: [] }, { next_id: 10, items: [{ id: 1, text: 'b' }] }, { next_id: 1, items: [] }]);
  });

  it('writes no live file while its history cannot be appended, so what left is never in memory alone', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: 'as it was' }, { read: { [`${R}/history/done.jsonl`]: 'EIO: i/o error' } });
    const files = new PartyFiles(R);
    files.changed('done', [{ id: 1, text: 'x', left: 'removed' }]);
    expect(await files.flush(fs, emptyHeld())).toEqual([{ file: 'history/done.jsonl', error: 'EIO: i/o error' }]);
    expect([fs.files[`${R}/${FRONTIER_FILE}`], [...files.dirty]]).toEqual(['as it was', ['done']]);
    expect(await files.flush(memFs(fs.files), emptyHeld())).toEqual([]);
    expect([fs.files[`${R}/history/done.jsonl`], frontierOf(fs).done]).toEqual(['{"id":1,"text":"x","left":"removed"}\n', EMPTY]);
  });

  it('copies an unreadable file to history/unreadable once, however often the write after it fails', async () => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: '{broken' }, { write: { [`${R}/${FRONTIER_FILE}`]: 'EACCES' } });
    const files = new PartyFiles(R);
    const { held } = await files.load(fs);
    files.changed('done');
    expect([await files.flush(fs, held), await files.flush(fs, held)]).toEqual([[{ file: FRONTIER_FILE, error: 'EACCES' }], [{ file: FRONTIER_FILE, error: 'EACCES' }]]);
    expect(Object.keys(fs.files).filter((path) => path.includes('/history/'))).toEqual([`${R}/history/unreadable/${FRONTIER_FILE}`]);
  });

  it('names a file not saved by its list or entry, a storage file by its place in the folder, never the path of a list or history file', () => {
    expect([
      notSaved({ file: 'data/remaining.json', error: `EACCES: permission denied, open '${R}/data/remaining.json'` }, R),
      notSaved({ file: 'history/orders.jsonl', error: `EIO, read ${R}/history/orders.jsonl: bad sector` }, R),
      notSaved({ file: 'storage/a.md', error: `ENOSPC, write '${R}/storage/a.md'` }, R),
    ]).toEqual([
      "Not saved to disk yet: remaining (EACCES: permission denied, open '…'); it is held and saved again at your next call.",
      'Not saved to disk yet: what left orders (EIO, read …: bad sector); it is held and saved again at your next call.',
      "Not saved to disk yet: storage/a.md (ENOSPC, write '…/storage/a.md'); it is held and saved again at your next call.",
    ]);
  });

  it('says when no orders file was found, so the previous build\'s orders may seed it', async () => {
    const none = new PartyFiles(R);
    await none.load(memFs());
    const some = new PartyFiles(R);
    await some.load(memFs({ [`${R}/orders.json`]: '{"next_id":1,"items":[]}' }));
    expect([none.ordersAbsent, some.ordersAbsent]).toEqual([true, false]);
  });

  it('copies a storage value that leaves to history/storage under a free name, then writes the new one', async () => {
    const fs = memFs({ [`${R}/history/storage/survey.md`]: 'oldest' });
    const files = new PartyFiles(R);
    files.queueStorage('survey.md', 'new', 'old');
    expect(await files.flush(fs, emptyHeld())).toEqual([]);
    expect([fs.files[`${R}/history/storage/survey.2.md`], fs.files[`${R}/storage/survey.md`], files.storage]).toEqual(['old', 'new', []]);
  });

  it('holds a storage write back while the copy before it fails', async () => {
    const fs = memFs({}, { write: { [`${R}/history/storage/a.md`]: 'ENOSPC' } });
    const files = new PartyFiles(R);
    files.queueStorage('a.md', 'new', 'old');
    expect(await files.flush(fs, emptyHeld())).toEqual([{ file: 'history/storage/a.md', error: 'ENOSPC' }]);
    expect([fs.files[`${R}/storage/a.md`], files.storage.length]).toEqual([undefined, 2]);
  });
});

describe('done-earlier.md: the done items a wake names instead of showing', () => {
  const PATH = `${R}/${DONE_EARLIER_FILE}`, RECORD = `${R}/${DONE_EARLIER_RECORD}`, A = 'a'.repeat(14), B = 'b'.repeat(14), C = 'c'.repeat(14);
  const through = (n: number): string => `{\n  "through": ${n}\n}\n`;
  const changed = (held: Held, change: Parameters<typeof listApply>[2]): Held => ({ ...held, lists: { ...held.lists, done: listApply('done', held.lists.done, change).list } });
  const doneOf = (...texts: string[]) => {
    const held = emptyHeld();
    held.lists.done = listApply('done', held.lists.done, { add: texts }).list;
    return held;
  };
  const ids = (items: readonly { id: number }[] | undefined): number[] | undefined => items?.map((item) => item.id);

  it('holds the earlier items whole, oldest first; the wake shows the rest and names it once written; together they are every live item, none in both', async () => {
    const fs = memFs(), files = new PartyFiles(R), held = doneOf('first\nof two lines', 'second', 'third', 'fourth');
    expect(files.doneWake(held, 11)).toBe(undefined);
    expect(await files.flush(fs, held, 11)).toEqual([]);
    const wake = files.doneWake(held, 11);
    expect([fs.files[PATH], fs.files[RECORD], ids(wake?.shown), ids(wake?.earlier), wake?.path]).toEqual(['[1] first\nof two lines\n[2] second\n', through(2), [3, 4], [1, 2], PATH]);
    const inFile = [...fs.files[PATH]!.matchAll(/^\[(\d+)\] /gm)].map((m) => Number(m[1]));
    expect([...inFile, ...ids(wake?.shown)!].sort()).toEqual(held.lists.done.items.map((item) => item.id));
  });

  it('follows a remove of an earlier item, says it holds none once the party has read a wake showing the whole list, and is never created for a list that fits', async () => {
    const fs = memFs(), files = new PartyFiles(R);
    let held = doneOf('first', 'second', 'third');
    expect(await files.flush(fs, held, 10)).toEqual([]);
    held = changed(held, { remove: [1] });
    expect(await files.flush(fs, held, 10)).toEqual([]);
    expect([fs.files[PATH], ids(files.doneWake(held, 10)?.shown)]).toEqual(['[2] second\n', [3]]);
    files.wakeRendered('the whole list', files.doneWake(held, 11));
    files.doneReached(() => true);
    expect(await files.flush(fs, held, 11)).toEqual([]);
    expect([fs.files[PATH], fs.files[RECORD], files.doneWake(held, 11)]).toEqual(['No earlier done items: every live done item is in the wake.\n', through(0), undefined]);
    const fresh = memFs(), fits = new PartyFiles(R);
    fits.changed('done');
    expect(await fits.flush(fresh, held, 11)).toEqual([]);
    expect([(frontierOf(fresh).done as { items: unknown[] }).items.length, PATH in fresh.files, RECORD in fresh.files]).toEqual([2, false, false]);
  });

  it.each<[string, Parameters<typeof listApply>[2], number, number[] | undefined]>([
    ['a remove of the newest item', { remove: [3] }, 20, [2]],
    ['an edit that shortens the newest item', { edit: [{ id: 3, text: 'cc' }] }, 20, [2, 3]],
    ['a raised cap that shows the whole list', {}, 100, undefined],
  ])('still holds every live item it held after %s, in the same run and in a new one over the same folder', async (_name, change, cap, shown) => {
    const fs = memFs(), before = new PartyFiles(R);
    let held = doneOf(A, B, C);
    expect(await before.flush(fs, held, 20)).toEqual([]);
    expect([fs.files[PATH], fs.files[RECORD], ids(before.doneWake(held, 20)?.shown)]).toEqual([`[1] ${A}\n[2] ${B}\n`, through(2), [3]]);
    held = changed(held, change);
    const restarted = new PartyFiles(R);
    expect((await restarted.load(fs)).problems).toEqual([]);
    for (const files of [before, restarted]) {
      expect(await files.flush(fs, held, cap)).toEqual([]);
      expect([fs.files[PATH], fs.files[RECORD], ids(files.doneWake(held, cap)?.shown)]).toEqual([`[1] ${A}\n[2] ${B}\n`, through(2), shown]);
    }
  });

  it('gives up the items a wake showed only once the party\'s transcript holds that wake, and is the earlier items alone again', async () => {
    const fs = memFs(), files = new PartyFiles(R), held = changed(doneOf(A, B, C), { remove: [3] }), asked: string[] = [];
    files.wakeRendered('an earlier wake', undefined);
    expect(await files.flush(fs, doneOf(A, B, C), 20)).toEqual([]);
    expect(await files.flush(fs, held, 20)).toEqual([]);
    files.wakeRendered('the frontier', files.doneWake(held, 20)); // rendered, not yet read: [2] is in the wake and still in the file
    files.doneReached((frontier) => (asked.push(frontier), false));
    expect(await files.flush(fs, held, 20)).toEqual([]);
    expect([asked, fs.files[PATH], fs.files[RECORD]]).toEqual([['the frontier'], `[1] ${A}\n[2] ${B}\n`, through(2)]);
    files.doneReached(() => true);
    expect(await files.flush(fs, held, 20)).toEqual([]);
    expect([fs.files[PATH], fs.files[RECORD], ids(files.doneWake(held, 20)?.earlier), ids(files.doneWake(held, 20)?.shown)]).toEqual([`[1] ${A}\n`, through(1), [1], [2]]);
    files.doneReached(() => { throw new Error('no wake waits: a transcript is asked once per wake read'); });
  });

  it('writes the file and its record for two flushes at once one after the other, the later flush\'s items standing', async () => {
    const fs = memFs(), files = new PartyFiles(R);
    let release = (): void => undefined, held = false;
    const slow = { ...fs, write: async (path: string, text: string) => { if (path === RECORD && !held) (held = true), await new Promise<void>((resolve) => { release = resolve; }); return fs.write(path, text); } };
    const first = files.flush(slow, doneOf(A, B, C), 20), second = files.flush(fs, doneOf(A, B, C, 'd'.repeat(14)), 20);
    await Promise.resolve().then(() => release());
    expect([await first, await second, fs.files[PATH], fs.files[RECORD]]).toEqual([[], [], `[1] ${A}\n[2] ${B}\n[3] ${C}\n`, through(3)]);
  });

  it('with a record it cannot read, names it, holds every live done item, keeps the record\'s text in history/unreadable, and is the earlier items alone again after a wake the party read', async () => {
    const fs = memFs({ [RECORD]: '{"through":"x"}', [PATH]: `[1] ${A}\n` }), files = new PartyFiles(R), held = doneOf(A, B, C);
    expect((await files.load(fs)).problems).toEqual([{ file: 'done-earlier.json', error: 'not a {through}' }]);
    expect([unreadMeans('done-earlier.json'), unreadMeans('data/done.json')]).toEqual(['what done-earlier.md held is unknown, so it holds every live done item until the party has read a wake that shows them', 'it is shown empty and left as it is until a call changes it']);
    expect(files.doneWake(held, 20)).toBe(undefined);
    expect(await files.flush(fs, held, 20)).toEqual([]);
    expect([fs.files[PATH], fs.files[RECORD], fs.files[`${R}/history/unreadable/done-earlier.json`], ids(files.doneWake(held, 20)?.shown)]).toEqual([`[1] ${A}\n[2] ${B}\n[3] ${C}\n`, through(3), '{"through":"x"}', [3]]);
    files.wakeRendered('the frontier', files.doneWake(held, 20));
    files.doneReached(() => true);
    expect(await files.flush(fs, held, 20)).toEqual([]);
    expect([fs.files[PATH], fs.files[RECORD]]).toEqual([`[1] ${A}\n[2] ${B}\n`, through(2)]);
  });

  it('with the file not written, the wake shows the whole done list, the failure is returned, and the next flush writes it', async () => {
    const files = new PartyFiles(R), ok = memFs();
    let held = doneOf('aaaa', 'bbbb', 'cccc');
    expect(await files.flush(ok, held, 8)).toEqual([]);
    expect(ids(files.doneWake(held, 8)?.shown)).toEqual([2, 3]);
    held = { ...held, lists: { ...held.lists, done: listApply('done', held.lists.done, { add: ['dddd'] }).list } };
    const failing = memFs(ok.files, { write: { [PATH]: 'ENOSPC: no space left on device' } });
    expect(await files.flush(failing, held, 8)).toEqual([{ file: 'done-earlier.md', error: 'ENOSPC: no space left on device' }]);
    expect([files.doneWake(held, 8), ok.files[PATH]]).toEqual([undefined, '[1] aaaa\n']);
    expect(await files.flush(ok, held, 8)).toEqual([]);
    expect([ok.files[PATH], ids(files.doneWake(held, 8)?.shown)]).toEqual(['[1] aaaa\n[2] bbbb\n', [3, 4]]);
    held = changed(held, { add: ['eeee'] });
    const noRecord = memFs(ok.files, { write: { [RECORD]: 'EROFS: read-only file system' } }); // the record is written before the file gains an item: without it the file stays as it is
    expect(await files.flush(noRecord, held, 8)).toEqual([{ file: 'done-earlier.json', error: 'EROFS: read-only file system' }]);
    expect([files.doneWake(held, 8), ok.files[PATH], ok.files[RECORD]]).toEqual([undefined, '[1] aaaa\n[2] bbbb\n', through(2)]);
    expect(await files.flush(ok, held, 8)).toEqual([]);
    expect([ok.files[PATH], ok.files[RECORD], ids(files.doneWake(held, 8)?.shown)]).toEqual(['[1] aaaa\n[2] bbbb\n[3] cccc\n', through(3), [4, 5]]);
  });
});

describe('the old layout, moved to frontier.json and state.json at the first load', () => {
  // The files the build before frontier.json wrote, as it wrote them: one per list and text, then rounds, floor and model switch.
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  const OLD: Record<string, string> = {
    'orders.json': json({ next_id: 2, items: [{ id: 1, text: 'never push' }] }),
    'data/done.json': json({ next_id: 3, items: [{ id: 1, text: 'a', round: 1 }, { id: 2, text: 'b', added: '2026-10-27T14:53:00.000Z' }] }),
    'data/objective.json': json({ text: 'ship it' }),
    'data/next.json': json({ text: 'wire it' }),
    'rounds.json': json({ rounds: 1 }),
    'floor.json': json({ floor: 42_000, settled: true }),
    'model-switch.json': json({ active: { model: 'opus', from: 'claude-sonnet-5-5', took: true } }),
  };
  const oldFs = (more: Record<string, string> = {}, fail: Parameters<typeof memFs>[1] = {}, mtimes: Record<string, number> = {}) =>
    memFs({ ...Object.fromEntries(Object.entries(OLD).map(([file, text]) => [`${R}/${file}`, text])), [`${R}/history/done.jsonl`]: '{"id":0,"text":"z","left":"removed"}\n', ...more }, fail, mtimes);
  const WANT = { orders: { next_id: 2, items: [{ id: 1, text: 'never push' }] }, done: { next_id: 3, items: [{ id: 1, text: 'a', round: 1 }, { id: 2, text: 'b', added: '2026-10-27T14:53:00.000Z' }] }, objective: 'ship it', next: 'wire it', rounds: 1, floor: 42_000, modelSwitch: { active: { model: 'opus', from: 'claude-sonnet-5-5', took: true } } };
  const got = (held: Held) => ({ orders: held.lists.orders, done: held.lists.done, objective: held.objective, next: held.next, rounds: held.rounds, floor: held.floor, modelSwitch: held.modelSwitch });
  const legacy = Object.fromEntries(Object.entries(OLD).map(([file, text]) => [`${R}/${LEGACY_DIR}/${file}`, text]));
  const NEW = [`${R}/${FRONTIER_FILE}`, `${R}/${STATE_FILE}`, `${R}/history/done.jsonl`, ...Object.keys(legacy)].sort();

  it('loads every value, writes the new files and moves the old ones byte for byte to history/legacy-layout, which no load reads again', async () => {
    const fs = oldFs({ [`${R}/data`]: '' }); // the old layout's folder, which goes once it is empty
    const first = await loadParty(fs, R, async () => []);
    expect([got(first.held), first.problems, first.migrated, first.unsaved]).toEqual([WANT, [], [], []]);
    expect(Object.keys(fs.files).sort()).toEqual(NEW);
    expect(Object.fromEntries(Object.keys(legacy).map((path) => [path, fs.files[path]]))).toEqual(legacy);
    const again = new PartyFiles(R), loaded = await again.load(fs);
    expect([got(loaded.held), loaded.problems, loaded.migrated, again.migrating]).toEqual([WANT, [], [], false]);
  });

  it('keeps the old files readable when moving them fails after the new files are written, moves them at the next flush with every value as it was, and keeps a copy moved earlier', async () => {
    const fs = oldFs({}, { rename: { [`${R}/${LEGACY_DIR}/orders.json`]: 'EBUSY: resource busy' } });
    const first = await loadParty(fs, R, async () => []);
    expect([got(first.held), first.unsaved]).toEqual([WANT, [{ file: 'orders.json', error: 'moving orders.json: EBUSY: resource busy' }]]);
    expect([fs.files[`${R}/orders.json`], `${R}/${FRONTIER_FILE}` in fs.files]).toEqual([OLD['orders.json'], true]);
    const ok = memFs(fs.files, {}, fs.mtimes);
    expect(await first.files.flush(ok, first.held)).toEqual([]); // the next flush tries the move again, nothing changed since
    expect(Object.keys(ok.files).sort()).toEqual(NEW);
    const next = await loadParty(ok, R, async () => []);
    expect([got(next.held), next.migrated, next.unsaved]).toEqual([WANT, [], []]);
    const twice = oldFs({ [`${R}/${LEGACY_DIR}/orders.json`]: 'moved by an earlier load' }); // the old build ran again after a rollback
    await loadParty(twice, R, async () => []);
    expect([twice.files[`${R}/${LEGACY_DIR}/orders.json`], twice.files[`${R}/${LEGACY_DIR}/orders.2.json`]]).toEqual([OLD['orders.json'], 'moved by an earlier load']);
    expect(Object.keys(ok.files).sort()).toEqual(NEW);
  });

  it('takes an old file newer than frontier.json over it, names it, and moves it like the rest', async () => {
    const newer = json({ orders: { next_id: 1, items: [] }, decisions: { next_id: 1, items: [] }, done: WANT.done, remaining: { next_id: 1, items: [] }, blocked: { next_id: 1, items: [] }, findings: { next_id: 1, items: [] }, objective: 'ship it', next: 'wire it' });
    const state = json({ floor: 42_000, settled: true, rounds: 1, modelSwitch: WANT.modelSwitch, kept: {} });
    const only = (file: string) => memFs({ [`${R}/${FRONTIER_FILE}`]: newer, [`${R}/${STATE_FILE}`]: state, [`${R}/orders.json`]: OLD['orders.json']!, [`${R}/history/done.jsonl`]: '{"id":0,"text":"z","left":"removed"}\n' }, {}, { [`${R}/${FRONTIER_FILE}`]: file === 'old' ? 1 : 3, [`${R}/${STATE_FILE}`]: 1, [`${R}/orders.json`]: 2 });
    const [oldWins, newWins] = [only('old'), only('new')];
    const a = await loadParty(oldWins, R, async () => []), b = await loadParty(newWins, R, async () => []);
    expect([got(a.held), a.migrated, Object.keys(oldWins.files).sort()]).toEqual([WANT, ['orders.json'], [`${R}/${FRONTIER_FILE}`, `${R}/${STATE_FILE}`, `${R}/history/done.jsonl`, `${R}/${LEGACY_DIR}/orders.json`].sort()]);
    expect([got(b.held).orders, b.migrated, `${R}/orders.json` in newWins.files]).toEqual([{ next_id: 1, items: [] }, [], false]);
  });

  it.each([
    ['its temporary file is torn as it is written', { write: { [`${R}/${FRONTIER_FILE}`]: 'ENOSPC: no space left on device' } }, 'ENOSPC: no space left on device'],
    ['the rename over it fails', { rename: { [`${R}/${FRONTIER_FILE}`]: 'EBUSY: resource busy' } }, 'EBUSY: resource busy'],
  ])('never replaces a file when %s, and leaves no temporary file', async (_name, fail, error) => {
    const fs = memFs({ [`${R}/${FRONTIER_FILE}`]: 'as it was' }, fail), files = new PartyFiles(R), held = emptyHeld();
    held.objective = 'new';
    files.changed('objective');
    expect(await files.flush(fs, held)).toEqual([{ file: FRONTIER_FILE, error }]);
    expect(fs.files).toEqual({ [`${R}/${FRONTIER_FILE}`]: 'as it was' });
  });
});
