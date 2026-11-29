// The three vocabularies (résumé tools, job-matching skills, tuner terms) read the same tool the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALIASES, CASE_SENSITIVE_TOOLS, CASE_SENSITIVE_SURFACES } from '../../server/resume/vocab.js';
import { findSkills } from '../../server/matching/skills.js';
import { findTerms } from '../../server/tune/jd.js';

const said = (f) => `Experience with ${f} required.`;

test('a tool the résumé side knows counts in matching under the skill its broader name maps to', () => {
  assert.ok(findSkills(said('ClickHouse')).includes('sql'), 'ClickHouse is SQL work');
  assert.ok(findSkills(said('S3')).includes('aws'));
  assert.ok(findSkills(said('CloudWatch')).includes('aws'));
  assert.ok(findSkills(said('Helm')).includes('kubernetes'));
  assert.ok(findSkills(said('Spring Boot')).includes('java'));
  assert.ok(!findSkills(said('Azure AD')).includes('azure'), 'Azure AD stays active-directory, not Azure cloud');
  assert.deepEqual(findSkills('Took the helm of the team.'), [], 'an everyday word is not a tool');
});

test('every résumé tool the tuner can read without case is a tuner term', () => {
  const missed = [];
  for (const [canon, forms] of Object.entries(ALIASES)) {
    if (CASE_SENSITIVE_TOOLS.has(canon) || [canon, ...forms].some((f) => CASE_SENSITIVE_SURFACES.has(f))) continue;
    if (!Object.keys(findTerms(said(canon))).length) missed.push(canon);
  }
  assert.deepEqual(missed, []);
  assert.ok(findTerms(said('ClickHouse')).ClickHouse);
  assert.equal(Object.keys(findTerms('He was at the helm.')).length, 0, 'Helm is left out: case-insensitive patterns would read the everyday word');
});

test('a bare vendor name is not the tool: "Oracle Fusion ERP" is not SQL, "Oracle SQL" is', async () => {
  const { findTerms: terms } = await import('../../server/tune/jd.js');
  for (const t of ['Experience with Oracle Fusion Cloud ERP', 'Oracle NetSuite administration', 'our oracle of truth']) {
    assert.ok(!findSkills(t).includes('sql'), t);
    assert.equal(terms(t)['Oracle SQL'], undefined, t);
  }
  assert.ok(findSkills('Oracle SQL queries').includes('sql'));
  assert.ok(findSkills('Oracle database administration').includes('sql'), 'the hand-kept pattern still reads Oracle database');
});
