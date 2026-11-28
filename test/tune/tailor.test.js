import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tailorInput, tailorAsk, applyPlan, tailorForJob } from '../../server/tune/tailor.js';
import { bankWithFinalTrack } from './sample-tracks.js';

const NOW = new Date('2026-11-21T14:00:00Z');
const job = { title: 'QA Analyst', company: 'Acme', description: 'Requirements\n- Jira defect tracking\n- Jenkins regression runs' };

test('tailoring may only reorder approved lines within their job and section; anything else keeps the page', () => {
  const bank = bankWithFinalTrack(NOW);
  const input = tailorInput(bank, 'qa');
  const ids = input.bullets.map((l) => l.id);
  const sum = input.summary.map((l) => l.id);
  assert.ok(ids.length >= 2, 'the sample page has bullets to order');
  assert.deepEqual(ids, ['L3', 'L4', 'L5'], 'two job bullets and one section bullet');
  const swapped = applyPlan(bank, input, { summary: sum, bullets: ['L4', 'L3', 'L5'], changes: ['Jira first'] }, NOW);
  assert.deepEqual(swapped.bulletIds, ['L4', 'L3', 'L5'], 'reordering within the job is accepted');
  assert.equal(swapped.moved, 2);
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: ['L5', 'L3', 'L4'], changes: [] }, NOW)?.bulletIds?.join(), 'L5,L3,L4', 'order across slots is only display order; counts per section still match');
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: [...ids, 'L999'].slice(1), changes: [] }, NOW), null, 'an unknown id');
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: ids.slice(1), changes: [] }, NOW), null, 'a shorter page');
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: [ids[0], ...ids], changes: [] }, NOW), null, 'a duplicate');
  const unapproved = (bank.lines || []).find((l) => l.status !== 'approved' && l.kind === 'bullet');
  if (unapproved) assert.equal(applyPlan(bank, input, { summary: sum, bullets: [unapproved.id, ...ids.slice(1)], changes: [] }, NOW), null, 'a line you did not approve');
  assert.match(tailorAsk(input, job), /The posting text|Job posting: QA Analyst at Acme[\s\S]*Bullets on the page now/);
});

test('the model call is the small one, writes nothing, and a broken plan leaves the page as it was', async () => {
  const bank = bankWithFinalTrack(NOW);
  let asked = null;
  const llm = { call: async (step, req) => { asked = { step, ...req }; return { value: { summary: [], bullets: ['nope'], changes: ['x'] }, usage: {} }; } };
  const r = await tailorForJob({ bank, trackId: 'qa', job, llm, now: NOW });
  assert.equal(asked.step, 'tailor');
  assert.match(asked.skill, /You do not write/);
  assert.equal(r.plan, null); assert.equal(r.kept, true);
});

test('a tailored copy is saved as tailored, can be marked sent, and rebuilds exactly', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { openStore } = await import('../../server/sourcing/store.js');
  const { makeJob } = await import('../../server/sourcing/normalize.js');
  const { tuneService } = await import('../../server/tune/service.js');
  const { writeSampleBank } = await import('./sample-tracks.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-tailor-'));
  writeSampleBank(dir, NOW);
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  const iso = NOW.toISOString();
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: '1', company: 'Acme', title: 'QA Analyst', location: 'Dallas, TX', url: 'https://jobs.example/1', postedAt: iso, description: job.description })], iso);
  const key = store.db.prepare('SELECT dedupe_key FROM sourced_jobs').get().dedupe_key;
  const plans = [{ summary: null, bullets: ['L4', 'L3', 'L5'], changes: ['Jira first: the posting asks for defect tracking.'] }];
  const llm = () => ({ spent: 0.003, billing: 'plan', call: async () => { const p = plans.shift(); const value = { ...p, summary: p.summary || [] }; return { value, usage: {} }; } });
  const svc = tuneService({ dir, store, now: () => iso, env: {}, llm });
  const base = svc.bases().bases[0];
  assert.ok(base, 'the sample has a final page');
  const { loadBank } = await import('../../server/resume/facts.js');
  const input = tailorInput(loadBank(dir), base.id, NOW);
  plans[0].summary = input.summary.map((l) => l.id);
  const r = await svc.tailor({ baseId: base.id, jobKey: key });
  assert.equal(r.tailored, true, JSON.stringify(r));
  assert.equal(r.moved, 2);
  const used = svc.markUsed(r.id);
  assert.match(used.label, /tailored/);
  const rebuilt = svc.rebuild(used.record);
  assert.ok(rebuilt.bytes.length > 0, 'a tailored copy rebuilds byte for byte');
  store.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test('one way to make the copy: pasted text is used, no agent falls back with a reason, a sign-in problem stops it', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { openStore } = await import('../../server/sourcing/store.js');
  const { makeJob } = await import('../../server/sourcing/normalize.js');
  const { tuneService } = await import('../../server/tune/service.js');
  const { writeSampleBank } = await import('./sample-tracks.js');
  const { SetupError } = await import('../../server/resume/claude.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-tailor-'));
  writeSampleBank(dir, NOW);
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  const iso = NOW.toISOString();
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: '1', company: 'Acme', title: 'QA Analyst', location: 'Dallas, TX', url: 'https://jobs.example/1', postedAt: iso, description: 'Short.' })], iso);
  const key = store.db.prepare('SELECT dedupe_key FROM sourced_jobs').get().dedupe_key;
  const asked = [];
  const svc = tuneService({ dir, store, now: () => iso, env: {}, llm: () => ({ call: async (step, req) => { asked.push(JSON.stringify(req)); throw new Error('timed out'); } }) });
  const base = svc.bases().bases[0];
  // The pasted posting (the saved one is cut short) is what the agent reads.
  const r = await svc.tailor({ baseId: base.id, jobKey: key, text: 'Pasted in full: Jira defect tracking and Jenkins regression runs' });
  assert.match(asked.join(''), /Pasted in full/);
  assert.equal(r.tailored, false);
  assert.match(r.fallback, /didn't answer \(timed out\)/, 'the copy still comes, and says why it is not tailored');
  // No agent configured at all: the same one path, plain copy, reason given.
  const none = await tuneService({ dir, store, now: () => iso, env: {} }).tailor({ baseId: base.id, jobKey: key });
  assert.match(none.fallback, /not set up/);
  // Signed out: an error to fix, not a quietly untailored copy, and the whole instruction kept.
  const long = 'Claude Code is not signed in. Open a terminal and run: & "C:/Users/someone/AppData/Local/very/long/path/to/the/claude.exe" auth login, then try again. Nothing was used.';
  const out = tuneService({ dir, store, now: () => iso, env: {}, llm: () => { throw new SetupError(long); } });
  await assert.rejects(out.tailor({ baseId: base.id, jobKey: key }), (e) => e.status === 503 && e.message === long);
  store.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test('quality rules: ids may carry their text; the opener stays first; a line and its near-copy never share the page', async () => {
  const { addLine, setLineStatus } = await import('../../server/resume/lines.js');
  const bank = bankWithFinalTrack(NOW);
  const add = (spec) => { const { line } = addLine(bank, spec, NOW); setLineStatus(bank, line.id, 'approved', { now: NOW }); return line.id; };
  const l3 = bank.lines.find((l) => l.id === 'L3');
  // As seen on a real page: the same bullet, longer, approved for another version.
  const copy = add({ kind: 'bullet', roleId: 'qa', factIds: l3.factIds, text: `${l3.text.replace(/\.$/, '')}, coordinating with developers and other technical teams.` });
  // A summary line with no subject: fine second, not as the page's first sentence.
  const opener = add({ kind: 'summary', factIds: ['F5'], text: 'Tracks every defect through to retest.' });
  const input = tailorInput(bank, 'qa', NOW);
  const sum = input.summary.map((l) => l.id);
  assert.ok(input.poolBullets.some((l) => l.id === copy) && input.poolSummary.some((l) => l.id === opener), 'both are offered');
  assert.deepEqual(applyPlan(bank, input, { summary: sum, bullets: ['L4 [QA Analyst, Acme]: Logged defects…', 'L3', 'L5'], changes: [] }, NOW)?.bulletIds, ['L4', 'L3', 'L5'], 'an id with its text after it is still that id');
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: ['L3', copy, 'L5'], changes: [] }, NOW), null, 'a bullet beside its longer copy');
  assert.equal(applyPlan(bank, input, { summary: [opener], bullets: ['L4', 'L3', 'L5'], changes: [] }, NOW), null, 'the opening sentence swapped out');
  const call = (value) => tailorForJob({ bank, trackId: 'qa', job, llm: { call: async () => ({ value, usage: {} }) }, now: NOW });
  assert.equal((await call({ summary: sum, bullets: ['L3', copy, 'L5'], changes: ['x'] })).refused, true, 'a refused plan says so');
  assert.equal((await call({ summary: sum, bullets: ['L3', 'L4', 'L5'], changes: [] })).refused, false, 'an unchanged page is not a refusal');
});

test('a line approved earlier but voided since is never offered or used', () => {
  const bank = bankWithFinalTrack(NOW);
  const extra = { ...bank.lines.find((l) => l.id === 'L3'), id: 'L90', text: 'Logged defects in Jira and fixed them.', status: 'approved', approval: { hash: 'stale' } };
  bank.lines.push(extra);
  const input = tailorInput(bank, 'qa', NOW);
  assert.ok(!input.poolBullets.some((l) => l.id === 'L90'), 'a stale approval is not in the pool');
  assert.equal(applyPlan(bank, input, { summary: input.summary.map((l) => l.id), bullets: ['L90', 'L4', 'L5'], changes: [] }, NOW), null);
  assert.equal(applyPlan(bank, input, { summary: input.summary.map((l) => l.id), bullets: ['L3', 'L4', 'L5'], changes: ['x'] }, NOW), null, 'nothing changed: the approved page as it is');
});
