import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerField, pickOption, pickRange, whenHolds } from '../../server/autoapply/answer.js';
import { matchQuestion } from '../../server/autoapply/matcher.js';
import { defaultBank, validateBank, setFreeText } from '../../server/autoapply/answer-bank.js';

const AT = '2026-12-03T22:00:00.000Z';
const SKILLS = new Set(['sql', 'linux']);
const exactOf = (field, target, employer = 'Acme') => ({ [matchQuestion(field, { employer }).text]: { target } });

function bank(over = {}) {
  return validateBank({
    ...defaultBank(),
    answers: {
      work_authorized_us: { value: true, confirmedAt: AT },
      needs_sponsorship_now_or_future: { value: false, confirmedAt: AT },
      over_18: { value: true, confirmedAt: AT },
      willing_to_relocate: { value: false, confirmedAt: AT },
      location: { value: 'The Colony, TX', confirmedAt: AT },
      travel_percent_ok: { value: 25, confirmedAt: AT },
      work_modes: { value: ['remote', 'hybrid'], confirmedAt: AT },
    },
    salary: { mode: 'midpoint', families: { app_support: { min: 70000, max: 85000, confirmedAt: AT } } },
    years: { sql: { years: 4, confirmedAt: AT } },
    lists: { employers_worked_for: ['HCLTech'], relatives_at: [], knockout_employers: ['Initech'] },
    knockouts: [
      { key: 'needs_sponsorship_now_or_future', value: true, status: 'confirmed', confirmedAt: AT },
      { key: 'willing_to_relocate', value: false, when: 'onsite_outside_dfw', status: 'confirmed', confirmedAt: AT },
      { key: 'over_18', value: false, status: 'proposed' },
    ],
    ...over,
  }, { confirmedSkills: SKILLS });
}

const ctx = (over = {}) => ({
  bank: bank(),
  identity: { firstName: 'Pat', lastName: 'Doe', email: 'pat@example.com', phone: '555-0100', linkedin: 'https://linkedin.com/in/pat' },
  job: { employer: 'Acme', ats: 'greenhouse', family: 'app_support', locationClass: 'remote_us' },
  confirmedSkills: SKILLS,
  confirmedAttestations: new Set(),
  ...over,
});
const answer = (field, c = ctx(), exact = true) => {
  const opts = { employer: c.job.employer, freeText: c.bank.freeText };
  const exactMaps = exact ? exactOf(field, matchQuestion(field, opts).target, c.job.employer) : {};
  return answerField(field, matchQuestion(field, { ...opts, exactMaps }), c);
};
const yn = (label, extra = {}) => ({ id: 'q1', label, type: 'select', required: true, options: ['Yes', 'No'], ...extra });

test('pickOption: exact first, then a single option starting with the form; two candidates give null', () => {
  assert.equal(pickOption(['Yes', 'No'], ['Yes']), 'Yes');
  assert.equal(pickOption(['Yes, I am authorized to work in the US', 'No, I am not'], ['Yes']), 'Yes, I am authorized to work in the US');
  assert.equal(pickOption(['Yes - now', 'Yes - later', 'No'], ['Yes']), null);
  assert.equal(pickOption(['Si', 'Non'], ['Yes', 'Y', 'True']), null);
  assert.equal(pickOption(['TRUE', 'FALSE'], ['Yes', 'Y', 'True']), 'TRUE');
  assert.equal(pickOption(undefined, ['Yes']), null);
});

test('pickRange: dollar ranges, "3-5 years", "5+", "Less than 3"; ambiguity gives null', () => {
  assert.equal(pickRange(['$50,000 - $69,999', '$70,000 - $89,999', '$90,000+'], 78000), '$70,000 - $89,999');
  assert.equal(pickRange(['0-2 years', '3-5 years', '5+ years'], 4), '3-5 years');
  assert.equal(pickRange(['Less than 3 years', '3 - 5 years', '5 - 10 years'], 2), 'Less than 3 years');
  assert.equal(pickRange(['0-4', '4-8', '8-12'], 4), null, 'two ranges hold 4');
  assert.equal(pickRange(['60k-80k', '80k-100k'], 78000), '60k-80k');
  assert.equal(pickRange(['None', 'Some'], 3), null);
});

test('yes/no bank answers use the truthful value and the form option texts', () => {
  assert.deepEqual(answer(yn('Are you legally authorized to work in the United States?')), { status: 'answered', value: 'Yes', option: 'Yes' });
  assert.equal(answer(yn('Are you at least 18 years old?', { type: 'text', options: [] })).value, 'Yes');
  const box = yn('Are you at least 18 years old?', { type: 'checkbox', options: [] });
  assert.equal(matchQuestion(box, { employer: 'Acme' }).target, null, 'a rule never maps a yes/no key onto a checkbox');
  assert.equal(answerField(box, { source: 'exact', target: 'bank:over_18', text: '' }, ctx()).value, true, 'a confirmed map can');
  assert.equal(answer(yn('Are you legally authorized to work in the United States?', { options: ['Oui', 'Non'] })).status, 'needs_answer');
});

test('a rule match is only a suggestion: it needs approval until a map is confirmed', () => {
  const a = answer(yn('Are you legally authorized to work in the United States?'), ctx(), false);
  assert.equal(a.status, 'needs_approval');
  assert.equal(a.value, 'Yes');
  assert.equal(a.ruleStatus, 'answered');
});

test('knockout list hit gives skipped_knockout, with the question and truthful answer recorded', () => {
  const c = ctx({ bank: bank({ answers: { ...bank().answers, needs_sponsorship_now_or_future: { value: true, confirmedAt: AT } } }) });
  const a = answer(yn('Will you now or in the future require visa sponsorship?'), c);
  assert.equal(a.status, 'skipped_knockout');
  assert.equal(a.value, 'Yes', 'the answer is never flipped');
  assert.deepEqual(a.knockout, { key: 'needs_sponsorship_now_or_future', value: true, question: 'Will you now or in the future require visa sponsorship?', when: null });
  // Reached only by a rule (not confirmed): queued for approval instead of silently dropped.
  assert.equal(answer(yn('Will you now or in the future require visa sponsorship?'), c, false).status, 'needs_approval');
});

test('a proposed knockout is ignored; a conditional one depends on the job location', () => {
  const c = ctx({ bank: bank({ answers: { ...bank().answers, over_18: { value: false, confirmedAt: AT } } }) });
  assert.equal(answer(yn('Are you at least 18 years old?'), c).status, 'answered', 'the starter knockout is only proposed');
  const reloc = yn('Are you willing to relocate?');
  assert.equal(answer(reloc).status, 'answered', 'remote job: the relocation knockout does not apply');
  assert.equal(answer(reloc, ctx({ job: { ...ctx().job, locationClass: 'us_other' } })).status, 'skipped_knockout');
  assert.equal(answer(reloc, ctx({ job: { ...ctx().job, locationClass: 'unknown' } })).status, 'needs_approval');
  assert.equal(whenHolds('onsite_outside_dfw', { locationClass: 'dfw' }), false);
  assert.equal(whenHolds('tuesdays', {}), null);
});

test('SSN, date of birth and other sensitive fields give human_finish_sensitive, required or not', () => {
  for (const label of ['Social Security Number', 'Date of birth', 'Passport number']) {
    assert.equal(answer({ id: 'q', label, type: 'text', required: false }).status, 'human_finish_sensitive', label);
  }
});

test('EEO declines with the decline option; with none, optional is left blank and required needs an answer', () => {
  const g = { id: 'gender', label: 'Gender:', type: 'select', required: false, options: ['Male', 'Female', 'Decline To Self Identify'] };
  assert.equal(answer(g).value, 'Decline To Self Identify');
  assert.equal(answer({ ...g, options: ["I don't wish to answer", 'Male'] }).value, "I don't wish to answer");
  assert.equal(answer({ ...g, options: ['Male', 'Female'] }).status, 'blank');
  assert.equal(answer({ ...g, options: ['Male', 'Female'], required: true }).status, 'needs_answer');
});

test('employer lists answer "worked for" and "relatives at" from the job employer', () => {
  const q = yn('Have you previously worked at Acme?');
  assert.equal(answer(q).value, 'No');
  const c = ctx({ job: { ...ctx().job, employer: 'HCLTech' } });
  assert.equal(answer(yn('Have you previously worked at HCLTech?'), c).value, 'Yes');
  assert.equal(answer(yn('Do you have relatives that work at Acme?')).value, 'No');
});

test('how did you hear: the sourcing record picks a form option; no record needs an answer', () => {
  const f = { id: 'q', label: 'How did you hear about this job?', type: 'select', required: true, options: ['LinkedIn', 'Indeed', 'Company Website', 'Referral'] };
  assert.equal(answer(f).value, 'Company Website');
  assert.equal(answer({ ...f, type: 'text', options: [] }).value, 'Company website');
  assert.equal(answer(f, ctx({ job: { ...ctx().job, ats: undefined } })).status, 'needs_answer');
  assert.equal(answer({ ...f, options: ['LinkedIn', 'Indeed'] }).status, 'needs_answer', 'never LinkedIn or Indeed');
});

test('salary: midpoint for the role family, a range option, or blank/needs_answer when unknown', () => {
  const f = { id: 'q', label: 'What are your salary expectations?', type: 'text', required: true };
  assert.equal(answer(f).value, '78000');
  assert.equal(answer({ ...f, type: 'select', options: ['$60k-$75k', '$75k-$90k'] }).value, '$75k-$90k');
  assert.equal(answer(f, ctx({ job: { ...ctx().job, family: 'sre_devops' } })).status, 'needs_answer');
  assert.equal(answer({ ...f, required: false }, ctx({ job: { ...ctx().job, family: 'sre_devops' } })).status, 'blank');
});

test('years only for confirmed skills; unknown is never zero', () => {
  const sql = { id: 'q', label: 'How many years of SQL experience do you have?', type: 'text', required: true };
  assert.equal(answer(sql).value, '4');
  assert.equal(answer({ ...sql, type: 'select', options: ['0-2', '3-5', '6+'] }).value, '3-5');
  const linux = { ...sql, label: 'How many years of experience with Linux?' };
  assert.equal(answer(linux).status, 'needs_answer', 'confirmed skill, no years saved');
  assert.equal(answer(sql, ctx({ confirmedSkills: new Set(['linux']) })).status, 'needs_answer', 'skill no longer confirmed');
});

test('free text: optional left blank, required only from an approved bank answer', () => {
  const f = { id: 'q', label: 'Why do you want to work at Acme?', type: 'textarea', required: true };
  assert.equal(answer(f).status, 'needs_answer');
  let b = setFreeText(bank(), 'why', { question: 'Why do you want to work at Acme?', answer: 'Your support team.' });
  assert.equal(answer(f, ctx({ bank: b })).status, 'needs_approval');
  b = setFreeText(b, 'why', { question: 'Why do you want to work at Acme?', answer: 'Your support team.' }, { approve: true, now: new Date(AT) });
  assert.deepEqual(answer(f, ctx({ bank: b })), { status: 'answered', value: 'Your support team.', freeText: 'why' });
  assert.equal(answer({ ...f, required: false }, ctx({ bank: b })).status, 'blank');
});

test('attestations by class: privacy is covered, truthfulness once confirmed, anything else queued', () => {
  const p = { id: 'q', label: 'Airbnb Candidate Privacy Policy', type: 'select', required: true, options: ['I acknowledge that I have read and understood the policy'] };
  const c = ctx({ job: { ...ctx().job, employer: 'Airbnb' } });
  assert.equal(answer(p, c).status, 'answered');
  assert.equal(answer(p, c).attestation, 'privacy_ack');
  const t = { id: 'q', label: 'I certify that the information provided in this application is true and correct.', type: 'checkbox', required: true };
  assert.equal(answer(t).status, 'needs_approval');
  const text = matchQuestion(t, { employer: 'Acme' }).text;
  assert.equal(answer(t, ctx({ confirmedAttestations: new Set([text]) })).status, 'answered');
  const arb = { id: 'q', label: 'I agree to the arbitration agreement.', type: 'checkbox', required: true };
  assert.equal(answer(arb).status, 'needs_approval');
  assert.equal(answer({ ...arb, required: false }).status, 'blank', 'an optional consent box stays unticked');
});

test('profile fields come from identity; a missing one needs an answer', () => {
  assert.equal(answer({ id: 'first_name', label: 'First Name', type: 'text', required: true }).value, 'Pat');
  assert.equal(answer({ id: 'resume', label: 'Resume/CV', type: 'file', required: true }).value, 'resume');
  assert.equal(answer({ id: 'phone', label: 'Phone', type: 'text', required: true }, ctx({ identity: {} })).status, 'needs_answer');
  assert.equal(answer({ id: 'cover_letter', label: 'Cover Letter', type: 'file', required: false }).status, 'blank');
  assert.equal(answer({ id: 'q', label: 'Unreal Engine years?', type: 'text', required: false }).status, 'blank');
});

test('text, list and int bank keys in text and choice fields', () => {
  assert.equal(answer({ id: 'q', label: 'What is your current location?', type: 'text', required: true }).value, 'The Colony, TX');
  assert.equal(answer({ id: 'q', label: 'What percentage of travel are you willing to do?', type: 'select', required: true, options: ['0-10%', '11-25%', '26-50%'] }).value, '11-25%');
  assert.equal(answer({ id: 'q', label: 'When can you start?', type: 'text', required: true }).status, 'needs_answer');
});

test('review cases: "N/A" is never a No, duplicate knockouts, non-US jobs, foreign-currency salaries', () => {
  const bc = { id: 'q', label: 'Are you willing to undergo a background check?', type: 'select', required: true, options: ['Yes', 'Not sure', 'N/A'] };
  const c = ctx({ bank: bank({ answers: { ...bank().answers, background_check_ok: { value: false, confirmedAt: AT } } }) });
  assert.equal(answer(bc, c).status, 'needs_answer', 'no "No" option: N/A is not picked');
  const both = bank({ knockouts: [
    { key: 'willing_to_relocate', value: false, when: 'onsite_outside_dfw', status: 'confirmed', confirmedAt: AT },
    { key: 'willing_to_relocate', value: false, status: 'confirmed', confirmedAt: AT },
  ] });
  assert.equal(answer(yn('Are you willing to relocate?'), ctx({ bank: both })).status, 'skipped_knockout', 'any entry that holds wins');
  const auth = yn('Are you legally authorized to work in the United States?');
  for (const locationClass of ['non_us', 'remote_other', 'unknown']) {
    assert.equal(answer(auth, ctx({ job: { ...ctx().job, locationClass } })).status, 'needs_answer', locationClass);
  }
  const sal = { id: 'q', label: 'What are your salary expectations?', type: 'select', required: true, options: ['70,000 - 79,999 EUR', '$70,000 - $79,999'] };
  assert.equal(answer(sal).value, '$70,000 - $79,999');
  assert.equal(answer({ ...sal, options: ['70,000 - 79,999 EUR'] }).status, 'needs_answer');
});

test('pickRange review cases: a K on the high end, exclusive "more than", millions', () => {
  assert.equal(pickRange(['$80-100K', '$100K+'], 78000), null);
  assert.equal(pickRange(['$60-80K', '$80-100K'], 78000), '$60-80K');
  assert.equal(pickRange(['0-2 years', '3-4 years', 'More than 5 years'], 5), null);
  assert.equal(pickRange(['0-2 years', '3-5 years', 'More than 5 years'], 5), '3-5 years');
  assert.equal(pickRange(['Under $1M', '$1M+'], 78000), 'Under $1M');
  assert.equal(pickRange(['5+ years'], 5), '5+ years');
});
