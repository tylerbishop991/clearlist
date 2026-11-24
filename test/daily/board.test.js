import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whyOf, ghostSigns, boardModel, boardQuery, requirementsOf } from '../../server/daily/board.js';

const NOW = '2026-11-21T14:00:00.000Z';
const row = (over) => ({ dedupe_key: Math.random().toString(16).slice(2), title: 'Analyst', company: 'Acme', location: 'Dallas, TX', status: 'hidden', reasons: [], copies: 1, reopened: 0, posted_at: NOW, score: 60, ...over });

test('reasons: each hidden job maps to every reason that held it back', () => {
  assert.deepEqual(whyOf(row({ status: 'shown', reasons: ['x'] })), []);
  assert.deepEqual(whyOf(row({ reasons: ['location: Seattle (us_other)', 'Seniority: title says "Senior"'] })), ['location', 'experience']);
  assert.deepEqual(whyOf(row({ reasons: ['Years asked: 6 years required, your limit is 5'] })), ['experience']);
  assert.deepEqual(whyOf(row({ reasons: ['posted 75 days ago'] })), ['old']);
  assert.deepEqual(whyOf(row({ reasons: ['score 50 is below 60'] })), ['score']);
  assert.deepEqual(whyOf(row({ reasons: ['Acme is a staffing agency'] })), ['other']);
  assert.deepEqual(whyOf(row({ reasons: [] })), ['other']);
});

test('ghost signs: long-open, reposted or reopened; a fresh single posting is not', () => {
  assert.deepEqual(ghostSigns(row({}), NOW), []);
  assert.deepEqual(ghostSigns(row({ posted_at: '2026-09-01T00:00:00Z' }), NOW), ['posted 81 days ago']);
  assert.deepEqual(ghostSigns(row({ copies: 3, reopened: 1, posted_at: null }), NOW), ['reposted 2×', 'closed, then reopened']);
});

test('the model counts every reason and the jobs held back by it alone, and filters the list', () => {
  const rows = [
    row({ status: 'shown', title: 'Support Analyst' }),
    row({ reasons: ['location: Seattle (us_other)'] }),
    row({ reasons: ['location: Seattle (us_other)', 'Years asked: 8 years required, your limit is 5'] }),
    row({ reasons: ['Years asked: 8 years required, your limit is 5'], copies: 2 }),
  ];
  const m = boardModel(rows, boardQuery(new URLSearchParams('')), NOW);
  assert.equal(m.total, 4); assert.equal(m.shownN, 1); assert.equal(m.hiddenN, 3);
  assert.deepEqual(m.reasons.map((r) => [r.id, r.n, r.only]), [['experience', 2, 1], ['location', 2, 1]]);
  assert.equal(m.ghosts, 1);
  assert.equal(m.list.length, 1, 'For you lists only shown jobs');
  assert.equal(boardModel(rows, boardQuery(new URLSearchParams('tab=filtered&why=experience')), NOW).list.length, 2);
  assert.equal(boardModel(rows, boardQuery(new URLSearchParams('tab=all&why=ghost')), NOW).list.length, 1);
  assert.equal(boardModel(rows, boardQuery(new URLSearchParams('tab=all&q=support')), NOW).list.length, 1);
  assert.deepEqual(boardQuery(new URLSearchParams('tab=x&why=y&shown=-3&q=' + 'a'.repeat(300))), { tab: 'for-you', why: '', q: 'a'.repeat(120), shown: 40 });
});

test('requirements: honest statuses from your evidence, years and the matcher\'s partials', () => {
  const r = {
    summary: { mustHave: ['2-6 years of experience in a technical role.', '5+ years of Linux administration.', 'Experience testing APIs and web applications.', 'Experience with Kubernetes.'] },
    shown_because: ['Experience testing APIs and web applications.: you have backend integration testing'],
    watch_out: ["Partial: Bachelor's degree.", 'No visa sponsorship'],
  };
  const q = requirementsOf(r, 4);
  assert.deepEqual(q.map((x) => x.st), ['sup', 'part', 'sup', 'none', 'part']);
  assert.equal(q[2].note, 'backend integration testing');
  assert.equal(q[2].quote, true);
  assert.equal(q[4].text, "Bachelor's degree");
  assert.match(q[4].note, /does not mention equivalent/);
  assert.match(requirementsOf({ ...r, equiv: true }, 4)[4].note, /accept equivalent/);
  assert.equal(requirementsOf(r, null)[0].st, 'none', 'without your years, a years ask is not claimed');
  assert.deepEqual(requirementsOf({}, 4), []);
});
