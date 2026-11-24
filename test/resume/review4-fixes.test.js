// One case for each defect found in the review of the approved-wording tracks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLine, setLineStatus, approvalProblem, checkLine } from '../../server/resume/lines.js';
import { trackPage, approvePage, matchJob, postingSections } from '../../server/resume/tracks.js';
import { draftTracks } from '../../server/resume/agent.js';
import { checkBullet } from '../../server/resume/checks.js';
import { usable, setStatus } from '../../server/resume/facts.js';
import { vocabFor } from '../../server/resume/vocab.js';
import { sampleBank, SOURCES } from './sample-bank.js';

const NOW = new Date('2026-11-23T12:00:00Z');

function withTrack() {
  const b = sampleBank();
  const add = (spec) => { const { line } = addLine(b, spec, NOW); setLineStatus(b, line.id, 'approved', { now: NOW }); return line.id; };
  const h = add({ kind: 'headline', text: 'QA Analyst | Backend integration and regression testing' });
  const b1 = add({ kind: 'bullet', roleId: 'qa', factIds: ['F1'], text: b.facts[0].variants[0] });
  const b2 = add({ kind: 'bullet', roleId: 'qa', factIds: ['F2'], text: b.facts[1].variants[0] });
  const b3 = add({ kind: 'bullet', roleId: 'qa', sectionId: 'sre', factIds: ['F3'], text: b.facts[2].variants[0] });
  const k = add({ kind: 'skills', text: 'Tools: Jenkins, Python, Splunk, Kibana, Jira' });
  b.tracks.push({ id: 'qa', name: 'Backend QA', status: 'proposed', targets: ['QA Analyst', 'Test Analyst', ''], headlineId: h, summaryIds: [], bulletIds: [b1, b2, b3], skillsIds: [k], page: null });
  approvePage(b, 'qa', NOW);
  assert.equal(trackPage(b, 'qa', { now: NOW }).ok, true);
  return b;
}
const lineWith = (b, re) => b.lines.find((l) => re.test(l.text));

test('approvals die when what they stood on changes: a rejected fact, a later exclusion, a fact moved or weakened', () => {
  let b = withTrack();
  setStatus(b, 'F5', 'rejected');
  assert.match(approvalProblem(b, lineWith(b, /^Tools:/), NOW), /no longer passes: Jira is not in any confirmed fact/);
  assert.equal(trackPage(b, 'qa', { now: NOW }).ok, false);
  b = withTrack();
  b.facts[6].tools.push('Splunk');
  assert.match(approvalProblem(b, lineWith(b, /^Tools:/), NOW), /Splunk is excluded/);
  b = withTrack();
  b.facts[1].verbCeiling = 1;
  assert.match(approvalProblem(b, lineWith(b, /^Automated/), NOW), /changed since you approved it/);
  b = withTrack();
  b.roles.push({ id: 'other', employer: 'Other Co', title: 'Tester', start: '2020-01', end: '2021-12', location: '', kind: 'job', status: 'confirmed' });
  b.facts[2].roleId = 'other';
  assert.ok(approvalProblem(b, lineWith(b, /pre-production AWS EKS/), NOW));
  b = withTrack();
  b.roles[1].kind = 'job';
  assert.equal(trackPage(b, 'qa', { now: NOW }).pageApproved, false, 'education turned into a job changes the page');
});

test('a forced approval accepts only the problems you saw; a new one voids it', () => {
  const b = sampleBank();
  const { line } = addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F1'], text: 'Led validation of about 1,000 network features migrated from C# to Java.' }, NOW);
  setLineStatus(b, line.id, 'approved', { force: true, now: NOW });
  assert.equal(approvalProblem(b, line, NOW), null);
  b.facts[6].forbid = ['network features'];
  assert.match(approvalProblem(b, line, NOW), /no longer passes/);
});

const QA = { title: 'QA Analyst' };
const verdict = (b, job) => matchJob(b, { ...QA, ...job }, { now: NOW });

test('matching: a posting outside your field, or with no tools you know, is no track', () => {
  const b = withTrack();
  assert.equal(verdict(b, { title: 'Registered Nurse - ICU', text: 'Requirements:\nRN license, BLS, 2 years ICU.' }).verdict, 'no track');
  assert.equal(verdict(b, { title: 'Senior React Developer', text: 'Requirements:\nReact, Node.js, Kafka, GCP.' }).verdict, 'no track');
  assert.equal(verdict(b, { title: 'Financial Analyst', text: 'Requirements:\nExcel modeling, forecasting, SAP.' }).verdict, 'no track', '"analyst" alone is not a title match');
  assert.equal(verdict(b, { title: 'Chef', text: '' }).verdict, 'no track');
  assert.match(verdict(b, { text: '' }).reasons.join(), /names no tools/, 'a matching title with no tools says so');
});

test('matching: sections are read by their headings, wherever they sit', () => {
  const b = withTrack();
  const s = postingSections('Preferred location: Dallas\n\nRequirements:\nJenkins, Python\n\n**Preferred Qualifications**\nTerraform\n\nAbout us:\nWe build on Oracle and ServiceNow.');
  assert.match(s.must, /Jenkins/);
  assert.match(s.nice, /Terraform/);
  assert.match(s.ignored, /Oracle/, 'the company blurb is not a requirement');
  assert.match(postingSections('Desired Skills and Experience\nJenkins, Python, Terraform, Ansible').must, /Terraform/, 'LinkedIn\'s heading is the requirements');
  assert.match(postingSections('Nice to haves:\nTerraform').nice, /Terraform/);
  assert.match(postingSections('What will set you apart:\nTerraform').nice, /Terraform/);
  const m = verdict(b, { text: 'Requirements:\nCI experience with a tool such as Jenkins, GitLab or GitHub Actions.\nNo Terraform or Ansible experience needed.\nPython.' });
  assert.equal(m.verdict, 'apply', `${m.verdict}: ${m.best?.dontHave} | ${m.best?.notOnPage}`);
  assert.deepEqual(m.mustHaves, ['Jenkins or GitLab or GitHub Actions', 'Python']);
});

test('matching: the employer\'s name and place names are not tools; skills-line tools count as shown', () => {
  const b = withTrack();
  const m = verdict(b, { company: 'Oracle', text: 'Requirements:\nJenkins, Python, Jira.\nOffice in Elk Grove Village.' });
  assert.deepEqual(m.mustHaves, ['Jenkins', 'Python', 'Jira']);
  assert.deepEqual(m.best.notOnPage, [], 'Jira is on the skills line');
  assert.equal(m.verdict, 'apply');
});

test('matching: proportion, not a flat count, decides skip; seniority and years are a stretch', () => {
  const b = withTrack();
  const tools = ['Jenkins', 'Java', 'C#', 'Python', 'Kubernetes', 'AWS', 'Kibana', 'Splunk', 'Jira', 'Terraform', 'Ansible', 'Postman'];
  assert.equal(verdict(b, { text: `Requirements:\n${tools.join('.\n')}.` }).verdict, 'apply with gaps', '9 of 12 held');
  const d = verdict(b, { title: 'Director of QA Analyst teams', text: 'Requirements:\n10+ years leading QA.\nJenkins.\nPython.' });
  assert.equal(d.verdict, 'skip');
  assert.match(d.reasons.join(), /10\+ years/);
  assert.equal(verdict(b, { title: 'Senior QA Analyst', text: 'Requirements:\nJenkins.\nPython.' }).verdict, 'apply with gaps');
  assert.equal(matchJob(sampleBank(), { ...QA, text: 'Jenkins' }, { now: NOW }).reasons[0], 'you have no tracks yet');
});

test('drafting: a blank line from the model is dropped, not saved; no call when there is no room', async () => {
  const b = withTrack();
  const value = { notes: [], tracks: [{ name: 'Support', why: '', targets: ['Support Analyst'], headline: 'QA Analyst | Log and data troubleshooting', summary: [], bullets: [], skills: ['  ', 'Tools: Kibana, Splunk'] }] };
  const out = await draftTracks({ bank: b, llm: { call: async () => ({ value, usage: {} }) }, now: NOW });
  assert.ok(out.bank.lines.every((l) => l.text.trim()));
  assert.match(out.notes.join(), /empty line/);
  const full = withTrack();
  full.goals.maxTracks = 1;
  let called = false;
  await assert.rejects(draftTracks({ bank: full, llm: { call: async () => { called = true; return { value, usage: {} }; } }, now: NOW }), /your limit/);
  assert.equal(called, false, 'nothing paid for');
});

test('previews say they are not final', () => {
  const b = withTrack();
  b.tracks[0].page = null;
  const p = trackPage(b, 'qa', { preview: true, now: NOW });
  assert.equal(p.ok, false);
  assert.match(p.markdown, /^> PREVIEW, NOT FINAL/);
});

test('any field: unknown tools need adding, production in a fact\'s own quote is that fact\'s claim, user tools can\'t loosen shared ones', () => {
  const b = sampleBank();
  assert.match(checkLine(b, { kind: 'skills', text: 'Software: Movie Magic, Jenkins' }).errors.join(), /"Movie Magic" is not a tool/);
  b.vocab = { aliases: { 'Movie Magic': [] } };
  b.facts.push({ ...b.facts[5], id: 'F21', claim: 'Scheduled shoots in Movie Magic', tools: ['Movie Magic'], variants: [], source: { file: 'notes.md', quote: 'x' } });
  assert.equal(checkLine(b, { kind: 'skills', text: 'Software: Movie Magic, Jenkins' }).ok, true);
  const producer = new Map([['P1', { id: 'P1', claim: 'Coordinated shoot logistics', verbCeiling: 3, numbers: [], tools: [], source: { quote: 'Managed production schedules for 12 shoots.' } }]]);
  producer.get('P1').numbers = [{ value: 12, unit: 'shoots', estimate: false, atLeast: false }];
  assert.deepEqual(checkBullet({ text: 'Managed production schedules for 12 shoots.', factIds: ['P1'] }, producer).errors, []);
  const v = vocabFor({ vocab: { aliases: { MyTool: ['SQL'], Jenkins: ['CI box'] }, broader: { 'Oracle SQL': ['MySQL'], MyTool: ['MySQL', 'Scheduling software'] }, caseSensitive: ['Git'] } });
  assert.deepEqual(v.aliases.MyTool, ['MyTool'], 'a new tool can\'t take a shared tool\'s name');
  assert.deepEqual(v.aliases.Jenkins, ['Jenkins'], 'a shared tool gains no names');
  assert.ok(!v.broader['Oracle SQL'].includes('MySQL'));
  assert.ok(!v.caseSensitive.has('Git'));
});

test('lines: a rejected wording stays rejected anywhere; every cited fact must be this job\'s; header seniority and tools', () => {
  const b = sampleBank();
  const { line } = addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F4'], text: b.facts[3].variants[0] }, NOW);
  setLineStatus(b, line.id, 'rejected', { now: NOW });
  const again = addLine(b, { kind: 'bullet', roleId: 'qa', sectionId: 'sre', factIds: ['F4'], text: b.facts[3].variants[0].replace(/\.$/, '') }, NOW);
  assert.equal(again.added, false);
  assert.equal(again.line.status, 'rejected');
  b.roles.push({ id: 'other', employer: 'Other Co', title: 'Tester', start: '2019', end: '2020', location: '', kind: 'job', status: 'confirmed' });
  b.facts.push({ ...b.facts[5], id: 'F22', roleId: 'other', source: { ...b.facts[5].source } });
  assert.match(checkLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F6', 'F22'], text: b.facts[5].variants[0] }).errors.join(), /F22 belongs to other, not qa/);
  assert.match(checkLine(b, { kind: 'headline', text: 'Senior Site Reliability Engineer | Terraform and on-call lead' }).flags.join(), /"Senior" is not in a job title you held/);
  assert.match(checkLine(b, { kind: 'headline', text: 'QA Analyst | Director of test strategy' }).flags.join(), /"Director"/, 'every seniority word is checked, not just the first');
  assert.equal(checkLine(b, { kind: 'headline', text: 'QA Analyst | Business requirements testing' }).ok, true);
  for (const h of ['Registered Nurse | ICU and on-call rapid response', 'Retail Associate | Customer-facing sales', 'Sales Development Rep | Building pipeline']) assert.equal(checkLine(b, { kind: 'headline', text: h }).ok, true, `${h} is a note at most`);
  assert.match(checkLine(b, { kind: 'headline', text: 'Senior Site Reliability Engineer | Terraform and on-call lead' }).errors.join(), /Terraform is not in any confirmed fact/);
  assert.throws(() => addLine(b, { kind: 'bullet', roleId: 'qa' }, NOW), /needs text/);
  assert.ok(usable(b).size > 0);
  assert.ok(SOURCES);
});
