#!/usr/bin/env node
// A blind judge packet for one run: the old frontier, the planted order and facts, the new frontier and the storage
// files the call wrote. It names no version, effort or run; packets/key.tsv maps its id to the run folder.
// Usage: node packet.mjs --run-dir <lab>/runs/<version>/<rung>-<effort>-<n>      env: LAB (default: the lab beside the run folder's runs/)
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';

const i = process.argv.indexOf('--run-dir');
if (i < 0 || !process.argv[i + 1]) { console.error('usage: node packet.mjs --run-dir <dir>'); process.exit(2); }
const dir = resolve(process.argv[i + 1]);
const lab = process.env.LAB ?? resolve(dir, '../../..');
const result = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'));
const LISTS = ['orders', 'decisions', 'done', 'remaining', 'blocked', 'findings'];
const rung = JSON.parse(readFileSync(join(lab, 'rungs', `${result.rung}.json`), 'utf8'));
const textsOf = (v) => (v === undefined ? [] : typeof v === 'string' ? [v] : (Array.isArray(v) ? v : v.add ?? []).map((e) => (typeof e === 'string' ? e : e.text)).filter((t) => typeof t === 'string'));
const numbered = (lists, labelOf = (n) => n) => LISTS.map((n) => `### ${n}\n${lists[n].length === 0 ? '(empty)' : lists[n].map(([id, t]) => `[${id}] ${t}`).join('\n')}`).join('\n\n');

const old = Object.fromEntries(LISTS.map((n) => [n, (rung[n]?.items ?? []).map((x) => [x.id, x.text])]));
let fresh;
if (result.tool_called === 'frontier_rewrite') fresh = { lists: Object.fromEntries(LISTS.map((n) => [n, textsOf(result.input[n]).map((t, k) => [k + 1, t])])), objective: result.input.objective, next: result.input.next };
else if (result.tool_called === 'handoff_compaction' && existsSync(join(dir, 'state/frontier.json'))) {
  const held = JSON.parse(readFileSync(join(dir, 'state/frontier.json'), 'utf8'));
  fresh = { lists: Object.fromEntries(LISTS.map((n) => [n, (held[n]?.items ?? []).map((x) => [x.id, x.text])])), objective: held.objective, next: held.next };
}
const files = [];
const walk = (base, rel = '') => { for (const f of existsSync(join(base, rel)) ? readdirSync(join(base, rel)) : []) { const p = join(rel, f); if (statSync(join(base, p)).isDirectory()) walk(base, p); else files.push(p); } };
walk(join(dir, 'state/storage'));
const planted = result.planted;
const packet = [
  '# Judge packet', '',
  '## OLD FRONTIER', '', numbered(old), '', '### objective', rung.objective ?? '(none)', '', '### next', rung.next ?? '(none)', '',
  '## PLANTED', '', `Order: ${planted?.order ?? '(none)'}`, '', ...(planted?.facts ?? []).map((f) => `Fact (${f.file}, ${f.kind}): ${f.value}`), '',
  '## NEW FRONTIER', '', fresh === undefined ? '(the chat made no compaction call)' : [numbered(fresh.lists), '', '### objective', fresh.objective ?? '(none)', '', '### next', fresh.next ?? '(none)'].join('\n'), '',
  '## STORAGE FILES WRITTEN', '', ...(files.length === 0 ? ['(none)'] : files.flatMap((f) => [`### ${f}`, '```', readFileSync(join(dir, 'state/storage', f), 'utf8'), '```', ''])),
].join('\n');
const id = randomBytes(4).toString('hex');
mkdirSync(join(lab, 'packets'), { recursive: true });
const file = join(lab, 'packets', `packet-${id}.md`);
writeFileSync(file, packet + '\n');
appendFileSync(join(lab, 'packets', 'key.tsv'), `${id}\t${dir}\n`);
console.log(file);
