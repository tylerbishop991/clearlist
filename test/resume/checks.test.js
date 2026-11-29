import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBullet, checkKeywords, findNumbers, findTools, downgradeVerb } from '../../server/resume/checks.js';
import { usable, excludedTools } from '../../server/resume/facts.js';
import { sampleBank } from './sample-bank.js';

const bank = sampleBank();
const facts = usable(bank);
const excluded = excludedTools(bank);
const check = (text, factIds) => checkBullet({ text, factIds }, facts, { excluded });
const errs = (text, factIds) => check(text, factIds).errors.join(' | ');

test('approved wordings pass', () => {
  for (const f of facts.values()) for (const v of f.variants) assert.deepEqual(check(v, [f.id]).errors, [], `${f.id}: ${v}`);
});

test('numbers: exact, word forms and hedges pass; rounding up, loosening and moved metrics fail', () => {
  assert.equal(check('Chained four existing Jenkins batch jobs with Python, cutting a run from 8+ hours to about 3.', ['F2']).ok, true, '"four" is 4');
  assert.match(errs('Automated five Jenkins batch jobs with Python, cutting a run from 8+ hours to about 3.', ['F2']), /"five" is not in the cited facts/);
  assert.match(errs('Validated over 1,000 network features migrated from C# to Java in Jenkins.', ['F1']), /claims more than F1 says/);
  assert.match(errs('Validated 1,000 network features migrated from C# to Java in Jenkins.', ['F1']), /must be hedged/, 'an estimate must stay hedged');
  assert.match(errs('Validated about 1,500 network features migrated from C# to Java in Jenkins.', ['F1']), /"1,500" is not in the cited facts/);
  // The 25% belongs to defect tracking, not to log tracing (a real stretch seen in past résumés).
  assert.match(errs('Traced failures in Kibana and Splunk logs, cutting repeat defects by roughly 25%.', ['F3', 'F5']), /belongs to F5, not to this bullet's main task/);
  assert.deepEqual(findNumbers('Supported Windows 7/10 desktops and Java 17 services').map((n) => n.raw), [], 'version numbers are names');
});

test('tools: cited, aliased or broader pass; siblings and excluded tools fail', () => {
  assert.equal(check('Supported 3 pre-production Kubernetes clusters on AWS, tracing failures in Kibana logs.', ['F3']).ok, true, 'EKS work is Kubernetes and AWS');
  assert.equal(check('Supported 3 pre-production K8s clusters, tracing failures in Splunk.', ['F3']).ok, true, 'K8s is Kubernetes');
  assert.match(errs('Wrote MySQL queries to compare output tables between runs.', ['F6']), /MySQL is excluded/);
  assert.match(errs('Supported 3 pre-production clusters on EC2, reading logs in Kibana.', ['F3']), /EC2 is not in the cited facts/, 'AWS never narrows to EC2');
  assert.match(errs('Wrote Playwright tests to compare output tables.', ['F6']), /Playwright is excluded/);
  assert.deepEqual(findTools('Oracle SQL and SQL Developer').map((t) => t.canon), ['Oracle SQL', 'SQL Developer'], 'longest match wins');
});

test('verbs: no stronger than the fact allows; code lowers them', () => {
  assert.match(errs('Led validation of about 1,000 network features migrated from C# to Java in Jenkins.', ['F1']), /"led" claims more ownership than F1/);
  assert.match(errs('Approved every deployment request before release.', ['F4']), /"approved"/, 'verified is not approved (a real stretch)');
  assert.equal(downgradeVerb('Approved every deployment request before release.', 1), 'Verified every deployment request before release.');
  assert.equal(check('Automated the chaining of four existing Jenkins batch jobs with Python, cutting a run from 8+ hours to about 3.', ['F2']).ok, true);
});

test('false alarms fixed: a fully described percent unit, and a result clause in the fact\'s own words; real overclaims still fail', () => {
  // As the reader recorded it on a real first-run bank (made-up candidate).
  const f = { id: 'F6', kind: 'work', roleId: 'qa', status: 'confirmed', claim: 'Tracked logged defects to closure, which cut repeat defects by roughly 25%.', source: { quote: 'tracked them to closure, which cut repeat defects by roughly 25%.' }, variants: [], tools: [], verbCeiling: 1, numbers: [{ value: 25, unit: '% reduction in repeat defects', estimate: true, atLeast: false }] };
  const one = new Map([['F6', f]]);
  const c = (text, opts = {}) => checkBullet({ text, factIds: ['F6'] }, one, opts);
  assert.deepEqual(c('Tracked each defect to closure, which cut repeat defects by roughly 25%.').errors, [], 'the fact\'s own result clause');
  assert.deepEqual(c('Tracked defects to closure, with repeat defects down by roughly 25% as a result.', { summary: true }).errors, [], 'a percent described in full is still a percent');
  // Overclaims the fix must not let through.
  assert.match(c('Cut repeat defects by roughly 25% by tracking defects to closure.').errors.join(' | '), /"cut" claims more ownership/, 'the person as the one who cut');
  assert.match(c('Tracked defects to closure, which cut test run time by roughly 25%.').errors.join(' | '), /counts or measures something else/, 'the same 25% moved onto another measure');
  assert.match(c('Tracked defects to closure, which cut repeat defects by roughly 40%.').errors.join(' | '), /"40%" is not in the cited facts/);
  assert.match(c('Tracked defects to closure, which cut repeat defects by 25%.').errors.join(' | '), /must be hedged/, 'an estimate stays hedged');
  // From review: overclaims the first version of these fixes let through.
  const F = (id, claim, quote, numbers = []) => ({ id, kind: 'work', roleId: 'qa', status: 'confirmed', claim, source: { quote: quote || claim }, variants: [], tools: [], verbCeiling: 1, numbers });
  const errsOf = (fs, ids, text) => checkBullet({ text, factIds: ids }, new Map(fs.map((x) => [x.id, x])), {}).errors.join(' | ');
  assert.match(c('Tracked each defect to closure, which cut repeat customer complaints.').errors.join(' | '), /"cut" claims more ownership/, 'another result after the same verb');
  assert.match(errsOf([F('F1', 'Worked with a senior engineer that built the framework; I ran its tests.')], ['F1'], 'Ran tests on tooling that built the framework.'), /"built"/, "someone else's action");
  assert.match(errsOf([F('F1', 'Ran tests.', 'I helped a team that designed the new API and ran tests.')], ['F1'], 'Ran tests for work that designed the new API.'), /"designed"/, "someone else's action, quote only");
  assert.match(errsOf([F('F1', 'Assisted the QA lead, who ran a program that reduced defect escapes.')], ['F1'], 'Ran regression tests, which reduced defect escapes.'), /"reduced"/, "someone else's result");
  assert.match(errsOf([F('F1', 'Logged defects for the squad, which led the team to fix the login flow.')], ['F1'], 'Logged defects, which led the team to fix the login flow.'), /"led"/, 'an owning verb is never excused');
  assert.match(errsOf([F('F2', 'Ran smoke tests on builds.'), f], ['F2', 'F6'], 'Ran smoke tests on builds, which cut repeat defects by roughly 25%.'), /"cut"/, "another fact's result moved onto this task");
  assert.match(c('Tracked defects to closure, with roughly 25% fewer open defects.').errors.join(' | '), /measures something else/, 'open defects are not repeat defects');
  assert.match(c('Tracked defects to closure, raising defect closure rate by roughly 25%.').errors.join(' | '), /measures something else/);
  const auto = new Map([['F7', F('F7', 'Used scripts to cover about 40% of regression test cases.', null, [{ value: 40, unit: '% of test cases automated', estimate: true, atLeast: false }])]]);
  assert.match(checkBullet({ text: 'Used scripts, with about 40% reduction in regression test time.', factIds: ['F7'] }, auto, {}).errors.join(' | '), /measures something else/);
  const pts = new Map([['F8', F('F8', 'Used new tests to raise coverage by about 5 percentage points.', null, [{ value: 5, unit: 'percentage points', estimate: true, atLeast: false }])]]);
  assert.match(checkBullet({ text: 'Used new tests to raise coverage by about 5%.', factIds: ['F8'] }, pts, {}).errors.join(' | '), /5%/, 'percentage points are not percent');
});

test('phrasing: production you did not run, banned words and a fact\'s own forbidden phrasings fail', () => {
  assert.match(errs('Kept production operations running across 3 clusters on AWS EKS.', ['F3']), /supported production/);
  assert.equal(check('Supported 3 pre-production clusters on AWS EKS before changes reached production users.', ['F3']).ok, true, 'production as a destination is fine');
  assert.match(errs('Leveraged Python to chain four existing Jenkins batch jobs, cutting a run from 8+ hours to about 3.', ['F2']), /"leverage"/);
  assert.match(errs('Built the pipeline that chained four Jenkins batch jobs with Python.', ['F2']), /built the pipeline/);
  assert.ok(check('Supported 3 complex pre-production clusters on AWS EKS.', ['F3']).flags.some((f) => /complex/.test(f)));
});

test('structure: length, citations and unconfirmed facts', () => {
  assert.match(errs(`Validated about 1,000 network features ${'and more '.repeat(10)}in Jenkins.`, ['F1']), /words; the limit is 25/);
  assert.match(errs('Verified approval on every deployment request before release.', []), /cites no fact/);
  assert.match(errs('Verified approval on every deployment request before release.', ['F8']), /not confirmed: F8/);
});

test('keywords: a gap must not appear on the page; a backed term should', () => {
  const k = checkKeywords('Supported Kubernetes clusters and Jenkins jobs', [{ term: 'Kubernetes', factId: 'F3' }, { term: 'Terraform', factId: null }, { term: 'Jenkins', factId: 'F2' }]);
  assert.equal(k.ok, true);
  assert.match(checkKeywords('Terraform modules', [{ term: 'Terraform', factId: null }]).errors[0], /gap but appears/);
  assert.match(checkKeywords('nothing here', [{ term: 'Jenkins', factId: 'F2' }]).flags[0], /not on the page/);
});

test('a fact\'s forbidden phrasing matches whole words only (overclaim kept, false alarm gone)', () => {
  const withForbid = new Map([...facts].map(([id, f]) => [id, id === 'F3' ? { ...f, forbid: ['production SRE'] } : f]));
  const run = (text) => checkBullet({ text, factIds: ['F3'] }, withForbid, { excluded }).errors.join(' | ');
  assert.doesNotMatch(run('QA Analyst with Preproduction SRE coverage on AWS EKS clusters.'), /rules out/, '"Preproduction SRE" is not "production SRE"');
  assert.match(run('Handled production SRE duties for 3 AWS EKS clusters.'), /uses "production SRE", which F3 rules out/, 'the real phrase is still refused');
  assert.match(run('Handled Production-SRE duties for 3 AWS EKS clusters.'), /rules out/, 'punctuation and case do not hide it');
});

test('ruled-out phrases: start of a word required, any ending still refused (review cases)', async () => {
  const { phraseIn } = await import('../../server/resume/checks.js');
  for (const [text, p] of [['Covered for production SREs on 3 clusters', 'production SRE'], ['Managed the release', 'manage'], ['Leading a team of testers', 'lead'], ['Architected the suite', 'architect'], ['Wrote C++17 code', 'C++'], ['SRE+DevOps duties', 'SRE'], ['#SRE duties', 'SRE'], ['Used C#/.NET daily', 'C#'], ['Handled Production-SRE duties', 'production SRE'], ['on call weekly', 'on-call'], ['Shipped → prod', '→']]) {
    assert.equal(phraseIn(text, p), true, `${p} in "${text}"`);
  }
  for (const [text, p] of [['QA Analyst with Preproduction SRE coverage', 'production SRE'], ['Supported pre-production SRE work', 'production SRE'], ['Ran non-production SRE checks', 'production SRE']]) {
    assert.equal(phraseIn(text, p), false, `${p} not in "${text}"`);
  }
});
