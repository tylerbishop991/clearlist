import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultsByVersion, versionOf, resultsLine } from '../../server/daily/results.js';

const versions = [{ id: 'app', name: 'App Support', track: 'Application Support' }, { id: 'qa', name: 'Backend QA', track: 'Backend QA / Integration Testing' }];

test('a sent résumé is matched to its version by its name or a label Clearlist wrote', () => {
  assert.equal(versionOf('App Support [3f9a2c] (unchanged)', versions).id, 'app');
  assert.equal(versionOf('App Support tailored [aa11bb] + 2 wording: Jira (Jira)', versions).id, 'app');
  assert.equal(versionOf('backend qa', versions).id, 'qa');
  assert.equal(versionOf('  Backend QA / Integration Testing ', versions).id, 'qa');
  assert.equal(versionOf('My old résumé', versions), null);
  assert.equal(versionOf('', versions), null);
});

test('a hand-typed label that only starts with a version name is not guessed', () => {
  assert.equal(versionOf('App Support old 2023 version', versions), null);
  assert.equal(versionOf('QA Automation Engineer resume', [{ id: 'q', name: 'QA' }]), null);
});

test('the longest name wins, and a version back in review still claims its own sends', () => {
  const vs = [...versions, { id: 'auto', name: 'Backend QA Automation', ok: false }];
  assert.equal(versionOf('Backend QA Automation [3f9a2c] (unchanged)', vs).id, 'auto');
  assert.equal(versionOf('Backend QA [3f9a2c] (unchanged)', vs).id, 'qa');
});

test('interviews count only booked interview steps, by whole words', () => {
  const one = (steps) => resultsByVersion([{ resume: 'App Support', steps, outcome: null }], versions).byVersion.app;
  const d = '2026-11-20';
  for (const name of ['Background check', 'Finalizing paperwork', 'Technical recruiter call', 'No interview: role closed', 'Recruiter screen'])
    assert.equal(one([{ name, on_date: d }]).interviews, 0, name);
  for (const name of ['Interview cancelled', 'Not moving forward'])
    assert.equal(one([{ name, on_date: d }]).interviews, 0, name);
  for (const name of ['Round 1 · technical', 'Take home', 'On site', 'Phone screen', 'Hiring manager', 'Final round', 'Follow-up interview', 'Interviews with the team', 'Interviewed with CTO', 'Second round', 'Final'])
    assert.equal(one([{ name, on_date: d }]).interviews, 1, name);
  assert.equal(one([{ name: 'Round 1 · technical', on_date: null }]).interviews, 0, 'date to come is not an interview yet');
});

test('a step you did yourself, or that says nothing happened, is not hearing back', () => {
  const one = (name) => resultsByVersion([{ resume: 'App Support', steps: [{ name, on_date: '2026-11-20' }], outcome: null }], versions).byVersion.app.heard;
  for (const name of ['No reply', 'Applied via referral', 'Sent follow-up email', 'Follow-up']) assert.equal(one(name), 0, name);
  assert.equal(one('Recruiter screen'), 1);
  for (const name of ['Not moving forward (email from recruiter)', 'Sent back take-home', 'Follow up call with hiring manager']) assert.equal(one(name), 1, name);
});

test('results count sent, heard back, interviews and offers per version, and name what is unmatched', () => {
  const d = '2026-11-20';
  const apps = [
    { resume: 'App Support [aaa111] (unchanged)', steps: [], outcome: null },
    { resume: 'App Support', steps: [{ name: 'Recruiter screen', on_date: d }], outcome: null },
    { resume: 'App Support tailored [bbb222]', steps: [{ name: 'Recruiter screen', on_date: d }, { name: 'Round 1 · technical', on_date: d }], outcome: 'offer' },
    { resume: 'Backend QA', steps: [], outcome: 'rejected' },
    { resume: '', steps: [], outcome: null },
    { resume: 'Something else', steps: [], outcome: null },
  ];
  const r = resultsByVersion(apps, versions);
  assert.deepEqual(r.byVersion.app, { sent: 3, heard: 2, interviews: 1, offers: 1, rejected: 0 });
  assert.deepEqual(r.byVersion.qa, { sent: 1, heard: 1, interviews: 0, offers: 0, rejected: 1 });
  assert.equal(r.noResume, 1);
  assert.equal(r.unmatched, 1);
  assert.deepEqual(r.unmatchedNames, ['Something else']);
  assert.match(resultsLine(r.byVersion.app), /^Sent 3 · heard back 2 \(67%\) · interviews 1 · offers 1 · too few to compare yet$/);
  assert.match(resultsLine({ sent: 0 }), /Not sent yet/);
});

test('odd version names never throw', () => {
  assert.doesNotThrow(() => resultsByVersion([{ resume: '2024', steps: [{}], outcome: null }], [{ id: 'x', name: 2024 }]));
  assert.equal(resultsByVersion([{ resume: '2024' }], [{ id: 'x', name: 2024 }]).byVersion.x.sent, 1);
});
