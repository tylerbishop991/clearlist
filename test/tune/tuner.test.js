import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { analyze, findTerms, splitSections } from '../../server/tune/jd.js';
import { tune, checkCopy, pairStatus, claimCovers } from '../../server/tune/tuner.js';
import { buildDocx } from '../../server/tune/build.js';
import { unzip, zip, docText, paragraphs, partsOf } from '../../server/tune/docx.js';

/** A one-page résumé model (server/resume/compose.js shape). Made-up candidate. */
const model = (over = {}) => ({
  header: { name: 'Sam Sample', headline: 'QA Analyst | Jenkins and AWS', contact: ['Dallas, TX', 'sam@example.com'] },
  summary: ['QA analyst who runs regression suites on AWS.'],
  roles: [{ roleId: 'qa', employer: 'Acme Telecom', title: 'QA Analyst', location: 'Frisco, TX', dates: 'Mar 2022 – Apr 2026',
    bullets: ['Ran regression suites in Jenkins and logged defects in Jira.', 'Supported clusters on AWS EKS.'], sections: [] }],
  projects: [], education: [{ roleId: 'edu', school: 'Example University', credential: 'B.S. Information Technology with AWS coursework', dates: 'Dec 2026' }],
  certifications: [], skills: ['Skills: Jenkins, AWS, Python, Splunk'],
  ...over,
});
const JD = 'Cloud Support Engineer\nRequirements\n- Experience with Amazon Web Services\n- CI/CD pipelines\n- Terraform\n- Ticketing systems\nPreferred\n- Kubernetes';
const APPROVED = { approved: [{ job: 'Amazon Web Services', resume: 'AWS' }, { job: 'CI/CD', resume: 'Jenkins' }], declined: [] };
const textOf = (bytes) => docText(unzip(bytes));

test('jd: same buckets as the lab: reworded, implied, missing, matched', () => {
  const an = analyze(JD, 'Skills: Jenkins, AWS, Python\nKubernetes (AWS EKS)');
  const by = Object.fromEntries(an.items.map((i) => [i.term, i]));
  assert.equal(by.AWS.status, 'reworded');
  assert.deepEqual(by.AWS.jdForms, ['Amazon Web Services']);
  assert.equal(by['CI/CD'].status, 'implied');
  assert.deepEqual(by['CI/CD'].resumeForms, ['Jenkins']);
  assert.equal(by.Terraform.status, 'missing');
  assert.equal(by.Kubernetes.status, 'matched');
  assert.equal(by.Kubernetes.importance, 'preferred');
  assert.deepEqual(findTerms('golang and go'), { Go: ['golang'] }, '"go" alone is too common a word');
  assert.match(splitSections('Do things\nUse SQL').required, /Use SQL/, 'no headings: everything is required');
  const t = Date.now();
  splitSections(`${':'.repeat(59999)}x`);
  assert.ok(Date.now() - t < 200, 'a long run of colons is not slow (a hostile posting must not freeze the page)');
});

test('tune: AWS becomes "Amazon Web Services (AWS)" and Jenkins "CI/CD (Jenkins)", in the Skills line first, formatting kept', () => {
  const base = buildDocx(model());
  const { bytes, report } = tune({ base, jdText: JD, approvals: APPROVED });
  const byTerm = Object.fromEntries(report.applied.map((a) => [a.term, a]));
  assert.equal(byTerm.AWS.after, 'Skills: Jenkins, Amazon Web Services (AWS), Python, Splunk');
  assert.equal(byTerm.AWS.section, 'skills');
  assert.equal(byTerm['CI/CD'].after, 'Skills: CI/CD (Jenkins), Amazon Web Services (AWS), Python, Splunk');
  assert.equal(report.checks.ok, true, JSON.stringify(report.checks));
  const out = unzip(bytes);
  const before = unzip(base);
  assert.deepEqual(out.map((e) => e.name), before.map((e) => e.name));
  for (const e of out) if (e.name !== 'word/document.xml') assert.ok(e.data.equals(before.find((x) => x.name === e.name).data), `${e.name} untouched`);
  assert.equal(tune({ base, jdText: JD, approvals: APPROVED }).bytes.toString('base64'), bytes.toString('base64'), 'the same inputs give the same bytes');
});

test('tune: a plain lowercase job word ("ticketing") is never put into an Experience bullet', () => {
  // Jira shows only in a bullet here, so "ticketing" has nowhere it may go.
  const base = buildDocx(model({ skills: ['Skills: Python, Splunk'], summary: ['QA analyst.'] }));
  const jd = 'Requirements\n- experience with ticketing tools';
  const { bytes, report } = tune({ base, jdText: jd, approvals: { approved: [{ job: 'ticketing', resume: 'Jira' }], declined: [] } });
  assert.equal(report.applied.length, 0);
  assert.equal(report.needsHandEdit.length, 1);
  assert.equal(report.needsHandEdit[0].jobSays, 'ticketing');
  assert.doesNotMatch(textOf(bytes), /ticketing/i);
  // A tool name may go in a bullet: Jenkins -> CI/CD (Jenkins) there when Skills doesn't show it.
  const r2 = tune({ base, jdText: 'Requirements\n- CI/CD', approvals: APPROVED });
  assert.equal(r2.report.applied[0].section, 'experience');
  assert.equal(r2.report.applied[0].after, '• Ran regression suites in CI/CD (Jenkins) and logged defects in Jira.');
});

test('tune: a word at the end of a sentence passes the safety check; only the approved wording is wrapped', () => {
  const base = buildDocx(model({ summary: ['QA analyst shipping builds with Jenkins.'], skills: ['Skills: Python'], roles: [{ ...model().roles[0], bullets: ['Ran regression suites.'] }] }));
  const r = tune({ base, jdText: 'Requirements\n- CI/CD', approvals: APPROVED });
  assert.equal(r.report.applied[0].after, 'QA analyst shipping builds with CI/CD (Jenkins).');
  assert.equal(r.report.checks.ok, true, JSON.stringify(r.report.checks));
  // Approved observability <-> Splunk; the résumé also shows Grafana first. Grafana is never wrapped.
  const two = buildDocx(model({ summary: ['QA analyst.'], skills: ['Tools: Grafana, Jira, Splunk'] }));
  const o = tune({ base: two, jdText: 'Requirements\n- Observability', approvals: { approved: [{ job: 'Observability', resume: 'Splunk' }], declined: [] } });
  assert.equal(o.report.applied.length, 1, JSON.stringify(o.report));
  assert.equal(o.report.applied[0].youSay, 'Splunk');
  assert.equal(o.report.applied[0].after, 'Tools: Grafana, Jira, Observability (Splunk)');
});

test('tune: a skill the résumé does not support is listed as a gap, never added', () => {
  const base = buildDocx(model());
  const { bytes, report } = tune({ base, jdText: JD, approvals: { approved: [{ job: 'Terraform', resume: 'Terraform' }, ...APPROVED.approved], declined: [] } });
  assert.ok(report.gaps.some((g) => g.term === 'Terraform' && g.importance === 'required'));
  assert.doesNotMatch(textOf(bytes), /Terraform/);
  assert.deepEqual(report.checks.unexpectedWords, []);
});

test('tune: a pairing is used only after you approve it once; Never use keeps it out', () => {
  const base = buildDocx(model());
  const none = tune({ base, jdText: JD });
  assert.equal(none.report.applied.length, 0);
  assert.deepEqual(none.report.pending.map((p) => `${p.jobSays}|${p.youSay}`).sort(), ['Amazon Web Services|AWS', 'CI/CD|Jenkins', 'Kubernetes|EKS', 'Ticketing|Jira']);
  assert.ok(none.bytes.equals(base), 'nothing approved: the copy is the base');
  const half = tune({ base, jdText: JD, approvals: { approved: [{ job: 'amazon web services', resume: 'aws' }], declined: [{ job: 'CI/CD', resume: 'Jenkins' }] } });
  assert.deepEqual(half.report.applied.map((a) => a.term), ['AWS'], 'approval is case-insensitive');
  assert.deepEqual(half.report.declined.map((a) => a.term), ['CI/CD']);
  assert.equal(pairStatus('CI/CD', 'Jenkins', { approved: [], declined: [{ job: 'ci/cd', resume: 'JENKINS' }] }), 'declined');
});

test('tune: never touches the name and contact block or Education; the base bytes never change', () => {
  const base = buildDocx(model());
  const copy = Buffer.from(base);
  const { bytes } = tune({ base, jdText: JD, approvals: APPROVED });
  assert.ok(base.equals(copy), 'the base buffer is not modified');
  const parts = partsOf(unzip(bytes));
  const ps = paragraphs(parts['word/document.xml'], parts['word/styles.xml']).map((p) => p.text);
  assert.equal(ps[1], 'QA Analyst | Jenkins and AWS', 'the headline in the header block keeps its words');
  assert.ok(ps.includes('B.S. Information Technology with AWS coursework, Example University (Dec 2026)'), 'education keeps its words');
  // AWS only in the header and Education: there is nowhere it may change.
  const only = buildDocx(model({ summary: ['QA analyst.'], skills: ['Skills: Python'], roles: [{ ...model().roles[0], bullets: ['Ran regression suites.'] }] }));
  const r = tune({ base: only, jdText: 'Requirements\n- Amazon Web Services', approvals: APPROVED });
  assert.equal(r.report.applied.length, 0);
  assert.equal(r.report.needsHandEdit[0].term, 'AWS');
  assert.ok(r.bytes.equals(only));
});

test('tune: hidden, white or tiny runs are never edited, and the safety check catches a planted one', () => {
  const base = buildDocx(model());
  const entries = unzip(base);
  const doc = entries.find((e) => e.name === 'word/document.xml');
  // Hide the Skills line: AWS must then go to the Summary instead.
  const hidden = doc.data.toString().replace('<w:r><w:t xml:space="preserve">Skills: Jenkins', '<w:r><w:rPr><w:vanish/></w:rPr><w:t xml:space="preserve">Skills: Jenkins');
  assert.notEqual(hidden, doc.data.toString());
  const withHidden = zip(entries.map((e) => (e === doc ? { name: e.name, data: Buffer.from(hidden) } : e)));
  const r = tune({ base: withHidden, jdText: 'Requirements\n- Amazon Web Services', approvals: APPROVED });
  assert.equal(r.report.applied[0].section, 'summary');
  // A copy that slips in a white run, or a word nobody approved, fails the check.
  const white = zip(entries.map((e) => (e === doc ? { name: e.name, data: Buffer.from(doc.data.toString().replace('<w:r><w:t xml:space="preserve">QA analyst who', '<w:r><w:rPr><w:color w:val="FFFFFF"/></w:rPr><w:t xml:space="preserve">QA analyst who')) } : e)));
  assert.match(checkCopy(base, white, []).problems.join(), /formatting or structure changed/);
  const extra = zip(entries.map((e) => (e === doc ? { name: e.name, data: Buffer.from(doc.data.toString().replace('Python, Splunk', 'Python, Splunk, Terraform')) } : e)));
  assert.deepEqual(checkCopy(base, extra, []).unexpectedWords, ['Terraform']);
  assert.equal(checkCopy(base, extra, []).ok, false);
});

test('docx: reads deflated entries (as Word writes them) and refuses text boxes', () => {
  const data = Buffer.from('<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>');
  const stored = zip([{ name: 'word/document.xml', data }]);
  // Turn the one stored entry into a deflated one.
  const def = zlib.deflateRawSync(data);
  const nameLen = 'word/document.xml'.length;
  const local = Buffer.from(stored.subarray(0, 30 + nameLen)); local.writeUInt16LE(8, 8); local.writeUInt32LE(def.length, 18);
  const cd = Buffer.from(stored.subarray(30 + nameLen + data.length, 30 + nameLen + data.length + 46 + nameLen)); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(def.length, 20);
  const end = Buffer.from(stored.subarray(stored.length - 22)); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(local.length + def.length, 16);
  const deflated = Buffer.concat([local, def, cd, end]);
  assert.equal(unzip(deflated)[0].data.toString(), data.toString());
  assert.equal(docText(unzip(deflated)), 'Hello');
  assert.throws(() => unzip(Buffer.from('not a zip at all, not at all')), /not a \.docx/);
  assert.throws(() => paragraphs('<w:body><w:p><w:r><w:txbxContent><w:p/></w:txbxContent></w:r></w:p></w:body>'), /text boxes or tables/);
});

test('tune: a skill you said you have is added once, at the end of the Skills line, and passes the safety check', () => {
  const base = buildDocx(model());
  const claimed = { ...APPROVED, claimed: [{ text: 'Terraform' }] };
  const { bytes, report } = tune({ base, jdText: JD, approvals: claimed });
  const add = report.applied.find((a) => a.kind === 'claimed');
  assert.equal(add.jobSays, 'Terraform');
  assert.equal(add.youSay, null);
  assert.equal(add.section, 'skills');
  assert.match(add.after, /Python, Splunk, Terraform$/);
  assert.equal((textOf(bytes).match(/Terraform/g) || []).length, 1, 'added once');
  assert.ok(!report.gaps.some((g) => g.term === 'Terraform'), 'no longer a gap');
  assert.ok(report.checks.ok, JSON.stringify(report.checks));
  // A requirement line that names it counts too; an unrelated claim adds nothing.
  assert.ok(claimCovers('Experience with Terraform', 'Terraform'));
  assert.ok(!claimCovers('Kubernetes', 'Terraform'));
  assert.ok(!claimCovers('Terraformer', 'Terraform'), 'whole words only');
  assert.ok(!claimCovers('Ability to go above and beyond', 'Go'), 'short wordings match case');
  assert.ok(claimCovers('Experience with Go', 'Go'));
  // Rebuilding a sent copy adds exactly what it added, whatever is claimed today.
  const again = tune({ base, jdText: JD, pairs: APPROVED.approved, added: ['Terraform'] });
  assert.ok(again.bytes.equals(bytes));
  const none = tune({ base, jdText: JD, pairs: APPROVED.approved, added: [] });
  assert.doesNotMatch(textOf(none.bytes), /Terraform/);
});

test('tune: with no Skills line, a claimed skill is left for you to place by hand', () => {
  const base = buildDocx(model({ skills: [] }));
  const { bytes, report } = tune({ base, jdText: JD, approvals: { approved: [], declined: [], claimed: [{ text: 'Terraform' }] } });
  assert.ok(report.needsHandEdit.some((s) => s.jobSays === 'Terraform' && /no Skills line/.test(s.why)));
  assert.doesNotMatch(textOf(bytes), /Terraform/);
});

test('tune: a claim adds only the job wording it names; a line naming several adds none; added skills come after pairings', () => {
  const base = buildDocx(model());
  // An alias the job uses is not added from a claim of another name.
  const alias = tune({ base, jdText: 'Requirements\n- Amazon Web Services\n- Terraform', approvals: { approved: [], declined: [], claimed: [{ text: 'Kubernetes' }, { text: 'Terraform' }] } });
  assert.deepEqual(alias.report.applied.filter((a) => a.kind === 'claimed').map((a) => a.jobSays), ['Terraform']);
  // One line that names two gaps adds neither, and says why.
  const broad = tune({ base, jdText: 'Requirements\n- Terraform\n- Kubernetes', approvals: { approved: [], declined: [], claimed: [{ text: 'Terraform or Kubernetes' }] } });
  assert.equal(broad.report.applied.length, 0);
  assert.ok(broad.report.gaps.some((g) => g.jobSays === 'Terraform' && g.broad === 'Terraform or Kubernetes' && /names several things/.test(g.why)), 'still a gap you can claim on its own');
  assert.doesNotMatch(textOf(broad.bytes), /Terraform|Kubernetes/);
  // The claim that covered it is reported, so "I don't have it" can take back the right one.
  const line = tune({ base, jdText: JD, approvals: { ...APPROVED, claimed: [{ text: 'Experience with Terraform' }] } });
  const add = line.report.applied.find((a) => a.kind === 'claimed');
  assert.equal(add.claim, 'Experience with Terraform');
  assert.equal(line.report.applied[line.report.applied.length - 1], add, 'added after the pairings');
  assert.ok(line.report.checks.ok);
});

test('a different product is never written beside yours; a plain word, category or the same tool by another name is', async () => {
  const { honestPair } = await import('../../server/tune/tuner.js');
  for (const [j, m] of [['GitLab', 'GitHub'], ['JMeter', 'load testing'], ['PagerDuty', 'on-call'], ['RHEL', 'Ubuntu'], ['PostgreSQL', 'MySQL']]) assert.equal(honestPair(j, m), false, `${j} (${m})`);
  for (const [j, m] of [['CI/CD', 'Jenkins'], ['monitoring', 'Splunk'], ['Observability', 'Splunk'], ['Kubernetes', 'AWS EKS'], ['Amazon Web Services', 'AWS'], ['ITSM', 'ServiceNow'], ['REST APIs', 'REST API']]) assert.equal(honestPair(j, m), true, `${j} (${m})`);
});
