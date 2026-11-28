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
  assert.deepEqual(q[0].versions.map((v) => v.name), ['Backend QA', 'App Support']);
  assert.equal(q[0].postings, 18);
  const many = { tracks: { qa: { gaps: Array.from({ length: 20 }, (_, i) => ({ term: `T${i}`, postings: 20 - i })) } } };
  assert.equal(gapQuestions(many, [{ id: 'qa', name: 'QA' }]).length, MAX_QUESTIONS);
  assert.deepEqual(gapQuestions(null, versions), []);
});

test('either-or in any order is one question; answered and excluded ones are not asked', () => {
  const grade = { tracks: { qa: { gaps: [{ term: 'Oracle SQL or MySQL', postings: 5 }, { term: 'MySQL or Oracle SQL', postings: 4 }, { term: 'Splunk', postings: 9 }, { term: 'Kubernetes', postings: 3 }] } } };
  const v = [{ id: 'qa', name: 'QA' }];
  const q = gapQuestions(grade, v, { have: new Set(['splunk']), excluded: new Set(['kubernetes']) });
  assert.deepEqual(q.map((x) => x.postings), [9]);
  assert.equal(q.length, 1, 'one either-or question, Splunk answered, Kubernetes excluded');
  assert.deepEqual(gapQuestions(grade, v, { dismissed: ['mysql or oracle sql'], have: new Set(['splunk']), excluded: new Set(['kubernetes']) }), [], 'a dismissal holds whatever the order');
});

test('left-out skills offered on the match page: exclusions never, either-or by its parts, ticked only when something you did backs it', async () => {
  const { offerLeftOut } = await import('../../server/resume/gaps.js');
  const tools = { excluded: new Set(['playwright', 'selenium']) };
  const backing = new Map([['oracle sql', 'did'], ['docker', 'listed'], ['mysql', 'listed']]);
  const out = offerLeftOut([{ term: 'Playwright', postings: 2 }, { term: 'Playwright or Selenium', postings: 1 }, { term: 'MySQL or Oracle SQL', postings: 5 }, { term: 'Docker', postings: 3 }], tools, backing);
  assert.deepEqual(out.map((x) => [x.term, x.did]), [['MySQL or Oracle SQL', true], ['Docker', false]]);
});
