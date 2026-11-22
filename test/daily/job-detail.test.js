import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderHistory, renderJob } from '../../server/daily/pages.js';

const NOW = '2026-11-21T14:00:00.000Z';

function detail(match, fitNeedsRecheck = false, screening, more = {}) {
  const job = {
    title: 'Support Analyst', company: 'Acme', location: 'Dallas, TX',
    url: 'https://jobs.example/support', ats: 'workday', posted_at: NOW,
    first_seen_at: '2026-11-19T12:00:00.000Z', last_seen_at: '2026-11-20T16:37:00.000Z',
    board_last_checked_at: NOW,
    description: 'About this team\n\nWe maintain internal systems and support our customers.\n\n- Knowledge of <Java> or Python',
  };
  const html = renderJob({ status: { problems: [] }, now: NOW, nonce: 'test', screening, model: {
    job, copies: [job], events: [], actions: [], matches: match ? [match] : [], fitNeedsRecheck,
    summary: { setup: 'Hybrid', skills: ['Python', 'Java'], skillIds: ['python', 'java'] },
    profile: { skills: { python: { evidence: 'written Python scripts' } } },
    ...more,
  } });
  return html.match(/<main>([\s\S]+)<\/main>/)[1];
}

test('job detail puts a concise fit summary and caveats before the employer link', () => {
  const html = detail({
    score: 87, status: 'shown', engine_version: 3, credited_skills: ['python'],
    shown_because: [
      'Knowledge of Java or Python: you have written Python scripts',
      'Python scripts for <internal systems>: you have written Python scripts',
    ],
    watch_out: ['Limited evidence for customer support'],
  });
  assert.match(html, /<h1 class="title"[^>]*>Support Analyst<\/h1>/);
  assert.match(html, /Strong match/);
  assert.match(html, /Why it’s worth reviewing[\s\S]+Check before applying[\s\S]+Limited evidence for customer support[\s\S]+Open employer posting/);
  assert.equal([...html.matchAll(/written Python scripts/g)].length, 1);
  const quotes = [...html.matchAll(/<details class="job-source listing-disclosure"><summary aria-label="Employer wording for Python">Employer wording<\/summary>[\s\S]+?<\/details>/g)];
  assert.equal(quotes.length, 1);
  assert.match(quotes[0][0], /<q>Knowledge of Java or Python<\/q>[\s\S]+<q>Python scripts for &lt;internal systems&gt;<\/q>/);
  assert.match(html, /<span class="ch have">✓ Python<\/span>/);
  assert.match(html, /<span class="ch">Java<\/span>/);
  assert.match(html, /Open employer posting[\s\S]+<details class="job-posting">\s*<summary>Employer’s full job description<\/summary>[\s\S]+We maintain internal systems and support our customers\.[\s\S]+&lt;Java&gt; or Python[\s\S]+<\/details>[\s\S]+History[\s\S]+Résumé/);
});

test('decision history keeps unavailable jobs reachable and returns to the same page', () => {
  const decision = { id: 5, action: 'saved', at: NOW };
  const job = { dedupe_key: 'old-support', title: 'Support <Analyst>', company: 'Example', closed_at: NOW, removal_attempt_id: 2 };
  const html = renderHistory({ status: { problems: [] }, now: NOW, nonce: 'test', model: {
    decisions: [{ job, decision }], total: 101, offset: 50, nextOffset: 100,
  } });
  assert.match(html, /<h1>Your decisions<\/h1>[\s\S]+href="\/job\/old-support\?from=history&amp;offset=50">Support &lt;Analyst&gt;<\/a>/);
  assert.match(html, /Removed from this board[\s\S]+<strong>Saved<\/strong> · <time datetime="2026-11-21T14:00:00.000Z"/);
  assert.match(html, /href="\/history">Newer decisions<\/a>[\s\S]+href="\/history\?offset=100">Older decisions<\/a>/);
  const reopened = detail(null, false, {}, { fromHistory: true, historyOffset: 50, events: [
    { at: '2026-11-18T14:00:00.000Z', event: 'closed', attempt_id: null },
    { at: NOW, event: 'reopened', attempt_id: 3 },
  ] });
  assert.match(reopened, /href="\/history\?offset=50">← Back to your decisions<\/a>/);
  assert.match(reopened, /Earlier source record · Availability unverified[\s\S]+Listing returned to employer board/);
});

test('job detail gives filter reasons priority and avoids positive claims from legacy evidence', () => {
  const scored = {
    score: 87, engine_version: 3, credited_skills: ['python'],
    shown_because: ['Python: you have written Python scripts'], watch_out: [],
  };
  const filtered = detail({ ...scored, status: 'hidden', reasons: ['location: Seattle (us_other)'] });
  assert.match(filtered, /Filtered out[\s\S]+Why this job was filtered[\s\S]+Seattle \(elsewhere in the US\)[\s\S]+Relevant profile evidence/);
  assert.doesNotMatch(filtered, /Strong match/);

  const legacy = detail({
    ...scored, status: 'shown', credited_skills: null, watch_out: ['Match evidence needs re-checking.'],
  });
  assert.equal([...legacy.matchAll(/Match evidence needs re-checking\./g)].length, 1);
  assert.doesNotMatch(legacy, /written Python scripts|class="ch have"/);
  assert.match(detail(null), /Not scored/);
});

test('job detail shows source sighting ahead of fit and withholds fit from a different copy', () => {
  const scored = {
    score: 87, status: 'shown', engine_version: 3, credited_skills: ['python'],
    created_at: '2026-11-21T12:00:00.000Z',
    shown_because: ['Python: you have written Python scripts'], watch_out: [],
  };
  const html = detail(scored, false, { matchState: 'failed', message: 'Could not re-check jobs.' });
  assert.match(html, /href="https:\/\/jobs\.example\/support"[^>]*>Workday employer source ↗<\/a>[\s\S]+Last seen on employer site <time datetime="2026-11-20T16:37:00.000Z"[\s\S]+Why it’s worth reviewing/);
  assert.match(html, /Results scored <time datetime="2026-11-21T12:00:00.000Z"/);
  assert.match(html, /Results scored[\s\S]+6:00 AM CST[\s\S]+Re-match failed · Could not re-check jobs\./);
  assert.match(html, /datetime="2026-11-20T16:37:00.000Z">Nov 20, 2026, 10:37 AM CST<\/time>/);
  assert.match(html, /First seen<\/dt><dd><time datetime="2026-11-19T12:00:00.000Z"/);
  const pending = detail(scored, true);
  assert.match(pending, /Fit needs re-checking/);
  assert.match(pending, /Last seen on employer site/);
  assert.doesNotMatch(pending, /Strong match|written Python scripts|class="ch have"/);
});
