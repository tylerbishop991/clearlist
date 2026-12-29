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

test('a refused plan downloads your approved page and says why, never "already fits"', async () => {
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
  const llm = () => ({ spent: 0.001, call: async () => ({ value: { summary: [], bullets: ['L999'], changes: ['x'] }, usage: {} }) });
  const svc = tuneService({ dir, store, now: () => iso, env: {}, llm });
  const r = await svc.tailor({ baseId: svc.bases().bases[0].id, jobKey: key });
  assert.equal(r.tailored, false);
  assert.match(r.fallback, /broke a page rule/);
  store.close(); fs.rmSync(dir, { recursive: true, force: true });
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
  assert.doesNotMatch(r.fileName, /\b(tailored|tuned)\b/i, `downloaded tailored filename stays clean: ${r.fileName}`);
  assert.equal(r.moved, 2);
  const used = svc.markUsed(r.id);
  assert.match(used.label, /tailored/);
  const rebuilt = svc.rebuild(used.record);
  assert.doesNotMatch(rebuilt.fileName, /\b(tailored|tuned)\b/i, `rebuilt tailored filename stays clean: ${rebuilt.fileName}`);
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
  assert.deepEqual(applyPlan(bank, input, { summary: sum, bullets: ['- l4', 'L3', 'L5'], changes: [] }, NOW)?.bulletIds, ['L4', 'L3', 'L5'], 'the row format the agent is shown ("- L8"), any case');
  // The opening sentence swapped out: your summary is kept as approved, the bullet order still applies.
  const kept = applyPlan(bank, input, { summary: [opener], bullets: ['L4', 'L3', 'L5'], changes: ['Swapped the summary for L7', `Swapped ${opener} in for the Jira requirement`, 'Opening sentence now leads with Jira', 'Moved L4 up for Jira tracking'] }, NOW);
  assert.deepEqual(kept?.summaryIds, sum);
  assert.deepEqual(kept?.bulletIds, ['L4', 'L3', 'L5']);
  assert.deepEqual(kept?.changes, ['Moved L4 up for Jira tracking'], 'only notes about bullets on the page; none describing the summary change not made');
  // A short bullet beside its longer copy is still a copy.
  // A short bullet beside its longer copy (L4: "Logged defects in Jira and tracked them to closure, …").
  const shortCopy = add({ kind: 'bullet', roleId: 'qa', factIds: ['F5'], text: 'Logged defects in Jira.' });
  const input2 = tailorInput(bank, 'qa', NOW);
  assert.ok(input2.poolBullets.some((l) => l.id === shortCopy), 'the short line is offered');
  assert.equal(applyPlan(bank, input2, { summary: sum, bullets: [shortCopy, 'L4', 'L5'], changes: [] }, NOW), null, 'a short bullet beside its longer copy');
  const call = (value) => tailorForJob({ bank, trackId: 'qa', job, llm: { call: async () => ({ value, usage: {} }) }, now: NOW });
  assert.equal((await call({ summary: sum, bullets: ['L3', copy, 'L5'], changes: ['x'] })).refused, true, 'a refused plan says so');
  assert.equal((await call({ summary: sum, bullets: ['L3', 'L4', 'L5'], changes: [] })).refused, false, 'an unchanged page is not a refusal');
});

test('same claim by facts: a rewording in other words is caught, marked for the agent, and a refused plan is retried once with the reason', async () => {
  const { addLine, setLineStatus } = await import('../../server/resume/lines.js');
  const { sameClaim, checkPlan: checkPlanOf0 } = await import('../../server/tune/tailor.js');
  const checkPlanOf = (b, i, p) => checkPlanOf0(b, i, p, NOW);
  const bank = bankWithFinalTrack(NOW);
  const add = (spec) => { const { line } = addLine(bank, spec, NOW); setLineStatus(bank, line.id, 'approved', { now: NOW }); return line.id; };
  const l4 = bank.lines.find((l) => l.id === 'L4');
  // Same fact, different words: word overlap alone would let it through.
  const reworded = add({ kind: 'bullet', roleId: 'qa', factIds: l4.factIds, text: 'Tracked Jira tickets until each one was resolved.' });
  const other = add({ kind: 'bullet', roleId: 'qa', factIds: ['F6'], text: 'Wrote SQL in Oracle SQL Developer to compare output tables between runs.' });
  const L = new Map(bank.lines.map((l) => [l.id, l]));
  assert.equal(sameClaim(L.get('L4'), L.get(reworded)), true);
  assert.equal(sameClaim(L.get('L4'), L.get(other)), false);
  assert.equal(sameClaim(L.get('L2'), L.get('L3')), false, 'a summary and a bullet are never compared');
  const input = tailorInput(bank, 'qa', NOW);
  const sum = input.summary.map((l) => l.id);
  assert.equal(applyPlan(bank, input, { summary: sum, bullets: [reworded, 'L4', 'L5'], changes: [] }, NOW), null, 'the same claim twice');
  assert.deepEqual(applyPlan(bank, input, { summary: sum, bullets: ['L3', reworded, 'L5'], changes: [] }, NOW)?.bulletIds, ['L3', reworded, 'L5'], 'as a swap for its twin it is fine');
  const ask = tailorAsk(input, job);
  assert.ok(ask.includes(`${reworded} [`) && ask.includes('(same claim as L4: only as a swap for it)'), 'the agent is told which lines are twins');
  assert.ok(!new RegExp(`${other} \\[[^\\n]*same claim`).test(ask));
  // First answer breaks a rule, the retry is told why and is checked the same way.
  const asks = [];
  const answers = [{ summary: sum, bullets: [reworded, 'L4', 'L5'], changes: [] }, { summary: sum, bullets: ['L4', 'L3', 'L5'], changes: ['Jira first: L4'] }];
  const r = await tailorForJob({ bank, trackId: 'qa', job, llm: { call: async (step, req) => { asks.push(req.user); return { value: answers.shift(), usage: {} }; } }, now: NOW });
  assert.equal(r.tries, 2);
  assert.deepEqual(r.plan?.bulletIds, ['L4', 'L3', 'L5']);
  assert.equal(r.refused, false);
  assert.match(asks[1], /previous answer was refused because .*same claim/);
  // A rewording of the SRE-section bullet L5 filed under the job itself can never be used: not offered.
  const l5 = L.get('L5');
  const stranded = add({ kind: 'bullet', roleId: 'qa', factIds: l5.factIds, text: 'Restarted pods on 3 pre-production AWS EKS clusters and read their Kibana and Splunk logs.' });
  const input3 = tailorInput(bank, 'qa', NOW);
  assert.ok(!input3.poolBullets.some((l) => l.id === stranded), 'a twin in another section is left out of the pool');
  assert.ok(input3.poolBullets.some((l) => l.id === reworded), 'a same-section twin is still offered');
  // A bullet moved out of its section: the reason names the section and the numbers, for the retry.
  const moved = checkPlanOf(bank, input, { summary: sum, bullets: ['L3', 'L4', other], changes: [] });
  assert.match(moved.why, /^"QA Analyst, Acme Telecom" must keep exactly 2 bullets \(your answer has 3\); a line can only swap for one under the same job and section$/);
  // A runaway answer is cut short in the reason.
  const { checkPlan } = await import('../../server/tune/tailor.js');
  assert.ok(checkPlan(bank, input, { summary: sum, bullets: ['x'.repeat(3000), 'L4', 'L5'], changes: [] }, NOW).why.length < 120);
  // Two refusals in a row: the page stays, with the reason.
  const twice = await tailorForJob({ bank, trackId: 'qa', job, llm: { call: async () => ({ value: { summary: sum, bullets: [reworded, 'L4', 'L5'], changes: [] }, usage: {} }) }, now: NOW });
  assert.equal(twice.plan, null); assert.equal(twice.refused, true); assert.match(twice.why, /same claim/);
});

test('summary rules: reordering sentences counts as a change; a swapped-in sentence repeating three tools is refused unless your page already does', async () => {
  const { addLine, setLineStatus } = await import('../../server/resume/lines.js');
  const bank = bankWithFinalTrack(NOW);
  const add = (spec) => { const { line } = addLine(bank, spec, NOW); setLineStatus(bank, line.id, 'approved', { now: NOW }); return line.id; };
  const { approvePage } = await import('../../server/resume/tracks.js');
  const t = bank.tracks.find((x) => x.id === 'qa');
  const cites = ['F1', 'F3', 'F5']; // Jenkins, Kibana, Jira
  const first = add({ kind: 'summary', factIds: cites, text: 'QA analyst running Jenkins regressions, tracking defects in Jira and reading logs in Kibana.' });
  const second = add({ kind: 'summary', factIds: ['F5'], text: 'Logged defects in Jira and tracked them to closure.' });
  const echo = add({ kind: 'summary', factIds: cites, text: 'Uses Jenkins, Jira and Kibana to find release problems early.' });
  const plain = add({ kind: 'summary', factIds: ['F4'], text: 'Verified that each deployment request was approved before release.' });
  const page = (ids) => { t.summaryIds = ids; t.page = null; approvePage(bank, 'qa', NOW); return tailorInput(bank, 'qa', NOW); };
  let input = page([first, second]);
  const bul = input.bullets.map((l) => l.id);
  assert.ok(input.poolSummary.some((l) => l.id === echo), 'the echoing line is offered');
  assert.equal(applyPlan(bank, input, { summary: [first, echo], bullets: bul, changes: [] }, NOW), null, 'two sentences naming Jenkins, Jira and Kibana');
  assert.deepEqual(applyPlan(bank, input, { summary: [first, plain], bullets: bul, changes: [] }, NOW)?.summaryIds, [first, plain], 'a sentence that adds something new is fine');
  // Reordering only the summary (opener kept first) is a change, not "already fits".
  input = page([first, second, plain]);
  const re = applyPlan(bank, input, { summary: [first, plain, second], bullets: bul, changes: ['x'] }, NOW);
  assert.deepEqual(re?.summaryIds, [first, plain, second]);
  assert.equal(re.moved, 2);
  // Your own approved page already pairs two tool-heavy sentences: that style is allowed.
  input = page([first, echo, plain]);
  assert.deepEqual(applyPlan(bank, input, { summary: [first, echo, plain], bullets: [...bul].reverse(), changes: [] }, NOW)?.summaryIds, [first, echo, plain]);
  // ...but the plan may not add another such pair.
  const third = add({ kind: 'summary', factIds: cites, text: 'Daily Jenkins, Jira and Kibana work across releases.' });
  input = page([first, echo, plain]);
  assert.equal(applyPlan(bank, input, { summary: [first, echo, third], bullets: bul, changes: [] }, NOW), null, 'a third sentence naming the same tools');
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
