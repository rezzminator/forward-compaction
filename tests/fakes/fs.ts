// The plugin's file seam (disk.ts `Fs`) in memory, as `$.fs` answers it, each write a step of its own clock (`mtimes`): a missing file rejects as the host does, an Error whose message ends in ENOENT and with no `code`; `fail` makes a path's write or read reject with that error.
import type { Fs } from '../../plugins/forward-compaction/src/disk.ts';

export function memFs(files: Record<string, string> = {}, fail: { write?: Record<string, string>; read?: Record<string, string>; rename?: Record<string, string>; remove?: Record<string, string> } = {}, mtimes: Record<string, number> = {}): Fs & { files: Record<string, string>; mtimes: Record<string, number> } {
  const enoent = (path: string) => new Error(`forward-compaction: $.fs.read(${path}) failed: ENOENT`);
  let clock = Math.max(0, ...Object.values(mtimes));
  return {
    files,
    mtimes,
    read: async (path) => {
      if (fail.read?.[path] !== undefined) throw new Error(fail.read[path]);
      if (!(path in files)) throw enoent(path);
      return files[path]!;
    },
    /** `fail.write` is keyed by the path the caller names: a write of the temporary file beside it (disk.ts `writeWhole`) is torn halfway, then rejects. */
    write: async (path, text) => {
      const failing = Object.keys(fail.write ?? {}).find((key) => path === key || path.startsWith(`${key}.tmp-`));
      if (failing !== undefined) {
        if (path !== failing) files[path] = text.slice(0, text.length >> 1);
        throw new Error(fail.write![failing]);
      }
      files[path] = text;
      mtimes[path] = ++clock;
    },
    exists: async (path) => path in files,
    /** `fail.rename` is keyed by the target path. */
    rename: async (from, to) => {
      if (fail.rename?.[to] !== undefined) throw new Error(fail.rename[to]);
      if (!(from in files)) throw enoent(from);
      (files[to] = files[from]!), (mtimes[to] = mtimes[from] ?? ++clock);
      delete files[from], delete mtimes[from];
    },
    remove: async (path) => {
      if (fail.remove?.[path] !== undefined) throw new Error(fail.remove[path]);
      if (!(path in files)) throw enoent(path);
      delete files[path], delete mtimes[path];
    },
    /** A file given no time was written before every write here. */
    mtime: async (path) => {
      if (!(path in files)) throw enoent(path);
      return mtimes[path] ?? 0;
    },
  };
}
