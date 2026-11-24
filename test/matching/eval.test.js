import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSample, compare } from '../../server/matching/eval.js';
import { openStore } from '../../server/sourcing/store.js';
import { makeJob } from '../../server/sourcing/normalize.js';

const scored = [
  ...Array.from({ length: 10 }, (_, i) => ({ key: `s${i}`, score: 70 + i, status: 'shown' })),
  ...Array.from({ length: 30 }, (_, i) => ({ key: `b${i}`, score: 45 + (i % 14), status: 'hidden' })),
  ...Array.from({ length: 50 }, (_, i) => ({ key: `h${i}`, score: i % 39, status: 'hidden' })),
];

test('pickSample spreads across shown, borderline and hidden, topping up short bands', () => {
  const keys = pickSample(scored, { size: 60, seed: 7 });
  assert.equal(keys.length, 60);
  assert.equal(new Set(keys).size, 60);
  const count = (p) => keys.filter((k) => k.startsWith(p)).length;
  assert.equal(count('s'), 10); // only 10 shown exist: all of them
  assert.ok(count('b') >= 20);
  assert.ok(count('h') >= 20);
});

test('pickSample is repeatable for a seed and differs across seeds', () => {
  assert.deepEqual(pickSample(scored, { seed: 3 }), pickSample(scored, { seed: 3 }));
  assert.notDeepEqual(pickSample(scored, { seed: 3 }), pickSample(scored, { seed: 4 }));
});

test('pickSample returns everything when the pool is smaller than the sample', () => {
  assert.equal(pickSample(scored.slice(0, 5), { size: 60 }).length, 5);
});

test('compare scores the engine against labels; maybe counts as worth showing', () => {
  const results = [
    { key: 'a', score: 80, status: 'shown', title: 'A' },
    { key: 'b', score: 70, status: 'shown', title: 'B' },
    { key: 'c', score: 55, status: 'hidden', title: 'C' },
    { key: 'd', score: 20, status: 'hidden', title: 'D' },
    { key: 'e', score: 10, status: 'hidden', title: 'E' }, // not labelled: ignored
  ];
  const labels = { a: { label: 'apply' }, b: { label: 'no' }, c: { label: 'maybe' }, d: { label: 'no' } };
  const r = compare(labels, results);
  assert.equal(r.labelled, 4);
  assert.deepEqual(r.counts, { apply: 1, maybe: 1, no: 2 });
  assert.equal(r.precision, 50); // a good, b bad
  assert.equal(r.recall, 50); // a shown, c missed
  assert.deepEqual(r.missed.map((x) => x.key), ['c']);
  assert.deepEqual(r.wrongShown.map((x) => x.key), ['b']);
  assert.deepEqual(r.meanScore, { apply: 80, maybe: 55, no: 45 });
});

test('compare reports null rates instead of dividing by zero', () => {
  const r = compare({}, [{ key: 'a', score: 80, status: 'shown', title: 'A' }]);
  assert.equal(r.labelled, 0);
  assert.equal(r.precision, null);
  assert.equal(r.recall, null);
});

test('jobsByDedupeKeys returns closed jobs too, one per key, in key order', () => {
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  const job = (id, title) => makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: id, company: 'Acme', title,
    location: 'Dallas, TX', url: `https://x/${id}`, postedAt: '2026-11-01T00:00:00Z' });
  const [one, two] = [job('1', 'QA Analyst'), job('2', 'SRE')];
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [one, two], '2026-11-10T00:00:00Z');
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [two], '2026-11-11T00:00:00Z'); // the QA job goes missing
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [two], '2026-11-12T00:00:00Z'); // and closes
  const rows = store.jobsByDedupeKeys([two.dedupeKey, 'missing', one.dedupeKey]);
  assert.deepEqual(rows.map((r) => r.title), ['SRE', 'QA Analyst']);
  assert.ok(rows[1].closed_at);
  store.close();
});
