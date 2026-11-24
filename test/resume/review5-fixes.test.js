// One case for each defect found in the re-review of the tracks fixes (c0e75b6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLine, setLineStatus, checkLine } from '../../server/resume/lines.js';
import { approvePage, matchJob, postingSections, requirementGroups, yearsAsked, recurringGaps } from '../../server/resume/tracks.js';
import { draftTracks } from '../../server/resume/agent.js';
import { addFactTool } from '../../server/resume/facts.js';
import { vocabFor, DEFAULT_VOCAB } from '../../server/resume/vocab.js';
import { sampleBank } from './sample-bank.js';

const NOW = new Date('2026-11-23T12:00:00Z');
function withTrack() {
  const b = sampleBank();
  const add = (spec) => { const { line } = addLine(b, spec, NOW); setLineStatus(b, line.id, 'approved', { now: NOW }); return line.id; };
  const h = add({ kind: 'headline', text: 'QA Analyst | Backend integration and regression testing' });
  const b1 = add({ kind: 'bullet', roleId: 'qa', factIds: ['F1'], text: b.facts[0].variants[0] });
  const b2 = add({ kind: 'bullet', roleId: 'qa', factIds: ['F2'], text: b.facts[1].variants[0] });
  const k = add({ kind: 'skills', text: 'Tools: Jenkins, Python, Splunk, Kibana, Jira' });
  b.tracks.push({ id: 'qa', name: 'Backend QA', status: 'proposed', targets: ['QA Analyst', 'Test Analyst'], headlineId: h, summaryIds: [], bulletIds: [b1, b2], skillsIds: [k], page: null });
  approvePage(b, 'qa', NOW);
  return b;
}
const match = (b, job) => matchJob(b, { title: 'QA Analyst', company: '', ...job }, { now: NOW });
const groups = (t, company) => requirementGroups(t, DEFAULT_VOCAB, company).map((g) => g.join(' or '));

test('plain headings (no colon, bold or #) are read, as stored postings have them', () => {
  const s = postingSections('Requirements\nJenkins\nPython\nPreferred Qualifications\nTerraform\nAnsible\nDocker\nBenefits\nWe use Azure and ServiceNow internally');
  assert.match(s.must, /Jenkins/);
  assert.match(s.nice, /Terraform[^]*Docker/);
  assert.match(s.ignored, /Azure/);
  assert.equal(match(withTrack(), { text: 'Requirements\nJenkins\nPython\nPreferred Qualifications\nTerraform\nAnsible\nDocker\nBenefits\nAzure, ServiceNow' }).verdict, 'apply');
  assert.match(postingSections('• Preferred: Terraform').nice, /Terraform/);
  assert.match(postingSections('Requirements\nPython. Terraform is a plus.').nice, /Terraform/);
  assert.match(postingSections('PREFERRED QUALIFICATIONS\nTerraform').nice, /Terraform/);
  assert.match(postingSections('Location: Dallas\nRequirements\nJenkins').must, /Jenkins/, 'an inline location label is one line, not a section');
  assert.match(postingSections('Required/Preferred Skills:\nJenkins').must, /Jenkins/);
});

test('out of field: one shared tool is not a match', () => {
  const b = withTrack();
  assert.equal(match(b, { title: 'Registered Nurse - ICU', text: 'Requirements\nRN license. Basic Python a plus.' }).verdict, 'no track');
  assert.equal(match(b, { title: 'Financial Analyst', text: 'Requirements\nExcel, SAP and SQL.' }).verdict, 'no track');
  for (const title of ['Marketing Intern', 'Internal Auditor', 'Equipment Operator', 'QA Food Safety Technician', 'Test Proctor']) assert.equal(match(b, { title, text: '' }).verdict, 'no track', title);
  const rn = withTrack();
  rn.tracks[0].targets = ['RN', 'Analyst'];
  assert.equal(match(rn, { title: 'Marketing Intern', text: '' }).verdict, 'no track', '"RN" is a word, not letters inside one');
  assert.equal(match(rn, { title: 'Financial Analyst', text: '' }).verdict, 'no track', 'a generic target must match the whole title');
});

test('years are read from experience requirements only', () => {
  assert.equal(yearsAsked('Must be at least 18 years of age.'), 0);
  assert.equal(yearsAsked('Records are retained for 7 years.'), 0);
  assert.equal(yearsAsked('5-7 years of experience in QA.'), 5);
  assert.equal(yearsAsked('10+ years leading QA teams.'), 10);
  const b = withTrack();
  assert.notEqual(match(b, { text: 'About us\nFor over 25 years we have served Texas.\nRequirements\nJenkins, Python.' }).verdict, 'skip');
  assert.notEqual(match(b, { text: 'Requirements\nJenkins, Python.\nPreferred\n10+ years of experience.' }).verdict, 'skip');
});

test('"or" lists and negation: only tools joined by "or" or "/" are alternatives; a negation covers its own clause', () => {
  assert.deepEqual(groups('3 or more years with Terraform, Ansible, Docker, Playwright and Python.'), ['Terraform', 'Ansible', 'Docker', 'Playwright', 'Python']);
  assert.deepEqual(groups('CI tools (e.g. Jenkins, GitLab, GitHub Actions).'), ['Jenkins or GitLab or GitHub Actions']);
  assert.deepEqual(groups('Jenkins/GitLab experience.'), ['Jenkins or GitLab']);
  assert.deepEqual(groups('No degree required, but Terraform and Ansible are needed.'), ['Terraform', 'Ansible']);
  assert.deepEqual(groups('Terraform (certification not required).'), ['Terraform']);
  for (const t of ['Terraform is optional.', "You don't need Terraform.", 'Terraform is not a must.']) assert.deepEqual(groups(t), [], t);
});

test('employers and places are not requirements; a real requirement for the employer\'s own product stays', () => {
  assert.deepEqual(groups('Oracle is hiring. Requires Oracle SQL and Python.', 'Oracle'), ['Oracle SQL', 'Python']);
  assert.deepEqual(groups('Implement ServiceNow workflows.', 'ServiceNow'), ['ServiceNow']);
  assert.deepEqual(groups('Office in Cypress, TX. Requires Jenkins.'), ['Jenkins']);
});

test('adding a tool for any field: facttool puts it on the fact, if the quote names it', () => {
  const b = sampleBank();
  b.facts.push({ ...b.facts[5], id: 'F30', claim: 'Scheduled shoots in Movie Magic', tools: [], variants: [], source: { file: 'notes.md', quote: 'Scheduled shoots in Movie Magic for each episode.' } });
  assert.throws(() => addFactTool(b, 'F30', 'Movie Magic'), /add it with "tool" first/);
  b.vocab = { aliases: { 'Movie Magic': [] } };
  addFactTool(b, 'F30', 'Movie Magic');
  assert.deepEqual(b.facts.at(-1).tools, ['Movie Magic']);
  assert.throws(() => addFactTool(b, 'F1', 'Movie Magic'), /not named in its quote/);
  assert.equal(checkLine(b, { kind: 'skills', text: 'Software: Movie Magic | Jenkins' }).ok, true);
});

test('skills lines: every separator splits items; languages are fine; unknown names are not', () => {
  const b = sampleBank();
  assert.match(checkLine(b, { kind: 'skills', text: 'Tools: Jenkins | React | Kafka' }).errors.join(), /"React" is not a tool/);
  assert.match(checkLine(b, { kind: 'skills', text: 'Python · Go · Rust' }).errors.join(), /"Rust"/);
  assert.equal(checkLine(b, { kind: 'skills', text: 'Languages: English, Spanish' }).ok, true);
  assert.ok(vocabFor(b));
});

test('drafting and forcing: an all-blank track is skipped; an excluded tool is never approved, even forced', async () => {
  const b = withTrack();
  const value = { notes: [], tracks: [{ name: 'Empty', why: '', targets: ['x'], headline: '  ', summary: [], bullets: [], skills: ['  '] }] };
  const out = await draftTracks({ bank: b, llm: { call: async () => ({ value, usage: {} }) }, now: NOW });
  assert.deepEqual(out.tracks, []);
  const { line } = addLine(b, { kind: 'skills', text: 'Tools: Jenkins, Docker' }, NOW);
  assert.throws(() => setLineStatus(b, line.id, 'approved', { force: true, now: NOW }), /excluded/);
});

test('recurring gaps count each tool once per posting, only for postings you could apply to', () => {
  const entry = (k, notOnPage, verdict = 'apply with gaps') => ({ key: k, verdict, best: { notOnPage } });
  const log = [entry('a', ['Oracle SQL or PostgreSQL']), entry('b', ['Oracle SQL or PostgreSQL']), entry('c', ['Oracle SQL']), entry('d', ['Oracle SQL']), entry('e', ['Oracle SQL']), entry('f', ['Oracle SQL'], 'skip')];
  assert.deepEqual(recurringGaps(log), [{ term: 'Oracle SQL', postings: 5 }]);
});

test('a rejected wording stays rejected with a dash or a mid-sentence comma, and as another kind', () => {
  const b = sampleBank();
  const { line } = addLine(b, { kind: 'bullet', roleId: 'qa', factIds: ['F4'], text: 'Verified approval on every deployment request before release.' }, NOW);
  setLineStatus(b, line.id, 'rejected', { now: NOW });
  for (const t of ['- Verified approval, on every deployment request before release?', 'Verified approval on every deployment-request before release']) {
    assert.equal(addLine(b, { kind: 'summary', text: t, factIds: ['F4'] }, NOW).line.status, 'rejected', t);
  }
});
