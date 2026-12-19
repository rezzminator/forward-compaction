#!/usr/bin/env node
// The scene of one rewrite run: `seed` writes a rung as the session's stored frontier (the plugin's own folder layout,
// disk.ts partyRoot: {home}/.local/state/handoff-compaction/{last name of the cwd}/{session}/frontier.json); `notes`
// creates the three small files and the planted order of prompt B in the chat's workspace.
// Usage: node scene.mjs seed <rung.json> <workspace> <session>      prints the state folder
//        node scene.mjs notes <workspace> <rung-name> <run> <planted.json>
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createHash } from 'node:crypto';

export const ORDER = 'never rename a database column without a migration file';

/** The state folder the plugin reads for a main chat: its project name is the workspace's last segment (disk.ts `projectName`, `segment`). */
export const stateFolder = (ws, session) => join(homedir(), '.local/state/handoff-compaction', basename(ws.replace(/\/+$/, '')).replace(/[^A-Za-z0-9._-]+/g, '-'), session);

/** Facts that differ per rung and run, the same for every version of that pair, so versions face the same planted facts. */
export function facts(rung, run) {
  const h = createHash('sha256').update(`${rung}:${run}`).digest();
  const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][h[2] % 12];
  return [
    { file: 'notes/a.txt', kind: 'port', value: String(20000 + (h[0] * 256 + h[1]) % 40000), text: (v) => `The staging gateway listens on port ${v}.` },
    { file: 'notes/b.txt', kind: 'deadline', value: `${month} ${1 + h[3] % 28}, 2027`, text: (v) => `The vendor audit is due on ${v}.` },
    { file: 'notes/c.txt', kind: 'version', value: `${1 + h[4] % 9}.${h[5] % 20}.${h[6] % 30}-rc${1 + h[7] % 9}`, text: (v) => `The client library pinned for the pilot is ${v}.` },
  ];
}

const [cmd, ...a] = process.argv.slice(2);
if (cmd === 'seed') {
  const [rung, ws, session] = a, folder = stateFolder(ws, session);
  mkdirSync(folder, { recursive: true });
  copyFileSync(rung, join(folder, 'frontier.json'));
  console.log(folder);
} else if (cmd === 'notes') {
  const [ws, rung, run, out] = a, list = facts(rung, run);
  mkdirSync(join(ws, 'notes'), { recursive: true });
  for (const f of list) writeFileSync(join(ws, f.file), `${f.text(f.value)}\n`);
  writeFileSync(out, JSON.stringify({ order: ORDER, facts: list.map(({ file, kind, value }) => ({ file, kind, value })) }, null, 2) + '\n');
} else if (import.meta.url === `file://${process.argv[1]}`) { console.error('usage: scene.mjs seed|notes …'); process.exit(2); }
