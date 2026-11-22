import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobFit } from '../../server/daily/job-fit.js';

const match = (credited_skills, shown_because, watch_out = []) => ({ credited_skills, shown_because, watch_out });

test('one profile fact can support two employer quotes without appearing twice', () => {
  const first = 'Experience with Python or Java.';
  const second = 'Experience with test automation frameworks';
  const fact = 'Maintained Python regression scripts';
  const model = jobFit(match(['python', 'test-automation'], [
    first + ': you have ' + fact, second + ': you have ' + fact,
  ]));
  assert.deepEqual(model, { strengths: [{ evidence: fact, skills: ['Python', 'Test automation'], asks: [first, second] }], checks: [] });
});

test('API evidence keeps the other requested testing surfaces visible as questions to verify', () => {
  const ask = 'Experience testing APIs, web applications, and mobile applications';
  const forFact = (fact, requirement = ask) => jobFit(match(['api-testing'], [requirement + ': you have ' + fact]));
  const partial = forFact('Validated service payloads');
  assert.deepEqual(partial.strengths[0].skills, ['API testing']);
  assert.deepEqual(partial.checks, ['The employer also asks for web and mobile application testing. Your saved example supports the API portion.']);
  assert.deepEqual(forFact('Tested APIs and web applications').checks, ['The employer also asks for mobile application testing. Your saved example supports the API portion.']);
  assert.deepEqual(forFact('Tested APIs, web applications, and mobile applications').checks, []);
  assert.deepEqual(forFact('Tested an API for web and mobile applications').checks, partial.checks);
  assert.deepEqual(forFact('Tested API responses', 'Experience testing APIs or mobile applications').checks, []);
});

test('a degree warning uses a known profile fact and preserves qualifications in longer employer asks', () => {
  const degree = "Partial: Bachelor's degree.";
  const alternative = "Partial: Bachelor's degree or equivalent experience.";
  const limited = 'Limited details in the posting, so this score is less certain';
  const row = match([], [], [degree, limited, alternative, limited]);
  assert.deepEqual(jobFit(row, { hasDegree: false }).checks, [
    "The employer requires a bachelor's degree. Your profile does not list a completed degree.", limited, alternative,
  ]);
  assert.deepEqual(jobFit(row).checks, [degree, limited, alternative]);
  assert.deepEqual(jobFit(row, { hasDegree: true }).checks, [degree, limited, alternative]);
});

test('unscored, legacy and malformed rows never promote employer prose to profile evidence', () => {
  const saved = 'Python or Java: you have maintained test scripts';
  const pending = 'Match evidence needs re-checking.';
  assert.deepEqual(jobFit(null), { strengths: [], checks: [] });
  for (const row of [
    match(null, [saved]), match('python', [saved], [pending]),
    { ...match(['python'], [saved]), engine_version: 2 }, match(['python'], [null, saved]),
  ]) assert.deepEqual(jobFit(row), { strengths: [], checks: [pending] });
  const ambiguous = jobFit(match(['python', 'java'], [saved, 'Employer requests PowerShell']));
  assert.deepEqual(ambiguous.strengths, [{ evidence: 'maintained test scripts', skills: [], asks: ['Python or Java'] }]);
});
