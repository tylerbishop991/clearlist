import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BankError, defaultBank, validateBank, setFreeText, salaryNumber, yearsFor, onList, howDidYouHear, answerFor, textHash,
} from '../../server/autoapply/answer-bank.js';
import { BANK_KEYS, KNOCKOUT_STARTER, formsFor } from '../../server/autoapply/bank-keys.js';

const AT = '2026-12-03T22:00:00.000Z';
const SKILLS = new Set(['sql', 'linux']);
const problemsOf = (raw, opts = { confirmedSkills: SKILLS }) => {
  try { validateBank(raw, opts); return []; } catch (e) { assert.ok(e instanceof BankError); return e.problems; }
};

test('a fresh bank answers nothing but EEO (decline) and lists the starter knockouts as proposed', () => {
  const b = defaultBank();
  assert.equal(b.eeo, 'decline');
  assert.deepEqual(b.answers, {});
  assert.equal(b.salary.mode, 'skip');
  assert.equal(b.knockouts.length, KNOCKOUT_STARTER.length);
  assert.ok(b.knockouts.every((k) => k.status === 'proposed'));
  assert.deepEqual(validateBank(b), b, 'a fresh bank is valid as it stands');
});

test('EEO is always decline: any other value is refused', () => {
  assert.deepEqual(problemsOf({ ...defaultBank(), eeo: 'male' }), ['eeo is always "decline"']);
  assert.equal(validateBank({ ...defaultBank(), eeo: undefined }).eeo, 'decline');
});

test('years cannot be saved for a skill the résumé bank does not confirm', () => {
  const b = { ...defaultBank(), years: { kubernetes: { years: 2, confirmedAt: AT } } };
  assert.match(problemsOf(b)[0], /years\.kubernetes: the résumé bank does not confirm this skill/);
  assert.match(problemsOf({ ...b, years: { sql: { years: 4, confirmedAt: AT } } }, { confirmedSkills: [] })[0], /does not confirm/);
  assert.equal(validateBank({ ...b, years: { sql: { years: 4, confirmedAt: AT } } }, { confirmedSkills: SKILLS }).years.sql.years, 4);
});

test('years are whole numbers from 1: zero, fractions and missing times are refused', () => {
  for (const years of [0, 1.5, -1, '3', 51]) {
    assert.equal(problemsOf({ ...defaultBank(), years: { sql: { years, confirmedAt: AT } } }).length, 1, String(years));
  }
  assert.equal(problemsOf({ ...defaultBank(), years: { sql: { years: 3 } } }).length, 1);
});

test('yearsFor gives null (needs_answer) when absent or when the skill is no longer confirmed', () => {
  const b = validateBank({ ...defaultBank(), years: { sql: { years: 4, confirmedAt: AT } } }, { confirmedSkills: SKILLS });
  assert.equal(yearsFor(b, 'sql', SKILLS), 4);
  assert.equal(yearsFor(b, 'linux', SKILLS), null);
  assert.equal(yearsFor(b, 'sql', ['linux']), null);
});

test('the key set is closed and each value has its type', () => {
  assert.match(problemsOf({ ...defaultBank(), answers: { ssn: { value: 'x', confirmedAt: AT } } })[0], /not a known key/);
  assert.match(problemsOf({ ...defaultBank(), answers: { over_18: { value: 'yes', confirmedAt: AT } } })[0], /true or false/);
  assert.match(problemsOf({ ...defaultBank(), answers: { travel_percent_ok: { value: 120, confirmedAt: AT } } })[0], /0 to 100/);
  assert.match(problemsOf({ ...defaultBank(), answers: { work_modes: { value: ['remote', 'moon'], confirmedAt: AT } } })[0], /not one of/);
  assert.match(problemsOf({ ...defaultBank(), answers: { over_18: { value: true } } })[0], /confirmedAt/);
  assert.match(problemsOf({ ...defaultBank(), extra: 1 })[0], /not a bank section/);
  assert.match(problemsOf({ ...defaultBank(), schemaVersion: 2 })[0], /schemaVersion/);
  const ok = validateBank({ ...defaultBank(), answers: { over_18: { value: true, confirmedAt: AT }, work_modes: { value: ['remote', 'Remote', 'hybrid'], confirmedAt: AT } } });
  assert.equal(answerFor(ok, 'over_18'), true);
  assert.deepEqual(answerFor(ok, 'work_modes'), ['remote', 'hybrid'], 'duplicates dropped, ignoring case');
  assert.equal(answerFor(ok, 'location'), undefined);
});

test('text that looks like an SSN or a date of birth is never stored', () => {
  const fake = ['123', '45', '6789'].join('-');
  assert.match(problemsOf({ ...defaultBank(), answers: { location: { value: `Dallas ${fake}`, confirmedAt: AT } } })[0], /SSN or a date of birth/);
  assert.match(problemsOf({ ...defaultBank(), answers: { earliest_start: { value: 'born 04/12/1995', confirmedAt: AT } } })[0], /SSN or a date of birth/);
  assert.match(problemsOf({ ...defaultBank(), freeText: { why: { question: 'Why us?', answer: `my number is ${fake.replace(/-/g, '')}` } } })[0], /SSN or a date of birth/);
  assert.equal(problemsOf({ ...defaultBank(), answers: { earliest_start: { value: 'Two weeks after an offer', confirmedAt: AT } } }).length, 0);
  assert.equal(problemsOf({ ...defaultBank(), answers: { location: { value: 'Dallas, TX 75001-1234', confirmedAt: AT } } }).length, 0, 'a ZIP+4 is not an SSN');
});

test('every boolean key has yes and no option texts; others have none', () => {
  for (const [k, spec] of Object.entries(BANK_KEYS)) {
    if (spec.type === 'boolean') { assert.ok(formsFor(k, true).includes('Yes'), k); assert.ok(formsFor(k, false).includes('No'), k); }
    else assert.deepEqual(formsFor(k, true), [], k);
  }
  assert.deepEqual(formsFor('nope', true), []);
});

test('salary: midpoint rounded to $1,000, low, or skip; a family with no range gives null', () => {
  const b = (mode) => validateBank({ ...defaultBank(), salary: { mode, families: { app_support: { min: 70000, max: 85000, confirmedAt: AT } } } });
  assert.equal(salaryNumber(b('midpoint'), 'app_support'), 78000);
  assert.equal(salaryNumber(b('low'), 'app_support'), 70000);
  assert.equal(salaryNumber(b('skip'), 'app_support'), null);
  assert.equal(salaryNumber(b('midpoint'), 'sre_devops'), null);
  assert.match(problemsOf({ ...defaultBank(), salary: { mode: 'high', families: {} } })[0], /salary.mode/);
  assert.match(problemsOf({ ...defaultBank(), salary: { mode: 'low', families: { chef: { min: 1, max: 2, confirmedAt: AT } } } })[0], /not a role family/);
  assert.match(problemsOf({ ...defaultBank(), salary: { mode: 'low', families: { qa_test: { min: 90000, max: 80000, confirmedAt: AT } } } })[0], /min <= max/);
});

test('employer lists match names loosely (case, punctuation, Inc/LLC) but not partially', () => {
  const b = validateBank({ ...defaultBank(), lists: { employers_worked_for: ['HCLTech', 'Verizon Communications Inc.'], relatives_at: [], knockout_employers: [] } });
  assert.equal(onList(b, 'employers_worked_for', 'hcltech'), true);
  assert.equal(onList(b, 'employers_worked_for', 'Verizon Communications, Inc'), true);
  assert.equal(onList(b, 'employers_worked_for', 'Verizon'), false);
  assert.equal(onList(b, 'relatives_at', 'HCLTech'), false);
  assert.equal(onList(b, 'employers_worked_for', ''), false);
  assert.throws(() => onList(b, 'friends_at', 'x'), /unknown list/);
  assert.match(problemsOf({ ...defaultBank(), lists: { exes_at: [] } })[0], /not a known list/);
});

test('knockouts: yes/no keys only, known conditions only, confirmed ones carry a time', () => {
  assert.match(problemsOf({ ...defaultBank(), knockouts: [{ key: 'location', value: true, status: 'proposed' }] })[0], /yes\/no bank key/);
  assert.match(problemsOf({ ...defaultBank(), knockouts: [{ key: 'over_18', value: false, status: 'proposed', when: 'tuesdays' }] })[0], /when/);
  assert.match(problemsOf({ ...defaultBank(), knockouts: [{ key: 'over_18', value: false, status: 'confirmed' }] })[0], /confirmedAt/);
  const ok = validateBank({ ...defaultBank(), knockouts: [{ key: 'over_18', value: false, status: 'confirmed', confirmedAt: AT }] });
  assert.equal(ok.knockouts[0].status, 'confirmed');
});

test('a free-text answer stays approved only while its text is unchanged', () => {
  const now = new Date(AT);
  let b = setFreeText(defaultBank(), 'why_support', { question: 'Why support?', answer: 'I like fixing things.' }, { approve: true, now });
  assert.equal(validateBank(b).freeText.why_support.approvedAt, AT);
  b = setFreeText(b, 'why_support', { question: 'Why support?', answer: 'I like fixing things.' });
  assert.equal(validateBank(b).freeText.why_support.approvedAt, AT, 'same text keeps approval');
  b = setFreeText(b, 'why_support', { question: 'Why support?', answer: 'I like fixing things!' });
  assert.equal(validateBank(b).freeText.why_support.approvedAt, undefined, 'an edit drops approval');
  b = setFreeText(b, 'why_support', { question: 'Why support?', answer: 'Because.' }, { approve: true, now });
  b = setFreeText(b, 'why_support', { question: 'Do you agree to arbitration?', answer: 'Because.' });
  assert.equal(validateBank(b).freeText.why_support.approvedAt, undefined, 'a changed question drops approval');
  const handEdited = { ...b, freeText: { x: { ...setFreeText(defaultBank(), 'x', { question: 'Q', answer: 'A' }, { approve: true, now }).freeText.x, question: 'Other Q' } } };
  assert.equal(validateBank(handEdited).freeText.x.approvedAt, undefined, 'so does a hand edit to the question');
  assert.throws(() => setFreeText(defaultBank(), '__proto__', { question: 'Q', answer: 'A' }), /cannot be a free-text id/);
  assert.match(problemsOf(JSON.parse('{"schemaVersion":1,"freeText":{"__proto__":{"question":"Q","answer":"A"}}}'))[0], /lowercase id/);
  const forged = { ...defaultBank(), freeText: { x: { question: 'Q', answer: 'edited by hand', approvedAt: AT, approvedHash: textHash('original') } } };
  assert.equal(validateBank(forged).freeText.x.approvedAt, undefined, 'a hand edit to the file drops approval too');
});

test('how_did_you_hear comes from the sourcing record and is never LinkedIn, Indeed or a referral', () => {
  assert.deepEqual(howDidYouHear({ ats: 'greenhouse' }).source, 'company_website');
  assert.deepEqual(howDidYouHear({ ats: 'lever' }).options[0], 'Company website');
  assert.deepEqual(howDidYouHear({ ats: 'jsearch' }).source, 'online_job_search');
  assert.deepEqual(howDidYouHear(null), { status: 'needs_answer' });
  assert.deepEqual(howDidYouHear({}), { status: 'needs_answer' });
  assert.deepEqual(howDidYouHear({ ats: 'carrier-pigeon' }), { status: 'needs_answer' }, 'an unknown source fails closed');
  assert.equal(howDidYouHear({ ats: 'sitemap' }).source, 'company_website');
  for (const ats of ['greenhouse', 'ashby', 'jsearch']) {
    assert.ok(howDidYouHear({ ats }).options.every((o) => !/linkedin|indeed|refer/i.test(o)), ats);
  }
});
