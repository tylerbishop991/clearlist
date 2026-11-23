import { test } from 'node:test';
import assert from 'node:assert/strict';
import { traitsOf, findPatterns, learnedOf, activeLearned, TRAITS, LOWER_BY } from '../../server/matching/traits.js';
import { applyLearned, reasonGroup } from '../../server/matching/run.js';

const job = (extra) => ({ title: 'Support Analyst', location: 'Dallas, TX', description: `About the role\nRequirements\n- SQL\n${extra}` });

test('traits are read from the posting', () => {
  assert.ok(traitsOf(job('You will join the on-call rotation one week a month.')).includes('oncall'));
  assert.ok(traitsOf(job('Requires 7+ years of experience in production support.')).includes('years6'));
  assert.ok(traitsOf(job('Pay: $70,000 - $80,000 per year.')).every((t) => t !== 'nopay'));
  assert.ok(traitsOf(job('Nothing else.')).includes('nopay'));
  assert.deepEqual(traitsOf({ description: null }), traitsOf({ description: '' }), 'an empty posting is not an error');
});

test('patterns need 5 Not for me picks and a strong share; covered, learned and dismissed traits are left out', () => {
  const d = (action, ...traits) => ({ action, traits });
  const five = Array.from({ length: 5 }, () => d('not_for_me', 'oncall', 'nopay'));
  assert.deepEqual(findPatterns(five.slice(0, 4)), [], 'four is not a pattern yet');
  // The applied job has on-call but lists pay: no pay is 5 of 5, on-call 5 of 6. The stronger share comes first.
  const p = findPatterns([...five, d('applied', 'oncall')]);
  assert.deepEqual(p.map((x) => [x.id, x.passes, x.total]), [['nopay', 5, 5], ['oncall', 5, 6]]);
  assert.equal(p[1].many, 'on-call jobs');
  // 5 of 7 is below the 80% share: not a pattern.
  assert.deepEqual(findPatterns([...five, d('applied', 'oncall'), d('saved', 'oncall')]).map((x) => x.id), ['nopay']);
  const settings = { learnedFilters: { filters: { oncall: { mode: 'lower' } }, dismissed: ['nopay'] } };
  assert.deepEqual(findPatterns(five, { settings }), [], 'already learned or dismissed');
  const yrs = Array.from({ length: 5 }, () => d('not_for_me', 'years6'));
  assert.deepEqual(findPatterns(yrs, { rejectRules: { yearsAbove: { enabled: true, max: 5 } } }), [], 'your years filter already hides those');
  assert.equal(findPatterns(yrs, { rejectRules: { yearsAbove: { enabled: false, max: 5 } } })[0].id, 'years6');
});

test('stored learned filters are cleaned, and only switched-on ones apply', () => {
  const l = learnedOf({ learnedFilters: { filters: { oncall: { mode: 'hide' }, travel: { mode: 'lower', on: false }, bogus: { mode: 'hide' }, shifts: { mode: 'delete' }, __proto__: { mode: 'hide' } }, dismissed: ['nopay', 'nope', 'nopay'] } });
  assert.deepEqual(Object.keys(l.filters).sort(), ['oncall', 'travel']);
  assert.deepEqual(l.dismissed, ['nopay']);
  assert.deepEqual(activeLearned({ learnedFilters: { filters: { oncall: { mode: 'hide' }, travel: { mode: 'lower', on: false } } } }), [{ id: 'oncall', mode: 'hide' }]);
  assert.deepEqual(learnedOf({}), { filters: {}, dismissed: [] });
  assert.deepEqual(learnedOf({ learnedFilters: 'x' }), { filters: {}, dismissed: [] });
});

test('applying learned filters: show fewer moves a job down (a great match stays), hide removes it, hidden jobs are untouched', () => {
  const oncall = job('You will join the on-call rotation.');
  const m = (score, status = 'shown') => ({ score, status, reasons: status === 'shown' ? [] : ['title: senior'], rejectedBy: [] });
  const great = applyLearned(m(90), oncall, [{ id: 'oncall', mode: 'lower' }], 60);
  assert.deepEqual([great.status, great.score], ['shown', 90 - LOWER_BY]);
  const near = applyLearned(m(65), oncall, [{ id: 'oncall', mode: 'lower' }], 60);
  assert.equal(near.status, 'hidden');
  assert.match(near.reasons[0], /^score 55 is below 60 after showing fewer on-call jobs$/);
  assert.equal(reasonGroup(near).id, 'learned');
  const gone = applyLearned(m(95), oncall, [{ id: 'oncall', mode: 'hide' }], 60);
  assert.deepEqual([gone.status, gone.reasons[0], gone.rejectedBy[0]], ['hidden', `learned: ${TRAITS.oncall.label}`, 'learned:oncall']);
  assert.equal(reasonGroup(gone).id, 'learned');
  const already = applyLearned(m(40, 'hidden'), oncall, [{ id: 'oncall', mode: 'hide' }], 60);
  assert.deepEqual(already.rejectedBy, [], 'a job already hidden is left as it was');
  const other = applyLearned(m(70), job('No rotation here.'), [{ id: 'oncall', mode: 'hide' }], 60);
  assert.equal(other.status, 'shown');
});

test('review: a trait must set your passes apart, and a lowered job says why', () => {
  const d = (action, ...traits) => ({ action, traits });
  const withPay = (action) => d(action);
  // 9 of 10 passes on jobs without pay, but also 9 of 10 on jobs with pay: pay is not the reason.
  const same = [...Array.from({ length: 9 }, () => d('not_for_me', 'nopay')), d('applied', 'nopay'), ...Array.from({ length: 9 }, () => withPay('not_for_me')), withPay('applied')];
  assert.deepEqual(findPatterns(same), []);
  // Passing on most jobs without pay but few with it is a pattern.
  const apart = [...Array.from({ length: 9 }, () => d('not_for_me', 'nopay')), d('applied', 'nopay'), withPay('not_for_me'), withPay('applied'), withPay('applied'), withPay('saved')];
  assert.deepEqual(findPatterns(apart).map((x) => x.id), ['nopay']);
  const shownLess = applyLearned({ score: 90, status: 'shown', reasons: [], rejectedBy: [], watchOut: [] }, job('Join the on-call rotation.'), [{ id: 'oncall', mode: 'lower' }], 60);
  assert.match(shownLess.watchOut.at(-1), /^Shown less: you asked to see fewer on-call jobs \(−10\)$/);
});
