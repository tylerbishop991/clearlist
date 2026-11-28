import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLine, setLineStatus, approvalProblem, swapLine, checkLine } from '../../server/resume/lines.js';
import { trackPage, approvePage, matchJob, recurringGaps } from '../../server/resume/tracks.js';
import { draftTracks, draftContext, DRAFT_SCHEMA } from '../../server/resume/agent.js';
import { shapeProblems } from '../../server/resume/facts.js';
import { vocabFor } from '../../server/resume/vocab.js';
import { sampleBank } from './sample-bank.js';

const NOW = new Date('2026-11-23T12:00:00Z');

/** A bank with one approved track: header, summary, three bullets (one in the job's section), a skills line. */
function withTrack() {
  const b = sampleBank();
  const add = (spec) => { const { line } = addLine(b, spec, NOW); setLineStatus(b, line.id, 'approved', { now: NOW }); return line.id; };
  const h = add({ kind: 'headline', text: 'QA Analyst | Backend integration and regression testing' });
  const s = add({ kind: 'summary', text: 'QA analyst who validated about 1,000 network features migrated from C# to Java.', factIds: ['F1'] });
  const b1 = add({ kind: 'bullet', roleId: 'qa', factIds: ['F1'], text: b.facts[0].variants[0] });
  const b2 = add({ kind: 'bullet', roleId: 'qa', factIds: ['F2'], text: b.facts[1].variants[0] });
  const b3 = add({ kind: 'bullet', roleId: 'qa', sectionId: 'sre', factIds: ['F3'], text: b.facts[2].variants[0] });
  const k = add({ kind: 'skills', text: 'Tools: Jenkins, Python, Splunk, Kibana, Jira' });
  b.tracks.push({ id: 'qa', name: 'Backend QA', status: 'proposed', targets: ['QA Analyst', 'Test Analyst'], headlineId: h, summaryIds: [s], bulletIds: [b1, b2, b3], skillsIds: [k], page: null });
  return b;
}

test('lines: added as proposed with code checks; approving binds the text and cited facts; a change voids it', () => {
  const b = sampleBank();
  const { line } = addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F1'], text: 'Led validation of about 1,000 network features migrated from C# to Java.' }, NOW);
  assert.equal(line.status, 'proposed');
  assert.match(line.checks.errors.join(), /claims more ownership/);
  assert.throws(() => setLineStatus(b, line.id, 'approved', { now: NOW }), /has problems/, 'a line the checks refuse can't be approved as it is');
  const ok = addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F1'], text: b.facts[0].variants[0] }, NOW).line;
  setLineStatus(b, ok.id, 'approved', { now: NOW });
  assert.equal(approvalProblem(b, ok, NOW), null);
  b.facts[0].claim += ' (edited)';
  assert.match(approvalProblem(b, ok, NOW), /changed since you approved it/, 'editing a cited fact voids the approval');
  assert.equal(addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F1'], text: `  ${b.facts[0].variants[0]}` }, NOW).added, false, 'the same text in the same place is never added twice');
});

test('lines: a bullet sits under its fact\'s own job, a section must exist, skills name only confirmed tools', () => {
  const b = sampleBank();
  assert.match(checkLine(b, { kind: 'bullet', roleId: 'edu', factIds: ['F1'], text: b.facts[0].variants[0] }).errors.join(), /belongs to qa, not edu/);
  assert.match(checkLine(b, { kind: 'bullet', roleId: 'qa', sectionId: 'nope', factIds: ['F1'], text: b.facts[0].variants[0] }).errors.join(), /no section nope/);
  assert.match(checkLine(b, { kind: 'skills', text: 'Tools: Jenkins, Docker, Terraform' }).errors.join(), /Docker is excluded.*Terraform is not in any confirmed fact/);
  assert.equal(checkLine(b, { kind: 'skills', text: 'Tools: Jenkins, Kubernetes (AWS EKS), SQL' }).ok, true, 'a broader name for a confirmed tool is fine');
});

test('swaps: an approved swap makes a new line to approve, never an edit', () => {
  const b = sampleBank();
  const { line } = addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F3'], text: b.facts[2].variants[0] }, NOW);
  setLineStatus(b, line.id, 'approved', { now: NOW });
  const { line: swapped } = swapLine(b, line.id, 0, NOW);
  assert.notEqual(swapped.id, line.id);
  assert.match(swapped.text, /Kubernetes \(AWS EKS\)/);
  assert.equal(swapped.status, 'proposed');
  assert.equal(line.text, b.facts[2].variants[0], 'the original is untouched');
});

test('a page is final only when every line is approved and you approved the page as a whole', () => {
  const b = withTrack();
  let p = trackPage(b, 'qa', { now: NOW });
  assert.equal(p.ok, false);
  assert.equal(p.pageApproved, false, 'every line approved is not enough');
  assert.match(trackPage(b, 'qa', { preview: true, now: NOW }).markdown, /^> PREVIEW, NOT FINAL: page not approved as a whole yet/);
  approvePage(b, 'qa', NOW);
  p = trackPage(b, 'qa', { now: NOW });
  assert.equal(p.ok, true, p.problems.join());
  assert.match(p.markdown, /### QA Analyst, Acme Telecom/);
  assert.match(p.markdown, /\*\*Pre-production support, about 8 months, alongside QA\*\*\n- Supported 3 pre-production/, 'section bullets sit under their label');
  // A new draft line slipped into the track is not shown on the final page, and the page is no longer final.
  const { line } = addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F6'], text: b.facts[5].variants[0] }, NOW);
  b.tracks[0].bulletIds.push(line.id);
  p = trackPage(b, 'qa', { now: NOW });
  assert.equal(p.ok, false);
  assert.ok(!p.markdown.includes(b.facts[5].variants[0]), 'unapproved text never reaches a final page');
  assert.match(trackPage(b, 'qa', { preview: true, now: NOW }).markdown, new RegExp(`\\[DRAFT ${line.id}\\]`), 'a preview marks drafts');
});

test('page approval: a role change voids it; a required companion line must be present', () => {
  const b = withTrack();
  approvePage(b, 'qa', NOW);
  b.roles[0].title = 'Senior QA Analyst';
  assert.equal(trackPage(b, 'qa', { now: NOW }).pageApproved, false, 'a role change voids the page approval');
  const c = withTrack();
  const sre = c.lines.find((l) => l.sectionId === 'sre');
  sre.requires = [c.lines.find((l) => l.kind === 'summary').id];
  setLineStatus(c, sre.id, 'approved', { now: NOW });
  c.tracks[0].summaryIds = [];
  assert.match(trackPage(c, 'qa', { preview: true, now: NOW }).problems.join(), /must appear with/);
  assert.throws(() => approvePage(c, 'qa', NOW), /isn't ready/);
});

test('matching: best track by title and must-haves; gaps split into "don\'t have" and "not on this page"', () => {
  const b = withTrack();
  approvePage(b, 'qa', NOW);
  const job = { title: 'QA Analyst II', text: 'Requirements:\nJenkins, Python, SQL, Postman.\n\nPreferred:\nSplunk, Terraform.' };
  const m = matchJob(b, job, { now: NOW });
  assert.equal(m.best.trackId, 'qa');
  assert.deepEqual(m.mustHaves.sort(), ['Jenkins', 'Postman', 'Python', 'SQL']);
  assert.deepEqual(m.best.dontHave, ['Postman']);
  assert.deepEqual(m.best.notOnPage, ['SQL'], 'SQL is in F6, but this page does not show it');
  assert.equal(m.verdict, 'apply with gaps');
  assert.equal(matchJob(b, { title: 'Registered Nurse', text: 'Requirements: Epic, Cerner, Kubernetes, Terraform, Ansible' }, { now: NOW }).verdict, 'no track');
  assert.equal(matchJob(sampleBank(), job, { now: NOW }).verdict, 'no track', 'unapproved tracks are not matched');
  assert.deepEqual(recurringGaps(Array.from({ length: 5 }, (_, i) => ({ ...m, key: `job${i}` }))), [{ term: 'SQL', postings: 5 }]);
  assert.deepEqual(recurringGaps(Array.from({ length: 4 }, (_, i) => ({ ...m, key: `job${i}` }))), [], 'never a line for one posting or a few');
  assert.deepEqual(recurringGaps(Array.from({ length: 5 }, () => m)), [], 'the same posting matched five times counts once');
});

test('drafting: new tracks and lines come in as proposed; decided lines and existing tracks are untouched', async () => {
  const b = withTrack();
  const rejected = addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F5'], text: b.facts[4].variants[0] }, NOW).line;
  setLineStatus(b, rejected.id, 'rejected', { now: NOW });
  const before = JSON.stringify(b.tracks[0]);
  const reused = b.lines.find((l) => l.kind === 'bullet').text;
  const value = { notes: ['n'], tracks: [
    { name: 'Backend QA', why: '', targets: [], headline: 'x', summary: [], bullets: [], skills: [] },
    { name: 'Pre-production support', why: 'leads with F3', targets: ['Environment Support'], headline: 'QA Analyst | Pre-production environment support',
      summary: [], skills: ['Tools: Kibana, Splunk'],
      bullets: [{ roleId: 'qa', sectionId: 'sre', factIds: ['F3'], text: 'Supported 3 pre-production clusters on AWS EKS, restarting pods and reading Kibana and Splunk logs.' },
        { roleId: 'qa', sectionId: null, factIds: ['F1'], text: reused }, { roleId: 'qa', sectionId: null, factIds: ['F5'], text: b.facts[4].variants[0] }] },
  ] };
  const calls = [];
  const out = await draftTracks({ bank: b, llm: { call: async (step, req) => { calls.push({ step, ...req }); return { value, usage: {} }; } }, now: NOW });
  assert.equal(calls[0].schema, DRAFT_SCHEMA);
  assert.ok(calls[0].skill.startsWith("You are Clearlist's writer agent."), 'the writer agent');
  assert.ok(calls[0].skill.includes('# Self-review rubric') && calls[0].skill.includes('# Choosing the tracks'), 'with its skills');
  assert.match(calls[0].user, /Draft several tracks at once[\s\S]*writer-choosing-tracks/);
  assert.ok(!calls[0].bank.includes('sam@example.com') && !calls[0].bank.includes('Sam Sample'), 'name and contact are never sent');
  assert.deepEqual(out.tracks, ['pre-production-support']);
  assert.match(out.notes.join(), /already have a track/);
  assert.match(out.notes.join(), /rejected before/);
  const t = out.bank.tracks.find((x) => x.id === 'pre-production-support');
  assert.equal(t.bulletIds.length, 2, 'the rejected wording is dropped');
  assert.equal(t.bulletIds[1], b.lines.find((l) => l.text === reused).id, 'an approved line is reused, not copied');
  assert.equal(JSON.stringify(out.bank.tracks[0]), before, 'your existing track is untouched');
  assert.equal(b.tracks.length, 1, 'the bank you passed in is not changed');
  assert.deepEqual(shapeProblems(out.bank), []);
});

test('the drafter sees no exclusion as a fact, every decision you made, and your goals', () => {
  const ctx = draftContext(withTrack(), NOW);
  assert.match(ctx, /"targetRoles":\["QA Analyst","Junior SRE"\]/);
  assert.match(ctx, /linesAlreadyDecided/);
  assert.match(ctx, /"exclusions":\["Does not claim Playwright, Docker or MySQL"\]/);
});

test('each user can add their own tools without loosening the shared rules', () => {
  const v = vocabFor({ vocab: { aliases: { Kafka: ['Apache Kafka'] }, broader: { Kafka: ['Messaging'] } } });
  assert.deepEqual(v.aliases.Kafka, ['Kafka', 'Apache Kafka']);
  assert.ok(v.aliases.Jenkins, 'the shared list is still there');
  const b = sampleBank();
  b.vocab = { aliases: { Kafka: ['Apache Kafka'] } };
  b.facts.push({ ...b.facts[5], id: 'F20', claim: 'Read Kafka topics to trace failed messages', tools: ['Kafka'], variants: [], source: { file: 'notes.md', quote: 'Read Kafka topics to trace failed messages between runs.' } });
  assert.deepEqual(shapeProblems(b), [], 'a tool in the user\'s own vocabulary is known');
  assert.match(checkLine(b, { kind: 'skills', text: 'Tools: Kafka, Jenkins' }).errors.join(), /^$/);
});
