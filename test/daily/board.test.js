import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whyOf, ghostSigns, boardModel, boardQuery, renderJobsBoard } from '../../server/daily/board.js';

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

test('ghost signs describe source age, matching listings and reopening without inferring a repost', () => {
  assert.deepEqual(ghostSigns(row({}), NOW), []);
  assert.deepEqual(ghostSigns(row({ posted_at: '2026-09-01T00:00:00Z' }), NOW), ['source date is 81 days old']);
  assert.deepEqual(ghostSigns(row({ copies: 3, reopened: 1, posted_at: null }), NOW), ['3 matching listings', 'closed, then reopened']);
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
  assert.deepEqual(boardQuery(new URLSearchParams('tab=x&why=y&shown=-3&fresh=x&job=%2Fetc&q=' + 'a'.repeat(300))), { tab: 'for-you', why: '', q: 'a'.repeat(120), shown: 40, fresh: 'all', job: '' });
});

test('Jobs checks only credited skill IDs, even when prose mentions different skills', () => {
  const query = boardQuery(new URLSearchParams());
  const shown = row({
    status: 'shown',
    shown_because: [
      'API testing or Postman: you have tested XML APIs',
      'Python or Java: you have written Python scripts',
      'SQL: you have queried an Oracle database',
    ],
    summary: {
      skillIds: ['api-testing', 'postman', 'python', 'java', 'sql', 'powershell'],
      skills: ['API testing', 'Postman', 'Python', 'Java', 'SQL', 'PowerShell'],
      mustHave: ['API testing or Postman'],
      flags: [],
    },
  });
  function render(result) {
    const model = boardModel([result], query, NOW);
    return renderJobsBoard({ model, query, status: { problems: [] }, now: NOW, nonce: 'test' });
  }
  function chips(html) {
    return [...html.matchAll(/<span class="ch(?: have)?">([^<]*)<\/span>/g)].map(([, text]) => text);
  }

  const credited = render({ ...shown, credited_skills: ['api-testing', 'python', 'sql', 'powershell'] });
  const legacy = render({ ...shown, credited_skills: null });
  assert.match(credited, /<p>tested XML APIs<\/p>[\s\S]+<q>API testing or Postman<\/q>/);
  assert.deepEqual({
    credited: chips(credited),
    legacy: chips(legacy),
  }, {
    credited: ['✓ API testing', 'Postman', '✓ Python', 'Java', '✓ SQL', '✓ PowerShell'],
    legacy: ['API testing', 'Postman', 'Python', 'Java', 'SQL', 'PowerShell'],
  });
});

test('Jobs separates current filters, saved scoring and sightings of the displayed source copy', () => {
  const listed = row({
    status: 'shown', dedupe_key: 'shared', ats: 'lever', url: 'https://jobs.example/alternate',
    first_seen_at: '2026-11-19T12:00:00.000Z', last_seen_at: '2026-11-20T16:37:00.000Z',
    board_status: 'error', board_last_checked_at: NOW, posted_at: null, fitNeedsRecheck: true, score: 93,
    shown_because: ['Linux: you have an old profile example'], watch_out: ['An older fit warning'],
  });
  const query = boardQuery(new URLSearchParams());
  const screening = {
    locations: ['dfw', 'remote_us'], seniority: { enabled: true, levels: ['senior', 'lead'] },
    years: { enabled: true, max: 5 }, showAt: 60, matchState: 'failed',
    scoredAt: '2026-11-21T12:00:00.000Z', message: 'Could not re-check jobs.',
  };
  function render(result) {
    const model = boardModel([result], query, NOW);
    return renderJobsBoard({ model, query, screening, status: { problems: [] }, now: NOW, nonce: 'test' });
  }
  const html = render(listed);
  const header = html.match(/<div class="board">[\s\S]+?<ol class="jlist">/)[0];
  assert.match(header, /Current settings[\s\S]+DFW[\s\S]+Remote \(US\)[\s\S]+Senior, Lead[\s\S]+5 years[\s\S]+Edit filters/);
  assert.match(header, /Results scored[\s\S]+datetime="2026-11-21T12:00:00.000Z"[\s\S]+Re-match failed[\s\S]+Could not re-check jobs/);
  const list = html.match(/<ol class="jlist">[\s\S]+?<\/ol>/)[0];
  assert.match(list, /href="\/job\/shared\?job=shared"[\s\S]+Lever · Seen 21h ago[\s\S]+Check failed/);
  assert.doesNotMatch(list, /<time|First seen|Possible ghost|Posted/);
  assert.doesNotMatch(render({ ...listed, board_status: 'empty' }).match(/<ol class="jlist">[\s\S]+?<\/ol>/)[0], /Check failed|no longer listed/i);
  const pane = html.match(/<article class="pane listing-view"[\s\S]+?<\/article>/)[0];
  assert.match(pane, /Fit needs re-checking/);
  assert.match(pane, /href="https:\/\/jobs\.example\/alternate"[\s\S]+Last seen on employer site <time datetime="2026-11-20T16:37:00.000Z"/);
  assert.match(pane, /Latest source check failed <time datetime="2026-11-21T14:00:00.000Z"/);
  assert.doesNotMatch(pane, /Strong match|old profile example|older fit warning/);
  assert.match(render({ ...listed, last_seen_at: '2026-11-22T00:00:00.000Z' }), /Source date unavailable/);
  assert.match(render({ ...listed, last_seen_at: '2026-02-30T00:00:00.000Z' }), /Source date unavailable/);
});

test('the opt-in recent view uses exact elapsed time before counting or paginating', () => {
  const fixture = (key, seen, over) => row({ dedupe_key: key, status: 'shown', last_seen_at: seen, ...over });
  const rows = [
    fixture('boundary', '2026-11-19T14:00:00.000Z', { board_coverage: 'partial' }),
    fixture('too-old', '2026-11-19T13:59:59.999Z'), fixture('future', '2026-11-21T14:00:00.001Z'),
    fixture('unknown', null), fixture('malformed', '2026-02-30T14:00:00Z'),
    fixture('removed', NOW, { removal_attempt_id: 4 }), fixture('hidden', NOW, { status: 'hidden' }),
    fixture('unready', NOW, { source_fit_ready: 0 }),
    fixture('not-scored', NOW, { status: null }),
  ];
  const recent = boardQuery(new URLSearchParams('fresh=recent&job=boundary'));
  const all = boardQuery(new URLSearchParams());
  assert.deepEqual(boardModel(rows, recent, NOW).list.map((r) => r.dedupe_key), ['boundary']);
  assert.equal(boardModel(rows, recent, NOW).matching, 1);
  assert.equal(boardModel(rows, all, NOW).matching, 5);
  assert.ok(boardModel(rows, { ...all, tab: 'all' }, NOW).list.some((r) => r.dedupe_key === 'unready'));
  assert.deepEqual(boardModel(rows, { ...recent, tab: 'filtered' }, NOW).list.map((r) => r.dedupe_key), ['hidden']);
});
