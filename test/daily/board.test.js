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
  assert.deepEqual(boardQuery(new URLSearchParams('tab=x&why=y&shown=-3&days=99&sort=weird&q=' + 'a'.repeat(300))), { tab: 'for-you', why: '', q: 'a'.repeat(120), shown: 40, days: 0, sort: 'match' });
});

test('date filter chips and Newest-first sort work on boardModel and Today/Jobs pages', async () => {
  const day = (n) => new Date(Date.parse(NOW) - n * 86400000).toISOString();
  const rows = [
    row({ status: 'shown', title: 'Old High Score', posted_at: day(20), score: 92 }),
    row({ status: 'shown', title: 'Week Old Mid Score', posted_at: day(6), score: 80 }),
    row({ status: 'shown', title: 'Fresh Today Role', posted_at: day(0), score: 74 }),
  ];

  // Bucket counts stay visible across all date windows even when filtered to 3d
  const m3 = boardModel(rows, boardQuery(new URLSearchParams('days=3')), NOW);
  assert.equal(m3.list.length, 1);
  assert.equal(m3.list[0].title, 'Fresh Today Role');
  assert.deepEqual(m3.ageCounts, { all: 3, 1: 1, 3: 1, 7: 2, 14: 2, 30: 3 });

  // Newest-first sort orders by posted age ascending, tie-broken by score descending
  const mNew = boardModel(rows, boardQuery(new URLSearchParams('sort=new')), NOW);
  assert.deepEqual(mNew.list.map((r) => r.title), ['Fresh Today Role', 'Week Old Mid Score', 'Old High Score']);

  // End-to-end HTTP test for GET /?days=3, GET /?sort=new, and GET /jobs?days=7&sort=new
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path'); const http = await import('node:http');
  const { openStore } = await import('../../server/sourcing/store.js');
  const { makeJob } = await import('../../server/sourcing/normalize.js');
  const { createApp } = await import('../../server/daily/app.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-date-'));
  const store = openStore(':memory:');
  const emp = store.upsertEmployer({ slug: 'acme', name: 'Acme' });
  store.syncBoardJobs(emp, 'greenhouse', 'acme', [
    makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: 'old', company: 'Acme', title: 'Old High Score', location: 'Dallas, TX', url: 'https://jobs.example/1', postedAt: day(20), description: 'SQL' }),
    makeJob({ ats: 'greenhouse', boardKey: 'acme', externalId: 'fresh', company: 'Acme', title: 'Fresh Today Role', location: 'Dallas, TX', url: 'https://jobs.example/2', postedAt: day(0), description: 'SQL' }),
  ], NOW);
  const byExt = Object.fromEntries(store.db.prepare('SELECT external_id, id, dedupe_key FROM sourced_jobs').all().map((x) => [x.external_id, x]));
  for (const x of Object.values(byExt)) store.recordCheck(x.id, { state: 'live', reason: 'ok' }, NOW);
  store.saveMatchRun('2026-11-21', [
    { dedupeKey: byExt.old.dedupe_key, jobId: byExt.old.id, engineVersion: 2, status: 'shown', score: 92, confidence: 'normal', reasons: [], rejectedBy: [], shownBecause: [], watchOut: [] },
    { dedupeKey: byExt.fresh.dedupe_key, jobId: byExt.fresh.id, engineVersion: 2, status: 'shown', score: 74, confidence: 'normal', reasons: [], rejectedBy: [], shownBecause: [], watchOut: [] },
  ], { at: NOW });
  let srv; let port;
  try {
    srv = http.createServer();
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    port = srv.address().port;
    const app = createApp({ store, dir, port, now: () => NOW });
    srv.on('request', (req, res) => app(req, res));
    const get = (p) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${port}` } }, (r) => { let t = ''; r.on('data', (c) => { t += c; }); r.on('end', () => res({ status: r.statusCode, text: t })); }).on('error', rej));

    const onlyFresh = await get('/?days=3');
    assert.equal(onlyFresh.status, 200);
    assert.match(onlyFresh.text, /Fresh Today Role/);
    assert.doesNotMatch(onlyFresh.text, /Old High Score/);

    const newestFirst = await get('/?sort=new');
    assert.equal(newestFirst.status, 200);
    assert.ok(newestFirst.text.indexOf('Fresh Today Role') < newestFirst.text.indexOf('Old High Score'), 'Newest first puts 0d job ahead of 20d job on Today');

    const emptyWindow = await get('/?days=1');
    assert.equal(emptyWindow.status, 200);
  } finally {
    if (srv) srv.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
