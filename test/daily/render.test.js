import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToday, renderDone } from '../../server/daily/render.js';

test('Today highlights credited skills without inferring them from employer requests', () => {
  const job = {
    dedupe_key: 'test-job',
    title: 'Support Analyst',
    company: 'Acme',
    score: 80,
    shown_because: [
      'Python or Java: you have written Python scripts',
      'SQL: you have queried a database',
      'Linux: you have diagnosed system issues',
    ],
    watch_out: [],
    summary: {
      skillIds: ['python', 'java', 'sql', 'linux', 'powershell'],
      skills: ['Python', 'Java', 'SQL', 'Linux', 'PowerShell'],
      mustHave: ['Python or Java'],
      flags: [],
    },
  };
  function highlighted(creditedSkills) {
    const html = renderToday({
      shown: [{ ...job, credited_skills: creditedSkills }],
      done: [],
      status: { problems: [] },
      now: '2026-11-21T14:00:00.000Z',
      nonce: 'test',
    });
    return [...html.matchAll(/<span class="chip have">([^<]*)<\/span>/g)].map(([, skill]) => skill);
  }

  assert.deepEqual({
    credited: highlighted(['python', 'sql', 'linux', 'powershell']),
    legacy: highlighted(null),
  }, {
    credited: ['Python', 'SQL', 'Linux', 'PowerShell'],
    legacy: [],
  });
});

test('Today and Done keep a changed listing visible without carrying its old fit forward', () => {
  const now = '2026-11-21T14:00:00.000Z';
  const props = { status: { problems: [] }, now, nonce: 'test' };
  const job = {
    dedupe_key: 'test-revision', title: 'Current source title', company: 'Acme', url: 'https://jobs.example/current',
    fitNeedsRecheck: true, score: 96, shown_because: ['SQL: you have an older fact'], credited_skills: ['sql'],
    watch_out: ['Older caveat'], summary: { skills: ['SQL'], skillIds: ['sql'], mustHave: [], flags: [] },
  };
  const today = renderToday({ ...props, shown: [job], done: [], counts: { total: 1, hidden: 0 } });
  const done = renderDone({ ...props, saved: [{ ...job, action: { action: 'saved', id: 1, at: now } }], done: [] });
  for (const html of [today, done]) {
    const main = html.match(/<main>([\s\S]+)<\/main>/)[1];
    assert.match(main, /Current source title/);
    assert.match(main, /Fit needs re-checking/);
    assert.doesNotMatch(main, /Match 96|class="big"|1<\/b> strong|an older fact|Older caveat|class="chip have"/);
  }
});
