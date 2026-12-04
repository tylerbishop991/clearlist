// A small trial for Sharpen, run on a COPY of your résumé bank (your real bank is never written):
//   1. the critic on Haiku and on Sonnet, same page: how many flags, how many survive the code checks, cost
//   2. the sharpener (Sonnet) on the lines the critic flagged
//   3. the writer's rewrite mode (the existing Opus writer, one version) for comparison
// and prints a table. It spends real usage, so it does nothing until you pass --yes, and it stops at --cap
// dollars in all (default 2.50, counted the way Claude Code reports usage: your plan, not a bill).
//
//   node scripts/sharpen-trial.mjs --track <version id>            (prints the plan; spends nothing)
//   node scripts/sharpen-trial.mjs --track <version id> --yes [--cap 2.5] [--dir <data folder>] [--skip-writer]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { dataDir } from '../server/config.js';
import { loadBank, conflicts } from '../server/resume/facts.js';
import { createLlm } from '../server/resume/llm.js';
import { draftTracks } from '../server/resume/agent.js';
import { trackPage } from '../server/resume/tracks.js';
import { estimateLines, PAGE_LINES } from '../server/tune/build.js';
import { AGENTS } from '../server/agents/index.js';
import { isMain } from '../server/is-main.js';
import { critiquePage, sharpenLines, DIRECTIONS, pageLinesOf } from '../server/resume/sharpen.js';

const HAIKU = 'claude-haiku-5-5';
const usd = (n) => `$${n.toFixed(2)}`;
/** The shares of the total cap each stage may use (the writer is the expensive one). */
export const SHARES = { critic: 0.1, sharpener: 0.2, writer: 0.5 };

/** A client whose every call runs on `model` (pinned for this trial only), counting what it spent. */
function pinned(llm, model) {
  return { get spent() { return llm.spent; }, get billing() { return llm.billing; }, call: (step, req) => llm.call(step, { ...req, model }) };
}
const row = (cells) => `| ${cells.join(' | ')} |`;

export async function trial({ dir, trackId, cap = 2.5, yes = false, skipWriter = false, log = console.log, make = (c) => createLlm({ capUsd: c }), now = new Date() }) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'clearlist-sharpen-trial-'));
  try { return await run(copy); } finally { fs.rmSync(copy, { recursive: true, force: true }); }
  async function run(copy) {
  fs.mkdirSync(path.join(copy, 'resume'), { recursive: true });
  fs.copyFileSync(path.join(dir, 'resume', 'bank.json'), path.join(copy, 'resume', 'bank.json'));
  const bank = loadBank(copy);
  const t = (bank.tracks || []).find((x) => x.id === trackId);
  if (!t) throw new Error(`no version "${trackId}" (have: ${(bank.tracks || []).map((x) => x.id).join(', ') || 'none'})`);
  const sonnet = AGENTS.critic.model;
  const plan = [['critic on Haiku', SHARES.critic], ['critic on Sonnet', SHARES.critic], ['sharpener on Sonnet', SHARES.sharpener], ...(skipWriter ? [] : [['writer rewrite (Opus)', SHARES.writer]])];
  log(`Trial on a copy of the bank (${copy}). Version: ${t.name}. Total cap ${usd(cap)}.`);
  for (const [name, share] of plan) log(`  ${name}: up to ${usd(cap * share)}`);
  if (!yes) { log('\nNothing was run. Add --yes to spend usage on this trial.'); return null; }

  let spent = 0;
  const out = {};
  const stage = async (name, share, fn) => {
    const room = Math.min(cap * share, cap - spent);
    if (room < 0.05) { log(`skipped ${name}: no budget left`); return null; }
    const llm = make(room);
    try { const r = await fn(llm); spent += llm.spent || 0; return { ...r, cost: llm.spent || 0 }; } catch (err) { spent += llm.spent || 0; log(`${name} stopped: ${err.message}`); return { error: err.message, cost: llm.spent || 0 }; }
  };
  const critic = (model) => (llm) => critiquePage({ bank, trackId, llm: pinned(llm, model), now });
  out.haiku = await stage('critic on Haiku', SHARES.critic, critic(HAIKU));
  out.sonnet = await stage('critic on Sonnet', SHARES.critic, critic(sonnet));
  const flags = (out.sonnet?.flags?.length ? out.sonnet : out.haiku)?.flags || [];
  if (flags.length) {
    out.sharpen = await stage('sharpener on Sonnet', SHARES.sharpener, (llm) => sharpenLines({ bank, trackId, targets: flags.map((f) => ({ lineId: f.lineId, direction: DIRECTIONS[f.type], type: f.type })), llm, now }));
  } else log('The critic flagged nothing, so Sharpen would stop here: the sharpener was not run.');
  if (!skipWriter) {
    out.writer = await stage('writer rewrite (Opus)', SHARES.writer, async (llm) => {
      // The writer refuses a bank whose facts contradict an exclusion. In this copy only, the claiming fact is set aside so the comparison can run.
      const wb = structuredClone(bank);
      for (const c of conflicts(wb)) { const x = wb.facts.find((y) => y.id === c.ids[0]); if (x) { x.status = 'rejected'; log(`(copy only) set aside ${x.id} for the writer: ${c.problem}`); } }
      const r = await draftTracks({ bank: wb, llm, now, only: { name: t.name, targets: t.targets || [], replace: trackId } });
      let lines = null; try { lines = estimateLines(trackPage(r.bank, trackId, { preview: true, now }).model); } catch { lines = null; }
      return { lines, notes: r.notes, newLines: pageLinesOf(r.bank, trackId) };
    });
  }

  log('\n## Critic: Haiku vs Sonnet');
  log(row(['model', 'flags kept', 'dropped by code', 'skipped sections', 'cost']));
  log(row(['---', '---', '---', '---', '---']));
  for (const [name, r] of [['Haiku', out.haiku], ['Sonnet', out.sonnet]]) log(row(r?.error || !r ? [name, 'n/a', 'n/a', 'n/a', r ? usd(r.cost) : '-'] : [name, r.flags.length, r.dropped.length, r.skipped.length, usd(r.cost)]));
  const hk = new Set((out.haiku?.flags || []).map((f) => f.lineId)), sk = new Set((out.sonnet?.flags || []).map((f) => f.lineId));
  log(`Same lines flagged by both: ${[...hk].filter((x) => sk.has(x)).length} of ${new Set([...hk, ...sk]).size}`);
  for (const [name, r] of [['Haiku', out.haiku], ['Sonnet', out.sonnet]]) for (const f of r?.flags || []) log(`  ${name} flagged (${f.type}): ${f.quote}\n    why: ${f.why}`);
  if (out.sharpen && !out.sharpen.error) {
    log('\n## Sharpener (Sonnet) on the flagged lines');
    for (const p of out.sharpen.proposals) log(`  was: ${p.from}\n  now: ${p.text}${p.gapId ? '\n  (no result in your facts: a question would be asked)' : ''}`);
    for (const d of out.sharpen.dropped) log(`  dropped ${d.lineId}: ${d.reason}`);
    log(`Kept ${out.sharpen.proposals.length} of ${flags.length}; cost ${usd(out.sharpen.cost)}`);
  }
  if (out.writer && !out.writer.error) {
    log('\n## Writer rewrite mode (Opus), same version');
    log(`Page after rewrite: about ${out.writer.lines ?? '?'} printed lines (one page holds about ${PAGE_LINES}); cost ${usd(out.writer.cost)}`);
    for (const n of out.writer.notes || []) log(`  note: ${n}`);
    const before = new Set(pageLinesOf(bank, trackId).map((l) => l.text));
    const changed = out.writer.newLines.filter((l) => !before.has(l.text));
    log(`${changed.length} of ${out.writer.newLines.length} lines differ from the current page:`);
    for (const l of changed.slice(0, 12)) log(`  ${l.text}`);
  }
  log(`\nTotal spent: ${usd(spent)} of ${usd(cap)}. Your real bank was not changed.`);
  return out;
  }
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { track: { type: 'string' }, dir: { type: 'string' }, cap: { type: 'string' }, yes: { type: 'boolean' }, 'skip-writer': { type: 'boolean' } } });
  if (!values.track) { console.error('usage: node scripts/sharpen-trial.mjs --track <version id> [--yes] [--cap 2.5] [--dir <data folder>] [--skip-writer]'); process.exit(2); }
  const cap = values.cap ? Number(values.cap) : 2.5;
  if (!(cap > 0 && cap <= 2.5)) { console.error('the cap must be more than 0 and at most 2.50'); process.exit(2); }
  try { await trial({ dir: values.dir || dataDir(), trackId: values.track, cap, yes: Boolean(values.yes), skipWriter: Boolean(values['skip-writer']) }); } catch (err) { console.error(err.message); process.exit(1); }
}
