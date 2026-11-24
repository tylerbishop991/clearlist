import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whyOf, listingCheck, boardModel, boardQuery, requirementsOf, checkedWithin, LISTING } from '../../server/daily/board.js';

const NOW = '2026-11-21T14:00:00.000Z';
const row = (over) => ({ dedupe_key: Math.random().toString(16).slice(2), title: 'Analyst', company: 'Acme', location: 'Dallas, TX', status: 'hidden', reasons: [], copies: 1, reopened: 0, posted_at: NOW, score: 60, check_state: 'live', checked_at: NOW, ...over });

test('reasons: each hidden job maps to every reason that held it back', () => {
  assert.deepEqual(whyOf(row({ status: 'shown', reasons: ['x'] })), []);
  assert.deepEqual(whyOf(row({ reasons: ['location: Seattle (us_other)', 'Seniority: title says "Senior"'] })), ['location', 'experience']);
  assert.deepEqual(whyOf(row({ reasons: ['Years asked: 6 years required, your limit is 5'] })), ['experience']);
  assert.deepEqual(whyOf(row({ reasons: ['posted 75 days ago'] })), ['old']);
  assert.deepEqual(whyOf(row({ reasons: ['score 50 is below 60'] })), ['score']);
  assert.deepEqual(whyOf(row({ reasons: ['Acme is a staffing agency'] })), ['other']);
  assert.deepEqual(whyOf(row({ reasons: [] })), ['other']);
});

test('listing check: a lone weak sign is only a fact; one strong or two weak signs say check before applying', () => {
  const day = (n) => new Date(Date.parse(NOW) - n * 86400000).toISOString();
  assert.deepEqual(listingCheck(row({}), NOW), { check: [], note: null });
  assert.deepEqual(listingCheck(row({ posted_at: day(35) }), NOW), { check: [], note: 'posted 35 days ago' });
  assert.deepEqual(listingCheck(row({ posted_at: day(50) }), NOW).check, ['posted 50 days ago']);
  assert.deepEqual(listingCheck(row({ reposts: 1 }), NOW), { check: [], note: 'reposted once in 90 days' });
  assert.deepEqual(listingCheck(row({ posted_at: day(35), reposts: 1 }), NOW).check, ['posted 35 days ago', 'reposted once in 90 days']);
  assert.deepEqual(listingCheck(row({ reposts: 2 }), NOW).check, ['reposted 2 times in 90 days']);
  assert.deepEqual(listingCheck(row({ long_reopens: 1 }), NOW).check, ['taken down for a week or more, then put back up']);
  // Several copies open at once are several openings, not a sign.
  assert.deepEqual(listingCheck(row({ copies: 5, reopened: 3 }), NOW).check, []);
  // Not confirmed: only when the employer's board is failing, for 3 days or more.
  assert.match(listingCheck(row({ board_status: 'error', last_seen_at: day(4) }), NOW).check[0], /^not confirmed since Nov 17: Clearlist could not read the employer's job board$/);
  assert.deepEqual(listingCheck(row({ board_status: 'error', last_seen_at: day(2) }), NOW).check, []);
  assert.deepEqual(listingCheck(row({ board_status: 'ok', last_seen_at: day(9) }), NOW).check, [], 'a board Clearlist skipped is its own lapse, not a sign');
});

test('listing check: an apply link not checked live recently says check before applying', () => {
  const hours = (n) => new Date(Date.parse(NOW) - n * 3600000).toISOString();
  assert.deepEqual(listingCheck(row({ check_state: null, checked_at: null }), NOW).check, ['the posting has not been checked yet']);
  assert.deepEqual(listingCheck(row({ check_state: 'unverified', check_reason: "The employer's site blocked the check (HTTP 403)" }), NOW).check,
    ["Clearlist could not confirm the posting is still up: the employer's site blocked the check (HTTP 403)"]);
  // Jobs allows 4 days between checks; Today wants one from the daily run (36 hours).
  assert.deepEqual(listingCheck(row({ checked_at: hours(48) }), NOW).check, []);
  assert.deepEqual(listingCheck(row({ checked_at: hours(48) }), NOW, { freshHours: LISTING.todayCheckHours }).check, ['the posting has not been checked since Nov 19']);
  assert.deepEqual(listingCheck(row({ checked_at: hours(100) }), NOW).check, ['the posting has not been checked since Nov 17']);
  assert.equal(checkedWithin(row({ checked_at: hours(30) }), NOW), true);
  assert.equal(checkedWithin(row({ checked_at: hours(40) }), NOW), false);
  assert.equal(checkedWithin(row({ check_state: 'unverified' }), NOW), false);
});

test('the model counts every reason and the jobs held back by it alone, and filters the list', () => {
  const rows = [
    row({ status: 'shown', title: 'Support Analyst' }),
    row({ reasons: ['location: Seattle (us_other)'] }),
    row({ reasons: ['location: Seattle (us_other)', 'Years asked: 8 years required, your limit is 5'] }),
    row({ reasons: ['Years asked: 8 years required, your limit is 5'], reposts: 2 }),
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
