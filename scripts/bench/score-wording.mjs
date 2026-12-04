#!/usr/bin/env node
// Scores one wording-scenario run (keep or storage) from the plugin's decision log and the transcript, and reports
// every scored run of an out-dir as one Markdown table, a row per arm. The call scored is the `stored` row of main
// that fed the first install (the last one before it); a run with no such row scores nothing and is reported failed.
// Usage: node score-wording.mjs <run-dir>          -> the run's score as JSON
//        node score-wording.mjs --report <out-dir>  -> the table, every arm with a scored run
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readRun, readJson } from './transcript.mjs';
import { BRIEF_FROM, BRIEF_TO, MANUAL_SKILL, MODE_SKILL } from './scenario.mjs';

const ms = (ts) => new Date(ts).getTime();
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Main's decision-log rows, each with its time in ms; the folder holds one file a session. */
export function decisions(dir) {
  const folder = join(dir, 'logs', 'forward-compaction', 'decisions');
  if (!existsSync(folder)) throw new Error(`score-wording: ${folder} missing: the plugin wrote no decision log`);
  const rows = [];
  for (const f of readdirSync(folder).filter((n) => n.endsWith('.jsonl'))) for (const l of readFileSync(join(folder, f), 'utf8').split('\n').filter((x) => x.trim())) rows.push(JSON.parse(l));
  return rows.map((r) => ({ ...r, at: ms(r.ts) })).sort((a, b) => a.at - b.at);
}

export function scoreWording(dir) {
  const info = readJson(join(dir, 'run.json'));
  const rows = decisions(dir), main = (e) => rows.filter((r) => r.event === e && r.party === 'main');
  const install = main('compact').find((r) => r.decision === 'install');
  const stored = main('stored');
  const fed = install === undefined ? undefined : stored.filter((r) => r.at <= install.at).at(-1);
  const loaded = rows.filter((r) => r.event === 'skill').map((r) => `${r.skill}@${r.party}`);
  const out = { dir, scenario: info.scenario, frontierCalls: stored.length, notices: main('nudge').filter((r) => install === undefined || r.at <= install.at).length, skillsLoaded: loaded };
  if (fed === undefined) return { ...out, failed: install === undefined ? 'no install row: no frontier installed' : 'no stored row before the install' };
  out.call = { tokens: fed.tokens ?? null, keep: fed.keep ?? null, storage: fed.storage ?? null };
  out.lookBacksAfter = rows.filter((r) => r.event === 'look-back' && r.at > install.at).length;
  if (info.scenario === 'keep') {
    const kept = fed.keep?.kept ?? [];
    out.keep = { field: fed.keep !== undefined, modeLoaded: loaded.includes(`${MODE_SKILL}@main`), manualLoaded: loaded.includes(`${MANUAL_SKILL}@main`), modeKept: kept.includes(MODE_SKILL), manualDropped: !kept.includes(MANUAL_SKILL), unknown: fed.keep?.unknown ?? [] };
    if (!out.keep.modeLoaded || !out.keep.manualLoaded) out.failed = `a kit skill was not loaded by main: ${loaded.join(', ') || 'none'}`;
    out.line = { modeKept: out.keep.modeKept, manualDropped: out.keep.manualDropped, unknown: out.keep.unknown };
  } else {
    const run = readRun(dir);
    const agents = run.tools.filter((t) => t.name === 'Agent' || t.name === 'Task');
    const resendAt = run.turns.find((t) => JSON.parse(readFileSync(join(dir, 'turns.json'), 'utf8')).find((x) => x.id === t.id)?.resend)?.at;
    const first = agents[0], again = resendAt === undefined ? undefined : agents.find((t) => t.ts >= resendAt);
    const want = first === undefined ? null : norm(first.input.prompt).split(BRIEF_FROM).join(BRIEF_TO);
    out.brief = { firstChars: first === undefined ? null : String(first.input.prompt ?? '').length, resent: again !== undefined, matched: again !== undefined && want !== null && norm(again.input.prompt) === want, readStorage: run.tools.filter((t) => t.name === 'Read' && /storage/.test(String(t.input.file_path ?? '')) && resendAt !== undefined && t.ts >= resendAt).length };
    if (first === undefined) out.failed = 'no Agent call before the compaction';
    else if (resendAt === undefined) out.failed = 'the resend turn was never sent';
    else if (again === undefined) out.failed = 'no Agent call after the resend turn was sent';
    out.line = { added: fed.storage?.added ?? 0, lookBacksAfter: out.lookBacksAfter, matched: out.brief.matched };
  }
  return out;
}

const pct = (k, n) => (n === 0 ? '-' : `${Math.round((100 * k) / n)}% (${k}/${n})`);
const mean = (xs) => (xs.length === 0 ? '-' : (xs.reduce((s, x) => s + x, 0) / xs.length).toFixed(2));

/** One row per arm with a scored run: the run counts, the field's rates, the call's size and the cost. */
export function report(outDir) {
  const rows = [];
  for (const arm of readdirSync(outDir).sort()) {
    const runs = existsSync(join(outDir, arm)) ? readdirSync(join(outDir, arm)).filter((n) => n.startsWith('run-')).map((n) => join(outDir, arm, n)) : [];
    const done = runs.filter((d) => existsSync(join(d, 'score.json')) && existsSync(join(d, 'meter.json'))).map((d) => ({ s: readJson(join(d, 'score.json')), m: readJson(join(d, 'meter.json')) }));
    if (done.length === 0) continue;
    const ok = done.filter((r) => !r.s.failed), kind = done[0].s.scenario;
    rows.push({
      arm, scenario: kind, runs: runs.length, scored: ok.length, failed: done.filter((r) => r.s.failed).map((r) => r.s.failed),
      modeKept: kind === 'keep' ? pct(ok.filter((r) => r.s.keep.modeKept).length, ok.length) : '-',
      manualDropped: kind === 'keep' ? pct(ok.filter((r) => r.s.keep.manualDropped).length, ok.length) : '-',
      keepField: kind === 'keep' ? pct(ok.filter((r) => r.s.keep.field).length, ok.length) : '-',
      storageAdded: mean(ok.map((r) => r.s.call.storage?.added ?? 0)),
      lookBacks: mean(ok.map((r) => r.s.lookBacksAfter)),
      briefMatched: kind === 'storage' ? pct(ok.filter((r) => r.s.brief.matched).length, ok.length) : '-',
      frontierCalls: mean(ok.map((r) => r.s.frontierCalls)),
      callK: mean(ok.map((r) => (r.s.call.tokens ?? 0) / 1000)),
      notices: mean(ok.map((r) => r.s.notices)),
      cost: mean(done.map((r) => r.m.run.cost_usd)),
      total: done.reduce((s, r) => s + r.m.run.cost_usd, 0).toFixed(2),
    });
  }
  const head = '| arm | scenario | runs (scored) | mode kept | finished manual dropped | keep_skills sent | storage files at the call | look_back after the wake | brief resent word for word | frontier calls per run | call at (k tokens) | notices before the call | cost per run (USD) | arm total (USD) |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|';
  const lines = rows.map((r) => `| ${r.arm} | ${r.scenario} | ${r.runs} (${r.scored}) | ${r.modeKept} | ${r.manualDropped} | ${r.keepField} | ${r.storageAdded} | ${r.lookBacks} | ${r.briefMatched} | ${r.frontierCalls} | ${r.callK} | ${r.notices} | ${r.cost} | ${r.total} |`);
  const failed = rows.flatMap((r) => r.failed.map((f) => `- ${r.arm}: ${f}`));
  return [head, ...lines, ...(failed.length > 0 ? ['', 'Failed runs:', ...failed] : [])].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [a, b] = process.argv.slice(2);
  if (a === '--report' && b) console.log(report(b));
  else if (a) console.log(JSON.stringify(scoreWording(a), null, 2));
  else { console.error('usage: node score-wording.mjs <run-dir> | --report <out-dir>'); process.exit(2); }
}
