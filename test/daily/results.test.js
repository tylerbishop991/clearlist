import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resultsByVersion, versionOf, resultsLine } from '../../server/daily/results.js';

const versions = [{ id: 'app', name: 'App Support', track: 'Application Support' }, { id: 'qa', name: 'Backend QA', track: 'Backend QA / Integration Testing' }];

test('a sent résumé is matched to its version, however it was labelled', () => {
  assert.equal(versionOf('App Support [3f9a2c] (unchanged)', versions).id, 'app');
  assert.equal(versionOf('App Support tailored [aa11bb] + 2 wording: Jira (Jira)', versions).id, 'app');
  assert.equal(versionOf('backend qa', versions).id, 'qa');
  assert.equal(versionOf('Backend QA / Integration Testing', versions).id, 'qa');
  assert.equal(versionOf('My old résumé', versions), null);
  assert.equal(versionOf('', versions), null);
});

test('results count sent, heard back, interviews and offers per version', () => {
  const apps = [
    { resume: 'App Support [aaa111] (unchanged)', steps: [], outcome: null },
    { resume: 'App Support', steps: [{ name: 'Recruiter screen' }], outcome: null },
    { resume: 'App Support tailored [bbb222]', steps: [{ name: 'Recruiter screen' }, { name: 'Round 1 · technical' }], outcome: 'offer' },
    { resume: 'Backend QA', steps: [], outcome: 'rejected' },
    { resume: '', steps: [], outcome: null },
    { resume: 'Something else', steps: [], outcome: null },
  ];
  const r = resultsByVersion(apps, versions);
  assert.deepEqual(r.byVersion.app, { sent: 3, heard: 2, interviews: 1, offers: 1, rejected: 0 });
  assert.deepEqual(r.byVersion.qa, { sent: 1, heard: 1, interviews: 0, offers: 0, rejected: 1 });
  assert.equal(r.noResume, 1);
  assert.equal(r.unmatched, 1);
  assert.match(resultsLine(r.byVersion.app), /^Sent 3 · heard back 2 \(67%\) · interviews 1 · offers 1 · too few to compare yet$/);
  assert.match(resultsLine({ sent: 0 }), /Not sent yet/);
});
