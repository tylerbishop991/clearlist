// Sourcing funnel: where postings are found and where they are lost, by employer source and by ATS.
// Pure reads over an open store database (node:sqlite), so it can run read-only against the live
// store or a copy. Used for before/after measurement of sourcing changes (docs/MORE-JOBS-PLAN.md).

const ELIGIBLE = "('dfw','remote_us')";
// Every count is in jobs (dedupe keys), not stored rows: the same posting on two boards, or two open
// copies of one opening, is one job, as on the page. A key's representative is its first open copy,
// the same copy the page shows (store.matchResults, reads.jobBoard).
const FIRST_OPEN = 'j.closed_at IS NULL AND j.id = (SELECT MIN(o.id) FROM sourced_jobs o WHERE o.dedupe_key = j.dedupe_key AND o.closed_at IS NULL)';
const PAGE_COPY = 'j.id = COALESCE((SELECT MIN(o.id) FROM sourced_jobs o WHERE o.dedupe_key = m.dedupe_key AND o.closed_at IS NULL), m.job_id)';

/** The employer's first provenance source ('wikipedia', 'sec-edgar-submissions', ...), or 'unknown'. */
export function provenanceSource(raw) {
  try {
    const p = JSON.parse(raw ?? 'null');
    const first = Array.isArray(p) ? p[0] : p;
    return (first && typeof first.source === 'string' && first.source) || 'unknown';
  } catch {
    return 'unknown';
  }
}

function hasTable(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function ratio(n, d) {
  return d ? Math.round((n / d) * 1000) / 1000 : null;
}

/** Add one row's numbers into the group named key. */
function bump(groups, key, field, n = 1) {
  const g = (groups[key] ||= { boardsOk: 0, postings: 0, openRelevant: 0, openEligible: 0, shown: 0, hidden: {} });
  if (field === 'hidden') {
    g.hidden[n] = (g.hidden[n] || 0) + 1;
    return;
  }
  g[field] += n;
}

function finish(groups) {
  return Object.fromEntries(
    Object.entries(groups)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, g]) => [k, { ...g, shownPerEligible: ratio(g.shown, g.openEligible), shownPerBoard: ratio(g.shown, g.boardsOk) }])
  );
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ runDate?: string, days?: number }} [opts] runDate defaults to the latest match run;
 *   days is the window for the shown-per-day flow and the run list.
 */
export function funnelReport(db, { runDate, days = 12 } = {}) {
  const hasMatches = hasTable(db, 'match_results');
  const date = runDate ?? (hasMatches ? db.prepare('SELECT MAX(run_date) AS d FROM match_results').get().d : null);
  const since = date ? new Date(Date.parse(`${date}T00:00:00Z`) - (days - 1) * 86400000).toISOString().slice(0, 10) : null;

  const sourceOf = new Map(db.prepare('SELECT id, provenance FROM employers').all().map((e) => [e.id, provenanceSource(e.provenance)]));
  const bySource = {};
  const byAts = {};
  const both = (employerId, ats, field, n) => {
    bump(bySource, sourceOf.get(employerId) ?? 'unknown', field, n);
    bump(byAts, ats, field, n);
  };

  for (const b of db.prepare("SELECT employer_id, ats, last_job_count FROM employer_boards WHERE status = 'ok'").all()) {
    both(b.employer_id, b.ats, 'boardsOk', 1);
    both(b.employer_id, b.ats, 'postings', Number(b.last_job_count) || 0);
  }
  for (const j of db.prepare(`SELECT j.employer_id, j.ats, j.loc_class IN ${ELIGIBLE} AS eligible FROM sourced_jobs j WHERE ${FIRST_OPEN}`).all()) {
    both(j.employer_id, j.ats, 'openRelevant', 1);
    if (j.eligible) both(j.employer_id, j.ats, 'openEligible', 1);
  }

  const hiddenTotals = {};
  let shownToday = 0;
  let shownGone = 0;
  if (hasMatches && date) {
    const dead = db.prepare("SELECT 1 FROM pragma_table_info('sourced_jobs') WHERE name = 'check_state'").get() ? "j.check_state IS 'dead'" : '0';
    const rows = db.prepare(`SELECT m.status, m.reason_group, j.employer_id, j.ats, (j.closed_at IS NOT NULL OR ${dead}) AS gone FROM match_results m JOIN sourced_jobs j ON ${PAGE_COPY} WHERE m.run_date = ?`).all(date);
    for (const r of rows) {
      if (r.status === 'shown') {
        shownToday++;
        // Closed (every copy) or failed its posting check since the match run: off Today unless already decided.
        if (r.gone) shownGone++;
        both(r.employer_id, r.ats, 'shown', 1);
      } else {
        const why = r.reason_group || 'other';
        hiddenTotals[why] = (hiddenTotals[why] || 0) + 1;
        both(r.employer_id, r.ats, 'hidden', why);
      }
    }
  }

  // Flow: how many jobs were shown for the first time on each day of the window.
  const newShownByDay = {};
  let distinctShown = 0;
  if (hasMatches && date) {
    const firsts = db.prepare("SELECT dedupe_key, MIN(run_date) AS first FROM match_results WHERE status = 'shown' GROUP BY dedupe_key").all();
    for (const f of firsts) {
      if (f.first < since || f.first > date) continue;
      newShownByDay[f.first] = (newShownByDay[f.first] || 0) + 1;
    }
    distinctShown = db.prepare("SELECT COUNT(DISTINCT dedupe_key) AS n FROM match_results WHERE status = 'shown' AND run_date BETWEEN ? AND ?").get(since, date).n;
  }

  const locations = Object.fromEntries(db.prepare(`SELECT COALESCE(j.loc_class, 'unknown') AS c, COUNT(*) AS n FROM sourced_jobs j WHERE ${FIRST_OPEN} GROUP BY 1 ORDER BY 1`).all().map((r) => [r.c, r.n]));

  // Posting checks on today's list (columns exist from store migration 6 on).
  let checks = null;
  if (hasMatches && date && db.prepare("SELECT 1 FROM pragma_table_info('sourced_jobs') WHERE name = 'check_state'").get()) {
    checks = Object.fromEntries(
      db.prepare(`SELECT COALESCE(j.check_state, 'unchecked') AS s, COUNT(*) AS n FROM match_results m JOIN sourced_jobs j ON ${PAGE_COPY} WHERE m.run_date = ? AND m.status = 'shown' GROUP BY 1 ORDER BY 1`).all(date).map((r) => [r.s, r.n])
    );
  }

  const runs = hasTable(db, 'sourcing_runs') && since
    ? db.prepare("SELECT run_id, started_at, finished_at, stats FROM sourcing_runs WHERE started_at >= ? AND started_at < date(?, '+1 day') ORDER BY started_at").all(since, date).map((r) => {
      let t = {};
      let http = {};
      try { ({ totals: t = {}, http = {} } = JSON.parse(r.stats || '{}')); } catch { /* a run that never finished has no stats */ }
      return {
        runId: r.run_id,
        minutes: r.finished_at ? Math.round((Date.parse(r.finished_at) - Date.parse(r.started_at)) / 6000) / 10 : null,
        employers: t.employers ?? null,
        boardsOk: t.boards?.ok ?? null,
        fetched: t.fetched ?? null,
        relevant: t.relevant ?? null,
        eligible: t.eligible ?? null,
        requests: http.requests ?? null,
      };
    })
    : [];

  const tables = Object.fromEntries(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
      .map(({ name }) => [name, db.prepare(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`).get().n])
  );

  return {
    runDate: date,
    window: { since, days },
    totals: {
      employers: sourceOf.size,
      boardsOk: Object.values(byAts).reduce((s, g) => s + g.boardsOk, 0),
      postings: Object.values(byAts).reduce((s, g) => s + g.postings, 0),
      openRelevant: Object.values(byAts).reduce((s, g) => s + g.openRelevant, 0),
      openEligible: Object.values(byAts).reduce((s, g) => s + g.openEligible, 0),
      shown: shownToday,
      shownNotGone: shownToday - shownGone,
      hidden: hiddenTotals,
      distinctShown,
      newShownByDay,
    },
    locations,
    checks,
    bySource: finish(bySource),
    byAts: finish(byAts),
    runs,
    tables,
  };
}

/** The report as Markdown, for data/reports/. */
export function funnelMarkdown(r, { dbBytes = null } = {}) {
  const t = r.totals;
  const row = (k, g) => `| ${k} | ${g.boardsOk} | ${g.postings} | ${g.openRelevant} | ${g.openEligible} | ${g.shown} | ${g.shownPerEligible ?? '-'} | ${g.shownPerBoard ?? '-'} | ${Object.entries(g.hidden).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w} ${n}`).join(', ') || '-'} |`;
  const head = '| group | boards ok | postings | open in role family | open DFW/remote-US | shown | shown/eligible | shown/board | hidden by reason |\n|---|---|---|---|---|---|---|---|---|';
  const flowDays = Object.keys(t.newShownByDay).sort();
  return [
    `# Sourcing funnel, ${r.runDate ?? 'no match run yet'}`,
    '',
    `Employers ${t.employers}; boards read ok ${t.boardsOk}; postings on those boards ${t.postings}; open jobs in a role family ${t.openRelevant}; open DFW or US-remote ${t.openEligible}; shown ${t.shown} (${t.shownNotGone} not closed or failed a posting check since the match run). Counts are jobs (dedupe keys), not stored copies.`,
    r.runDate ? `Distinct jobs shown ${r.window.since} to ${r.runDate}: ${t.distinctShown}. New per day: ${flowDays.map((d) => `${d.slice(5)} ${t.newShownByDay[d]}`).join(', ') || 'none'}.` : '',
    `Hidden: ${Object.entries(t.hidden).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w} ${n}`).join(', ') || 'none'}.`,
    `Open jobs by location: ${Object.entries(r.locations).map(([k, n]) => `${k} ${n}`).join(', ')}.`,
    r.checks ? `Posting checks on today's list: ${Object.entries(r.checks).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}.` : '',
    '',
    '## By employer source',
    head,
    ...Object.entries(r.bySource).map(([k, g]) => row(k, g)),
    '',
    '## By ATS',
    head,
    ...Object.entries(r.byAts).map(([k, g]) => row(k, g)),
    '',
    '## Runs',
    '| run | minutes | employers | boards ok | postings | role family | eligible | requests |',
    '|---|---|---|---|---|---|---|---|',
    ...r.runs.map((x) => `| ${x.runId} | ${x.minutes ?? 'unfinished'} | ${x.employers ?? '-'} | ${x.boardsOk ?? '-'} | ${x.fetched ?? '-'} | ${x.relevant ?? '-'} | ${x.eligible ?? '-'} | ${x.requests ?? '-'} |`),
    '',
    '## Store',
    `${dbBytes != null ? `File size ${(dbBytes / 1048576).toFixed(1)} MB. ` : ''}Rows: ${Object.entries(r.tables).map(([k, n]) => `${k} ${n}`).join(', ')}.`,
    '',
  ].join('\n');
}
