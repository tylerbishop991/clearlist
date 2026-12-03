import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { matchQuestion, sensitiveKind, autopilotEligible, bankKeyOf } from '../../server/autoapply/matcher.js';
import { normalizeQuestion, employerAliases, EMPLOYER_TOKEN } from '../../server/autoapply/normalize.js';
import { EXPECTATIONS } from './fixtures/question-expectations.js';

const { rows } = JSON.parse(fs.readFileSync(new URL('./fixtures/greenhouse-questions.json', import.meta.url), 'utf8'));
// None of the 535 real labels asks for a sensitive value; a rule change that makes one look
// sensitive (or misses one added later) shows up here.
const SENSITIVE_IN_CORPUS = [];
const rowFor = (prefix) => {
  const exact = rows.filter((r) => r.label === prefix);
  if (exact.length === 1) return exact[0];
  const hits = rows.filter((r) => r.label.startsWith(prefix));
  assert.equal(hits.length, 1, `"${prefix}" must start exactly one real label (found ${hits.length})`);
  return hits[0];
};

test('the table has at least 60 real questions, with negatives', () => {
  assert.ok(EXPECTATIONS.length >= 60, String(EXPECTATIONS.length));
  assert.ok(EXPECTATIONS.filter(([, e]) => e === null).length >= 15);
});

for (const [prefix, expect] of EXPECTATIONS) {
  test(`real question: ${prefix.slice(0, 70)} → ${expect}`, () => {
    const r = rowFor(prefix);
    const m = matchQuestion(r, { employer: r.company });
    assert.equal(m.target, expect, `${r.label} [${r.company}]`);
    if (expect) assert.equal(m.source, 'rule');
  });
}

test('employer-name questions normalise to one text, so one confirmed map covers every employer', () => {
  const a = rowFor('Have you previously worked at Samsara?');
  const b = rowFor('Have you previously worked at iFIT?');
  const ta = matchQuestion(a, { employer: a.company }).text;
  assert.equal(ta, `have you previously worked at ${EMPLOYER_TOKEN}`);
  assert.equal(matchQuestion(b, { employer: b.company }).text, ta);
  // A map confirmed while looking at Samsara answers the same question for iFIT, as exact.
  const exactMaps = { [ta]: { target: 'list:employers_worked_for' } };
  assert.deepEqual(matchQuestion(b, { employer: b.company, exactMaps }), { source: 'exact', target: 'list:employers_worked_for', text: ta });
  // A per-employer map does not.
  const only = { [ta]: { target: 'list:employers_worked_for', employer: 'Samsara' } };
  assert.equal(matchQuestion(b, { employer: b.company, exactMaps: only }).source, 'rule');
});

test('normalising: possessives, legal suffixes, case and whole words', () => {
  assert.deepEqual(employerAliases('Okta, Inc.'), ['Okta, Inc.', 'Okta']);
  assert.deepEqual(employerAliases(''), []);
  assert.equal(normalizeQuestion("Why Okta's mission?", ['Okta, Inc.']).text, `why ${EMPLOYER_TOKEN} mission`);
  assert.equal(normalizeQuestion('Do you work at scale?', ['Scale']).text, 'do you work at scale', 'case-sensitive: "scale" is not "Scale"');
  assert.equal(normalizeQuestion('Have you worked at Scale AI?', ['Scale AI', 'Scale']).text, `have you worked at ${EMPLOYER_TOKEN}`, 'longest first');
  assert.equal(normalizeQuestion('Worked at Oktane?', ['Okta']).hasEmployer, false, 'whole words only');
  assert.equal(normalizeQuestion('  Are   you, 18+?? ').text, 'are you 18');
});

test('sensitive labels are human_finish whatever an exact map says', () => {
  const ssnLabel = 'Social Security Number';
  const exactMaps = { [normalizeQuestion(ssnLabel).text]: { target: 'bank:location' } };
  assert.deepEqual(matchQuestion({ id: 'q1', label: ssnLabel, type: 'text' }, { exactMaps }).target, 'sensitive:ssn');
  for (const [label, kind] of [['SSN (last 4)', 'ssn'], ['Date of Birth', 'dob'], ["Driver's License Number", 'drivers_license'], ['Passport number', 'passport'], ['Bank account number for direct deposit', 'bank'], ["Mother's maiden name", 'maiden_name']]) {
    assert.equal(sensitiveKind(label), kind, label);
  }
  for (const label of ['Are you at least 18 years of age?', 'Do you have a valid driver’s license?', 'Are you willing to undergo a background check?']) {
    assert.equal(sensitiveKind(label), null, label);
  }
  // No real fixture question is sensitive by accident, and none throws.
  for (const r of rows) assert.doesNotThrow(() => matchQuestion(r, { employer: r.company }));
});

test('standard ATS field ids are profile matches; only profile and exact count for autopilot', () => {
  const m = matchQuestion({ id: 'email', label: 'Email', type: 'text' });
  assert.deepEqual([m.source, m.target], ['profile', 'profile:email']);
  assert.equal(autopilotEligible(m), true);
  assert.equal(autopilotEligible(matchQuestion({ id: 'question_1', label: 'LinkedIn Profile', type: 'text' })), false);
  assert.equal(bankKeyOf('bank:over_18'), 'over_18');
  assert.equal(bankKeyOf('bank:constructor'), null);
  assert.equal(bankKeyOf('salary'), null);
});

test('an approved free-text entry matches its own question exactly', () => {
  const freeText = { why_us: { question: 'Why do you want to work at Globex?', answer: 'x' } };
  const m = matchQuestion({ id: 'q', label: 'Why do you want to work at Globex?', type: 'textarea' }, { employer: 'Globex', freeText: { why_us: { question: `Why do you want to work at ${EMPLOYER_TOKEN}?`, answer: 'x' } } });
  assert.deepEqual([m.source, m.target], ['exact', 'freetext:why_us']);
  assert.equal(matchQuestion({ id: 'q', label: 'Why do you want to work at Initech?', type: 'textarea' }, { employer: 'Initech', freeText }).target, null, 'a question saved with a literal employer name matches that employer only');
  assert.equal(matchQuestion({ id: 'q', label: 'Why Globex?', type: 'textarea' }, { employer: 'Globex', freeText }).target, null);
});

test('review cases: negated, checkbox, other-person, other-company and time-window questions give none', () => {
  const m = (label, type = 'select', employer = 'Acme') => matchQuestion({ id: 'q', label, type, options: ['Yes', 'No'] }, { employer }).target;
  for (const label of [
    'I do not require sponsorship now or in the future',
    'Are you not authorized to work in the United States?',
    'Have you ever failed a drug test?',
    'Have you ever violated a non-compete agreement?',
    'Are you willing to relocate to Dallas, TX?',
    'Do you know anyone who has worked at Acme?',
    'Has anyone in your household worked for Acme?',
    'Have you ever applied to or worked at Acme?',
    'Have you worked for Acme in the last 12 months?',
    "Have you been employed by Acme's competitors?",
    'Are you a former Acme employee who left within 6 months?',
    'Do you have any relatives who are customers of Acme?',
    'Has your security clearance ever been revoked?',
    'Are you able to obtain a security clearance?',
    'What is your salary expectation in GBP?',
  ]) assert.equal(m(label), null, label);
  assert.equal(m('Check this box if you will not require visa sponsorship', 'checkbox'), null);
  assert.equal(m('I am authorized to work in the United States', 'checkbox'), null, 'a checkbox reaches a yes/no key only by a confirmed map');
  assert.equal(m('Have you worked for Acme or any of its subsidiaries?'), 'list:employers_worked_for');
  assert.equal(m('Are you willing to relocate to the location this job is advertised?'), 'bank:willing_to_relocate');
  assert.equal(m('How many years of SQL experience do you have?', 'text'), 'years:sql');
  assert.equal(m('How many years of experience with Linux?', 'text'), 'years:linux');
});

test('review cases: more ways of naming a sensitive field', () => {
  for (const [label, kind] of [['National ID', 'ssn'], ['Government-issued ID number', 'ssn'], ['Tax ID', 'ssn'], ['TIN', 'ssn'], ['SIN', 'ssn'], ['Aadhaar number', 'ssn'], ['PAN number', 'ssn'], ['S.S.N.', 'ssn'], ['Last 4 digits of Social', 'ssn'],
    ['Birthday', 'dob'], ['D.O.B.', 'dob'], ["Driver's License #", 'drivers_license'], ['Passport #', 'passport'], ['Routing #', 'bank']]) {
    assert.equal(sensitiveKind(label), kind, label);
  }
});

test('the real corpus: exactly these labels are sensitive', () => {
  const hits = rows.filter((r) => matchQuestion(r, { employer: r.company }).source === 'sensitive').map((r) => r.label);
  assert.deepEqual(hits, SENSITIVE_IN_CORPUS);
});

test('a stripped legal suffix never turns an ordinary word into the employer token', () => {
  assert.deepEqual(employerAliases('The Co'), ['The Co']);
  assert.deepEqual(employerAliases('Fortune Labs'), ['Fortune Labs']);
  assert.equal(normalizeQuestion('Have you worked for Fortune 500 companies?', ['Fortune Labs']).hasEmployer, false);
});
