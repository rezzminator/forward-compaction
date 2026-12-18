// The files that keep one party's frontier and the plugin's own state across a plugin reload and a restart, under
// `$HOME/.local/state/handoff-compaction/{project}/{session id}/` (a sub-agent's under `agents/{agent id}/`):
// `frontier.json`, every list and text whole; `state.json`, the party's floor, its count of compactions installed, its
// model switch (model-switch.ts) and the plugin's own values for it (`PartyFiles.keep`); the storage listing and files; the
// history every value that left is appended to; `done-earlier.md`, the done items a wake names instead of showing, with
// `done-earlier.json`, the highest number that file holds; the facts journal (ledger-journal.ts). They are the plugin's one
// source of truth: a new process or a reloaded plugin reads them back. Every whole-file write goes to a temporary file
// beside its name, then is renamed over it (`writeWhole`), so no reader finds one part written.
// The plugin alone writes them; a session's whole folder goes only by state-retention.ts, 30 days after its last change. A file that cannot be written loses no change: it stays dirty
// in memory and the next call writes it again. Pure but for the file calls, which arrive as `Fs`.
import { doneFiled, doneSplit, emptyHeld, listApply, LISTS, TEXTS, type DoneWake, type Held, type Item, type Left, type List, type ListName, type StorageEntry, type TextName } from './lists';
import { switchRead } from './model-switch';

/** The file calls the adapter hands in: `$.fs.read`, `$.fs.write` (which creates directories), `$.fs.exists`, `$.fs.rename` (one step, over a file at its target), `$.fs.remove` and `mtime`, `$.fs.stat`'s `mtimeMs` (rejecting for a missing path). The API has no append: a file that grows is written whole. */
export type Fs = { read: (path: string) => Promise<string>; write: (path: string, text: string) => Promise<void>; exists: (path: string) => Promise<boolean>; rename: (from: string, to: string) => Promise<void>; remove: (path: string) => Promise<void>; mtime: (path: string) => Promise<number> };

let temps = 0;
/**
 * A whole-file write: the text goes to a temporary file beside `path`, renamed over it once written, so a reader never finds
 * `path` part written and a write cut short never replaces it. A failed write's or rename's temporary file is removed when it can be;
 * the write's own error is the one thrown.
 */
export async function writeWhole(fs: Fs, path: string, text: string): Promise<void> {
  const temp = `${path}.tmp-${Date.now().toString(36)}-${(temps += 1)}`;
  try {
    await fs.write(temp, text);
    await fs.rename(temp, path);
  } catch (error) {
    await fs.remove(temp).catch(() => undefined); // best effort: the write's failure is what the caller says, and a temporary file is never read
    throw error;
  }
}

/** Where every session's folder lives, under the home directory. */
export const STATE_DIR = '.local/state/handoff-compaction';
/** What a change marks due: a list, a text, the storage listing, and the parts of `state.json`. */
export type FileKey = ListName | TextName | 'storage' | 'rounds' | 'floor' | 'modelSwitch' | 'kept';
/** Every list and text, whole, with each list's next number. */
export const FRONTIER_FILE = 'frontier.json';
/** The party's floor, round count and model switch, and the plugin's own values for it (`PartyFiles.keep`). */
export const STATE_FILE = 'state.json';
/** The file each key lives in, relative to the party's folder. */
export const fileOf = (key: FileKey): string => (key === 'storage' ? 'storage.json' : hasHistory(key) ? FRONTIER_FILE : STATE_FILE);
/** The layout before `frontier.json` and `state.json`, one file per key: read once when the new file is absent, then moved to `LEGACY_DIR` once the new one is written (`PartyFiles.load`). */
/** Where a migration moves the old layout's files, under the same names: never read again; moving them back to the folder's root rolls the folder back for the earlier build. */
export const LEGACY_DIR = 'history/legacy-layout';
const OLD_FILE: Record<Exclude<FileKey, 'storage' | 'kept'>, string> = {
  orders: 'orders.json',
  ...(Object.fromEntries([...LISTS.filter((l) => l !== 'orders'), ...TEXTS].map((k) => [k, `data/${k}.json`])) as Record<Exclude<ListName | TextName, 'orders'>, string>),
  rounds: 'rounds.json',
  floor: 'floor.json',
  modelSwitch: 'model-switch.json',
};
/** A list or a text: each value that left it is appended to `history/`; the others are written over. */
const hasHistory = (key: FileKey): key is ListName | TextName => (LISTS as readonly string[]).includes(key) || (TEXTS as readonly string[]).includes(key);
export const STORAGE_DIR = 'storage';
/** The done items a wake names instead of showing (lists.ts `doneSplit`), relative to the party's folder: beside storage.json, not in storage/ and no storage entry. */
export const DONE_EARLIER_FILE = 'done-earlier.md';
/** What done-earlier.md is recorded to hold, relative to the party's folder: `{through}`, the highest done number in it. Kept as data and never read back out of the file's text, so a restarted party's rewrite drops no item the file held. */
export const DONE_EARLIER_RECORD = 'done-earlier.json';
/** The two files of the done items a wake names: a failed write of either loses nothing, the wake then showing the whole done list. */
export const DONE_EARLIER_FILES: readonly string[] = [DONE_EARLIER_FILE, DONE_EARLIER_RECORD];
/** What a file that could not be read at load means for the party, as the line naming it ends. */
export const unreadMeans = (file: string): string => (file === DONE_EARLIER_RECORD ? `what ${DONE_EARLIER_FILE} held is unknown, so it holds every live done item until the party has read a wake that shows them` : 'it is shown empty and left as it is until a call changes it');
/** What done-earlier.md holds: each of its items whole as `[n] text`, oldest first, with no rounds tag and no date; with none, one line saying so. */
export const doneEarlierText = (earlier: readonly Item[]): string => (earlier.length === 0 ? 'No earlier done items: every live done item is in the wake.\n' : `${earlier.map((item) => `[${item.id}] ${item.text}`).join('\n')}\n`);
/** One history file per list and text, one JSON line appended per value that left. */
export const historyFile = (key: ListName | TextName): string => `history/${key}.jsonl`;

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/**
 * Whether a file call failed because the path is missing. The host's `$.fs` rejects a missing path with an Error whose
 * message ends in its errno (`{plugin}: $.fs.read({path}) failed: ENOENT`) and no `code`; a Node-style `code` counts too.
 */
export const absent = (error: unknown): boolean => {
  const e = error as { code?: unknown; message?: unknown } | null;
  return e?.code === 'ENOENT' || (typeof e?.message === 'string' && /\bENOENT\b/.test(e.message));
};
/** A name safe as one path segment. */
export const segment = (name: string): string => name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^\.+/, '') || 'unknown';

/** `{project}`: the last name of the session's directory, without a leading dot. */
export function projectName(dir: string): string {
  return segment(dir.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? '');
}

/** The party's folder: the session's, or a sub-agent's under its `agents/`. `party` is `main` or `agent:{id}`. */
export function partyRoot(home: string, dir: string, session: string, party: string): string {
  const base = `${home.replace(/\/+$/, '')}/${STATE_DIR}/${projectName(dir)}/${segment(session)}`;
  return party === 'main' ? base : `${base}/agents/${segment(party.replace(/^agent:/, ''))}`;
}

/** `name` as a file name free in `dir`: itself, else with a number before its extension (`survey.2.md`). */
export async function freeName(fs: Fs, dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem}.${n}${ext}`;
    if (!(await fs.exists(`${dir}/${candidate}`))) return `${dir}/${candidate}`;
  }
}

const isInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
/** An item's `added` as the plugin writes it, an ISO 8601 UTC time; anything else is dropped at load. */
const isAdded = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v) && !Number.isNaN(Date.parse(v));

/** A live list file's value, or undefined when it is not one. `next_id` is raised past every live number, so none is reused. */
function asList(v: unknown): List | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const { next_id, items } = v as Record<string, unknown>;
  if (!isInt(next_id) || !Array.isArray(items) || !items.every((i) => typeof i === 'object' && i !== null && isInt(i.id) && typeof i.text === 'string')) return undefined;
  const kept = items.map(({ id, text, round, added }) => ({ id: id as number, text: text as string, ...(isInt(round) ? { round } : {}), ...(isAdded(added) ? { added } : {}) }));
  return { next_id: Math.max(next_id, ...kept.map((i) => i.id + 1)), items: kept };
}
/** The highest number an unparsable live list's text still names: its items' ids and, less one, its next number. */
function rawMax(raw: string | undefined): number {
  let max = 0;
  for (const m of (raw ?? '').matchAll(/"(next_id|id)"\s*:\s*(\d+)/g)) max = Math.max(max, Number(m[2]) - (m[1] === 'next_id' ? 1 : 0));
  return max;
}
const asText = (v: unknown): string | undefined => (typeof v === 'object' && v !== null && typeof (v as Record<string, unknown>).text === 'string' ? ((v as Record<string, unknown>).text as string) : undefined);
const asStorage = (v: unknown): StorageEntry[] | undefined => (Array.isArray(v) && v.every((e) => typeof e === 'object' && e !== null && typeof e.name === 'string' && typeof e.description === 'string') ? v.map(({ name, description }) => ({ name, description })) : undefined);

/** A problem a file call met: the file, relative to the party's folder, and the error. */
export type FileProblem = { file: string; error: string };

type StorageOp = { kind: 'save'; name: string; text: string } | { kind: 'write'; name: string; text: string };

/** One party's files: what it loaded, what waits to be written, and the history lines not yet appended. */
export class PartyFiles {
  /** Live files changed since they were last written. */
  readonly dirty = new Set<FileKey>();
  /** Keys whose value could not be read at load: shown empty, and not written until a call changes their file. */
  readonly unreadable = new Set<FileKey>();
  /** Files that could not be read at load, by the file now holding their keys: each is copied to `history/unreadable/` before the first write of that file. */
  private readonly unreadFiles = new Map<string, Set<string>>();
  /** The old layout's files read at load, by the new file holding their keys: moved to `LEGACY_DIR` once it is written. */
  private readonly oldFiles = new Map<string, string[]>();
  /** The plugin's own values `state.json` keeps beside the floor (`keep`): what was read at load, then what was kept since. */
  private kept: Record<string, unknown> = {};
  /** History lines not yet appended, by history file. */
  readonly history = new Map<string, string[]>();
  /** Storage file writes not yet done, in order: a `save` copies a value that leaves to `history/storage/`, a `write` sets `storage/{name}`. */
  readonly storage: StorageOp[] = [];
  /** No frontier file (`frontier.json`, or the old layout's `orders.json`) was found at load: the previous build's remembered orders may become the first numbered ones. */
  ordersAbsent = false;
  /** Neither a frontier file nor a state file, of either layout, was found at load: the party is new to this folder. */
  fresh = false;
  /** What done-earlier.md is known to hold: the text last written, '' when it is known absent; undefined until it is written or checked, and after a write failed. */
  private doneEarlier?: string;
  /** The done list could not be read at load: done-earlier.md, written from the list it held, is copied to `history/unreadable/` before the first write over it. */
  private doneEarlierUnread = false;
  /** The highest done number done-earlier.md holds, 0 with none: a rewrite keeps every live item up to it (lists.ts `doneFiled`). Infinity while its record could not be read: the file then holds every live done item. */
  private doneThrough = 0;
  /** What `DONE_EARLIER_RECORD` says on disk, 0 with no such file; undefined when it could not be read, and after a write of it failed. */
  private doneRecorded: number | undefined = 0;
  /** `DONE_EARLIER_RECORD` could not be read at load: its text is copied to `history/unreadable/` before the first write over it. */
  private doneRecordUnread = false;
  /** The wake last rendered: its frontier, and the highest done number it left to the file, 0 when it showed the whole list. */
  private doneRendered?: { frontier: string; through: number };
  /** The write of done-earlier.md and its record now running, which the next one waits for: two flushes at once (a call's, a reading's) never write the pair in mixed order. */
  private doneWriting: Promise<FileProblem | undefined> = Promise.resolve(undefined);
  /** The flush now running, which the next one waits for: two at once never write one file in mixed order or mark a change written that neither wrote. */
  private flushing: Promise<FileProblem[]> = Promise.resolve([]);
  /** A list or text of `frontier.json` that is no list or text, as read: written back as it is until a call changes it. */
  private readonly badValues = new Map<FileKey, unknown>();

  constructor(readonly root: string) {}

  /**
   * The party's held frontier and state from its files. A missing file is empty; one that cannot be read or parsed is empty,
   * named in `problems` and left as it is on disk until its file is next written, which copies it to `history/unreadable/`
   * first. With `frontier.json` or `state.json` absent, the old layout's files (`OLD_FILE`) are read instead, once: their
   * keys are due, so the next flush writes the new file and moves them to `LEGACY_DIR`. Every list's next number is past every number its
   * history holds, and past those an unparsable file's own text names, so none is reused.
   */
  async load(fs: Fs): Promise<{ held: Held; problems: FileProblem[]; migrated: string[] }> {
    const held = emptyHeld(), problems: FileProblem[] = [], migrated: string[] = [];
    /** `file` could not be read: its keys shown empty, and its text copied to `history/unreadable/` before `into` is first written. */
    const unread = (keys: readonly FileKey[], file: string, error: string, into: string = fileOf(keys[0]!)): void => {
      problems.push({ file, error });
      for (const key of keys) this.unreadable.add(key);
      this.unreadFiles.set(into, new Set([...(this.unreadFiles.get(into) ?? []), file]));
    };
    const readJson = async (file: string, keys: readonly FileKey[], into?: string): Promise<{ value?: unknown; missing?: true; raw?: string }> => {
      const raw = await fs.read(`${this.root}/${file}`).catch((error: unknown) => ({ error }));
      if (typeof raw !== 'string') return absent(raw.error) ? { missing: true } : (unread(keys, file, message(raw.error), into), {});
      try {
        return { value: JSON.parse(raw), raw };
      } catch (error) {
        return (unread(keys, file, message(error), into), { raw });
      }
    };
    const mtime = (file: string): Promise<number | undefined> => fs.mtime(`${this.root}/${file}`).catch((error: unknown) => (absent(error) ? undefined : Promise.reject(error)));
    /**
     * Each key's value: from its new file, else its old one (`OLD_FILE`), each old file found due for its move after the new
     * file is written. Both present (a flush cut short between, or an earlier build in another process wrote since), the newer
     * by mtime wins, named in `migrated`; an old one unreadable then is copied to `history/unreadable/`, the new value kept.
     */
    const values = async (file: string, keys: readonly Exclude<FileKey, 'storage' | 'kept'>[]): Promise<{ of: (key: string) => { value?: unknown; raw?: string; file: string }; missing: boolean }> => {
      const whole = await readJson(file, keys), at = whole.missing ? undefined : await mtime(file).catch(() => Infinity); // a new file whose time cannot be read wins
      const record = typeof whole.value === 'object' && whole.value !== null ? (whole.value as Record<string, unknown>) : undefined;
      if (whole.value !== undefined && record === undefined) unread(keys, file, 'not an object');
      const old = new Map<string, { value?: unknown; raw?: string; file: string }>();
      for (const key of keys) {
        const oldAt = await mtime(OLD_FILE[key]).catch(() => 0);
        if (oldAt === undefined) continue;
        this.oldFiles.set(file, [...(this.oldFiles.get(file) ?? []), OLD_FILE[key]]);
        this.dirty.add(key);
        if (at !== undefined && oldAt <= at) continue; // the new file is as new: the old one only goes
        const read = await readJson(OLD_FILE[key], at === undefined ? [key] : [], file);
        if (read.missing || (at !== undefined && read.value === undefined)) continue;
        old.set(key, { ...read, file: OLD_FILE[key] });
        if (at !== undefined) migrated.push(OLD_FILE[key]);
      }
      return { of: (key) => old.get(key) ?? { value: record?.[key], raw: whole.raw, file }, missing: whole.missing === true && old.size === 0 };
    };
    const bad = (key: FileKey, file: string, what: string, value?: unknown): void => void (unread([key], file, `${key} is not ${what}`), file === FRONTIER_FILE && this.badValues.set(key, value));
    const frontier = await values(FRONTIER_FILE, [...LISTS, ...TEXTS]);
    this.ordersAbsent = frontier.missing;
    for (const name of LISTS) {
      const read = frontier.of(name), value = read.value; // an old list file held the list itself, as frontier.json holds it under its name
      const list = value === undefined ? undefined : asList(value);
      if (list === undefined && value !== undefined) bad(name, read.file, 'a list of {next_id, items}', value);
      const past = Math.max(await this.historyMax(fs, name), list === undefined ? rawMax(read.raw) : 0) + 1;
      held.lists[name] = list === undefined ? { next_id: past, items: [] } : { ...list, next_id: Math.max(list.next_id, past) };
    }
    this.doneEarlierUnread = this.unreadable.has('done');
    for (const name of TEXTS) {
      const read = frontier.of(name);
      if (read.value === undefined || read.value === null) continue; // null: frontier.json holds no such text
      const text = read.file === FRONTIER_FILE ? (typeof read.value === 'string' ? read.value : undefined) : asText(read.value); // an old text file held `{text}`
      if (text !== undefined) held[name] = text;
      else bad(name, read.file, read.file === FRONTIER_FILE ? 'a text' : 'a {text}', read.value);
    }
    const read = await readJson('storage.json', ['storage']);
    if (read.value !== undefined) {
      const entries = asStorage(read.value);
      if (entries !== undefined) held.storage = entries;
      else bad('storage', 'storage.json', 'a list of {name, description}');
    }
    const state = await values(STATE_FILE, ['rounds', 'floor', 'modelSwitch']);
    this.fresh = frontier.missing && state.missing;
    const field = (key: FileKey, name: string): unknown => {
      const v = state.of(key);
      return v.file === STATE_FILE ? v.value : typeof v.value === 'object' && v.value !== null ? (v.value as Record<string, unknown>)[name] : undefined; // an old file held `{rounds}`, `{floor, settled}`
    };
    const sent = field('rounds', 'rounds');
    if (sent !== undefined && !isInt(sent) && sent !== 0) bad('rounds', state.of('rounds').file, 'a round count');
    const rounds = Math.max(isInt(sent) ? sent : 0, ...LISTS.flatMap((name) => held.lists[name].items.map((item) => item.round ?? 0))); // never behind an item's own round
    if (rounds > 0) held.rounds = rounds;
    const floored = state.of('floor'), floor = field('floor', 'floor'), settled = floored.file === STATE_FILE ? state.of('settled').value : field('floor', 'settled');
    if (floor !== undefined && floor !== null && !isInt(floor)) bad('floor', floored.file, 'a floor');
    else if (isInt(floor) && settled === true) held.floor = floor; // one not settled (an install's first reading alone, as an earlier version kept every floor) is below the party's context: its next reading is its floor
    const switching = state.of('modelSwitch'), switched = switching.value === undefined ? {} : switchRead(switching.value); // main's, or a sub-agent's own (model-switch.ts)
    if (switched === undefined) bad('modelSwitch', switching.file, 'a model switch');
    else if (switched.modelSwitch !== undefined) held.modelSwitch = switched.modelSwitch;
    const kept = state.of('kept');
    if (kept.file === STATE_FILE && typeof kept.value === 'object' && kept.value !== null) this.kept = kept.value as Record<string, unknown>;
    const record = await this.doneRecordLoad(fs);
    if (record !== undefined) problems.push(record);
    return { held, problems, migrated };
  }

  /** Whether old-layout files were found at load and not yet moved (`load`). */
  get migrating(): boolean {
    return this.oldFiles.size > 0;
  }

  /** What done-earlier.md is recorded to hold (`DONE_EARLIER_RECORD`). With no such file nothing was ever written: none held. One that cannot be read, or is no `{through}`, is never read as none: the file then holds every live done item, and the problem is returned. */
  private async doneRecordLoad(fs: Fs): Promise<FileProblem | undefined> {
    try {
      const through = (JSON.parse(await fs.read(`${this.root}/${DONE_EARLIER_RECORD}`)) as { through?: unknown } | null)?.through;
      if (!isInt(through) && through !== 0) throw new Error('not a {through}');
      this.doneThrough = this.doneRecorded = through;
    } catch (error) {
      if (absent(error)) return undefined;
      (this.doneThrough = Infinity), (this.doneRecorded = undefined), (this.doneRecordUnread = true);
      return { file: DONE_EARLIER_RECORD, error: message(error) };
    }
    return undefined;
  }

  /** A file's text copied to `history/unreadable/` under a free name, before the first write over it; false when it cannot be read, so there is nothing to keep. */
  private async keepUnreadable(fs: Fs, file: string): Promise<boolean> {
    const old = await fs.read(`${this.root}/${file}`).catch(() => undefined);
    if (old !== undefined) await writeWhole(fs, await freeName(fs, `${this.root}/history/unreadable`, file.split('/').at(-1)!), old);
    return old !== undefined;
  }

  /** The highest number a list's history holds, 0 when it holds none or cannot be read: a list whose live file is missing, stale or unreadable never reuses a number that left. */
  private async historyMax(fs: Fs, name: ListName): Promise<number> {
    const text = await fs.read(`${this.root}/${historyFile(name)}`).catch(() => '');
    return text.split('\n').reduce((max, line) => {
      try {
        const id = (JSON.parse(line) as { id?: unknown }).id;
        return isInt(id) ? Math.max(max, id) : max;
      } catch {
        return max;
      }
    }, 0);
  }

  /** A list or text a call changed: its live file is due, and each value that left is due in its history. */
  changed(key: FileKey, left: readonly Left[] | readonly string[] = []): void {
    this.dirty.add(key), this.badValues.delete(key);
    if (!hasHistory(key) || left.length === 0) return;
    const lines = left.map((l) => JSON.stringify(typeof l === 'string' ? { text: l } : l));
    const file = historyFile(key);
    this.history.set(file, [...(this.history.get(file) ?? []), ...lines]);
  }

  /** A wake's done list at `maxChars` (lists.ts `doneSplit`) with the file named, when done-earlier.md holds its earlier items (lists.ts `doneFiled`: it may hold later ones too); undefined, the whole list shown, when none is earlier or the file is not known to hold what it should (not yet written, or its write failed): nothing is lost. */
  doneWake(held: Held, maxChars: number): DoneWake | undefined {
    const done = held.lists.done.items, split = doneSplit(done, maxChars);
    return split.earlier.length > 0 && this.doneEarlier === doneEarlierText(doneFiled(done, maxChars, this.doneThrough)) ? { ...split, path: `${this.root}/${DONE_EARLIER_FILE}` } : undefined;
  }

  /** A wake rendered with `frontier`, its done list as `done` split it (undefined: the whole list shown). Noted only: rendered is not yet read by the party (`doneReached`). */
  wakeRendered(frontier: string, done: DoneWake | undefined): void {
    this.doneRendered = { frontier, through: done?.earlier.at(-1)?.id ?? 0 };
  }

  /**
   * The party's transcript holds the wake last rendered (`held` answers for its frontier): it has read every done item that
   * wake showed, so done-earlier.md gives those up at the next flush and is the earlier items alone again. A render alone
   * drops nothing: the wake is handed to Claude Code, whose ask can be abandoned, and whose handling can fail after it.
   */
  doneReached(held: (frontier: string) => boolean): void {
    const wake = this.doneRendered;
    if (wake === undefined || !held(wake.frontier)) return;
    (this.doneThrough = Math.min(this.doneThrough, wake.through)), (this.doneRendered = undefined);
  }

  /**
   * done-earlier.md brought to what it holds at `maxChars` (lists.ts `doneFiled`): written when its text changed; with no
   * item, a file that exists rewritten to say so. Its record is written first when the file gains an item and last when it
   * gives one up, so the record never names less than the file holds. While the done list is unreadable both are left as
   * they are, like the frontier file, and the file's old text is copied to `history/unreadable/` before the first write over
   * it. A failure is returned, never thrown, and what failed is written again at the next flush.
   */
  private async doneEarlierWrite(fs: Fs, held: Held, maxChars: number): Promise<FileProblem | undefined> {
    if (this.unreadable.has('done')) return undefined; // the list shown empty is not the list the file was written from: no call changed done yet
    const filed = doneFiled(held.lists.done.items, maxChars, this.doneThrough), text = doneEarlierText(filed), through = filed.at(-1)?.id ?? 0, path = `${this.root}/${DONE_EARLIER_FILE}`;
    const written = this.doneEarlier === text || (filed.length === 0 && this.doneEarlier === '');
    if (written && this.doneRecorded === through) return undefined;
    let file = DONE_EARLIER_RECORD;
    try {
      if (this.doneRecorded === undefined || this.doneRecorded < through) await this.doneRecordWrite(fs, through);
      file = DONE_EARLIER_FILE;
      if (!written && filed.length === 0 && !(await fs.exists(path))) this.doneEarlier = '';
      else if (!written) {
        if (this.doneEarlierUnread) (await this.keepUnreadable(fs, DONE_EARLIER_FILE), (this.doneEarlierUnread = false)); // copied once, whatever the write below does
        await writeWhole(fs, path, text);
        this.doneEarlier = text;
      }
      (this.doneThrough = through), (file = DONE_EARLIER_RECORD);
      if (this.doneRecorded !== through) await this.doneRecordWrite(fs, through);
    } catch (error) {
      if (file === DONE_EARLIER_FILE) this.doneEarlier = undefined;
      return { file, error: message(error) };
    }
    return undefined;
  }

  /** `DONE_EARLIER_RECORD` set to `through`; what it says is unknown from the first write call until one lands. One that could not be read at load is copied to `history/unreadable/` first, once. */
  private async doneRecordWrite(fs: Fs, through: number): Promise<void> {
    this.doneRecorded = undefined;
    if (this.doneRecordUnread) (await this.keepUnreadable(fs, DONE_EARLIER_RECORD), (this.doneRecordUnread = false));
    await writeWhole(fs, `${this.root}/${DONE_EARLIER_RECORD}`, `${JSON.stringify({ through }, null, 2)}\n`);
    this.doneRecorded = through;
  }

  /** What `state.json` kept of the plugin's own values for the party (`keep`), as read at load or kept since. */
  get keptValues(): Readonly<Record<string, unknown>> {
    return this.kept;
  }

  /** The plugin's own value `name` for the party, due in `state.json` when it changed. */
  keep(name: string, value: unknown): void {
    if (JSON.stringify(this.kept[name]) === JSON.stringify(value)) return;
    this.kept = { ...this.kept, [name]: value };
    this.dirty.add('kept');
  }

  /** Whether anything still waits to be written. */
  get due(): boolean {
    return this.dirty.size + this.history.size + this.storage.length > 0;
  }

  /** The newest value still queued for `name` (written by this call, or held by a failed write): what the folder will hold. */
  queuedStorage(name: string): string | undefined {
    return this.storage.findLast((op) => op.kind === 'write' && op.name === name)?.text;
  }

  /** A storage value to write; `old`, the value it replaces or that leaves, is copied to `history/storage/` first. */
  queueStorage(name: string, text: string | undefined, old: string | undefined): void {
    if (old !== undefined) this.storage.push({ kind: 'save', name, text: old });
    if (text !== undefined) this.storage.push({ kind: 'write', name, text });
  }

  /**
   * Writes everything due: storage values (a write held back while the save before it for the same name fails), the
   * history lines, then the live files changed (an unreadable one's old text first copied to `history/unreadable/`,
   * once): what left is in its history before the live file that no longer holds it is written, which waits while that
   * append fails. With `doneMaxChars`, done-earlier.md and its record last (`doneEarlierWrite`).
   * What fails stays due for the next flush; each failure is returned, never thrown. With `only`, that live file alone.
   * Flushes run one at a time (`flushing`), each live file's due keys taken in the same step its value is built.
   */
  flush(fs: Fs, held: Held, doneMaxChars?: number, only?: string): Promise<FileProblem[]> {
    const run = (): Promise<FileProblem[]> => this.flushNow(fs, held, doneMaxChars, only);
    return (this.flushing = this.flushing.then(run, run));
  }

  private async flushNow(fs: Fs, held: Held, doneMaxChars?: number, only?: string): Promise<FileProblem[]> {
    const problems: FileProblem[] = [];
    const blocked = new Set<string>(), unsaved = new Set<string>();
    for (const op of only === undefined ? [...this.storage] : []) {
      const file = op.kind === 'save' ? `history/${STORAGE_DIR}/${op.name}` : `${STORAGE_DIR}/${op.name}`;
      if (blocked.has(op.name)) continue;
      try {
        await writeWhole(fs, op.kind === 'save' ? await freeName(fs, `${this.root}/history/${STORAGE_DIR}`, op.name) : `${this.root}/${file}`, op.text);
        this.storage.splice(this.storage.indexOf(op), 1);
      } catch (error) {
        problems.push({ file, error: message(error) });
        blocked.add(op.name);
      }
    }
    for (const [file, lines] of only === undefined ? [...this.history] : []) {
      try {
        const old = await fs.read(`${this.root}/${file}`).catch((error: unknown) => {
          if (absent(error)) return '';
          throw error;
        });
        await writeWhole(fs, `${this.root}/${file}`, `${old}${old === '' || old.endsWith('\n') ? '' : '\n'}${lines.join('\n')}\n`);
        this.history.delete(file);
      } catch (error) {
        problems.push({ file, error: message(error) });
        unsaved.add(file);
      }
    }
    for (const file of new Set([...[...this.dirty].map(fileOf), ...this.oldFiles.keys()].filter((f) => only === undefined || f === only))) {
      const keys = [...this.dirty].filter((key) => fileOf(key) === file);
      if (keys.some((key) => hasHistory(key) && unsaved.has(historyFile(key)))) continue; // its file waits for the history: what left is never only in memory and gone from disk
      try {
        for (const unread of [...(this.unreadFiles.get(file) ?? [])]) if (await this.keepUnreadable(fs, unread)) this.unreadFiles.get(file)!.delete(unread); // copied once, whatever the write below does
        if (keys.length > 0) {
          for (const key of keys) this.dirty.delete(key); // taken with the value below: a change made while it is written stays due
          const value = file === 'storage.json' ? held.storage
            : file === FRONTIER_FILE ? Object.fromEntries([...LISTS.map((name) => [name, this.badValues.get(name) ?? held.lists[name]]), ...TEXTS.map((name) => [name, this.badValues.get(name) ?? held[name] ?? null])])
            : { floor: held.floor ?? null, settled: held.settling !== true, rounds: held.rounds ?? 0, modelSwitch: held.modelSwitch ?? {}, kept: this.kept };
          await writeWhole(fs, `${this.root}/${file}`, `${JSON.stringify(value, null, 2)}\n`).catch((error: unknown) => { for (const key of keys) this.dirty.add(key); throw error; });
          for (const key of keys) this.unreadable.delete(key);
        }
        const moving = [...(this.oldFiles.get(file) ?? [])];
        for (const old of moving) { // one that failed stays listed, moved at the next flush; a copy moved there earlier keeps a free name, the newest the plain one
          const [from, to] = [`${this.root}/${old}`, `${this.root}/${LEGACY_DIR}/${old}`];
          if ((await fs.exists(from)) && (await fs.exists(to))) await fs.rename(to, await freeName(fs, `${this.root}/${LEGACY_DIR}`, old));
          await fs.rename(from, to).catch((error: unknown) => { if (!absent(error)) throw Object.assign(new Error(`moving ${old}: ${message(error)}`), { file: old }); });
          this.oldFiles.set(file, this.oldFiles.get(file)!.filter((o) => o !== old));
        }
        if (moving.length > 0) this.oldFiles.delete(file);
        if (moving.some((old) => old.startsWith('data/'))) await fs.remove(`${this.root}/data`).catch(() => undefined); // the old layout's folder once empty; one still holding a file stays
      } catch (error) {
        problems.push({ file: (error as { file?: string }).file ?? file, error: message(error) });
      }
    }
    if (doneMaxChars === undefined) return problems;
    const write = (): Promise<FileProblem | undefined> => this.doneEarlierWrite(fs, held, doneMaxChars), earlier = await (this.doneWriting = this.doneWriting.then(write, write));
    return earlier === undefined ? problems : [...problems, earlier];
  }
}

/**
 * A party's files and its held frontier from them; with no frontier file yet, the previous build's remembered orders (`kept`,
 * read only then; orders.ts `keptOrders`) become its first numbered orders, due to be written. A folder in the old layout is
 * moved to the new one here, at its first load: the new files written whole, the old ones moved to `LEGACY_DIR` only after (`flush`), so a
 * failure between leaves the old ones to be read again at the next load. `migrated`: the old files found newer than the new
 * file holding their keys, whose values won; `unsaved`: what the move could not write or move yet, due again at the next flush.
 */
export async function loadParty(fs: Fs, root: string, kept: () => Promise<readonly string[]>): Promise<{ files: PartyFiles; held: Held; problems: FileProblem[]; migrated: string[]; unsaved: FileProblem[] }> {
  const files = new PartyFiles(root);
  const { held, problems, migrated } = await files.load(fs);
  const orders = files.ordersAbsent ? await kept() : [];
  if (orders.length > 0) (held.lists.orders = listApply('orders', held.lists.orders, { add: [...orders] }, held.rounds).list), files.changed('orders');
  const unsaved = files.migrating ? await files.flush(fs, held) : [];
  return { files, held, problems, migrated, unsaved };
}

/** The result's line for a party with no files (HOME unknown, or its folder could not be named): nothing it sends reaches the disk. */
export const NO_FOLDER = 'Not saved to disk: this run has no folder for your frontier; it is held in memory only, and a restart begins it again.';

/** The result's line for a file not written: the list, text or storage entry it keeps, and the error with the whole path of a list's, text's or history file taken out (the model is not shown where they live); a storage file's path keeps its place in the party's folder. */
export function notSaved(problem: FileProblem, root: string): string {
  const name = problem.file.replace(/^(data|history)\//, '').replace(/\.jsonl?$/, '');
  const what = problem.file.startsWith('history/storage/') ? `the earlier value of ${name.replace(/^storage\//, '')}` : problem.file.startsWith('history/') ? `what left ${name}` : problem.file === FRONTIER_FILE ? 'your frontier' : problem.file === STATE_FILE ? "the plugin's state for you" : name;
  const inFolder = problem.error.split(root);
  const error = problem.file.startsWith(`${STORAGE_DIR}/`) ? inFolder.join('…') : inFolder.map((part, i) => (i === 0 ? part : part.replace(/^[^\s'"`:,;)]*/, ''))).join('…');
  return `Not saved to disk yet: ${what} (${error}); it is held and saved again at your next call.`;
}
