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
