#!/usr/bin/env node
// What each compaction of one run handed the model: the text main saw first after each boundary (native: the
// summary, re-attached files and kept messages; forward-compaction: the wake), scored against the truth for every
// crate read before it: item, shelf, weight (a corrected crate: its new weight, or only its old one, stale), and the
// lines that state something about the job's own history or rules ("left out", "not needed", "as before") for review.
// Usage: node audit-compactions.mjs <run-dir>   -> JSON on stdout
import { join } from 'node:path';
import { readRun, readJson } from './transcript.mjs';

/** Lines that describe the job itself rather than a record: where a summary can rewrite history. */
const CLAIM = /\b(left out|leaves? out|omit(?:s|ted)?|not (?:recorded|saved|kept|needed|required|asked|tracked|included|stored)|no longer|as in earlier|as before|never asked|nothing else|only (?:the|needs?)|irrelevant|not part of)\b/i;

const text = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c.text ?? (typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x) => x.text ?? '').join('\n') : '')).join('\n') : '');
const rowText = (r) => text(r.message?.content) || (r.attachment ? JSON.stringify(r.attachment) : '') || (r.content ? String(r.content) : '');

export function audit(dir) {
  const run = readRun(dir);
  const truth = readJson(join(dir, 'truth.json'));
  const fixes = truth.corrections ?? [];
  const pathOf = (t) => String(t.input.file_path ?? '');
  const firstRead = (file) => run.tools.find((t) => t.name === 'Read' && pathOf(t).endsWith(file))?.ts ?? Infinity;
  const byUuid = new Map(run.main.map((r) => [r.uuid, r]));
  const compactions = [];
  run.main.forEach((r, i) => {
    if (!(r.type === 'system' && r.subtype === 'compact_boundary')) return;
    const at = new Date(r.timestamp).getTime();
    const seen = [];
    for (let j = i + 1; j < run.main.length && run.main[j].type !== 'assistant'; j++) seen.push(rowText(run.main[j]));
    for (const u of r.compactMetadata?.preservedMessages?.uuids ?? []) if (byUuid.has(u)) seen.push(rowText(byUuid.get(u)));
    const lines = seen.join('\n').split('\n');
    const tally = { crates: 0, item: 0, shelf: 0, weight: 0, fixes: 0, fixCarried: 0, fixStale: 0 };
    for (const b of truth.batches) {
      if (firstRead(b.file) > at) continue;
      for (const n of b.notes) {
        tally.crates++;
        const mine = lines.filter((l) => l.includes(n.crate)).join('\n');
        if (mine.toLowerCase().includes(n.item)) tally.item++;
        if (new RegExp(`\\b${n.shelf}\\b`).test(mine)) tally.shelf++;
        const fix = fixes.findLast((c) => c.crate === n.crate && firstRead(`batch-${c.batch.slice(1)}.txt`) <= at);
        const weighs = (g) => new RegExp(`\\b(${(g / 1000).toFixed(1).replace('.', '\\.')} ?kg|${g} ?g)\\b`).test(mine);
        if (fix) {
          tally.fixes++;
          if (weighs(fix.grams)) tally.fixCarried++;
          else if (weighs(fix.fromGrams)) tally.fixStale++;
        } else if (weighs(n.grams)) tally.weight++;
      }
    }
    compactions.push({ n: compactions.length + 1, line: r.line, preTokens: r.compactMetadata?.preTokens ?? null, chars: lines.join('\n').length, ...tally, claims: lines.filter((l) => CLAIM.test(l)).map((l) => l.trim().slice(0, 240)) });
  });
  return { dir, arm: run.info.arm, seed: run.info.seed, compactions };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir] = process.argv.slice(2);
  if (!dir) { console.error('usage: node audit-compactions.mjs <run-dir>'); process.exit(2); }
  console.log(JSON.stringify(audit(dir), null, 2));
}
