import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gapQuestions, MAX_QUESTIONS } from '../../server/resume/gaps.js';

test('gap questions: summed across versions, ranked by postings × versions, dismissed ones never again, at most eight', () => {
  const grade = { tracks: {
    qa: { gaps: [{ term: 'Splunk', postings: 10 }, { term: 'Selenium', postings: 12 }, { term: 'Docker', postings: 3 }] },
    app: { gaps: [{ term: 'Splunk', postings: 8 }, { term: 'ITIL', postings: 5 }] },
  } };
  const versions = [{ id: 'qa', name: 'Backend QA' }, { id: 'app', name: 'App Support' }];
  const q = gapQuestions(grade, versions, { dismissed: ['itil'] });
  assert.deepEqual(q.map((x) => x.term), ['Splunk', 'Selenium', 'Docker'], 'Splunk helps two versions (18 × 2) before Selenium (12 × 1)');
  assert.deepEqual(q[0].versions, ['Backend QA', 'App Support']);
  assert.equal(q[0].postings, 18);
  const many = { tracks: { qa: { gaps: Array.from({ length: 20 }, (_, i) => ({ term: `T${i}`, postings: 20 - i })) } } };
  assert.equal(gapQuestions(many, [{ id: 'qa', name: 'QA' }]).length, MAX_QUESTIONS);
  assert.deepEqual(gapQuestions(null, versions), []);
});
