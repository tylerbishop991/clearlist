// One case for each defect found in the first independent review of the résumé agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBullet, findNumbers, findTools } from '../../server/resume/checks.js';
import { usable, excludedTools, setStatus, quoteProblems, yearsOfExperience } from '../../server/resume/facts.js';
import { sampleBank, SOURCES } from './sample-bank.js';

const NOW = new Date('2026-11-23T12:00:00Z');
const bank = sampleBank();
const facts = usable(bank);
const excluded = excludedTools(bank);
const errs = (text, factIds, opts = {}) => checkBullet({ text, factIds }, facts, { excluded, ...opts }).errors.join(' | ');

test('verbs are checked in any tense and after "and", not just the first word', () => {
  assert.match(errs('Leads validation of about 1,000 network features migrated from C# to Java in Jenkins.', ['F1']), /claims more ownership/);
  assert.match(errs('Validated about 1,000 migrated network features in Jenkins and designed the 4-stage run.', ['F1']), /claims more ownership/);
  assert.match(errs('Supported 3 pre-production clusters on AWS EKS as the release owner.', ['F3']), /owner|lead|role/);
  assert.match(errs('Verified each deployment request and signed off releases.', ['F4']), /signed off/);
});

test('numbers: units must match, word forms and suffixes count', () => {
  assert.match(errs('Supported 3 pre-production AWS EKS teams, reading logs in Kibana and Splunk.', ['F3']), /3/, '3 clusters is not 3 teams');
  assert.deepEqual(findNumbers('cut it by twenty-five percent').map((n) => n.value), [25]);
  assert.deepEqual(findNumbers('ran 1.2K tests and 3M rows').map((n) => n.value), [1200, 3000000]);
  assert.deepEqual(findNumbers('on call 24/7 with K8s').map((n) => n.value), [], '24/7 and K8s are not numbers');
  assert.match(errs('Logged defects in Jira, cutting repeat defects by half.', ['F5']), /half/, 'magnitude words need a fact behind them');
});

test('tools: any case, after a slash, and gaps never appear', () => {
  assert.deepEqual(findTools('used jenkins and python').map((t) => t.canon), ['Jenkins', 'Python']);
  assert.ok(findTools('Kibana/Splunk dashboards').some((t) => t.canon === 'Splunk'));
  assert.match(errs('Wrote SQL in Oracle SQL Developer and Terraform to compare output tables.', ['F6'], { gapTerms: ['Terraform'] }), /Terraform/);
});

test('production: support or incidents are claims; as a destination it is fine', () => {
  assert.match(errs('Handled production incidents on 3 AWS EKS clusters using Kibana and Splunk.', ['F3']), /production/);
  assert.match(errs('Provided prod support on 3 AWS EKS clusters using Kibana and Splunk.', ['F3']), /production|prod/);
  assert.equal(errs('Verified that each deployment request was approved before release to production.', ['F4']), '');
});

test('summary numbers may come from any cited fact; a bullet only from its main fact', () => {
  assert.equal(errs('QA analyst who validated about 1,000 network features and cut a run from 8+ hours to about 3.', ['F1', 'F2'], { summary: true, maxWords: 45 }), '');
  assert.match(errs('Validated about 1,000 network features migrated from C# to Java, cutting a run to about 3 hours.', ['F1', 'F2'], { primaryId: 'F1' }), /belongs to F2/);
});

test('a proposed role keeps its facts off the page, and roles are confirmed by id', () => {
  const b = sampleBank();
  b.roles[0].status = 'proposed';
  assert.deepEqual([...usable(b).values()].filter((x) => x.roleId === 'qa'), [], 'facts of an unconfirmed job are not usable');
  assert.equal(yearsOfExperience(b, NOW), 0);
  setStatus(b, 'role:qa', 'confirmed', SOURCES);
  assert.equal(b.roles[0].status, 'confirmed');
  assert.ok(usable(b).size > 0);
});

test('quotes: case and emphasis do not matter, negated sentences cannot back a claim', () => {
  const b = sampleBank();
  b.facts[0].source.file = 'NOTES.md';
  b.facts[0].source.quote = '**Validated** about 1,000 network features migrated from C# to Java';
  assert.deepEqual(quoteProblems({ facts: [b.facts[0]] }, SOURCES), []);
  b.facts[1].kind = 'work';
  b.facts[1].source.quote = 'Never used Playwright, Docker or MySQL';
  assert.match(quoteProblems({ facts: [b.facts[1]] }, SOURCES)[0].problem, /says not to claim/);
});
