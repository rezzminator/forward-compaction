#!/usr/bin/env node
// Reads a chat's transcript for one rewrite run: the wake (the first user or system row after a compact boundary that
// holds the ATTENTION block) and the SIGNAL, the first frontier_rewrite or handoff_compaction call after it, with its
// whole input and whether its result (or a compaction after it) has landed.
// Usage: node signal.mjs <transcript.jsonl> [--wake]     prints {"wake": line|null, "wakeHead": [first 40 lines]|null, "call": {…}|null}; exit 0 with a landed call (--wake: with the wake), 1 otherwise
import { readFileSync } from 'node:fs';

const TOOL = /(^|__)(frontier_rewrite|handoff_compaction)$/;
const text = (c) => (typeof c === 'string' ? c : JSON.stringify(c ?? ''));

export function signal(file) {
  const rows = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => ({ line: i + 1, ...JSON.parse(l) })).filter((r) => r.isSidechain !== true);
  const boundary = rows.find((r) => r.type === 'system' && r.subtype === 'compact_boundary')?.line ?? Infinity;
  const wakeRow = rows.find((r) => r.line > boundary && r.type !== 'assistant' && /ATTENTION/.test(text(r.message?.content ?? r.content)));
  const wake = wakeRow?.line ?? null;
  const wakeText = wakeRow === undefined ? null : typeof (wakeRow.message?.content ?? wakeRow.content) === 'string' ? (wakeRow.message?.content ?? wakeRow.content) : (wakeRow.message?.content ?? []).map((c) => c.text ?? '').join('\n');
  let call = null;
  if (wake !== null) {
    for (const r of rows) {
      if (r.line <= wake || r.type !== 'assistant' || !Array.isArray(r.message?.content)) continue;
      const use = r.message.content.find((c) => c.type === 'tool_use' && TOOL.test(c.name));
      if (!use) continue;
      const result = rows.find((x) => x.type === 'user' && Array.isArray(x.message?.content) && x.message.content.some((c) => c.type === 'tool_result' && c.tool_use_id === use.id));
      const later = rows.some((x) => x.line > r.line && x.type === 'system' && x.subtype === 'compact_boundary');
      call = { name: use.name, tool: use.name.replace(/^.*__/, ''), id: use.id, line: r.line, input: use.input ?? {}, landed: result !== undefined || later, result: result === undefined ? null : text(result.message.content.find((c) => c.type === 'tool_result')?.content) };
      break;
    }
  }
  return { wake, wakeText, call };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const s = signal(process.argv[2]);
  console.log(JSON.stringify({ wake: s.wake, wakeHead: s.wakeText === null ? null : s.wakeText.split('\n').slice(0, 40), call: s.call }));
  process.exit((process.argv[3] === '--wake' ? s.wake !== null : s.call?.landed) ? 0 : 1);
}
